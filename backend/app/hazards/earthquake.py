from __future__ import annotations

from typing import Any

import numpy as np

from app.hazards.base import HazardContext, HazardPlugin, HazardState
from app.models.schemas import HazardParamField, HazardPluginSpec


class EarthquakePlugin(HazardPlugin):
    id = "earthquake"
    name = "Earthquake & Rubble Blockage"
    ndma_category = "NDMA Seismic Zone IV/V Structural Collapse"
    description = (
        "Ground-shaking PGA attenuation with alluvial liquefaction amplification, "
        "causing fragile structures to collapse and block adjacent evacuation roads."
    )
    unit_label = "Peak Ground Accel (g)"
    color_ramp = "red_crimson"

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
                    key="magnitude_mw",
                    label="Magnitude (Mw)",
                    type="float",
                    default=6.8,
                    min=5.0,
                    max=8.2,
                    step=0.1,
                    unit="Mw",
                ),
                HazardParamField(
                    key="focal_depth_km",
                    label="Focal Depth",
                    type="float",
                    default=14.0,
                    min=5.0,
                    max=45.0,
                    step=1.0,
                    unit="km",
                ),
                HazardParamField(
                    key="liquefaction_factor",
                    label="Alluvial Soil Amplification",
                    type="float",
                    default=0.72,
                    min=0.1,
                    max=1.0,
                    step=0.05,
                    unit="0-1",
                ),
            ],
        )

    def initialize(self, ctx: HazardContext, params: dict[str, Any]) -> HazardState:
        rows, cols = ctx.elevation.shape
        # Epicenter positioned at user selection or near urban core
        if ctx.origin_row is not None and ctx.origin_col is not None:
            epi = (ctx.origin_row, ctx.origin_col)
        else:
            epi = (int(rows * 0.45), int(cols * 0.52))
        return HazardState(
            step=0,
            time_min=0.0,
            intensity=np.zeros((rows, cols), dtype=np.float32),
            physical=np.zeros((rows, cols), dtype=np.float32),
            blocked_mask=np.zeros((rows, cols), dtype=bool),
            aux={"epicenter": epi, "rubble_mask": np.zeros((rows, cols), dtype=bool), "peak_pga": np.zeros((rows, cols), dtype=np.float32)},
        )

    def step(self, state: HazardState, ctx: HazardContext, params: dict[str, Any], dt_min: float) -> HazardState:
        p = self.merge_params(params)
        mw = float(p["magnitude_mw"])
        depth_km = float(p["focal_depth_km"])
        liq = float(p["liquefaction_factor"])

        rows, cols = ctx.elevation.shape
        er, ec = state.aux["epicenter"]
        rr, cc = np.meshgrid(np.arange(rows), np.arange(cols), indexing="ij")
        dist_km = np.sqrt((rr - er) ** 2 + (cc - ec) ** 2) * (ctx.cell_size_m / 1000.0)
        r_hypo = np.sqrt(dist_km**2 + depth_km**2)

        # Simplified Boore-Atkinson style PGA (g)
        base_pga = (10 ** (0.45 * (mw - 5.2))) / (r_hypo**1.12 + 3.0)
        # Alluvial amplification near lower-elevation valley/river cells
        low_thresh = float(np.percentile(ctx.elevation, 40))
        soil_amp = np.where(ctx.elevation <= low_thresh, 1.0 + 0.65 * liq, 1.0)
        pga_grid = np.clip(base_pga * soil_amp, 0.0, 1.4).astype(np.float32)

        rubble = state.aux["rubble_mask"].copy()
        peak_pga = np.maximum(state.aux["peak_pga"], pga_grid)

        if state.step == 0:
            # Mainshock strikes at step 1
            active_pga = pga_grid
            collapse_score = active_pga * (0.55 + 0.85 * ctx.building_fragility) * (ctx.building_density > 0)
            rng = np.random.default_rng(777 + int(mw * 10))
            collapsed = collapse_score > (0.32 + 0.15 * rng.random((rows, cols)))
            # Rubble spills onto immediate 4-neighbor street cells
            rubble |= collapsed
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                rubble |= np.roll(collapsed, shift=(dr, dc), axis=(0, 1)) & (active_pga > 0.28)
        elif state.step == 7:
            # Moderate aftershock widens damaged zone slightly
            active_pga = pga_grid * 0.68
            rng = np.random.default_rng(888 + int(mw * 10))
            extra = (active_pga * ctx.building_fragility > 0.30) & (ctx.building_density > 0) & (rng.random((rows, cols)) < 0.25)
            rubble |= extra
        elif state.step > 12:
            # Gradual debris clearance along major corridors late in window
            active_pga = pga_grid * 0.22
        else:
            active_pga = pga_grid * 0.32

        # Intensity reflects persistent structural rubble risk + shaking
        intensity = np.clip(np.maximum(peak_pga / 0.85 * 0.55, rubble.astype(np.float32) * 0.92), 0.0, 1.0)

        return HazardState(
            step=state.step + 1,
            time_min=state.time_min + dt_min,
            intensity=intensity.astype(np.float32),
            physical=np.maximum(active_pga, rubble.astype(np.float32) * 0.4).astype(np.float32),
            blocked_mask=rubble,
            aux={"epicenter": (er, ec), "rubble_mask": rubble, "peak_pga": peak_pga},
        )
