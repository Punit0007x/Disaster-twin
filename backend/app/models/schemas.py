from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field, model_validator

HazardType = Literal["flood", "landslide", "cyclone", "wildfire", "earthquake"]
RegionType = Literal[
    "coastal",
    "himalayan_slope",
    "river_basin",
    "urban_floodplain",
    "forest_ridge",
    "seismic_basin",
]


class BBox(BaseModel):
    min_lat: float = Field(..., ge=-90.0, le=90.0)
    min_lon: float = Field(..., ge=-180.0, le=180.0)
    max_lat: float = Field(..., ge=-90.0, le=90.0)
    max_lon: float = Field(..., ge=-180.0, le=180.0)

    @model_validator(mode="after")
    def validate_bounds(self) -> "BBox":
        if self.max_lat <= self.min_lat or self.max_lon <= self.min_lon:
            raise ValueError("max_lat/max_lon must be strictly greater than min_lat/min_lon")
        # Clamp or validate area (~0.15 deg max ~16km x 16km for interactive detail)
        if (self.max_lat - self.min_lat) > 0.25 or (self.max_lon - self.min_lon) > 0.25:
            raise ValueError("Bounding box span must be <= 0.25 degrees (~27 km) per side")
        return self


class IndiaZonePreset(BaseModel):
    id: str
    name: str
    state: str
    region_type: RegionType
    ndma_classification: str
    primary_hazard: HazardType
    secondary_hazards: list[HazardType]
    mishaps: list[str]
    bbox: BBox
    center: tuple[float, float]
    population_estimate: int
    default_params: dict[str, Any]
    summary: str
    historical_reference: str


class RoadNode(BaseModel):
    id: str
    lat: float
    lon: float
    row: int
    col: int
    elevation: float


class RoadEdge(BaseModel):
    id: str
    source: str
    target: str
    length_m: float
    highway: str = "residential"
    lanes: int = 1
    speed_kmh: float = 35.0
    cells: list[tuple[int, int]] = Field(default_factory=list)
    coords: list[tuple[float, float]] = Field(default_factory=list)


class BuildingFeature(BaseModel):
    id: str
    lat: float
    lon: float
    row: int
    col: int
    height_m: float = 8.0
    fragility: float = 0.45
    occupancy: int = 12
    footprint: list[tuple[float, float]] = Field(default_factory=list)


class ShelterSite(BaseModel):
    id: str
    name: str
    lat: float
    lon: float
    node_id: str | None = None
    capacity: int = 150
    kind: str = "community_shelter"


class RegionLoadRequest(BaseModel):
    zone_id: str | None = None
    bbox: BBox | None = None
    region_type: RegionType = "urban_floodplain"
    force_refresh: bool = False


class CriticalFacility(BaseModel):
    id: str
    name: str
    facility_type: Literal["hospital", "substation", "telecom", "water_plant", "fire_station"]
    lat: float
    lon: float
    elevation: float = 0.0
    flood_threshold_m: float = 0.45
    seismic_threshold_pga: float = 0.25
    wind_threshold_kmh: float = 130.0
    backup_power_hours: float = 6.0
    status: Literal["operational", "warning", "offline"] = "operational"
    failure_step: int | None = None
    failure_reason: str | None = None


class CascadingEvent(BaseModel):
    step: int
    time_min: float
    facility_id: str
    facility_name: str
    facility_type: str
    event_type: str
    description: str
    severity: Literal["info", "warning", "critical"]


class NDRFMission(BaseModel):
    id: str
    unit_name: str
    asset_type: Literal["boat", "amphibious_truck", "drone", "medical_team"]
    depot_name: str
    status: Literal["dispatched", "en_route", "rescuing", "returned"]
    target_lat: float
    target_lon: float
    current_lat: float
    current_lon: float
    evacuees_carried: int = 0
    capacity: int = 15
    trajectory: list[tuple[float, float]] = Field(default_factory=list)


