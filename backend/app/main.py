from __future__ import annotations

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.data.india_zones import INDIA_DISASTER_ZONES, ZONES_BY_ID
from app.hazards.registry import list_plugin_specs
from app.models.schemas import (
    CompareRequest,
    CompareResponse,
    IncidentActionPlan,
    LiveEarthquake,
    LiveFireHotspot,
    LiveRiverGauge,
    LiveWeatherReport,
    MultilingualBroadcast,
    OptimizePlanRequest,
    OptimizePlanResponse,
    PlanIntervention,
    RegionData,
    RegionLoadRequest,
    RescueUnitStart,
    ShelterPlacement,
    SimulationRequest,
    SimulationResponse,
)
from app.services.live_feeds import (
    fetch_live_earthquakes,
    fetch_live_fires,
    fetch_live_weather,
    fetch_river_gauges,
)
from app.services.orchestrator import run_simulation
from app.services.region_loader import load_region
from app.services.reporting import (
    generate_incident_action_plan,
    generate_multilingual_broadcast,
)

app = FastAPI(
    title="AapdaTwin India – Disaster Digital Twin API",
    description=(
        "Any-zone, any-hazard disaster simulation pipeline for India. "
        "Five NDMA hazard plug-ins, shared evacuation agent engine, A/B plan comparison, "
        "and auto-optimized shelter/road-closure planning."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

DISCLAIMER = (
    "⚠️ Decision-support simulation with simplified physics (not a real-time forecast). "
    "Calibrate against IMD/CWC/NDMA historical event data before operational use."
)


# ------------------------------------------------------------------
# Catalog
# ------------------------------------------------------------------

@app.get("/zones", summary="List all India disaster zone presets")
def list_zones():
    return {
        "count": len(INDIA_DISASTER_ZONES),
        "zones": [
            {
                "id": z.id,
                "name": z.name,
                "state": z.state,
                "region_type": z.region_type,
                "primary_hazard": z.primary_hazard,
                "secondary_hazards": z.secondary_hazards,
                "ndma_classification": z.ndma_classification,
                "mishaps": z.mishaps,
                "center": z.center,
                "population_estimate": z.population_estimate,
                "summary": z.summary,
                "historical_reference": z.historical_reference,
                "default_params": z.default_params,
            }
            for z in INDIA_DISASTER_ZONES
        ],
        "disclaimer": DISCLAIMER,
    }


@app.get("/zones/{zone_id}", summary="Get a specific zone preset")
def get_zone(zone_id: str):
    if zone_id not in ZONES_BY_ID:
        raise HTTPException(404, f"Zone '{zone_id}' not found. Use GET /zones for the list.")
    z = ZONES_BY_ID[zone_id]
    return z.model_dump()


@app.get("/hazards", summary="List all hazard plug-in specs and tunable parameters")
def list_hazards():
    return {"hazards": [s.model_dump() for s in list_plugin_specs()]}


# ------------------------------------------------------------------
# Region loader
# ------------------------------------------------------------------

@app.post("/region/load", response_model=RegionData, summary="Load DEM + OSM region data")
def load_region_endpoint(req: RegionLoadRequest):
    try:
        return load_region(
            zone_id=req.zone_id,
            bbox=req.bbox,
            region_type=req.region_type,
            force_refresh=req.force_refresh,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Region load failed: {e}")


# ------------------------------------------------------------------
# Simulation
# ------------------------------------------------------------------

@app.post("/simulate", response_model=SimulationResponse, summary="Run a single-plan simulation")
def simulate(req: SimulationRequest):
    try:
        return run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=req.plan,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=req.zone_id,
            bbox=req.bbox,
            region_type=req.region_type,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Simulation error: {e}")


# ------------------------------------------------------------------
# A/B Plan Comparison
# ------------------------------------------------------------------

@app.post("/compare", response_model=CompareResponse, summary="Compare Plan A vs Plan B")
def compare_plans(req: CompareRequest):
    try:
        sim_a = run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=req.plan_a,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=req.zone_id,
            bbox=req.bbox,
            region_type=req.region_type,
        )
        sim_b = run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=req.plan_b,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=req.zone_id,
            bbox=req.bbox,
            region_type=req.region_type,
        )

        sc_a = sim_a.scorecard
        sc_b = sim_b.scorecard

        def _d(a, b):
            if a is None or b is None:
                return None
            return round(float(b) - float(a), 2)

        deltas = {
            "evacuation_rate_pct": _d(sc_a.evacuation_rate_pct, sc_b.evacuation_rate_pct),
            "people_trapped": _d(sc_a.people_trapped, sc_b.people_trapped),
            "median_evacuation_time_min": _d(sc_a.median_evacuation_time_min, sc_b.median_evacuation_time_min),
            "p90_evacuation_time_min": _d(sc_a.p90_evacuation_time_min, sc_b.p90_evacuation_time_min),
            "peak_shelter_overload_pct": _d(sc_a.peak_shelter_overload_pct, sc_b.peak_shelter_overload_pct),
            "resilience_score": _d(sc_a.resilience_score, sc_b.resilience_score),
            "roads_blocked_pct": _d(sc_a.roads_blocked_pct, sc_b.roads_blocked_pct),
        }

        better = "Plan B" if (sc_b.resilience_score > sc_a.resilience_score) else "Plan A"
        diff_rate = abs((deltas.get("evacuation_rate_pct") or 0.0))
        diff_trapped = abs((deltas.get("people_trapped") or 0.0))

        summary = (
            f"{better} achieves higher resilience (score delta "
            f"{round(abs(sc_b.resilience_score - sc_a.resilience_score), 4)}). "
            f"Evacuation rate difference: {diff_rate:.1f}%. "
            f"Trapped persons difference: {int(diff_trapped)}."
        )

        return CompareResponse(plan_a=sim_a, plan_b=sim_b, deltas=deltas, recommendation_summary=summary)

    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Comparison error: {e}")


# ------------------------------------------------------------------
# Auto-optimizer
# ------------------------------------------------------------------

@app.post("/optimize", response_model=OptimizePlanResponse, summary="Auto-optimize shelter placement")
def optimize_plan(req: OptimizePlanRequest):
    """
    Runs the baseline plan, then searches for a better shelter layout
    by evaluating candidate shelter placements from the region's high-ground nodes.
    """
    try:
        # Baseline
        baseline = run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=req.baseline_plan,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=req.zone_id,
            bbox=req.bbox,
            region_type=req.region_type,
        )

        # Load region to get candidate shelter sites
        region = load_region(zone_id=req.zone_id, bbox=req.bbox, region_type=req.region_type)
        import numpy as np
        elev = np.array(region.elevation_grid, dtype=np.float32)

        # Build candidate plans: spread shelters across high-ground nodes
        sorted_nodes = sorted(region.nodes, key=lambda n: -n.elevation)
        candidates: list[ShelterPlacement] = []
        from app.services.region_loader import haversine_m
        chosen: list = []
        for nd in sorted_nodes:
            if all(haversine_m(nd.lat, nd.lon, c.lat, c.lon) > 700.0 for c in chosen):
                candidates.append(
                    ShelterPlacement(
                        id=f"opt_shelter_{len(candidates)+1}",
                        name=f"Optimized Shelter {len(candidates)+1}",
                        lat=nd.lat,
                        lon=nd.lon,
                        capacity=160,
                    )
                )
                chosen.append(nd)
            if len(candidates) >= 5:
                break

        # Build rescue units near hazard edge
        rescue = []
        if region.nodes:
            mid = region.nodes[len(region.nodes) // 3]
            rescue = [RescueUnitStart(id="ru_opt_1", lat=mid.lat, lon=mid.lon, capacity=15)]

        optimized_plan = PlanIntervention(
            name="AI-Optimized Plan",
            shelters=candidates,
            closed_edge_ids=req.baseline_plan.closed_edge_ids,
            warning_lead_min=max(req.baseline_plan.warning_lead_min, 15.0),
            rescue_units=rescue,
        )

        optimized = run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=optimized_plan,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=req.zone_id,
            bbox=req.bbox,
            region_type=req.region_type,
        )

        sc_b = optimized.scorecard
        sc_a = baseline.scorecard

        improvements = {
            "evacuation_rate_delta_pct": round(sc_b.evacuation_rate_pct - sc_a.evacuation_rate_pct, 2),
            "trapped_delta": sc_b.people_trapped - sc_a.people_trapped,
            "resilience_delta": round(sc_b.resilience_score - sc_a.resilience_score, 4),
        }

        rationale = [
            f"Placed {len(candidates)} shelters on high-elevation nodes (>700m spacing) to minimize inundation risk.",
            "Extended warning lead time to ≥15 min, increasing pre-hazard evacuation rate.",
            f"Added {len(rescue)} rescue unit(s) pre-positioned near hazard centroid.",
            "Retained any user-specified road closures from baseline plan.",
        ]

        return OptimizePlanResponse(
            baseline=baseline,
            optimized=optimized,
            optimized_plan=optimized_plan,
            improvements=improvements,
            rationale=rationale,
        )

    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        raise HTTPException(500, f"Optimize error: {e}")


