import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';
import { useStore } from '../store';
import { Home, AlertTriangle, Users as UsersIcon, Building as BuildingIcon, MapPin, MapPin as MapPinIcon, X, Edit3 } from 'lucide-react';

const HAZARD_PAINT = {
  flood: { color: '#3b82f6', radius: 8, blur: 0.6 },
  landslide: { color: '#f59e0b', radius: 8, blur: 0.6 },
  cyclone: { color: '#8b5cf6', radius: 8, blur: 0.6 },
  wildfire: { color: '#ef4444', radius: 8, blur: 0.6 },
  earthquake: { color: '#dc2626', radius: 8, blur: 0.6 },
};

export function MapView({ regionData, zone, hazard, simulation, step, isPlaying, onCustomBBox }) {
  const mapRef = useRef(null);
  const containerRef = useRef(null);
  const agentMarkersRef = useRef([]);
  const shelterMarkersRef = useRef([]);
  const bboxLayerRef = useRef(null);
  const heatmapRef = useRef(null);
  const animationFrameRef = useRef(null);
  const store = useStore();
  const { setAnimationStep, setIsPlaying } = store;

  const [mapLoaded, setMapLoaded] = useState(false);
  const drawRef = useRef(null);
  const [drawMode, setDrawMode] = useState(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          raster: {
            type: 'raster',
            tiles: [`https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${import.meta.env.VITE_CARTO_API_KEY}`],
            tileSize: 256,
            minzoom: 0,
            maxzoom: 19,
          },
        },
        layers: [
          { id: 'basemap', type: 'raster', source: 'raster' },
        ],
      },
      center: zone ? [zone.center[1], zone.center[0]] : [77.2, 28.6],
      zoom: zone ? 12 : 5,
      minZoom: 4,
      maxZoom: 18,
      attributionControl: false,
    });

    mapRef.current = map;

    // Initialize Mapbox Draw for custom region selection
    const draw = new MapboxDraw({
      displayControlsDefault: false,
      controls: {
        polygon: true,
        trash: true,
      },
      styles: [
        // Draw polygon style
        {
          id: 'gl-draw-polygon-fill-inactive',
          type: 'fill',
          filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']],
          paint: {
            'fill-color': '#3b82f6',
            'fill-opacity': 0.1,
          },
        },
        {
          id: 'gl-draw-polygon-stroke-inactive',
          type: 'line',
          filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']],
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#3b82f6',
            'line-width': 2,
            'line-dasharray': [4, 2],
          },
        },
        // Active draw style
        {
          id: 'gl-draw-polygon-fill-active',
          type: 'fill',
          filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']],
          paint: {
            'fill-color': '#3b82f6',
            'fill-opacity': 0.2,
          },
        },
        {
          id: 'gl-draw-polygon-stroke-active',
          type: 'line',
          filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']],
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#3b82f6',
            'line-width': 3,
          },
        },
        // Vertex points
        {
          id: 'gl-draw-polygon-vertex',
          type: 'circle',
          filter: ['all', ['==', '$type', 'Point'], ['==', 'meta', 'vertex']],
          paint: {
            'circle-radius': 4,
            'circle-color': '#3b82f6',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff',
          },
        },
      ],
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
        // Delete the drawn polygon after extracting bbox
        draw.deleteAll();
        setDrawMode(false);
        if (onCustomBBox) onCustomBBox(bbox);
      }
    });

    map.on('draw.delete', () => {
      setDrawMode(false);
    });

    map.on('load', () => {
      setMapLoaded(true);
      if (regionData) drawBBox(map, regionData.bbox);
      addShelterMarkers(map, regionData);
      if (zone) addZoneMarker(map, zone);
    });

    return () => {
      if (drawRef.current) {
        map.removeControl(drawRef.current);
      }
      map.remove();
      mapRef.current = null;
    };
  }, [onCustomBBox]);

  // Draw/update bounding box
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !regionData || !mapLoaded) return;
    drawBBox(map, regionData.bbox);
  }, [regionData, mapLoaded]);

  // Add zone marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zone || !mapLoaded) return;
    addZoneMarker(map, zone);
    map.flyTo({ center: zone.center, zoom: 12, duration: 1500 });
  }, [zone, mapLoaded]);

  // Add shelter markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !regionData || !mapLoaded) return;
    addShelterMarkers(map, regionData);
  }, [regionData, mapLoaded]);

  // Animate agents on simulation step change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !simulation || !mapLoaded) return;

    const snap = simulation.snapshots[step];
    if (!snap) return;

    updateAgentMarkers(map, snap.agents, regionData);
  }, [simulation, step, regionData, mapLoaded]);

  // Animation loop
  useEffect(() => {
    if (!isPlaying || !simulation) return;

    const maxStep = simulation.snapshots.length - 1;
    animationFrameRef.current = requestAnimationFrame(() => {
      setAnimationStep((prev) => (prev >= maxStep ? 0 : prev + 1));
    });

    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [isPlaying, simulation, setAnimationStep]);

  // Cleanup markers on unmount
  useEffect(() => {
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      agentMarkersRef.current.forEach((m) => m.remove());
      shelterMarkersRef.current.forEach((m) => m.remove());
      if (bboxLayerRef.current) bboxLayerRef.current.remove();
      if (heatmapRef.current) heatmapRef.current.remove();
    };
  }, []);

  return (
    <div className="map-container">
      <div ref={containerRef} className="absolute inset-0" />
      {!mapLoaded && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 backdrop-blur z-10">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-2"></div>
          <span className="text-sm text-muted">Loading map…</span>
        </div>
      )}
      <div className="absolute top-4 left-4 z-20 flex flex-col gap-2">
        <MapLegend hazard={hazard} />
      </div>
      <div className="absolute top-4 right-4 z-20 flex flex-col gap-2">
        {!regionData && !drawMode && (
          <button
            onClick={() => setDrawMode(true)}
            className="bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border text-xs flex items-center gap-1.5 hover:bg-blue-50 hover:border-blue-200 transition-colors"
            title="Draw a custom region on the map"
          >
            <Edit3 className="w-4 h-4 text-blue-600" />
            <span className="font-medium">Draw Custom Region</span>
          </button>
        )}
        {drawMode && (
          <div className="bg-white/95 backdrop-blur px-3 py-2 rounded-lg shadow-lg border border-blue-300 text-xs flex items-center gap-2">
            <span className="font-medium text-blue-700">Draw a polygon</span>
            <span className="text-muted">around your area</span>
            <button
              onClick={() => {
                drawRef.current?.deleteAll();
                setDrawMode(false);
              }}
              className="ml-1 p-1 rounded hover:bg-red-50 text-red-600"
              title="Cancel drawing"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
      <div className="absolute bottom-4 left-4 z-20 flex flex-col gap-1">
        <div className="bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border text-xs">
          <Home className="w-4 h-4 inline mr-1.5 text-muted" /> <span className="font-medium">Shelters</span>
        </div>
        <div className="bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border text-xs">
          <UsersIcon className="w-4 h-4 inline mr-1.5 text-blue-600" /> <span className="font-medium">Residents / Vehicles</span>
        </div>
        <div className="bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border text-xs">
          <MapPin className="w-4 h-4 inline mr-1.5 text-disaster-600" /> <span className="font-medium">Selected Zone</span>
        </div>
      </div>
    </div>
  );
}

