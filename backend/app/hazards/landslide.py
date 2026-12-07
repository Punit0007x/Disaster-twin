from __future__ import annotations

from typing import Any

import numpy as np

from app.hazards.base import HazardContext, HazardPlugin, HazardState
from app.models.schemas import HazardParamField, HazardPluginSpec


class LandslidePlugin(HazardPlugin):
    id = "landslide"
    name = "Landslide & Debris Run-out"
    ndma_category = "NDMA Landslide / Hill Slope Failure"
    description = (
        "Computes slope-stability failure from terrain gradient, rainfall, and soil saturation, "
        "then routes debris flows downhill onto roads and valley settlements."
    )
    unit_label = "Debris Depth (m)"
    color_ramp = "amber_red"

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
                    key="rainfall_mm_hr",
                    label="Monsoon / Cloudburst Rain",
                    type="float",
                    default=105.0,
                    min=10.0,
                    max=220.0,
                    step=5.0,
                    unit="mm/hr",
                ),
                HazardParamField(
                    key="soil_saturation",
                    label="Initial Soil Saturation",
                    type="float",
                    default=0.82,
                    min=0.2,
                    max=1.0,
                    step=0.05,
                    unit="0-1",
                ),
                HazardParamField(
                    key="slope_threshold_deg",
                    label="Critical Slope Angle",
                    type="float",
                    default=18.0,
                    min=8.0,
                    max=35.0,
                    step=1.0,
                    unit="deg",
                ),
            ],
        )

    def initialize(self, ctx: HazardContext, params: dict[str, Any]) -> HazardState:
        p = self.merge_params(params)
        r, c = ctx.elevation.shape
        saturation = np.full((r, c), float(p["soil_saturation"]), dtype=np.float32)
        debris = np.zeros((r, c), dtype=np.float32)
        failed = np.zeros((r, c), dtype=bool)
        # Ensure flat regions still have realistic localized trigger fallback on highest slopes
        eff_slope = ctx.slope.copy()
        if float(np.max(eff_slope)) < 12.0:
            # Amplify relative relief if testing landslide on gently rolling terrain
            gy, gx = np.gradient(ctx.elevation, 35.0, 35.0)
            eff_slope = np.degrees(np.arctan(np.sqrt(gx**2 + gy**2) * 3.0)).astype(np.float32)

        if ctx.origin_row is not None and ctx.origin_col is not None:
            r0, r1 = max(0, ctx.origin_row - 1), min(r, ctx.origin_row + 2)
            c0, c1 = max(0, ctx.origin_col - 1), min(c, ctx.origin_col + 2)
            saturation[r0:r1, c0:c1] = 0.98
            eff_slope[r0:r1, c0:c1] = np.maximum(eff_slope[r0:r1, c0:c1], 28.0)
            debris[ctx.origin_row, ctx.origin_col] = 1.4

        return HazardState(
            step=0,
            time_min=0.0,
            intensity=np.zeros((r, c), dtype=np.float32),
            physical=debris,
            blocked_mask=np.zeros((r, c), dtype=bool),
            aux={"saturation": saturation, "failed": failed, "eff_slope": eff_slope},
        )

    def step(self, state: HazardState, ctx: HazardContext, params: dict[str, Any], dt_min: float) -> HazardState:
        p = self.merge_params(params)
        rain = float(p["rainfall_mm_hr"])
        slope_crit = float(p["slope_threshold_deg"])

        sat = state.aux["saturation"].copy()
        failed = state.aux["failed"].copy()
        eff_slope = state.aux["eff_slope"]
        debris = state.physical.copy()

        # Pore water saturation increases with rainfall (vegetation slows infiltration slightly)
        veg_buffer = np.where(ctx.landcover == 2, 0.78, 1.0)
        sat = np.clip(sat + (rain / 550.0) * (dt_min / 5.0) * veg_buffer, 0.0, 1.0)

        # Instability index: high slope + high saturation triggers slope failure
        slope_ratio = eff_slope / max(5.0, slope_crit)
        instability = 0.62 * slope_ratio + 0.55 * sat
        new_failures = (instability >= 1.18) & (~failed) & (eff_slope >= max(8.0, slope_crit * 0.75))

        # Release debris mass on newly failed slope cells
        debris[new_failures] += 1.65
        failed |= new_failures

        # Route debris downhill along steepest neighbor gradient
        elev = ctx.elevation
        rows, cols = elev.shape
        for _ in range(3):
            next_debris = debris.copy()
            active = np.argwhere(debris > 0.12)
            for rr, cc in active:
                cur_h = elev[rr, cc] + debris[rr, cc] * 0.35
                best_drop = 0.0
                best_nb = None
                for dr in (-1, 0, 1):
                    for dc in (-1, 0, 1):
                        if dr == 0 and dc == 0:
                            continue
                        nr, nc = rr + dr, cc + dc
                        if 0 <= nr < rows and 0 <= nc < cols:
                            drop = cur_h - elev[nr, nc]
                            if drop > best_drop:
                                best_drop = drop
                                best_nb = (nr, nc)
                if best_nb is not None and best_drop > 0.4:
                    move = min(debris[rr, cc] * 0.52, debris[rr, cc])
                    next_debris[rr, cc] -= move
                    next_debris[best_nb[0], best_nb[1]] += move * 0.96
            debris = next_debris

        # Combine active debris depth with incipient slope instability warning glow
        instab_glow = np.clip((instability - 0.95) * 0.6, 0.0, 0.35)
        intensity = np.clip(np.maximum(debris / 2.2, instab_glow), 0.0, 1.0).astype(np.float32)
        blocked = debris >= 0.35

        return HazardState(
            step=state.step + 1,
            time_min=state.time_min + dt_min,
            intensity=intensity,
            physical=debris.astype(np.float32),
            blocked_mask=blocked,
            aux={"saturation": sat, "failed": failed, "eff_slope": eff_slope},
        )
