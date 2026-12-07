from __future__ import annotations

import hashlib
import io
import json
import math
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from PIL import Image

from app.data.india_zones import ZONES_BY_ID
from app.models.schemas import (
    BBox,
    BuildingFeature,
    RegionData,
    RegionType,
    RoadEdge,
    RoadNode,
    ShelterSite,
)

CACHE_ROOT = Path(__file__).resolve().parents[2] / "cache"
DEM_CACHE_DIR = CACHE_ROOT / "dem"
REGION_CACHE_DIR = CACHE_ROOT / "regions"
POP_CACHE_DIR = CACHE_ROOT / "population"
DEM_CACHE_DIR.mkdir(parents=True, exist_ok=True)
REGION_CACHE_DIR.mkdir(parents=True, exist_ok=True)
POP_CACHE_DIR.mkdir(parents=True, exist_ok=True)

GRID_ROWS = 48
GRID_COLS = 48

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
# WorldPop 100m resolution population count tiles (requires access, using synthetic fallback)
# WORLDPOP_URL = "https://wpgpftp.worldpop.org/..."  

# Synthetic population priors by region type (persons per 100m cell)
REGION_POP_PRIORS = {
    "urban_floodplain": 180.0,
    "river_basin": 90.0,
    "coastal": 110.0,
    "himalayan_slope": 25.0,
    "forest_ridge": 15.0,
    "seismic_basin": 150.0,
}


def _bbox_key(bbox: BBox, region_type: str) -> str:
    payload = f"{bbox.min_lat:.4f},{bbox.min_lon:.4f},{bbox.max_lat:.4f},{bbox.max_lon:.4f}:{region_type}"
    return hashlib.sha1(payload.encode()).hexdigest()[:16]


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def latlon_to_cell(lat: float, lon: float, bbox: BBox, rows: int = GRID_ROWS, cols: int = GRID_COLS) -> tuple[int, int]:
    r_frac = (bbox.max_lat - lat) / max(1e-9, (bbox.max_lat - bbox.min_lat))
    c_frac = (lon - bbox.min_lon) / max(1e-9, (bbox.max_lon - bbox.min_lon))
    r = int(np.clip(round(r_frac * (rows - 1)), 0, rows - 1))
    c = int(np.clip(round(c_frac * (cols - 1)), 0, cols - 1))
    return r, c


def cell_to_latlon(row: int, col: int, bbox: BBox, rows: int = GRID_ROWS, cols: int = GRID_COLS) -> tuple[float, float]:
    lat = bbox.max_lat - (row / max(1, rows - 1)) * (bbox.max_lat - bbox.min_lat)
    lon = bbox.min_lon + (col / max(1, cols - 1)) * (bbox.max_lon - bbox.min_lon)
    return round(lat, 6), round(lon, 6)


def _deg2num(lat_deg: float, lon_deg: float, zoom: int) -> tuple[float, float]:
    lat_rad = math.radians(lat_deg)
    n = 2.0**zoom
    xtile = (lon_deg + 180.0) / 360.0 * n
    ytile = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    return xtile, ytile