function MapLegend({ hazard }) {
  const colors = {
    flood: '#3b82f6',
    landslide: '#f59e0b',
    cyclone: '#8b5cf6',
    wildfire: '#ef4444',
    earthquake: '#dc2626',
  };
  return (
    <div className="bg-white/90 backdrop-blur px-3 py-2 rounded-lg shadow-sm border border-border">
      <div className="flex items-center gap-2 mb-1">
        <span className="w-3 h-3 rounded-full" style={{ backgroundColor: colors[hazard] || '#64748b' }} />
        <span className="text-xs font-medium">{hazard ? hazard.charAt(0).toUpperCase() + hazard.slice(1) : 'Hazard'} intensity</span>
      </div>
      <div className="flex gap-1 h-1">
        {[0, 0.25, 0.5, 0.75, 1].map((t, i) => (
          <div
            key={i}
            className="h-1 flex-1 rounded-sm"
            style={{
              background: `linear-gradient(to right, rgba(0,0,0,0), ${colors[hazard] || '#64748b'})`,
              opacity: Math.min(1, t * 1.4),
            }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[10px] text-muted mt-0.5">
        <span>Low</span>
        <span>High</span>
      </div>
    </div>
  );
}

function drawBBox(map, bbox) {
  // Remove existing
  if (map.getSource('region-bbox')) {
    map.getSource('region-bbox').setData({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [bbox.min_lon, bbox.min_lat],
          [bbox.max_lon, bbox.min_lat],
          [bbox.max_lon, bbox.max_lat],
          [bbox.min_lon, bbox.max_lat],
          [bbox.min_lon, bbox.min_lat],
        ]],
      },
      properties: {},
    });
    return;
  }

  map.addSource('region-bbox', {
    type: 'geojson',
    data: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [bbox.min_lon, bbox.min_lat],
          [bbox.max_lon, bbox.min_lat],
          [bbox.max_lon, bbox.max_lat],
          [bbox.min_lon, bbox.max_lat],
          [bbox.min_lon, bbox.min_lat],
        ]],
      },
      properties: {},
    },
  });

  map.addLayer({
    id: 'region-bbox-fill',
    type: 'fill',
    source: 'region-bbox',
    paint: {
      'fill-color': '#3b82f6',
      'fill-opacity': 0.1,
    },
  });

  map.addLayer({
    id: 'region-bbox-line',
    type: 'line',
    source: 'region-bbox',
    paint: {
      'line-color': '#3b82f6',
      'line-width': 3,
      'line-dasharray': [4, 2],
    },
  });
}

