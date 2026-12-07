from __future__ import annotations

from typing import Any

import numpy as np

from app.hazards.base import HazardContext, HazardPlugin, HazardState
from app.models.schemas import HazardParamField, HazardPluginSpec


class FloodPlugin(HazardPlugin):
    id = "flood"
    name = "Flood & Flash Surge"
    ndma_category = "NDMA Flood / Urban Inundation / GLOF"
    description = (
        "Shallow-water cellular inundation over DEM terrain driven by rainfall, "
        "river surge, and optional embankment breach."
    )
    unit_label = "Water Depth (m)"
    color_ramp = "blue"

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
                    label="Rainfall Intensity",
                    type="float",
                    default=85.0,
                    min=10.0,
                    max=200.0,
                    step=5.0,
                    unit="mm/hr",
                ),
                HazardParamField(
                    key="river_surge_m",
                    label="River / Drain Surge",
                    type="float",
                    default=2.2,
                    min=0.2,
                    max=6.0,
                    step=0.2,
                    unit="m",
                ),
                HazardParamField(
                    key="embankment_breach",
                    label="Embankment / Levee Breach",
                    type="bool",
                    default=True,
                ),
            ],
        )

    def initialize(self, ctx: HazardContext, params: dict[str, Any]) -> HazardState:
        r, c = ctx.elevation.shape
        water = np.zeros((r, c), dtype=np.float32)

        # Source cells: mapped water bodies or lowest 12% elevation basin
        water_mask = ctx.landcover == 1
        if np.sum(water_mask) < 6:
            thresh = np.percentile(ctx.elevation, 12)
            water_mask = ctx.elevation <= thresh

        water[water_mask] = 0.25

        # Pick breach centroid from custom origin or near river/lowest point
        if ctx.origin_row is not None and ctx.origin_col is not None:
            breach_pt = (ctx.origin_row, ctx.origin_col)
            water[breach_pt[0], breach_pt[1]] = max(water[breach_pt[0], breach_pt[1]], 0.8)
        else:
            ys, xs = np.where(water_mask)
            if len(ys) > 0:
                idx = len(ys) // 2
                breach_pt = (int(ys[idx]), int(xs[idx]))
            else:
                breach_pt = (r // 2, c // 2)

        return HazardState(
            step=0,
            time_min=0.0,
            intensity=np.clip(water / 2.2, 0.0, 1.0),
            physical=water,
            blocked_mask=water >= 0.45,
            aux={"water_mask": water_mask, "breach_pt": breach_pt},
        )

    def step(self, state: HazardState, ctx: HazardContext, params: dict[str, Any], dt_min: float) -> HazardState:
        p = self.merge_params(params)
        rain_mm_hr = float(p["rainfall_mm_hr"])
        river_surge_m = float(p["river_surge_m"])
        breach = bool(p["embankment_breach"])

        depth = state.physical.copy()
        water_mask: np.ndarray = state.aux["water_mask"]
        br, bc = state.aux["breach_pt"]

        # Direct rainfall runoff (amplified slightly on impervious urban cells)
        runoff_coeff = np.where(ctx.landcover == 0, 1.35, np.where(ctx.landcover == 2, 0.65, 1.0))
        rain_add = (rain_mm_hr / 1000.0) * (dt_min / 60.0) * 3.8 * runoff_coeff
        depth += rain_add.astype(np.float32)

        # River / basin level rise
        target_river = river_surge_m * min(1.0, (state.step + 2) / 14.0)
        depth[water_mask] = np.maximum(depth[water_mask], target_river)

        # Embankment breach point injects concentrated discharge early
        if breach and state.step < 20:
            r0, r1 = max(0, br - 2), min(depth.shape[0], br + 3)
            c0, c1 = max(0, bc - 2), min(depth.shape[1], bc + 3)
            depth[r0:r1, c0:c1] += 0.24 * (dt_min / 5.0)

        # Iterative shallow-water flux over DEM elevation
        elev = ctx.elevation
        for _ in range(4):
            head = elev + depth
            flux = np.zeros_like(depth)
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                shifted_head = np.roll(head, shift=(-dr, -dc), axis=(0, 1))
                # Zero out wrap-around borders
                diff = head - shifted_head
                if dr == -1:
                    diff[0, :] = 0.0
                elif dr == 1:
                    diff[-1, :] = 0.0
                if dc == -1:
                    diff[:, 0] = 0.0
                elif dc == 1:
                    diff[:, -1] = 0.0

                outflow = np.clip(diff * 0.22, 0.0, depth * 0.22)
                inflow = np.roll(outflow, shift=(dr, dc), axis=(0, 1))
                if dr == -1:
                    inflow[-1, :] = 0.0
                elif dr == 1:
                    inflow[0, :] = 0.0
                if dc == -1:
                    inflow[:, -1] = 0.0
                elif dc == 1:
                    inflow[:, 0] = 0.0
                flux += inflow - outflow

            depth = np.maximum(0.0, depth + flux)
            # Slow infiltration/drainage on high slopes
            depth *= np.where(ctx.slope > 14.0, 0.96, 0.992)

        intensity = np.clip(depth / 2.0, 0.0, 1.0).astype(np.float32)
        blocked = depth >= 0.45
        return HazardState(
            step=state.step + 1,
            time_min=state.time_min + dt_min,
            intensity=intensity,
            physical=depth.astype(np.float32),
            blocked_mask=blocked,
            aux=state.aux,
        )
