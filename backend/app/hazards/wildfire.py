from __future__ import annotations

import math
from typing import Any

import numpy as np

from app.hazards.base import HazardContext, HazardPlugin, HazardState
from app.models.schemas import HazardParamField, HazardPluginSpec


class WildfirePlugin(HazardPlugin):
    id = "wildfire"
    name = "Wildfire & Smoke Corridor"
    ndma_category = "NDMA Forest Fire / Wildland-Urban Interface"
    description = (
        "Cellular wildfire spread driven by vegetation fuel load, fuel dryness, "
        "wind speed/direction, and upslope terrain acceleration."
    )
    unit_label = "Fireline Intensity (MW/m)"
    color_ramp = "orange_red"

    def spec(self) -> HazardPluginSpec:
        return HazardPluginSpec(
            id=self.id,
            name=self.name,
            ndma_category=self.ndma_category,
            description=self.description,
            unit_label=self.unit_label,
            color_ramp=self.color_ramp,
            params=[
                HazardParamField(
                    key="wind_speed_kmh",
                    label="Wind Speed",
                    type="float",
                    default=30.0,
                    min=5.0,
                    max=75.0,
                    step=5.0,
                    unit="km/h",
                ),
                HazardParamField(
                    key="wind_dir_deg",
                    label="Wind Direction (Toward)",
                    type="float",
                    default=45.0,
                    min=0.0,
                    max=359.0,
                    step=15.0,
                    unit="deg",
                ),
                HazardParamField(
                    key="fuel_dryness",
                    label="Fuel Dryness Index",
                    type="float",
                    default=0.86,
                    min=0.3,
                    max=1.0,
                    step=0.04,
                    unit="0-1",
                ),
            ],
        )

    def initialize(self, ctx: HazardContext, params: dict[str, Any]) -> HazardState:
        rows, cols = ctx.elevation.shape
        # Fuel load from landcover: forest=1.0, bare/steep=0.35, urban=0.22, water=0.0
        fuel = np.where(
            ctx.landcover == 2,
            1.0,
            np.where(ctx.landcover == 1, 0.0, np.where(ctx.landcover == 3, 0.45, 0.25)),
        ).astype(np.float32)

        burning = np.zeros((rows, cols), dtype=np.float32)
        burned = np.zeros((rows, cols), dtype=bool)

        # Ignite custom origin or two points on vegetated/upwind side
        if ctx.origin_row is not None and ctx.origin_col is not None:
            orow, ocol = ctx.origin_row, ctx.origin_col
            burning[orow, ocol] = 1.0
            fuel[orow, ocol] = max(fuel[orow, ocol], 0.85)
        else:
            forest_pts = np.argwhere(ctx.landcover == 2)
            if len(forest_pts) > 5:
                p1 = forest_pts[len(forest_pts) // 4]
                p2 = forest_pts[(3 * len(forest_pts)) // 4]
                burning[p1[0], p1[1]] = 1.0
                burning[p2[0], p2[1]] = 1.0
            else:
                burning[rows // 3, cols // 4] = 1.0
                burning[(2 * rows) // 3, cols // 3] = 1.0

        return HazardState(
            step=0,
            time_min=0.0,
            intensity=burning.copy(),
            physical=(burning * 6.5).astype(np.float32),
            blocked_mask=burning > 0.35,
            aux={"fuel": fuel, "burning": burning, "burned": burned},
        )

    def step(self, state: HazardState, ctx: HazardContext, params: dict[str, Any], dt_min: float) -> HazardState:
        p = self.merge_params(params)
        wind_spd = float(p["wind_speed_kmh"])
        wind_deg = float(p["wind_dir_deg"])
        dryness = float(p["fuel_dryness"])

        # Wind vector in (dr, dc): 0 deg = North (-1, 0), 90 deg = East (0, +1)
        rad = math.radians(wind_deg)
        wr = -math.cos(rad)
        wc = math.sin(rad)

        fuel = state.aux["fuel"].copy()
        burning = state.aux["burning"].copy()
        burned = state.aux["burned"].copy()
        rows, cols = fuel.shape

        rng = np.random.default_rng(4242 + state.step)
        new_burning = burning.copy()
        active_cells = np.argwhere(burning > 0.25)

        for rr, cc in active_cells:
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    if dr == 0 and dc == 0:
                        continue
                    nr, nc = rr + dr, cc + dc
                    if not (0 <= nr < rows and 0 <= nc < cols):
                        continue
                    if burned[nr, nc] or burning[nr, nc] > 0.2 or fuel[nr, nc] <= 0.05:
                        continue
                    norm = math.sqrt(dr * dr + dc * dc)
                    udr, udc = dr / norm, dc / norm
                    wind_align = udr * wr + udc * wc
                    wind_factor = max(0.35, 1.0 + 0.85 * wind_align * (wind_spd / 35.0))
                    slope_diff = float(ctx.elevation[nr, nc] - ctx.elevation[rr, cc]) / max(10.0, ctx.cell_size_m)
                    slope_factor = max(0.6, min(2.2, 1.0 + 2.5 * slope_diff))

                    prob = min(0.95, 0.22 * dryness * float(fuel[nr, nc]) * wind_factor * slope_factor * (dt_min / 5.0))
                    if rng.random() < prob:
                        new_burning[nr, nc] = max(new_burning[nr, nc], 0.85)

            # Consume fuel at active cells
            fuel[rr, cc] = max(0.0, fuel[rr, cc] - 0.18 * (dt_min / 5.0))
            if fuel[rr, cc] <= 0.08:
                new_burning[rr, cc] = 0.0
                burned[rr, cc] = True

        # Downwind smoke plume adds moderate hazard intensity
        smoke = np.zeros_like(new_burning)
        for shift_step in (1, 2, 3):
            sr = int(round(wr * shift_step))
            sc = int(round(wc * shift_step))
            smoke += (0.35 / shift_step) * np.roll(new_burning, shift=(sr, sc), axis=(0, 1))

        intensity = np.clip(np.maximum(new_burning, np.maximum(smoke, burned.astype(np.float32) * 0.22)), 0.0, 1.0)
        physical = (new_burning * 8.5 + smoke * 2.0).astype(np.float32)
        blocked = (new_burning >= 0.45) | (smoke >= 0.55)

        return HazardState(
            step=state.step + 1,
            time_min=state.time_min + dt_min,
            intensity=intensity.astype(np.float32),
            physical=physical,
            blocked_mask=blocked,
            aux={"fuel": fuel, "burning": new_burning, "burned": burned},
        )