def _fetch_terrarium_dem(bbox: BBox, rows: int = GRID_ROWS, cols: int = GRID_COLS) -> np.ndarray | None:
    """Fetch real elevation grid from AWS Mapzen Terrarium PNG tiles with disk cache."""
    # Pick the highest zoom that keeps the request to at most 9 tiles. Without
    # this, a large bbox at zoom 12 fans out to hundreds of tile downloads.
    zoom = 12
    x0 = x1 = y0 = y1 = 0
    for candidate in (12, 11, 10, 9, 8, 7, 6):
        zoom = candidate
        x_min_f, y_min_f = _deg2num(bbox.max_lat, bbox.min_lon, zoom)
        x_max_f, y_max_f = _deg2num(bbox.min_lat, bbox.max_lon, zoom)
        x0, x1 = int(math.floor(x_min_f)), int(math.floor(x_max_f))
        y0, y1 = int(math.floor(y_min_f)), int(math.floor(y_max_f))
        if (x1 - x0 + 1) * (y1 - y0 + 1) <= 9:
            break

    tiles: dict[tuple[int, int], np.ndarray] = {}
    try:
        with httpx.Client(timeout=6.0) as client:
            for tx in range(x0, x1 + 1):
                for ty in range(y0, y1 + 1):
                    cache_file = DEM_CACHE_DIR / f"{zoom}_{tx}_{ty}.png"
                    if cache_file.exists():
                        raw = cache_file.read_bytes()
                    else:
                        url = TERRARIUM_URL.format(z=zoom, x=tx, y=ty)
                        resp = client.get(url)
                        if resp.status_code != 200:
                            return None
                        raw = resp.content
                        cache_file.write_bytes(raw)
                    img = Image.open(io.BytesIO(raw)).convert("RGB")
                    arr = np.asarray(img, dtype=np.float32)
                    elev = (arr[:, :, 0] * 256.0 + arr[:, :, 1] + arr[:, :, 2] / 256.0) - 32768.0
                    tiles[(tx, ty)] = elev
    except Exception:
        return None

    grid = np.zeros((rows, cols), dtype=np.float32)
    lats = np.linspace(bbox.max_lat, bbox.min_lat, rows)
    lons = np.linspace(bbox.min_lon, bbox.max_lon, cols)
    for r, lat in enumerate(lats):
        for c, lon in enumerate(lons):
            xf, yf = _deg2num(float(lat), float(lon), zoom)
            tx, ty = int(math.floor(xf)), int(math.floor(yf))
            tile = tiles.get((tx, ty))
            if tile is None:
                continue
            px = min(255, max(0, int((xf - tx) * 256)))
            py = min(255, max(0, int((yf - ty) * 256)))
            grid[r, c] = float(tile[py, px])
    return grid


def _compute_slope(elev: np.ndarray, cell_size_m: float) -> np.ndarray:
    gy, gx = np.gradient(elev, cell_size_m, cell_size_m)
    slope_rad = np.arctan(np.sqrt(gx**2 + gy**2))
    return np.degrees(slope_rad).astype(np.float32)


def _bresenham_cells(r0: int, c0: int, r1: int, c1: int) -> list[tuple[int, int]]:
    cells: list[tuple[int, int]] = []
    dr = abs(r1 - r0)
    dc = abs(c1 - c0)
    sr = 1 if r0 < r1 else -1
    sc = 1 if c0 < c1 else -1
    err = dr - dc
    r, c = r0, c0
    while True:
        cells.append((r, c))
        if r == r1 and c == c1:
            break
        e2 = 2 * err
        if e2 > -dc:
            err -= dc
            r += sr
        if e2 < dr:
            err += dr
            c += sc
    return cells


def _fetch_overpass(bbox: BBox) -> dict[str, Any] | None:
    s, w, n, e = bbox.min_lat, bbox.min_lon, bbox.max_lat, bbox.max_lon
    query = f"""
    [out:json][timeout:12];
    (
      way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified)$"]({s},{w},{n},{e});
      way["building"]({s},{w},{n},{e});
      way["waterway"]({s},{w},{n},{e});
      way["natural"~"^(water|wood|coastline)$"]({s},{w},{n},{e});
      way["landuse"~"^(forest|grass)$"]({s},{w},{n},{e});
      node["amenity"~"^(school|hospital|community_centre|shelter)$"]({s},{w},{n},{e});
      way["amenity"~"^(school|hospital|community_centre|shelter)$"]({s},{w},{n},{e});
    );
    (._;>;);
    out body;
    """
    for url in OVERPASS_URLS:
        try:
            with httpx.Client(timeout=13.0) as client:
                resp = client.post(url, data={"data": query})
                if resp.status_code == 200:
                    data = resp.json()
                    if data.get("elements"):
                        return data
        except Exception:
            continue
    return None