class RegionData(BaseModel):
    region_id: str
    name: str
    bbox: BBox
    region_type: RegionType
    rows: int
    cols: int
    cell_size_m: float
    elevation_grid: list[list[float]]
    slope_grid: list[list[float]]
    landcover_grid: list[list[int]]  # 0=urban/open, 1=water, 2=forest, 3=steep/rock
    population_grid: list[list[float]]  # persons per cell (resampled from WorldPop 100m)
    nodes: list[RoadNode]
    edges: list[RoadEdge]
    buildings: list[BuildingFeature]
    candidate_shelters: list[ShelterSite]
    critical_facilities: list[CriticalFacility] = Field(default_factory=list)
    data_source: Literal["live_dem_osm", "cached", "procedural_fallback"]
    stats: dict[str, Any]


class ShelterPlacement(BaseModel):
    id: str
    name: str = "Emergency Shelter"
    lat: float
    lon: float
    capacity: int = Field(default=120, ge=10, le=5000)


class RescueUnitStart(BaseModel):
    id: str
    lat: float
    lon: float
    capacity: int = Field(default=12, ge=1, le=200)


class PlanIntervention(BaseModel):
    name: str = "Baseline Plan"
    shelters: list[ShelterPlacement] = Field(default_factory=list)
    closed_edge_ids: list[str] = Field(default_factory=list)
    warning_lead_min: float = Field(default=0.0, ge=-30.0, le=90.0)
    rescue_units: list[RescueUnitStart] = Field(default_factory=list)


class HazardParamField(BaseModel):
    key: str
    label: str
    type: Literal["float", "int", "bool"]
    default: float | int | bool
    min: float | None = None
    max: float | None = None
    step: float | None = None
    unit: str = ""


class HazardPluginSpec(BaseModel):
    id: HazardType
    name: str
    ndma_category: str
    description: str
    unit_label: str
    color_ramp: str
    params: list[HazardParamField]


class SimulationRequest(BaseModel):
    zone_id: str | None = None
    bbox: BBox | None = None
    region_type: RegionType | None = None
    hazard_type: HazardType
    hazard_params: dict[str, Any] = Field(default_factory=dict)
    plan: PlanIntervention = Field(default_factory=PlanIntervention)
    steps: int = Field(default=32, ge=8, le=72)
    dt_min: float = Field(default=5.0, ge=1.0, le=15.0)
    agent_count: int = Field(default=280, ge=40, le=1000)


class AgentSnapshot(BaseModel):
    id: str
    kind: Literal["resident", "vehicle", "rescue"]
    lat: float
    lon: float
    status: Literal["waiting", "evacuating", "safe", "trapped", "rescued", "responding"]


class ShelterStatus(BaseModel):
    id: str
    name: str
    lat: float
    lon: float
    capacity: int
    occupied: int
    overload_pct: float


class BottleneckRoad(BaseModel):
    edge_id: str
    highway: str
    traffic_load: int
    blocked: bool
    coords: list[tuple[float, float]]


class TimestepSnapshot(BaseModel):
    step: int
    time_min: float
    hazard_grid: list[list[float]]  # normalized 0..1 intensity
    physical_max: float
    physical_mean: float
    affected_area_pct: float
    blocked_edges: list[str]
    agents: list[AgentSnapshot]
    counts: dict[str, int]
    shelter_status: list[ShelterStatus]
    critical_facilities: list[CriticalFacility] = Field(default_factory=list)
    cascading_events: list[CascadingEvent] = Field(default_factory=list)
    rescue_missions: list[NDRFMission] = Field(default_factory=list)
    water_surface_height_m: float | None = None


class LiveWeatherReport(BaseModel):
    timestamp: str
    temperature_c: float
    precipitation_mm: float
    wind_speed_kmh: float
    wind_direction_deg: float
    surface_pressure_hpa: float
    cloud_cover_pct: float
    radar_reflectivity_dbz: float
    ndma_alert_color: Literal["Green", "Yellow", "Orange", "Red"]
    summary: str


