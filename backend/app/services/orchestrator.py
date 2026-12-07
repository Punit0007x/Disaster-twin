from __future__ import annotations

import numpy as np

from app.hazards.base import HazardContext, HazardState
from app.hazards.registry import get_plugin
from app.models.schemas import (
    BBox,
    HazardType,
    PlanIntervention,
    RegionType,
    SimulationResponse,
)
from app.services.region_loader import latlon_to_cell, load_region
from app.services.simulation_engine import SimulationEngine


def run_simulation(
    hazard_type: HazardType,
    hazard_params: dict,
    plan: PlanIntervention,
    steps: int,
    dt_min: float,
    agent_count: int,
    zone_id: str | None = None,
    bbox: BBox | None = None,
    region_type: RegionType | None = None,
) -> SimulationResponse:
    # 1. Load region
    region = load_region(zone_id=zone_id, bbox=bbox, region_type=region_type)

    # 2. Build hazard context
    elev = np.array(region.elevation_grid, dtype=np.float32)
    slope = np.array(region.slope_grid, dtype=np.float32)
    lc = np.array(region.landcover_grid, dtype=np.int32)

    bld_density = np.zeros((region.rows, region.cols), dtype=np.float32)
    bld_fragility = np.zeros((region.rows, region.cols), dtype=np.float32)
    for b in region.buildings:
        bld_density[b.row, b.col] = min(1.0, bld_density[b.row, b.col] + 0.12)
        bld_fragility[b.row, b.col] = max(bld_fragility[b.row, b.col], b.fragility)

    origin_row: int | None = None
    origin_col: int | None = None
    if hazard_params and "origin_lat" in hazard_params and "origin_lon" in hazard_params:
        try:
            origin_row, origin_col = latlon_to_cell(
                float(hazard_params["origin_lat"]),
                float(hazard_params["origin_lon"]),
                region.bbox,
                rows=region.rows,
                cols=region.cols,
            )
        except Exception:
            origin_row, origin_col = None, None

    ctx = HazardContext(
        elevation=elev,
        slope=slope,
        landcover=lc,
        cell_size_m=region.cell_size_m,
        building_density=bld_density,
        building_fragility=bld_fragility,
        origin_row=origin_row,
        origin_col=origin_col,
    )

    # 3. Run hazard steps first (collect all states for simulation)
    plugin = get_plugin(hazard_type)
    merged_params = plugin.merge_params(hazard_params)
    hazard_state: HazardState = plugin.initialize(ctx, merged_params)
    all_hazard_states: list[HazardState] = [hazard_state]

    for _ in range(steps):
        hazard_state = plugin.step(hazard_state, ctx, merged_params, dt_min)
        all_hazard_states.append(hazard_state)

    # 4. Run shared agent engine
    engine = SimulationEngine(
        region=region,
        plan=plan,
        hazard_states=all_hazard_states,
        dt_min=dt_min,
        agent_count=agent_count,
        rng_seed=abs(hash(f"{zone_id or ''}{hazard_type}{plan.name}")) % (2**31),
    )

    all_snapshots = []
    for i, hs in enumerate(all_hazard_states):
        snap = engine.step(hs, i)
        all_snapshots.append(snap)

    scorecard = engine.scorecard(plan.name, all_snapshots)
    spec = plugin.spec()

    return SimulationResponse(
        region_id=region.region_id,
        region_name=region.name,
        data_source=region.data_source,
        hazard_type=hazard_type,
        hazard_name=spec.name,
        unit_label=spec.unit_label,
        bbox=region.bbox,
        rows=region.rows,
        cols=region.cols,
        dt_min=dt_min,
        scorecard=scorecard,
        snapshots=all_snapshots,
    )