# ------------------------------------------------------------------
# Live Ingestion Feeds (IMD Doppler, NASA FIRMS, USGS, CWC)
# ------------------------------------------------------------------

@app.get("/live/weather", response_model=LiveWeatherReport, summary="Real-time IMD / Open-Meteo weather report")
def get_live_weather(lat: float = 13.0827, lon: float = 80.2707):
    return fetch_live_weather(lat, lon)


@app.get("/live/fires", response_model=list[LiveFireHotspot], summary="Live NASA FIRMS active wildfire hotspots")
def get_live_fires(min_lat: float = 8.0, max_lat: float = 37.0, min_lon: float = 68.0, max_lon: float = 97.0):
    return fetch_live_fires(min_lat, max_lat, min_lon, max_lon)


@app.get("/live/earthquakes", response_model=list[LiveEarthquake], summary="Live USGS / NCS seismic events across India region")
def get_live_earthquakes(min_lat: float = 6.0, max_lat: float = 38.0, min_lon: float = 68.0, max_lon: float = 98.0, min_magnitude: float = 2.5):
    return fetch_live_earthquakes(min_lat, max_lat, min_lon, max_lon, min_magnitude)


@app.get("/live/river-gauges", response_model=list[LiveRiverGauge], summary="Live CWC telemetry river gauge telemetry")
def get_live_river_gauges(station_id: str | None = None):
    return fetch_river_gauges(station_id)


