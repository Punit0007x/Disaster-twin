from __future__ import annotations

import heapq
import math
import random
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from app.hazards.base import HazardState
from app.models.schemas import (
    AgentSnapshot,
    BottleneckRoad,
    BuildingFeature,
    CascadingEvent,
    CriticalFacility,
    NDRFMission,
    PlanIntervention,
    RegionData,
    RoadEdge,
    RoadNode,
    ScorecardMetrics,
    ShelterPlacement,
    ShelterSite,
    ShelterStatus,
    TimestepSnapshot,
)
from app.services.region_loader import cell_to_latlon


# ---------------------------------------------------------------------------
# Graph helpers
# ---------------------------------------------------------------------------

def _build_adjacency(
    edges: list[RoadEdge],
    blocked_edge_ids: set[str],
) -> dict[str, list[tuple[str, str, float]]]:
    """node_id -> list of (neighbor_id, edge_id, cost_seconds)."""
    adj: dict[str, list[tuple[str, str, float]]] = {}
    for e in edges:
        if e.id in blocked_edge_ids:
            continue
        cost = (e.length_m / 1000.0) / max(1.0, e.speed_kmh) * 3600.0  # seconds
        adj.setdefault(e.source, []).append((e.target, e.id, cost))
        adj.setdefault(e.target, []).append((e.source, e.id, cost))
    return adj


def _dijkstra(
    start: str,
    targets: set[str],
    adj: dict[str, list[tuple[str, str, float]]],
) -> tuple[float, list[str]]:
    """Return (best_cost_sec, path_nodes) to nearest target, or (inf, [])."""
    dist: dict[str, float] = {start: 0.0}
    prev: dict[str, str | None] = {start: None}
    heap: list[tuple[float, str]] = [(0.0, start)]
    while heap:
        d, u = heapq.heappop(heap)
        if u in targets:
            path: list[str] = []
            cur: str | None = u
            while cur is not None:
                path.append(cur)
                cur = prev.get(cur)
            return d, list(reversed(path))
        if d > dist.get(u, math.inf):
            continue
        for v, _eid, cost in adj.get(u, []):
            nd = d + cost
            if nd < dist.get(v, math.inf):
                dist[v] = nd
                prev[v] = u
                heapq.heappush(heap, (nd, v))
    return math.inf, []


def _nearest_node(lat: float, lon: float, nodes: list[RoadNode]) -> RoadNode:
    return min(nodes, key=lambda n: (n.lat - lat) ** 2 + (n.lon - lon) ** 2)


# ---------------------------------------------------------------------------
# Agent dataclass
# ---------------------------------------------------------------------------

@dataclass
class Agent:
    id: str
    kind: str  # resident | vehicle | rescue
    lat: float
    lon: float
    node_id: str
    status: str  # waiting | evacuating | safe | trapped | rescued | responding
    shelter_id: str | None = None
    path_nodes: list[str] = field(default_factory=list)
    path_idx: int = 0
    evac_time_min: float | None = None
    edge_traffic: dict[str, int] = field(default_factory=dict)
    vehicle_load: int = 0  # for rescue vehicles


# ---------------------------------------------------------------------------
# Shared Simulation Engine
# ---------------------------------------------------------------------------