class LiveFireHotspot(BaseModel):
    id: str
    lat: float
    lon: float
    brightness_kelvin: float
    frp_mw: float
    confidence: str
    satellite: str
    acquisition_time: str


class LiveEarthquake(BaseModel):
    id: str
    place: str
    magnitude: float
    depth_km: float
    time_iso: str
    lat: float
    lon: float
    pga_estimate_g: float
    severity: Literal["Minor", "Moderate", "Severe", "Violent"]


class LiveRiverGauge(BaseModel):
    station_id: str
    station_name: str
    river_name: str
    current_water_level_m: float
    warning_level_m: float
    danger_level_m: float
    highest_flood_level_m: float
    trend: Literal["rising", "falling", "steady"]


class MultilingualBroadcast(BaseModel):
    alert_level: Literal["Yellow Advisory", "Orange Warning", "Red Severe Alert"]
    headline_en: str
    headline_hi: str
    headline_ta: str
    headline_bn: str
    body_en: str
    body_hi: str
    body_ta: str
    body_bn: str
    audio_script_en: str
    audio_script_hi: str
    recommended_action: str


class IncidentActionPlan(BaseModel):
    incident_name: str
    ndma_category: str
    operational_period: str
    threat_summary: str
    population_at_risk: int
    estimated_casualties_prevented: int
    critical_infrastructure_offline: list[str]
    resource_requirements: dict[str, int]
    operational_priorities: list[str]
    geojson_export: dict[str, Any]


class ScorecardMetrics(BaseModel):
    plan_name: str
    total_population: int
    people_safe: int
    people_rescued: int
    people_trapped: int
    still_evacuating: int
    evacuation_rate_pct: float
    median_evacuation_time_min: float | None
    p90_evacuation_time_min: float | None
    peak_shelter_overload_pct: float
    roads_blocked_pct: float
    peak_hazard_area_pct: float
    resilience_score: float
    top_bottlenecks: list[BottleneckRoad]
    shelter_utilization: list[ShelterStatus]


class SimulationResponse(BaseModel):
    region_id: str
    region_name: str
    data_source: str
    hazard_type: HazardType
    hazard_name: str
    unit_label: str
    bbox: BBox
    rows: int
    cols: int
    dt_min: float
    scorecard: ScorecardMetrics
    snapshots: list[TimestepSnapshot]
    disclaimer: str = (
        "Decision-support simulation using simplified physics and OSM/DEM proxies; "
        "not a real-time forecast. Calibrate against IMD/CWC/NDMA historical event data."
    )


class CompareRequest(BaseModel):
    zone_id: str | None = None
    bbox: BBox | None = None
    region_type: RegionType | None = None
    hazard_type: HazardType
    hazard_params: dict[str, Any] = Field(default_factory=dict)
    plan_a: PlanIntervention
    plan_b: PlanIntervention
    steps: int = Field(default=32, ge=8, le=72)
    dt_min: float = Field(default=5.0, ge=1.0, le=15.0)
    agent_count: int = Field(default=280, ge=40, le=1000)


class CompareResponse(BaseModel):
    plan_a: SimulationResponse
    plan_b: SimulationResponse
    deltas: dict[str, float | str | None]
    recommendation_summary: str


class OptimizePlanRequest(BaseModel):
    zone_id: str | None = None
    bbox: BBox | None = None
    region_type: RegionType | None = None
    hazard_type: HazardType
    hazard_params: dict[str, Any] = Field(default_factory=dict)
    baseline_plan: PlanIntervention = Field(default_factory=PlanIntervention)
    steps: int = Field(default=28, ge=8, le=60)
    dt_min: float = Field(default=5.0, ge=1.0, le=15.0)
    agent_count: int = Field(default=220, ge=40, le=600)


class OptimizePlanResponse(BaseModel):
    baseline: SimulationResponse
    optimized: SimulationResponse
    optimized_plan: PlanIntervention
    improvements: dict[str, float | str]
    rationale: list[str]