def _parse_overpass_to_region(
    raw: dict[str, Any],
    bbox: BBox,
    elev: np.ndarray,
    region_id: str,
    name: str,
    region_type: RegionType,
    data_source: str,
) -> RegionData | None:
    elements = raw.get("elements", [])
    osm_nodes: dict[int, tuple[float, float]] = {}
    amenity_nodes: list[dict[str, Any]] = []
    ways: list[dict[str, Any]] = []

    for el in elements:
        if el.get("type") == "node" and "lat" in el and "lon" in el:
            osm_nodes[el["id"]] = (float(el["lat"]), float(el["lon"]))
            if "tags" in el and el["tags"].get("amenity"):
                amenity_nodes.append(el)
        elif el.get("type") == "way" and el.get("nodes"):
            ways.append(el)

    cell_size_m = haversine_m(
        bbox.min_lat,
        bbox.min_lon,
        bbox.min_lat,
        bbox.max_lon,
    ) / max(1, GRID_COLS - 1)
    slope = _compute_slope(elev, max(25.0, cell_size_m))
    landcover = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.int32)
    landcover[slope > 22.0] = 3

    # Build road graph from highway ways
    node_map: dict[int, RoadNode] = {}
    edges: list[RoadEdge] = []
    buildings: list[BuildingFeature] = []
    shelters: list[ShelterSite] = []

    speed_lookup = {
        "motorway": 70.0,
        "trunk": 60.0,
        "primary": 50.0,
        "secondary": 42.0,
        "tertiary": 35.0,
        "residential": 25.0,
        "unclassified": 22.0,
    }

    edge_idx = 0
    for w in ways:
        tags = w.get("tags", {})
        nds = w.get("nodes", [])
        coords_pts = [osm_nodes[nid] for nid in nds if nid in osm_nodes]
        if len(coords_pts) < 2:
            continue

        if "highway" in tags:
            hw = tags["highway"]
            spd = speed_lookup.get(hw, 28.0)
            lanes = 2 if hw in ("motorway", "trunk", "primary", "secondary") else 1
            # Sample intermediate points if long way to keep graph compact yet faithful
            step = max(1, len(nds) // 8)
            sampled_ids = nds[::step]
            if sampled_ids[-1] != nds[-1]:
                sampled_ids.append(nds[-1])

            valid_ids = [nid for nid in sampled_ids if nid in osm_nodes]
            for i in range(len(valid_ids) - 1):
                u_id, v_id = valid_ids[i], valid_ids[i + 1]
                if u_id == v_id:
                    continue
                ulat, ulon = osm_nodes[u_id]
                vlat, vlon = osm_nodes[v_id]
                ur, uc = latlon_to_cell(ulat, ulon, bbox)
                vr, vc = latlon_to_cell(vlat, vlon, bbox)
                if u_id not in node_map:
                    node_map[u_id] = RoadNode(
                        id=f"n_{u_id}",
                        lat=ulat,
                        lon=ulon,
                        row=ur,
                        col=uc,
                        elevation=float(elev[ur, uc]),
                    )
                if v_id not in node_map:
                    node_map[v_id] = RoadNode(
                        id=f"n_{v_id}",
                        lat=vlat,
                        lon=vlon,
                        row=vr,
                        col=vc,
                        elevation=float(elev[vr, vc]),
                    )
                dist = max(20.0, haversine_m(ulat, ulon, vlat, vlon))
                cells = _bresenham_cells(ur, uc, vr, vc)
                edges.append(
                    RoadEdge(
                        id=f"e_{edge_idx}",
                        source=f"n_{u_id}",
                        target=f"n_{v_id}",
                        length_m=round(dist, 1),
                        highway=hw,
                        lanes=lanes,
                        speed_kmh=spd,
                        cells=cells,
                        coords=[(ulat, ulon), (vlat, vlon)],
                    )
                )
                edge_idx += 1

        elif "building" in tags and len(buildings) < 450:
            clat = float(np.mean([p[0] for p in coords_pts]))
            clon = float(np.mean([p[1] for p in coords_pts]))
            if not (bbox.min_lat <= clat <= bbox.max_lat and bbox.min_lon <= clon <= bbox.max_lon):
                continue
            r, c = latlon_to_cell(clat, clon, bbox)
            levels = 2
            try:
                levels = int(float(tags.get("building:levels", "2")))
            except ValueError:
                levels = 2
            frag = 0.35 if levels >= 4 else 0.58
            buildings.append(
                BuildingFeature(
                    id=f"b_{w['id']}",
                    lat=round(clat, 6),
                    lon=round(clon, 6),
                    row=r,
                    col=c,
                    height_m=float(min(40, max(4, levels * 3.2))),
                    fragility=frag,
                    occupancy=max(4, levels * 6),
                    footprint=coords_pts[:12],
                )
            )
            if tags.get("amenity") in ("school", "hospital", "community_centre", "shelter") and len(shelters) < 12:
                shelters.append(
                    ShelterSite(
                        id=f"s_{w['id']}",
                        name=tags.get("name") or f"OSM {tags.get('amenity').replace('_', ' ').title()}",
                        lat=round(clat, 6),
                        lon=round(clon, 6),
                        capacity=180 if tags.get("amenity") == "school" else 140,
                        kind=tags.get("amenity", "shelter"),
                    )
                )

        elif tags.get("waterway") or tags.get("natural") in ("water", "coastline"):
            for i in range(len(coords_pts) - 1):
                r0, c0 = latlon_to_cell(*coords_pts[i], bbox)
                r1, c1 = latlon_to_cell(*coords_pts[i + 1], bbox)
                for rr, cc in _bresenham_cells(r0, c0, r1, c1):
                    landcover[rr, cc] = 1

        elif tags.get("natural") == "wood" or tags.get("landuse") in ("forest", "grass"):
            rs = [latlon_to_cell(*p, bbox)[0] for p in coords_pts]
            cs = [latlon_to_cell(*p, bbox)[1] for p in coords_pts]
            rmin, rmax = max(0, min(rs)), min(GRID_ROWS - 1, max(rs))
            cmin, cmax = max(0, min(cs)), min(GRID_COLS - 1, max(cs))
            landcover[rmin : rmax + 1, cmin : cmax + 1] = np.where(
                landcover[rmin : rmax + 1, cmin : cmax + 1] == 0,
                2,
                landcover[rmin : rmax + 1, cmin : cmax + 1],
            )

    for an in amenity_nodes:
        if len(shelters) >= 12:
            break
        lat, lon = float(an["lat"]), float(an["lon"])
        tags = an.get("tags", {})
        shelters.append(
            ShelterSite(
                id=f"s_{an['id']}",
                name=tags.get("name") or f"OSM {tags.get('amenity', 'shelter').title()}",
                lat=round(lat, 6),
                lon=round(lon, 6),
                capacity=160,
                kind=tags.get("amenity", "shelter"),
            )
        )

    if len(node_map) < 12 or len(edges) < 10:
        return None

    # Snap shelters to nearest road node
    nodes_list = list(node_map.values())
    for s in shelters:
        best_n = min(nodes_list, key=lambda n: (n.lat - s.lat) ** 2 + (n.lon - s.lon) ** 2)
        s.node_id = best_n.id

    if not shelters:
        shelters = _pick_default_shelters(nodes_list, elev, bbox)

    if not buildings:
        buildings = _synthesize_buildings_from_nodes(nodes_list, bbox, count=140)

    # Generate population grid
    pop_grid = _generate_population_grid(bbox, region_type, elev, landcover, buildings, nodes_list)

    return RegionData(
        region_id=region_id,
        name=name,
        bbox=bbox,
        region_type=region_type,
        rows=GRID_ROWS,
        cols=GRID_COLS,
        cell_size_m=round(cell_size_m, 1),
        elevation_grid=np.round(elev, 2).tolist(),
        slope_grid=np.round(slope, 2).tolist(),
        landcover_grid=landcover.tolist(),
        population_grid=np.round(pop_grid, 2).tolist(),
        nodes=nodes_list,
        edges=edges,
        buildings=buildings,
        candidate_shelters=shelters,
        critical_facilities=_generate_critical_facilities(nodes_list, elev, bbox, name),
        data_source=data_source,  # type: ignore[arg-type]
        stats={
            "road_nodes": len(nodes_list),
            "road_edges": len(edges),
            "buildings": len(buildings),
            "candidate_shelters": len(shelters),
            "elev_min_m": round(float(np.min(elev)), 1),
            "elev_max_m": round(float(np.max(elev)), 1),
            "max_slope_deg": round(float(np.max(slope)), 1),
            "est_population": int(np.sum(pop_grid)),
        },
    )


def _pick_default_shelters(nodes: list[RoadNode], elev: np.ndarray, bbox: BBox) -> list[ShelterSite]:
    # Prefer higher elevation road nodes spread across quadrants
    sorted_nodes = sorted(nodes, key=lambda n: n.elevation, reverse=True)
    chosen: list[RoadNode] = []
    for cand in sorted_nodes:
        if all(haversine_m(cand.lat, cand.lon, c.lat, c.lon) > 650.0 for c in chosen):
            chosen.append(cand)
        if len(chosen) >= 4:
            break
    if not chosen and nodes:
        chosen = nodes[: min(3, len(nodes))]
    return [
        ShelterSite(
            id=f"shelter_auto_{i+1}",
            name=f"Relief Camp #{i+1} (High Ground)",
            lat=n.lat,
            lon=n.lon,
            node_id=n.id,
            capacity=140,
            kind="high_ground_camp",
        )
        for i, n in enumerate(chosen)
    ]


def _generate_critical_facilities(nodes: list[RoadNode], elev: np.ndarray, bbox: BBox, region_name: str) -> list[CriticalFacility]:
    from app.models.schemas import CriticalFacility
    facilities: list[CriticalFacility] = []
    if not nodes:
        return facilities

    prefix = region_name.split('–')[0].split('-')[0].strip()
    center_lat = (bbox.min_lat + bbox.max_lat) / 2
    center_lon = (bbox.min_lon + bbox.max_lon) / 2
    central_nodes = sorted(nodes, key=lambda n: (n.lat - center_lat)**2 + (n.lon - center_lon)**2)
    hosp_node = central_nodes[0] if central_nodes else nodes[0]
    facilities.append(
        CriticalFacility(
            id="fac_hospital_1",
            name=f"{prefix} Civil Hospital",
            facility_type="hospital",
            lat=hosp_node.lat,
            lon=hosp_node.lon,
            elevation=hosp_node.elevation,
            flood_threshold_m=0.55,
            seismic_threshold_pga=0.30,
            backup_power_hours=8.0,
            status="operational",
        )
    )

    low_nodes = sorted(nodes, key=lambda n: n.elevation)
    sub_node = low_nodes[len(low_nodes)//4] if len(low_nodes) > 4 else nodes[-1]
    facilities.append(
        CriticalFacility(
            id="fac_substation_1",
            name=f"{prefix} 33kV Power Grid Substation",
            facility_type="substation",
            lat=sub_node.lat,
            lon=sub_node.lon,
            elevation=sub_node.elevation,
            flood_threshold_m=0.38,
            seismic_threshold_pga=0.22,
            backup_power_hours=0.0,
            status="operational",
        )
    )

    high_nodes = sorted(nodes, key=lambda n: -n.elevation)
    tele_node = high_nodes[0] if high_nodes else nodes[0]
    facilities.append(
        CriticalFacility(
            id="fac_telecom_1",
            name=f"{prefix} Mobile Network Tower Hub",
            facility_type="telecom",
            lat=tele_node.lat,
            lon=tele_node.lon,
            elevation=tele_node.elevation,
            flood_threshold_m=0.80,
            seismic_threshold_pga=0.26,
            wind_threshold_kmh=125.0,
            backup_power_hours=4.0,
            status="operational",
        )
    )

    water_node = low_nodes[0] if low_nodes else nodes[0]
    facilities.append(
        CriticalFacility(
            id="fac_water_1",
            name=f"{prefix} Water Pumping & Treatment Plant",
            facility_type="water_plant",
            lat=water_node.lat,
            lon=water_node.lon,
            elevation=water_node.elevation,
            flood_threshold_m=0.45,
            seismic_threshold_pga=0.24,
            backup_power_hours=5.0,
            status="operational",
        )
    )

    fire_node = central_nodes[len(central_nodes)//3] if len(central_nodes) > 3 else nodes[0]
    facilities.append(
        CriticalFacility(
            id="fac_fire_1",
            name=f"{prefix} Fire & Emergency Response Stn",
            facility_type="fire_station",
            lat=fire_node.lat,
            lon=fire_node.lon,
            elevation=fire_node.elevation,
            flood_threshold_m=0.60,
            seismic_threshold_pga=0.35,
            backup_power_hours=12.0,
            status="operational",
        )
    )

    return facilities


def _synthesize_buildings_from_nodes(nodes: list[RoadNode], bbox: BBox, count: int = 140) -> list[BuildingFeature]:
    rng = np.random.default_rng(abs(hash((round(bbox.min_lat, 3), round(bbox.min_lon, 3)))) % (2**31))
    out: list[BuildingFeature] = []
    for i in range(min(count, max(60, len(nodes) * 2))):
        nd = nodes[i % len(nodes)]
        jlat = nd.lat + float(rng.normal(0, 0.0007))
        jlon = nd.lon + float(rng.normal(0, 0.0007))
        jlat = float(np.clip(jlat, bbox.min_lat, bbox.max_lat))
        jlon = float(np.clip(jlon, bbox.min_lon, bbox.max_lon))
        r, c = latlon_to_cell(jlat, jlon, bbox)
        out.append(
            BuildingFeature(
                id=f"b_syn_{i}",
                lat=round(jlat, 6),
                lon=round(jlon, 6),
                row=r,
                col=c,
                height_m=float(rng.choice([6.0, 9.0, 12.0, 18.0])),
                fragility=float(rng.uniform(0.3, 0.75)),
                occupancy=int(rng.integers(6, 22)),
            )
        )
    return out


def _generate_procedural_terrain(bbox: BBox, region_type: RegionType) -> tuple[np.ndarray, np.ndarray]:
    seed = abs(hash((round(bbox.min_lat, 4), round(bbox.min_lon, 4), region_type))) % (2**31)
    rng = np.random.default_rng(seed)
    rr, cc = np.meshgrid(np.linspace(0, 1, GRID_ROWS), np.linspace(0, 1, GRID_COLS), indexing="ij")
    noise = (
        0.5 * np.sin(rr * 9.0 + rng.uniform(0, 3)) * np.cos(cc * 8.0)
        + 0.3 * np.sin((rr + cc) * 15.0)
        + rng.normal(0, 0.08, size=(GRID_ROWS, GRID_COLS))
    )
    landcover = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.int32)

    if region_type == "coastal":
        # Ocean on east/south-east rising gently inland
        elev = 0.5 + 14.0 * (1.0 - cc) + 4.0 * (1.0 - rr) + 1.5 * noise
        elev = np.maximum(-1.0, elev)
        landcover[elev < 1.5] = 1
    elif region_type == "himalayan_slope":
        # Steep valley carving diagonally with high ridges
        valley = np.abs((rr - 0.15) - 0.85 * cc)
        elev = 1150.0 + 620.0 * valley + 180.0 * (1.0 - rr) + 35.0 * noise
        landcover[valley < 0.06] = 1
        landcover[valley > 0.28] = 2
    elif region_type == "river_basin":
        # Meandering river channel through flat plain
        river_c = 0.48 + 0.12 * np.sin(rr * 7.5)
        dist = np.abs(cc - river_c)
        elev = 42.0 + 9.0 * np.minimum(1.0, dist * 4.5) + 1.1 * noise
        landcover[dist < 0.055] = 1
    elif region_type == "forest_ridge":
        elev = 680.0 + 290.0 * np.exp(-((rr - 0.45) ** 2 + (cc - 0.55) ** 2) / 0.18) + 25.0 * noise
        landcover[:, :] = 2
        landcover[(rr > 0.65) & (cc < 0.45)] = 0
    else:  # urban_floodplain or seismic_basin
        river_c = 0.35 + 0.08 * np.cos(rr * 6.0)
        dist = np.abs(cc - river_c)
        elev = 18.0 + 14.0 * np.minimum(1.0, dist * 3.0) + 1.8 * noise
        landcover[dist < 0.045] = 1

    return elev.astype(np.float32), landcover


def _generate_population_grid(
    bbox: BBox,
    region_type: RegionType,
    elev: np.ndarray,
    landcover: np.ndarray,
    buildings: list[BuildingFeature],
    nodes: list[RoadNode],
) -> np.ndarray:
    """Generate population density grid (persons per cell) using region priors + spatial features."""
    rng = np.random.default_rng(abs(hash((round(bbox.min_lat, 4), round(bbox.min_lon, 4), region_type))) % (2**31))
    
    # Base prior for region type
    base_density = REGION_POP_PRIORS.get(region_type, 80.0)
    
    # Start with base density + noise
    pop = np.full((GRID_ROWS, GRID_COLS), base_density, dtype=np.float32)
    pop += rng.normal(0, base_density * 0.3, size=(GRID_ROWS, GRID_COLS))
    
    # Modulate by land cover: water = 0, forest = low, steep = very low
    pop[landcover == 1] = 0.0  # water
    pop[landcover == 2] *= 0.15  # forest
    pop[landcover == 3] *= 0.05  # steep/rock
    
    # Modulate by elevation (higher = less population generally)
    elev_norm = (elev - np.min(elev)) / max(1.0, np.max(elev) - np.min(elev))
    pop *= (1.0 - 0.6 * elev_norm)  # up to 60% reduction at highest elevation
    
    # Boost near roads (accessibility)
    if nodes:
        for nd in nodes:
            r, c = nd.row, nd.col
            if 0 <= r < GRID_ROWS and 0 <= c < GRID_COLS:
                # Gaussian kernel around road nodes
                for dr in range(-2, 3):
                    for dc in range(-2, 3):
                        nr, nc = r + dr, c + dc
                        if 0 <= nr < GRID_ROWS and 0 <= nc < GRID_COLS:
                            dist = np.sqrt(dr*dr + dc*dc)
                            pop[nr, nc] *= (1.0 + 0.5 * np.exp(-dist * 0.8))
    
    # Boost near buildings (urban concentration)
    for b in buildings:
        r, c = b.row, b.col
        if 0 <= r < GRID_ROWS and 0 <= c < GRID_COLS:
            pop[r, c] *= (1.0 + 0.8 * (b.occupancy / 20.0))
            # Small neighborhood boost
            for dr in range(-1, 2):
                for dc in range(-1, 2):
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < GRID_ROWS and 0 <= nc < GRID_COLS and (dr != 0 or dc != 0):
                        pop[nr, nc] *= (1.0 + 0.3 * (b.occupancy / 20.0))
    
    # Ensure non-negative and reasonable bounds
    pop = np.maximum(pop, 0.0)
    pop = np.minimum(pop, base_density * 5.0)  # cap at 5x prior
    
    return pop.astype(np.float32)


def _generate_procedural_region(
    bbox: BBox,
    region_id: str,
    name: str,
    region_type: RegionType,
    real_elev: np.ndarray | None = None,
) -> RegionData:
    if real_elev is not None:
        elev = real_elev
        landcover = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.int32)
        if region_type == "coastal":
            landcover[elev <= max(1.5, float(np.percentile(elev, 16)))] = 1
        elif region_type == "forest_ridge":
            landcover[:, :] = 2
    else:
        elev, landcover = _generate_procedural_terrain(bbox, region_type)

    cell_size_m = haversine_m(bbox.min_lat, bbox.min_lon, bbox.min_lat, bbox.max_lon) / max(1, GRID_COLS - 1)
    slope = _compute_slope(elev, max(25.0, cell_size_m))
    landcover[slope > 24.0] = np.where(landcover[slope > 24.0] == 1, 1, 3)

    # Create a connected 9x9 road mesh avoiding deep water cells where possible
    grid_n = 9
    nodes: list[RoadNode] = []
    node_grid: dict[tuple[int, int], RoadNode] = {}
    rng = np.random.default_rng(abs(hash(region_id)) % (2**31))

    for gr in range(grid_n):
        for gc in range(grid_n):
            r = int(round(3 + gr * ((GRID_ROWS - 7) / (grid_n - 1)) + rng.integers(-1, 2)))
            c = int(round(3 + gc * ((GRID_COLS - 7) / (grid_n - 1)) + rng.integers(-1, 2)))
            r = int(np.clip(r, 1, GRID_ROWS - 2))
            c = int(np.clip(c, 1, GRID_COLS - 2))
            lat, lon = cell_to_latlon(r, c, bbox)
            nd = RoadNode(
                id=f"n_{gr}_{gc}",
                lat=lat,
                lon=lon,
                row=r,
                col=c,
                elevation=round(float(elev[r, c]), 2),
            )
            nodes.append(nd)
            node_grid[(gr, gc)] = nd

    edges: list[RoadEdge] = []
    e_idx = 0
    for gr in range(grid_n):
        for gc in range(grid_n):
            u = node_grid[(gr, gc)]
            neighbors = []
            if gr + 1 < grid_n:
                neighbors.append(node_grid[(gr + 1, gc)])
            if gc + 1 < grid_n:
                neighbors.append(node_grid[(gr, gc + 1)])
            if gr + 1 < grid_n and gc + 1 < grid_n and (gr + gc) % 2 == 0:
                neighbors.append(node_grid[(gr + 1, gc + 1)])
            for v in neighbors:
                is_arterial = (gr == grid_n // 2) or (gc == grid_n // 2)
                hw = "primary" if is_arterial else "secondary" if (gr % 2 == 0 or gc % 2 == 0) else "residential"
                spd = 50.0 if hw == "primary" else 38.0 if hw == "secondary" else 26.0
                dist = max(40.0, haversine_m(u.lat, u.lon, v.lat, v.lon))
                edges.append(
                    RoadEdge(
                        id=f"e_{e_idx}",
                        source=u.id,
                        target=v.id,
                        length_m=round(dist, 1),
                        highway=hw,
                        lanes=2 if is_arterial else 1,
                        speed_kmh=spd,
                        cells=_bresenham_cells(u.row, u.col, v.row, v.col),
                        coords=[(u.lat, u.lon), (v.lat, v.lon)],
                    )
                )
                e_idx += 1

    buildings = _synthesize_buildings_from_nodes(nodes, bbox, count=180)
    shelters = _pick_default_shelters(nodes, elev, bbox)

    # Generate population grid
    pop_grid = _generate_population_grid(bbox, region_type, elev, landcover, buildings, nodes)

    return RegionData(
        region_id=region_id,
        name=name,
        bbox=bbox,
        region_type=region_type,
        rows=GRID_ROWS,
        cols=GRID_COLS,
        cell_size_m=round(cell_size_m, 1),
        elevation_grid=np.round(elev, 2).tolist(),
        slope_grid=np.round(slope, 2).tolist(),
        landcover_grid=landcover.tolist(),
        population_grid=np.round(pop_grid, 2).tolist(),
        nodes=nodes,
        edges=edges,
        buildings=buildings,
        candidate_shelters=shelters,
        critical_facilities=_generate_critical_facilities(nodes, elev, bbox, name),
        data_source="live_dem_osm" if real_elev is not None else "procedural_fallback",
        stats={
            "road_nodes": len(nodes),
            "road_edges": len(edges),
            "buildings": len(buildings),
            "candidate_shelters": len(shelters),
            "elev_min_m": round(float(np.min(elev)), 1),
            "elev_max_m": round(float(np.max(elev)), 1),
            "max_slope_deg": round(float(np.max(slope)), 1),
            "est_population": int(np.sum(pop_grid)),
        },
    )


def load_region(
    zone_id: str | None = None,
    bbox: BBox | None = None,
    region_type: RegionType | None = None,
    force_refresh: bool = False,
) -> RegionData:
    if zone_id and zone_id in ZONES_BY_ID:
        preset = ZONES_BY_ID[zone_id]
        bbox = preset.bbox
        region_type = preset.region_type
        region_id = preset.id
        name = f"{preset.name}, {preset.state}"
    elif bbox is not None:
        region_type = region_type or "urban_floodplain"
        region_id = f"custom_{_bbox_key(bbox, region_type)}"
        center_lat = (bbox.min_lat + bbox.max_lat) / 2
        center_lon = (bbox.min_lon + bbox.max_lon) / 2
        name = f"Custom India Zone ({center_lat:.3f}°N, {center_lon:.3f}°E)"
    else:
        raise ValueError("Provide either a valid zone_id or a bounding box (bbox).")

    # Guard against pathological bboxes (e.g. an India-wide drag): the DEM
    # fetch would fan out into hundreds of tiles and stall the request.
    span_lat = bbox.max_lat - bbox.min_lat
    span_lon = bbox.max_lon - bbox.min_lon
    if span_lat <= 0 or span_lon <= 0:
        raise ValueError("Invalid bounding box: max corner must be greater than min corner.")
    if span_lat > 1.0 or span_lon > 1.0:
        raise ValueError(
            "Requested area is too large. Please zoom in and select a smaller area "
            "(maximum ~1 degree, about 110 km, across)."
        )

    cache_path = REGION_CACHE_DIR / f"{region_id}_{_bbox_key(bbox, region_type)}.json"
    if cache_path.exists() and not force_refresh:
        cached = json.loads(cache_path.read_text())
        cached["data_source"] = "cached"
        return RegionData(**cached)

    # Attempt real DEM + OSM pipeline
    real_elev = _fetch_terrarium_dem(bbox)
    osm_raw = _fetch_overpass(bbox)

    if real_elev is not None and osm_raw is not None:
        parsed = _parse_overpass_to_region(
            osm_raw,
            bbox,
            real_elev,
            region_id=region_id,
            name=name,
            region_type=region_type,
            data_source="live_dem_osm",
        )
        if parsed is not None:
            cache_path.write_text(parsed.model_dump_json())
            return parsed

    # Fallback: use real DEM if fetched, or geography-matched procedural grid
    if real_elev is not None:
        region = _generate_procedural_region(bbox, region_id, name, region_type, real_elev=real_elev)
        cache_path.write_text(region.model_dump_json())
        return region

    if osm_raw is not None:
        proc_elev, _ = _generate_procedural_terrain(bbox, region_type)
        parsed = _parse_overpass_to_region(
            osm_raw,
            bbox,
            proc_elev,
            region_id=region_id,
            name=name,
            region_type=region_type,
            data_source="live_dem_osm",
        )
        if parsed is not None:
            cache_path.write_text(parsed.model_dump_json())
            return parsed

    region = _generate_procedural_region(bbox, region_id, name, region_type, real_elev=None)
    # Only cache procedural fallback if real network failed? Better to cache so repeat runs are instant,
    # while force_refresh=True lets user retry live Overpass/DEM anytime.
    cache_path.write_text(region.model_dump_json())
    return region
