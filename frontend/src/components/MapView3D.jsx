import { useEffect, useRef, useState, useMemo } from 'react';
import maplibregl from 'maplibre-gl';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';
import { useStore } from '../store';
import { Home, AlertTriangle, Users as UsersIcon, MapPin, X, Edit3, Globe, RotateCcw, Minus, Plus, Layers } from 'lucide-react';

const HAZARD_COLORS = {
  flood: ['#0d47a1', '#1e88e5', '#64b5f6', '#bbdefb', '#e3f2fd'],
  landslide: ['#e65100', '#f57c00', '#ffb74d', '#ffe0b2', '#fff3e0'],
  cyclone: ['#4a148c', '#8e24aa', '#ce93d8', '#f3e5f5', '#faf0fa'],
  wildfire: ['#b71c1c', '#e53935', '#ff8a65', '#ffccbc', '#fbe9e7'],
  earthquake: ['#3e2723', '#5d4037', '#a1887f', '#d7ccc8', '#efebe9'],
};

export function MapView3D({ regionData, zone, hazard, simulation, step, isPlaying, onCustomBBox }) {
  const mapRef = useRef(null);
  const containerRef = useRef(null);
  const drawRef = useRef(null);
  const animationFrameRef = useRef(null);
  const store = useStore();
  const { setAnimationStep, setIsPlaying } = store;

  const [mapLoaded, setMapLoaded] = useState(false);
  const [drawMode, setDrawMode] = useState(false);
  const [show3D, setShow3D] = useState(true);
  const [pitch, setPitch] = useState(45);

  // Create hazard heatmap image from simulation
  const hazardImageUrl = useMemo(() => {
    if (!simulation || !simulation.snapshots?.[step]) return null;
    const snap = simulation.snapshots[step];
    if (!snap.hazard_grid) return null;
    
    const grid = snap.hazard_grid;
    const rows = grid.length;
    const cols = grid[0].length;
    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(cols, rows);
    const colors = HAZARD_COLORS[hazard] || HAZARD_COLORS.flood;
    
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const intensity = grid[r][c];
        const idx = (r * cols + c) * 4;
        if (intensity > 0.05) {
          const colorIdx = Math.min(Math.floor(intensity * (colors.length - 1)), colors.length - 1);
          const hex = colors[colorIdx];
          imgData.data[idx] = parseInt(hex.slice(1, 3), 16);
          imgData.data[idx + 1] = parseInt(hex.slice(3, 5), 16);
          imgData.data[idx + 2] = parseInt(hex.slice(5, 7), 16);
          imgData.data[idx + 3] = Math.floor(intensity * 200);
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  }, [simulation, step, hazard]);

  // Initialize map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    // Use CARTO vector style directly
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: `https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json?key=${import.meta.env.VITE_CARTO_API_KEY}`,
      center: zone ? [zone.center[1], zone.center[0]] : (regionData ? [
        (regionData.bbox.min_lon + regionData.bbox.max_lon) / 2,
        (regionData.bbox.min_lat + regionData.bbox.max_lat) / 2
      ] : [77.2, 28.6]),
      zoom: zone ? 12 : (regionData ? 12 : 5),
      minZoom: 4,
      maxZoom: 18,
      pitch: show3D ? 45 : 0,
      bearing: 0,
      attributionControl: false,
      antialias: true,
    });

    mapRef.current = map;

    // Initialize Mapbox Draw
    const draw = new MapboxDraw({
      displayControlsDefault: false,
      controls: { polygon: true, trash: true },
      styles: getDrawStyles(),
    });
    map.addControl(draw, 'top-left');
    drawRef.current = draw;

    map.on('draw.create', (e) => {
      const feature = e.features[0];
      if (feature.geometry.type === 'Polygon') {
        const coords = feature.geometry.coordinates[0];
        const lons = coords.map(c => c[0]);
        const lats = coords.map(c => c[1]);
        const bbox = {
          min_lon: Math.min(...lons),
          max_lon: Math.max(...lons),
          min_lat: Math.min(...lats),
          max_lat: Math.max(...lats),
        };
        draw.deleteAll();
        setDrawMode(false);
        if (onCustomBBox) onCustomBBox(bbox);
      }
    });

    map.on('draw.delete', () => setDrawMode(false));

    map.on('load', () => {
      setMapLoaded(true);
      
      // Add terrain source - use free Terrarium tiles (AWS) - same as backend DEM
      if (show3D) {
        map.addSource('terrarium-dem', {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          tileSize: 256,
          maxzoom: 14,
        });
        map.setTerrain({ source: 'terrarium-dem', exaggeration: 1.5 });
      }

      // Add hazard overlay if we have data
      if (hazardImageUrl && regionData) {
        map.addSource('hazard-overlay', {
          type: 'image',
          url: hazardImageUrl,
          coordinates: [
            [regionData.bbox.min_lon, regionData.bbox.max_lat],
            [regionData.bbox.max_lon, regionData.bbox.max_lat],
            [regionData.bbox.max_lon, regionData.bbox.min_lat],
            [regionData.bbox.min_lon, regionData.bbox.min_lat],
          ],
        });
        map.addLayer({
          id: 'hazard-layer',
          type: 'raster',
          source: 'hazard-overlay',
          paint: { 'raster-opacity': 0.7, 'raster-resampling': 'linear' },
        });
      }

      // Add 3D buildings if regionData exists
      if (regionData) {
        addBuildingLayer(map, regionData);
        addShelterLayer(map, regionData);
        drawBBox(map, regionData.bbox);
      }
      if (zone) addZoneMarker(map, zone);
    });

    return () => {
      if (drawRef.current) map.removeControl(drawRef.current);
      map.remove();
      mapRef.current = null;
    };
  }, [onCustomBBox, show3D, regionData]);

  // Update hazard layer when simulation step changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !hazardImageUrl || !regionData) return;
    
    if (map.getSource('hazard-overlay')) {
      map.getSource('hazard-overlay').updateImage({
        url: hazardImageUrl,
        coordinates: [
          [regionData.bbox.min_lon, regionData.bbox.max_lat],
          [regionData.bbox.max_lon, regionData.bbox.max_lat],
          [regionData.bbox.max_lon, regionData.bbox.min_lat],
          [regionData.bbox.min_lon, regionData.bbox.min_lat],
        ],
      });
    }
  }, [hazardImageUrl, regionData, mapLoaded]);

  // Animation loop
  useEffect(() => {
    if (!isPlaying || !simulation) return;
    const maxStep = simulation.snapshots.length - 1;
    animationFrameRef.current = requestAnimationFrame(() => {
      setAnimationStep((prev) => (prev >= maxStep ? 0 : prev + 1));
    });
    return () => { if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current); };
  }, [isPlaying, simulation, setAnimationStep]);

  // 3D toggle
  const toggle3D = () => {
    const map = mapRef.current;
    if (!map) return;
    const new3D = !show3D;
    setShow3D(new3D);
    map.setPitch(new3D ? 45 : 0, { duration: 1000 });
    if (new3D) {
      map.setTerrain({ source: 'terrarium-dem', exaggeration: 1.5 });
    } else {
      map.setTerrain(null);
    }
  };

  const resetCamera = () => {
    const map = mapRef.current;
    if (!map || !regionData) return;
    map.flyTo({
      center: [(regionData.bbox.min_lon + regionData.bbox.max_lon) / 2, (regionData.bbox.min_lat + regionData.bbox.max_lat) / 2],
      zoom: 12,
      pitch: show3D ? 45 : 0,
      bearing: 0,
      duration: 1500,
    });
  };

  if (!mapLoaded) {
    return (
      <div className="map-container">
        <div ref={containerRef} className="absolute inset-0" />
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 backdrop-blur z-10">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-2"></div>
          <span className="text-sm text-muted">Loading 3D digital twin…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="map-container">
      <div ref={containerRef} className="absolute inset-0" />
      
      {/* Top-left: Hazard Legend & Controls */}
      <div className="absolute top-4 left-4 z-20 flex flex-col gap-2">
        <HazardLegend3D hazard={hazard} simulation={simulation} step={step} />
        <div className="bg-white/90 backdrop-blur p-2 rounded-lg shadow-sm border border-border flex gap-1">
          <button onClick={toggle3D} className="p-2 rounded hover:bg-blue-50" title={show3D ? 'Switch to 2D' : 'Switch to 3D'}>
            <Globe className={`w-5 h-5 ${show3D ? 'text-blue-600' : 'text-muted'}`} />
          </button>
          <button onClick={resetCamera} className="p-2 rounded hover:bg-blue-50" title="Reset camera">
            <RotateCcw className="w-5 h-5 text-muted" />
          </button>
          <button onClick={() => { const m = mapRef.current; if (m) { const np = Math.min(60, (m.getPitch() || 0) + 10); m.setPitch(np); setPitch(np); } }} className="p-2 rounded hover:bg-blue-50" title="Increase tilt">
            <Plus className="w-5 h-5 text-muted" />
          </button>
          <button onClick={() => { const m = mapRef.current; if (m) { const np = Math.max(0, (m.getPitch() || 0) - 10); m.setPitch(np); setPitch(np); } }} className="p-2 rounded hover:bg-blue-50" title="Decrease tilt">
            <Minus className="w-5 h-5 text-muted" />
          </button>
        </div>
      </div>

      {/* Top-right: Draw mode */}
      <div className="absolute top-4 right-4 z-20 flex flex-col gap-2">
        {!regionData && !drawMode && (
          <button onClick={() => setDrawMode(true)} className="bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border text-xs flex items-center gap-1.5 hover:bg-blue-50 hover:border-blue-200">
            <Edit3 className="w-4 h-4 text-blue-600" /> <span className="font-medium">Draw Custom Region</span>
          </button>
        )}
        {drawMode && (
          <div className="bg-white/95 backdrop-blur px-3 py-2 rounded-lg shadow-lg border border-blue-300 text-xs flex items-center gap-2">
            <span className="font-medium text-blue-700">Draw polygon</span> <span className="text-muted">around area</span>
            <button onClick={() => { drawRef.current?.deleteAll(); setDrawMode(false); }} className="ml-1 p-1 rounded hover:bg-red-50 text-red-600" title="Cancel">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Bottom-left: Layer Legend */}
      <div className="absolute bottom-4 left-4 z-20 flex flex-col gap-1">
        <LayerLegend showHazard={!!hazardImageUrl} showBuildings={!!regionData} showTerrain={show3D} />
      </div>

      {/* Bottom-right: Simulation time */}
      {simulation && (
        <div className="absolute bottom-4 right-4 z-20 bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium">Step {step} / {simulation.snapshots.length - 1}</span>
            <span className="text-muted">{simulation.snapshots[step]?.time_min?.toFixed(1)} min</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ========== Helper Functions ==========

function getDrawStyles() {
  return [
    { id: 'gl-draw-polygon-fill-inactive', type: 'fill', filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']], paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.1 } },
    { id: 'gl-draw-polygon-stroke-inactive', type: 'line', filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#3b82f6', 'line-width': 2, 'line-dasharray': [4, 2] } },
    { id: 'gl-draw-polygon-fill-active', type: 'fill', filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']], paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.2 } },
    { id: 'gl-draw-polygon-stroke-active', type: 'line', filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#3b82f6', 'line-width': 3 } },
    { id: 'gl-draw-polygon-vertex', type: 'circle', filter: ['all', ['==', '$type', 'Point'], ['==', 'meta', 'vertex']], paint: { 'circle-radius': 4, 'circle-color': '#3b82f6', 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' } },
  ];
}

function addBuildingLayer(map, regionData) {
  if (!regionData.buildings?.length) return;
  
  // Create GeoJSON from buildings with footprint
  const features = regionData.buildings
    .filter(b => b.footprint && b.footprint.length >= 3)
    .map(b => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [b.footprint] },
      properties: { height: b.height_m || 10, color: b.height_m > 15 ? '#8d6e63' : '#bcaaa4' },
    }));
  
  if (features.length === 0) return;
  
  if (map.getSource('buildings-3d')) {
    map.getSource('buildings-3d').setData({ type: 'FeatureCollection', features });
  } else {
    map.addSource('buildings-3d', { type: 'geojson', data: { type: 'FeatureCollection', features } });
    map.addLayer({
      id: 'buildings-3d',
      type: 'fill-extrusion',
      source: 'buildings-3d',
      paint: {
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': 0,
        'fill-extrusion-color': ['get', 'color'],
        'fill-extrusion-opacity': 0.8,
      },
    });
  }
}

function addShelterLayer(map, regionData) {
  const features = (regionData.candidate_shelters || []).map(s => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    properties: { name: s.name, capacity: s.capacity },
  }));
  
  if (features.length === 0) return;
  
  if (map.getSource('shelters')) {
    map.getSource('shelters').setData({ type: 'FeatureCollection', features });
  } else {
    map.addSource('shelters', { type: 'geojson', data: { type: 'FeatureCollection', features } });
    
    // Create shelter icon
    if (!map.hasImage('shelter-icon')) {
      const canvas = document.createElement('canvas');
      canvas.width = 40; canvas.height = 40;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#22c55e';
      ctx.beginPath(); ctx.arc(20, 20, 16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 18px Arial'; ctx.textAlign = 'center'; ctx.fillText('S', 20, 26);
      map.addImage('shelter-icon', canvas);
    }
    
    map.addLayer({
      id: 'shelters-layer',
      type: 'symbol',
      source: 'shelters',
      layout: {
        'icon-image': 'shelter-icon',
        'icon-size': 0.7,
        'icon-allow-overlap': true,
        'text-field': ['get', 'name'],
        'text-offset': [0, 1.8],
        'text-size': 10,
        'text-anchor': 'top',
      },
      paint: { 'text-color': '#166534', 'text-halo-color': '#fff', 'text-halo-width': 1 },
    });
  }
}

function drawBBox(map, bbox) {
  const coords = [[
    [bbox.min_lon, bbox.min_lat],
    [bbox.max_lon, bbox.min_lat],
    [bbox.max_lon, bbox.max_lat],
    [bbox.min_lon, bbox.max_lat],
    [bbox.min_lon, bbox.min_lat],
  ]];
  
  if (map.getSource('region-bbox')) {
    map.getSource('region-bbox').setData({ type: 'Feature', geometry: { type: 'Polygon', coordinates: coords } });
  } else {
    map.addSource('region-bbox', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'Polygon', coordinates: coords } } });
    map.addLayer({ id: 'bbox-fill', type: 'fill', source: 'region-bbox', paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.08 } });
    map.addLayer({ id: 'bbox-line', type: 'line', source: 'region-bbox', paint: { 'line-color': '#3b82f6', 'line-width': 3, 'line-dasharray': [6, 3] } });
  }
}

function addZoneMarker(map, zone) {
  const el = document.createElement('div');
  el.innerHTML = '<div style="width:32px;height:32px;background:#dc2626;border:3px solid white;border-radius:50%;box-shadow:0 2px 8px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;color:white;font-weight:bold;font-size:12px;animation:pulse 2s infinite;">📍</div>';
  new maplibregl.Marker(el).setLngLat([zone.center[1], zone.center[0]]).addTo(map);
}

function HazardLegend3D({ hazard, simulation, step }) {
  const colors = HAZARD_COLORS[hazard] || HAZARD_COLORS.flood;
  const snap = simulation?.snapshots?.[step];
  const maxIntensity = snap?.physical_max || 1;
  const unit = hazard === 'flood' ? 'm' : hazard === 'landslide' ? 'm' : hazard === 'cyclone' ? 'km/h' : 'intensity';
  
  return (
    <div className="bg-white/90 backdrop-blur p-2 rounded-lg shadow-sm border border-border min-w-[160px]">
      <div className="flex items-center gap-2 mb-1">
        <span className="w-3 h-3 rounded-full" style={{ backgroundColor: colors[2] }} />
        <span className="text-xs font-semibold capitalize">{hazard}</span>
      </div>
      <div className="flex gap-0.5 h-3 mb-1">
        {colors.map((c, i) => (
          <div key={i} className="flex-1 rounded-sm" style={{ background: `linear-gradient(to right, transparent, ${c})` }} />
        ))}
      </div>
      <div className="flex justify-between text-[9px] text-muted">
        <span>Low</span> <span>High ({maxIntensity?.toFixed(1) || '1'} {unit})</span>
      </div>
      {snap && (
        <div className="text-[10px] text-muted mt-1">
          Affected: {snap.affected_area_pct?.toFixed(1)}% | Max: {snap.physical_max?.toFixed(1)} {unit}
        </div>
      )}
    </div>
  );
}

function LayerLegend({ showHazard, showBuildings, showTerrain }) {
  const layers = [
    { label: 'Hazard intensity', active: showHazard, color: '#ef4444' },
    { label: '3D Buildings', active: showBuildings, color: '#8d6e63' },
    { label: 'Terrain (3D)', active: showTerrain, color: '#6b7280' },
    { label: 'Shelters', active: showBuildings, color: '#22c55e' },
    { label: 'Region boundary', active: true, color: '#3b82f6' },
  ];
  return (
    <div className="bg-white/90 backdrop-blur p-2 rounded-lg shadow-sm border border-border">
      <div className="text-xs font-semibold text-muted mb-1">LAYERS</div>
      <div className="space-y-1">
        {layers.map((l, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="w-3 h-3 rounded" style={{ backgroundColor: l.active ? l.color : '#cbd5e1' }} />
            <span className={l.active ? 'font-medium' : 'text-muted'}>{l.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}