function addZoneMarker(map, zone) {
  // Remove existing zone marker
  const existing = document.querySelector('.zone-marker');
  if (existing) existing.remove();

  const el = document.createElement('div');
  el.className = 'zone-marker';
  el.style.cssText = `
    width: 28px; height: 28px;
    background: #dc2626;
    border: 3px solid white;
    border-radius: 50%;
    box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    display: flex; align-items: center; justify-content: center;
    color: white; font-weight: bold; font-size: 10px;
    animation: pulse-zone 2s infinite;
  `;
  el.textContent = '●';

  new maplibregl.Marker(el)
    .setLngLat([zone.center[1], zone.center[0]])
    .addTo(map);
}

function addShelterMarkers(map, regionData) {
  // Clear existing
  shelterMarkersRef.current.forEach((m) => m.remove());
  shelterMarkersRef.current = [];

  (regionData.candidate_shelters || []).forEach((shelter) => {
    const el = document.createElement('div');
    el.className = 'shelter-marker';
    el.style.cssText = `
      width: 24px; height: 24px;
      background: #22c55e;
      border: 2px solid white;
      border-radius: 50%;
      box-shadow: 0 1px 4px rgba(0,0,0,0.3);
      display: flex; align-items: center; justify-content: center;
      color: white; font-weight: bold; font-size: 9px;
    `;
    el.textContent = 'S';
    el.title = `${shelter.name} (cap: ${shelter.capacity})`;

    const marker = new maplibregl.Marker(el)
      .setLngLat([shelter.lon, shelter.lat])
      .setPopup(new maplibregl.Popup({ offset: 25 }).setHTML(`<strong>${shelter.name}</strong><br/>Capacity: ${shelter.capacity}`))
      .addTo(map);
    shelterMarkersRef.current.push(marker);
  });
}

function updateAgentMarkers(map, agents, regionData) {
  // Clear existing agent markers
  agentMarkersRef.current.forEach((m) => m.remove());
  agentMarkersRef.current = [];

  const colorByKind = {
    resident: '#3b82f6',
    vehicle: '#f59e0b',
    rescue: '#10b981',
  };

  const statusOpacity = {
    waiting: 0.5,
    evacuating: 1.0,
    safe: 0.7,
    trapped: 1.0,
    rescued: 0.6,
    responding: 1.0,
  };

  agents.forEach((agent) => {
    const el = document.createElement('div');
    const size = agent.kind === 'rescue' ? 20 : agent.kind === 'vehicle' ? 14 : 10;
    el.style.cssText = `
      width: ${size}px; height: ${size}px;
      background: ${colorByKind[agent.kind] || '#64748b'};
      border: 2px solid white;
      border-radius: 50%;
      box-shadow: 0 1px 3px rgba(0,0,0,0.3);
      opacity: ${statusOpacity[agent.status] || 1};
    `;

    const marker = new maplibregl.Marker(el)
      .setLngLat([agent.lon, agent.lat])
      .addTo(map);
    agentMarkersRef.current.push(marker);
  });
}