class SimulationEngine:
    def __init__(
        self,
        region: RegionData,
        plan: PlanIntervention,
        hazard_states: list[HazardState],
        dt_min: float,
        agent_count: int,
        rng_seed: int = 42,
    ):
        self.region = region
        self.plan = plan
        self.hazard_states = hazard_states
        self.dt_min = dt_min
        self.rng = random.Random(rng_seed)
        np_rng = np.random.default_rng(rng_seed)

        self.nodes_by_id: dict[str, RoadNode] = {n.id: n for n in region.nodes}
        self.edges: list[RoadEdge] = region.edges
        self.edges_by_id: dict[str, RoadEdge] = {e.id: e for e in region.edges}

        # Determine effective shelters (plan overrides + candidate defaults)
        self.shelters: list[ShelterSite] = self._resolve_shelters()

        # Closed road edges from plan
        self.plan_closed: set[str] = set(plan.closed_edge_ids)

        # Build buildings density/fragility grids for agents
        bld_density = np.zeros((region.rows, region.cols), dtype=np.float32)
        bld_fragility = np.zeros((region.rows, region.cols), dtype=np.float32)
        for b in region.buildings:
            bld_density[b.row, b.col] = min(1.0, bld_density[b.row, b.col] + 0.12)
            bld_fragility[b.row, b.col] = max(bld_fragility[b.row, b.col], b.fragility)
        self.bld_density = bld_density
        self.bld_fragility = bld_fragility

        # Population density grid for weighted agent spawning
        if hasattr(region, 'population_grid') and region.population_grid:
            self.pop_density = np.array(region.population_grid, dtype=np.float32)
        else:
            # Fallback: uniform
            self.pop_density = np.ones((region.rows, region.cols), dtype=np.float32)

        # Spawn agents
        lead_minutes = max(0.0, float(plan.warning_lead_min))
        self.agents: list[Agent] = self._spawn_agents(agent_count, np_rng, lead_minutes)

        # Edge traffic counters (how many agents queued on each edge)
        self.edge_traffic: dict[str, int] = {e.id: 0 for e in self.edges}

        # Rescue units
        self.rescue_units: list[Agent] = self._spawn_rescue_units()

        # Critical lifelines & cascading simulation state
        self.critical_facilities: list[CriticalFacility] = [
            f.model_copy() for f in getattr(region, "critical_facilities", [])
        ]
        self.cascading_events: list[CascadingEvent] = []
        self.rescue_missions: list[NDRFMission] = []
        self._substation_failure_step: int | None = None
        self._water_plant_failure_step: int | None = None
        self._telecom_failure_step: int | None = None

    # ------------------------------------------------------------------
    # Setup helpers
    # ------------------------------------------------------------------

    def _resolve_shelters(self) -> list[ShelterSite]:
        result: list[ShelterSite] = []
        nodes = list(self.nodes_by_id.values())

        if self.plan.shelters:
            for ps in self.plan.shelters:
                nn = _nearest_node(ps.lat, ps.lon, nodes)
                result.append(
                    ShelterSite(
                        id=ps.id,
                        name=ps.name,
                        lat=ps.lat,
                        lon=ps.lon,
                        node_id=nn.id,
                        capacity=ps.capacity,
                        kind="plan_shelter",
                    )
                )

        # Supplement with candidate defaults if fewer than 2 plan shelters
        if len(result) < 2:
            for cs in self.region.candidate_shelters:
                if len(result) >= 5:
                    break
                if cs.node_id and cs.node_id in self.nodes_by_id:
                    result.append(cs)
                else:
                    nn = _nearest_node(cs.lat, cs.lon, list(self.nodes_by_id.values()))
                    cs.node_id = nn.id
                    result.append(cs)
        return result

    def _spawn_agents(self, count: int, rng: np.random.Generator, lead_min: float) -> list[Agent]:
        agents: list[Agent] = []
        nodes = list(self.nodes_by_id.values())
        blds = self.region.buildings

        # Prepare population-weighted sampling grid
        pop = self.pop_density.copy()
        # Zero out water cells
        if hasattr(self.region, 'landcover_grid') and self.region.landcover_grid:
            lc = np.array(self.region.landcover_grid, dtype=np.int32)
            pop[lc == 1] = 0.0
        # Normalize to probability distribution
        pop_sum = float(np.sum(pop))
        if pop_sum > 0:
            pop_prob = pop / pop_sum
            pop_flat = pop_prob.flatten()
            # Create cumulative distribution for sampling
            pop_cdf = np.cumsum(pop_flat)
        else:
            pop_cdf = None

        # Distribute agents around buildings (realistic population placement), weighted by population density
        for i in range(count):
            if pop_cdf is not None and self.rng.random() < 0.85:
                # Sample from population density grid
                r_val = self.rng.random()
                idx = int(np.searchsorted(pop_cdf, r_val))
                idx = min(idx, len(pop_flat) - 1)
                r = idx // self.region.cols
                c = idx % self.region.cols
                # Add jitter within cell
                cell_lat, cell_lon = cell_to_latlon(r, c, self.region.bbox)
                lat = cell_lat + self.rng.gauss(0, 0.0004)
                lon = cell_lon + self.rng.gauss(0, 0.0004)
                lat = float(np.clip(lat, self.region.bbox.min_lat, self.region.bbox.max_lat))
                lon = float(np.clip(lon, self.region.bbox.min_lon, self.region.bbox.max_lon))
            elif blds and self.rng.random() < 0.72:
                b: BuildingFeature = blds[i % len(blds)]
                lat = b.lat + self.rng.gauss(0, 0.0005)
                lon = b.lon + self.rng.gauss(0, 0.0005)
                lat = float(np.clip(lat, self.region.bbox.min_lat, self.region.bbox.max_lat))
                lon = float(np.clip(lon, self.region.bbox.min_lon, self.region.bbox.max_lon))
            else:
                nd = nodes[self.rng.randint(0, len(nodes) - 1)]
                lat = nd.lat + self.rng.gauss(0, 0.0004)
                lon = nd.lon + self.rng.gauss(0, 0.0004)

            nn = _nearest_node(lat, lon, nodes)

            # 60% vehicles, 40% on foot (slower)
            kind = "vehicle" if self.rng.random() < 0.60 else "resident"
            # With positive warning lead, some are already evacuating
            status = "waiting"
            if lead_min > 0 and self.rng.random() < min(0.85, lead_min / 25.0):
                status = "evacuating"

            agents.append(
                Agent(
                    id=f"ag_{i}",
                    kind=kind,
                    lat=lat,
                    lon=lon,
                    node_id=nn.id,
                    status=status,
                )
            )
        return agents

    def _spawn_rescue_units(self) -> list[Agent]:
        nodes = list(self.nodes_by_id.values())
        units: list[Agent] = []
        for i, ru in enumerate(self.plan.rescue_units):
            nn = _nearest_node(ru.lat, ru.lon, nodes)
            units.append(
                Agent(
                    id=f"rescue_{i}",
                    kind="rescue",
                    lat=ru.lat,
                    lon=ru.lon,
                    node_id=nn.id,
                    status="responding",
                    vehicle_load=0,
                )
            )
        return units

    # ------------------------------------------------------------------
    # Core step
    # ------------------------------------------------------------------

    def step(self, hazard_state: HazardState, step_idx: int) -> TimestepSnapshot:
        time_min = hazard_state.time_min
        intensity = hazard_state.intensity
        blocked_mask = hazard_state.blocked_mask
        physical = hazard_state.physical

        # Determine blocked road edges from hazard grid
        hazard_blocked_edges: set[str] = set()
        for e in self.edges:
            for (r, c) in e.cells[:6]:  # sample first 6 cells for speed
                r = int(np.clip(r, 0, self.region.rows - 1))
                c = int(np.clip(c, 0, self.region.cols - 1))
                if blocked_mask[r, c]:
                    hazard_blocked_edges.add(e.id)
                    break

        all_blocked = hazard_blocked_edges | self.plan_closed

        # Rebuild graph (costly only on first step + when new edges close)
        adj = _build_adjacency(self.edges, all_blocked)
        shelter_node_ids: set[str] = {s.node_id for s in self.shelters if s.node_id}

        # Shelter occupancy tracking
        shelter_occ: dict[str, int] = {s.id: 0 for s in self.shelters}

        # Move agents
        for ag in self.agents:
            if ag.status == "safe":
                # Find which shelter
                for s in self.shelters:
                    if s.node_id == ag.node_id:
                        shelter_occ[s.id] = shelter_occ.get(s.id, 0) + 1
                        break
                continue

            if ag.status == "trapped":
                continue

            # Check if current cell is now hazard-blocked or no path
            nd = self.nodes_by_id.get(ag.node_id)
            if nd is None:
                ag.status = "trapped"
                continue

            # Check if agent cell is hazard-covered
            cell_r = int(np.clip(nd.row, 0, self.region.rows - 1))
            cell_c = int(np.clip(nd.col, 0, self.region.cols - 1))
            cell_intensity = float(intensity[cell_r, cell_c])

            if ag.status == "waiting":
                # Trigger evacuation when hazard is felt nearby or at step > 3
                trigger_thresh = 0.18
                nearby = float(np.max(intensity[
                    max(0, cell_r - 2): min(self.region.rows, cell_r + 3),
                    max(0, cell_c - 2): min(self.region.cols, cell_c + 3),
                ]))
                if nearby >= trigger_thresh or step_idx >= 3:
                    ag.status = "evacuating"

            if ag.status == "evacuating":
                if cell_intensity >= 0.68 or blocked_mask[cell_r, cell_c]:
                    ag.status = "trapped"
                    continue

                # Replan path if needed
                if not ag.path_nodes or ag.path_idx >= len(ag.path_nodes) - 1:
                    cost, path = _dijkstra(ag.node_id, shelter_node_ids, adj)
                    if cost == math.inf or not path:
                        ag.status = "trapped"
                        continue
                    ag.path_nodes = path
                    ag.path_idx = 0

                # Advance along path
                nxt_idx = ag.path_idx + 1
                if nxt_idx < len(ag.path_nodes):
                    nxt_nid = ag.path_nodes[nxt_idx]
                    # Count edge traffic for bottleneck analysis
                    edge_key = f"{ag.node_id}->{nxt_nid}"
                    self.edge_traffic[edge_key] = self.edge_traffic.get(edge_key, 0) + 1

                    # Speed penalty for traffic congestion and on-foot agents
                    speed_factor = 0.55 if ag.kind == "resident" else 1.0
                    if self.edge_traffic.get(edge_key, 0) > 12:
                        speed_factor *= 0.65  # congestion

                    # Can we reach next node this timestep?
                    nxt_node = self.nodes_by_id.get(nxt_nid)
                    if nxt_node:
                        step_dist_m = speed_factor * (self.dt_min / 60.0) * 25000.0
                        edge_dist = 0.0
                        for e in self.edges:
                            if (e.source == ag.node_id and e.target == nxt_nid) or \
                               (e.target == ag.node_id and e.source == nxt_nid):
                                edge_dist = e.length_m
                                break
                        if step_dist_m >= max(1.0, edge_dist * 0.75):
                            ag.node_id = nxt_nid
                            ag.lat = nxt_node.lat
                            ag.lon = nxt_node.lon
                            ag.path_idx = nxt_idx

                # Check arrival at shelter
                if ag.node_id in shelter_node_ids:
                    matching = next((s for s in self.shelters if s.node_id == ag.node_id), None)
                    if matching:
                        occ = shelter_occ.get(matching.id, 0)
                        if occ < matching.capacity:
                            ag.status = "safe"
                            ag.evac_time_min = time_min
                            shelter_occ[matching.id] = occ + 1
                        # Else keep evacuating — shelter full, seek another

        # Rescue units pick up trapped agents
        for ru in self.rescue_units:
            if ru.status != "responding":
                continue
            rund = self.nodes_by_id.get(ru.node_id)
            if rund is None:
                continue
            # Find nearest trapped agent
            trapped = [ag for ag in self.agents if ag.status == "trapped"]
            if not trapped:
                break
            nearest = min(trapped, key=lambda a: (a.lat - rund.lat) ** 2 + (a.lon - rund.lon) ** 2)
            # Move toward trapped
            cost, path = _dijkstra(ru.node_id, {nearest.node_id}, adj)
            if cost < math.inf and len(path) > 1:
                next_nid = path[1]
                next_nd = self.nodes_by_id.get(next_nid)
                if next_nd:
                    ru.node_id = next_nid
                    ru.lat = next_nd.lat
                    ru.lon = next_nd.lon
            # Rescue on arrival
            if ru.node_id == nearest.node_id and ru.vehicle_load < 10:
                nearest.status = "rescued"
                nearest.evac_time_min = time_min
                ru.vehicle_load += 1

        # Build shelter status
        shelter_status_list: list[ShelterStatus] = []
        for s in self.shelters:
            occ = shelter_occ.get(s.id, 0)
            cap = max(1, s.capacity)
            shelter_status_list.append(
                ShelterStatus(
                    id=s.id,
                    name=s.name,
                    lat=s.lat,
                    lon=s.lon,
                    capacity=cap,
                    occupied=occ,
                    overload_pct=round(max(0.0, (occ / cap - 1.0) * 100.0), 1),
                )
            )

        # Agent counts
        counts = {
            "waiting": sum(1 for a in self.agents if a.status == "waiting"),
            "evacuating": sum(1 for a in self.agents if a.status == "evacuating"),
            "safe": sum(1 for a in self.agents if a.status == "safe"),
            "trapped": sum(1 for a in self.agents if a.status == "trapped"),
            "rescued": sum(1 for a in self.agents if a.status == "rescued"),
        }

        # ------------------------------------------------------------------
        # Critical Facilities & Cascading Failures
        # ------------------------------------------------------------------
        for fac in self.critical_facilities:
            # Map lat/lon to grid cell
            lat_f = (fac.lat - self.region.bbox.min_lat) / max(1e-6, self.region.bbox.max_lat - self.region.bbox.min_lat)
            fr = int(np.clip((1.0 - lat_f) * self.region.rows, 0, self.region.rows - 1))
            lon_f = (fac.lon - self.region.bbox.min_lon) / max(1e-6, self.region.bbox.max_lon - self.region.bbox.min_lon)
            fc = int(np.clip(lon_f * self.region.cols, 0, self.region.cols - 1))

            c_phys = float(physical[fr, fc])
            c_int = float(intensity[fr, fc])

            if fac.facility_type == "substation":
                if (c_phys >= fac.flood_threshold_m or c_int >= 0.55) and fac.status != "offline":
                    fac.status = "offline"
                    fac.failure_step = step_idx
                    fac.failure_reason = f"Grid trip: Inundation/hazard level {c_phys:.2f} exceeded barrier ({fac.flood_threshold_m:.2f}m)"
                    self._substation_failure_step = step_idx
                    self.cascading_events.append(
                        CascadingEvent(
                            step=step_idx,
                            time_min=round(time_min, 1),
                            facility_id=fac.id,
                            facility_name=fac.name,
                            facility_type=fac.facility_type,
                            event_type="power_substation_failure",
                            description=f"CRITICAL: {fac.name} tripped! Grid feeder offline. Regional power outage triggered.",
                            severity="critical",
                        )
                    )

            elif fac.facility_type == "telecom":
                if self._substation_failure_step is not None and (step_idx - self._substation_failure_step >= 3):
                    if fac.status != "offline":
                        fac.status = "offline"
                        fac.failure_step = step_idx
                        fac.failure_reason = "Backup UPS battery exhausted (no grid feed)"
                        self.cascading_events.append(
                            CascadingEvent(
                                step=step_idx,
                                time_min=round(time_min, 1),
                                facility_id=fac.id,
                                facility_name=fac.name,
                                facility_type=fac.facility_type,
                                event_type="telecom_blackout",
                                description=f"CELLULAR OUTAGE: {fac.name} battery drained. Mobile coverage lost in sector.",
                                severity="critical",
                            )
                        )
                elif self._substation_failure_step is not None and fac.status == "operational":
                    fac.status = "warning"
                    fac.failure_reason = "Running on 4-hour emergency battery backup"
                    self.cascading_events.append(
                        CascadingEvent(
                            step=step_idx,
                            time_min=round(time_min, 1),
                            facility_id=fac.id,
                            facility_name=fac.name,
                            facility_type=fac.facility_type,
                            event_type="telecom_battery_warning",
                            description=f"{fac.name} primary power lost. Running on emergency battery.",
                            severity="warning",
                        )
                    )
                elif (c_phys >= fac.flood_threshold_m or c_int >= 0.65) and fac.status != "offline":
                    fac.status = "offline"
                    fac.failure_step = step_idx
                    fac.failure_reason = f"Base transceiver equipment submerged ({c_phys:.2f}m)"

            elif fac.facility_type == "water_plant":
                if ((self._substation_failure_step is not None and step_idx - self._substation_failure_step >= 2) or c_phys >= fac.flood_threshold_m) and fac.status != "offline":
                    fac.status = "offline"
                    fac.failure_step = step_idx
                    fac.failure_reason = "Raw water pump motors inundated and power cut"
                    self.cascading_events.append(
                        CascadingEvent(
                            step=step_idx,
                            time_min=round(time_min, 1),
                            facility_id=fac.id,
                            facility_name=fac.name,
                            facility_type=fac.facility_type,
                            event_type="water_supply_failure",
                            description=f"WATER ALERT: {fac.name} pumps shut down. Municipal water supply halted.",
                            severity="warning",
                        )
                    )

            elif fac.facility_type == "hospital":
                if self._substation_failure_step is not None and fac.status == "operational":
                    fac.status = "warning"
                    fac.failure_reason = "Main power offline; running on ICU backup diesel generator"
                    self.cascading_events.append(
                        CascadingEvent(
                            step=step_idx,
                            time_min=round(time_min, 1),
                            facility_id=fac.id,
                            facility_name=fac.name,
                            facility_type=fac.facility_type,
                            event_type="hospital_generator_mode",
                            description=f"HOSPITAL ADVISORY: {fac.name} switched to emergency diesel power (est. 6h reserve).",
                            severity="warning",
                        )
                    )
                elif (c_phys >= 1.2 or c_int >= 0.82) and fac.status != "offline":
                    fac.status = "offline"
                    fac.failure_step = step_idx
                    fac.failure_reason = f"Severe flooding ({c_phys:.2f}m) in ground floor triage ward"
                    self.cascading_events.append(
                        CascadingEvent(
                            step=step_idx,
                            time_min=round(time_min, 1),
                            facility_id=fac.id,
                            facility_name=fac.name,
                            facility_type=fac.facility_type,
                            event_type="hospital_evacuation",
                            description=f"CRITICAL HOSPITAL EVAC: {fac.name} inundated. Patients evacuated to upper floors.",
                            severity="critical",
                        )
                    )

        # ------------------------------------------------------------------
        # Autonomous NDRF Rescue Fleet Dispatch
        # ------------------------------------------------------------------
        trapped_list = [a for a in self.agents if a.status == "trapped"]
        if trapped_list and len(self.rescue_missions) < 2:
            t_lat = float(np.mean([a.lat for a in trapped_list]))
            t_lon = float(np.mean([a.lon for a in trapped_list]))
            depot_lat = self.region.bbox.min_lat + 0.004
            depot_lon = self.region.bbox.min_lon + 0.004

            m_id = f"ndrf_m_{len(self.rescue_missions) + 1}"
            asset = "boat" if len(self.rescue_missions) == 0 else "drone"
            unit_name = "NDRF 01st Bn Inflatable Rescue Boat (IRB)" if asset == "boat" else "NDRF Medical Evac Drone Flight"

            self.rescue_missions.append(
                NDRFMission(
                    id=m_id,
                    unit_name=unit_name,
                    asset_type=asset,
                    depot_name="District Disaster Management HQ",
                    status="dispatched",
                    target_lat=round(t_lat, 6),
                    target_lon=round(t_lon, 6),
                    current_lat=round(depot_lat, 6),
                    current_lon=round(depot_lon, 6),
                    evacuees_carried=0,
                    capacity=12 if asset == "boat" else 4,
                    trajectory=[(round(depot_lat, 6), round(depot_lon, 6))],
                )
            )

        # Advance active rescue missions
        for m in self.rescue_missions:
            d_lat = m.target_lat - m.current_lat
            d_lon = m.target_lon - m.current_lon
            dist = math.hypot(d_lat, d_lon)
            if dist < 0.0008:
                m.status = "rescuing"
                # Rescue trapped near target
                for a in trapped_list[:m.capacity]:
                    if a.status == "trapped":
                        a.status = "rescued"
                        a.evac_time_min = time_min
                        m.evacuees_carried += 1
            else:
                m.status = "en_route"
                speed_deg = 0.0018  # movement per timestep
                move_ratio = min(1.0, speed_deg / max(1e-6, dist))
                m.current_lat = round(m.current_lat + d_lat * move_ratio, 6)
                m.current_lon = round(m.current_lon + d_lon * move_ratio, 6)
                m.trajectory.append((m.current_lat, m.current_lon))

        # Dynamic 3D water surface level
        min_elev = float(np.min(self.region.elevation_grid))
        water_surface = round(min_elev + float(np.max(physical)) * 0.85 + 0.3, 2) if np.max(physical) > 0.05 else None

        # Build agent snapshots (cap to 400 for payload size)
        all_agents = self.agents + self.rescue_units
        sample = all_agents if len(all_agents) <= 400 else self.rng.sample(all_agents, 400)
        snapshots_list = [
            AgentSnapshot(
                id=a.id,
                kind=a.kind,  # type: ignore[arg-type]
                lat=round(a.lat, 6),
                lon=round(a.lon, 6),
                status=a.status,  # type: ignore[arg-type]
            )
            for a in sample
        ]

        # Hazard grid stats
        phys_max = float(np.max(physical))
        phys_mean = float(np.mean(physical))
        affected_pct = round(float(np.mean(intensity >= 0.25)) * 100.0, 2)

        # Find top bottleneck edges (high traffic + on blocked boundary)
        # We approximate from edge_traffic dict
        blocked_edge_list = sorted(all_blocked)[:6]

        return TimestepSnapshot(
            step=step_idx,
            time_min=round(time_min, 1),
            hazard_grid=np.round(intensity, 3).tolist(),
            physical_max=round(phys_max, 3),
            physical_mean=round(phys_mean, 3),
            affected_area_pct=affected_pct,
            blocked_edges=blocked_edge_list,
            agents=snapshots_list,
            counts=counts,
            shelter_status=shelter_status_list,
            critical_facilities=[f.model_copy() for f in self.critical_facilities],
            cascading_events=list(self.cascading_events),
            rescue_missions=[m.model_copy() for m in self.rescue_missions],
            water_surface_height_m=water_surface,
        )

    # ------------------------------------------------------------------
    # Scorecard
    # ------------------------------------------------------------------

    def scorecard(self, plan_name: str, snapshots: list[TimestepSnapshot]) -> ScorecardMetrics:
        total = len(self.agents)
        safe = sum(1 for a in self.agents if a.status in ("safe", "rescued"))
        rescued = sum(1 for a in self.agents if a.status == "rescued")
        trapped = sum(1 for a in self.agents if a.status == "trapped")
        still_evac = sum(1 for a in self.agents if a.status == "evacuating")

        evac_times = [a.evac_time_min for a in self.agents if a.evac_time_min is not None]
        median_t = float(np.median(evac_times)) if evac_times else None
        p90_t = float(np.percentile(evac_times, 90)) if evac_times else None

        # Peak shelter overload
        peak_overload = 0.0
        for snap in snapshots:
            for ss in snap.shelter_status:
                if ss.overload_pct > peak_overload:
                    peak_overload = ss.overload_pct

        # Peak hazard area
        peak_hazard_area = max((s.affected_area_pct for s in snapshots), default=0.0)

        # Roads blocked pct
        all_blocked_union: set[str] = set()
        for snap in snapshots:
            all_blocked_union.update(snap.blocked_edges)
        roads_blocked_pct = round(len(all_blocked_union) / max(1, len(self.edges)) * 100.0, 2)

        # Resilience score (higher = better outcome)
        evac_rate = safe / max(1, total)
        resilience = round(
            evac_rate * 0.50
            + (1.0 - min(1.0, peak_hazard_area / 100.0)) * 0.20
            + (1.0 - min(1.0, roads_blocked_pct / 100.0)) * 0.15
            + (1.0 - min(1.0, peak_overload / 100.0)) * 0.15,
            4,
        )

        # Build top bottleneck road list
        # Use edge traffic accumulated across all steps
        edge_traffic_total: dict[str, int] = {}
        for snap in snapshots:
            for eid in snap.blocked_edges:
                edge_traffic_total[eid] = edge_traffic_total.get(eid, 0) + 1

        top_eids = sorted(edge_traffic_total, key=lambda k: -edge_traffic_total[k])[:5]
        top_bottlenecks: list[BottleneckRoad] = []
        for eid in top_eids:
            e = self.edges_by_id.get(eid)
            if e:
                top_bottlenecks.append(
                    BottleneckRoad(
                        edge_id=eid,
                        highway=e.highway,
                        traffic_load=edge_traffic_total[eid],
                        blocked=True,
                        coords=e.coords,
                    )
                )

        final_shelter_status: list[ShelterStatus] = snapshots[-1].shelter_status if snapshots else []

        return ScorecardMetrics(
            plan_name=plan_name,
            total_population=total,
            people_safe=safe,
            people_rescued=rescued,
            people_trapped=trapped,
            still_evacuating=still_evac,
            evacuation_rate_pct=round(evac_rate * 100.0, 2),
            median_evacuation_time_min=round(median_t, 1) if median_t is not None else None,
            p90_evacuation_time_min=round(p90_t, 1) if p90_t is not None else None,
            peak_shelter_overload_pct=round(peak_overload, 1),
            roads_blocked_pct=roads_blocked_pct,
            peak_hazard_area_pct=round(peak_hazard_area, 2),
            resilience_score=resilience,
            top_bottlenecks=top_bottlenecks,
            shelter_utilization=final_shelter_status,
        )