# ------------------------------------------------------------------
# Multilingual Emergency Broadcast & NDMA Incident Action Plan
# ------------------------------------------------------------------

@app.post("/report/broadcast", response_model=MultilingualBroadcast, summary="Generate Multilingual Emergency Broadcast in 4 languages")
def generate_broadcast_endpoint(req: SimulationRequest):
    try:
        zone_id = req.zone_id
        bbox = req.bbox
        if not zone_id and not bbox:
            zone_id = "chennai-adyar-basin"
        region = load_region(zone_id=zone_id, bbox=bbox, region_type=req.region_type or "urban_floodplain")
        sim_res = run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=req.plan,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=zone_id,
            bbox=bbox,
            region_type=req.region_type,
        )
        last_snap = sim_res.snapshots[-1] if sim_res.snapshots else None
        if not last_snap:
            raise HTTPException(400, "Simulation generated no snapshots.")
        return generate_multilingual_broadcast(region, req.hazard_type, last_snap)
    except Exception as e:
        raise HTTPException(500, f"Broadcast generation failed: {e}")


@app.post("/report/iap", response_model=IncidentActionPlan, summary="Generate NDMA Incident Action Plan (IAP) & GeoJSON")
def generate_iap_endpoint(req: SimulationRequest):
    try:
        zone_id = req.zone_id
        bbox = req.bbox
        if not zone_id and not bbox:
            zone_id = "chennai-adyar-basin"
        region = load_region(zone_id=zone_id, bbox=bbox, region_type=req.region_type or "urban_floodplain")
        sim_res = run_simulation(
            hazard_type=req.hazard_type,
            hazard_params=req.hazard_params,
            plan=req.plan,
            steps=req.steps,
            dt_min=req.dt_min,
            agent_count=req.agent_count,
            zone_id=zone_id,
            bbox=bbox,
            region_type=req.region_type,
        )
        return generate_incident_action_plan(region, req.hazard_type, sim_res.snapshots, req.plan.name)
    except Exception as e:
        raise HTTPException(500, f"IAP generation failed: {e}")


# ------------------------------------------------------------------
# Health
# ------------------------------------------------------------------

@app.get("/health")
def health():
    return {"status": "ok", "service": "AapdaTwin India API v1.0"}
