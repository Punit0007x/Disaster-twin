from __future__ import annotations

from typing import Any

import numpy as np

from app.hazards.base import HazardContext, HazardPlugin, HazardState
from app.models.schemas import HazardParamField, HazardPluginSpec


class CyclonePlugin(HazardPlugin):
    id = "cyclone"
    name = "Cyclone & Storm Surge"
    ndma_category = "NDMA Cyclonic Wind & Coastal Storm Surge"
    description = (
        "Moving cyclonic wind-field vortex paired with coastal storm surge inundation "
        "pushing inland over low-elevation terrain and felling corridor trees/poles."
    )
    unit_label = "Surge/Wind Risk Index"
    color_ramp = "purple_cyan"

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
                    key="max_wind_kmh",
                    label="Peak Sustained Wind",
                    type="float",
                    default=175.0,
                    min=70.0,
                    max=250.0,
                    step=5.0,
                    unit="km/h",
                ),
                HazardParamField(
                    key="surge_height_m",
                    label="Coastal Storm Surge",
                    type="float",
                    default=3.2,
                    min=0.5,
                    max=6.5,
                    step=0.2,
                    unit="m",
                ),
                HazardParamField(
                    key="storm_speed_kmh",
                    label="Forward Track Speed",
                    type="float",
                    default=18.0,
                    min=8.0,
                    max=35.0,
                    step=2.0,
                    unit="km/h",
                ),
            ],
        )

    def initialize(self, ctx: HazardContext, params: dict[str, Any]) -> HazardState:
        r, c = ctx.elevation.shape
        # Coastline/water edge cells act as storm surge ingress boundary
        coastal_seed = (ctx.landcover == 1) | (ctx.elevation <= float(np.percentile(ctx.elevation, 15)))
        surge = np.zeros((r, c), dtype=np.float32)
        wind_debris = np.zeros((r, c), dtype=bool)
        return HazardState(
            step=0,
            time_min=0.0,
            intensity=np.zeros((r, c), dtype=np.float32),
            physical=surge,
            blocked_mask=wind_debris,
            aux={
                "coastal_seed": coastal_seed,
                "surge_depth": surge,
                "wind_debris": wind_debris,
            },
        )

    def step(self, state: HazardState, ctx: HazardContext, params: dict[str, Any], dt_min: float) -> HazardState:
        p = self.merge_params(params)
        max_wind = float(p["max_wind_kmh"])
        surge_max = float(p["surge_height_m"])
        track_speed = float(p["storm_speed_kmh"])

        rows, cols = ctx.elevation.shape
        # Eye sweeps from SE corner across the bbox
        progress = min(1.3, ((state.time_min + dt_min) / 140.0) * (track_speed / 18.0))
        eye_r = rows * (0.95 - 0.85 * progress)
        eye_c = cols * (0.95 - 0.85 * progress)

        rr, cc = np.meshgrid(np.arange(rows), np.arange(cols), indexing="ij")
        dist_cells = np.sqrt((rr - eye_r) ** 2 + (cc - eye_c) ** 2)
        rmw = max(5.0, rows * 0.22)  # radius of maximum winds in grid cells

        # Rankine-like radial wind profile
        wind_kmh = np.where(
            dist_cells <= rmw,
            max_wind * (dist_cells / rmw) * 0.9 + max_wind * 0.1,
            max_wind * (rmw / np.maximum(dist_cells, 1.0)) ** 0.72,
        )
        # Storm strengthens as eye approaches center
        approach_amp = float(np.exp(-((progress - 0.55) ** 2) / 0.22))
        eff_wind = wind_kmh * (0.55 + 0.45 * approach_amp)

        # Coastal storm surge flooding pushed onto low-elevation land
        surge = state.aux["surge_depth"].copy()
        coastal_seed: np.ndarray = state.aux["coastal_seed"]
        surge_level = surge_max * (0.25 + 0.75 * approach_amp)
        surge[coastal_seed] = np.maximum(surge[coastal_seed], surge_level)

        # Spread surge inland onto cells whose elevation is below base + surge_level
        base_elev = float(np.percentile(ctx.elevation, 12))
        water_head = base_elev + surge
        for _ in range(3):
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nb_head = np.roll(water_head, shift=(dr, dc), axis=(0, 1))
                can_flood = (nb_head > ctx.elevation + surge + 0.15)
                inflow = np.clip((nb_head - (ctx.elevation + surge)) * 0.28, 0.0, 0.65)
                surge = np.where(can_flood, surge + inflow, surge)
                water_head = np.where(surge > 0, ctx.elevation + surge, base_elev)

        # Windfall / downed powerlines block roads stochastically above severe gale threshold
        rng = np.random.default_rng(1000 + state.step)
        wind_debris = state.aux["wind_debris"].copy()
        severe_mask = eff_wind >= 135.0
        if np.any(severe_mask):
            knockdown = (rng.random((rows, cols)) < 0.045) & severe_mask
            wind_debris |= knockdown

        wind_norm = np.clip(eff_wind / 210.0, 0.0, 1.0)
        surge_norm = np.clip(surge / 3.0, 0.0, 1.0)
        intensity = np.maximum(wind_norm * 0.78, surge_norm).astype(np.float32)
        physical = np.maximum(surge, eff_wind / 50.0).astype(np.float32)
        blocked = (surge >= 0.42) | wind_debris

        return HazardState(
            step=state.step + 1,
            time_min=state.time_min + dt_min,
            intensity=intensity,
            physical=physical,
            blocked_mask=blocked,
            aux={
                "coastal_seed": coastal_seed,
                "surge_depth": surge,
                "wind_debris": wind_debris,
            },
        )
