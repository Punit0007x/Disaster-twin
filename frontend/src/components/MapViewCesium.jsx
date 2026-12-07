import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import * as Cesium from 'cesium';
import {
  Globe,
  Layers,
  Eye,
  EyeOff,
  Maximize2,
  Compass,
  Building2,
  Users,
  Shield,
  MapPin,
  Sparkles,
  Mountain,
  Flame,
  Waves,
  Wind,
  Activity,
  Edit3,
  X,
  Play,
  Pause,
  RotateCcw,
  ArrowUp,
  ArrowDown,
  RotateCw,
  ZoomIn,
  ZoomOut,
  MousePointer,
  Move3d,
  Tag,
  SkipBack,
  SkipForward,
  AlertTriangle,
  CloudRain,
  Sun,
  Moon,
  Zap,
  FileText,
  Bell,
  Crosshair,
  PlusCircle,
  Ban,
  Info,
  Trash2,
  Navigation,
} from 'lucide-react';

const HAZARD_PALETTES = {
  flood: ['#0d47a1', '#1976d2', '#42a5f5', '#90caf9', '#e3f2fd'],
  landslide: ['#bf360c', '#e64a19', '#ff7043', '#ffab91', '#fbe9e7'],
  cyclone: ['#4a148c', '#7b1fa2', '#ab47bc', '#ce93d8', '#f3e5f5'],
  wildfire: ['#b71c1c', '#d32f2f', '#f44336', '#ff8a65', '#ffccbc'],
  earthquake: ['#4e342e', '#6d4c41', '#8d6e63', '#bcaaa4', '#efebe9'],
};

const CARTO_KEY = import.meta.env.VITE_CARTO_API_KEY || 'cb1_5ihc_1_d56e9520e5f998a6ffbb9ff5';

export function MapViewCesium({
  regionData,
  zone,
  hazard = 'flood',
  simulation,
  step = 0,
  isPlaying = false,
  playSpeed = 1,
  setPlaySpeed,
  setIsPlaying,
  setAnimationStep,
  isSimulating = false,
  isLoadingRegion = false,
  onCustomBBox,
  liveFires = [],
  liveEarthquakes = [],
  liveRiverGauges = [],
  isWeatherEffectsEnabled = true,
  onToggleWeatherEffects,
  lightingMode = 'day',
  onSetLightingMode,
  mapToolMode = 'inspect',
  onChangeMapToolMode,
  customShelters = [],
  onAddCustomShelter,
  closedEdgeIds = [],
  onToggleClosedEdge,
  customEpicenter = null,
  onSetCustomEpicenter,
  inspectedFeature = null,
  onInspectFeature,
  onClearInterventions,
  flyTarget = null,
}) {
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const rainStageRef = useRef(null);

  // Layer & Primitive references
  const baseLayerRef = useRef(null);
  const overlayLayersRef = useRef([]);
  const entitiesRef = useRef({
    buildings: [], // [{ entity, row, col, baseColor, tier, meta }]
    shelters: [],
    customShelters: [],
    facilities: [],
    rescueMissions: [],
    evacRoutes: [],
    manualRoadblocks: [],
    epicenterMarker: null,
    hazardEntity: null,
    waterPlane: null,
    regionBoundary: null,
    drawPreview: null,
    blockedRoads: [],
    liveFeeds: [],
  });
  const agentPrimitivesRef = useRef(null);
  const drawHandlerRef = useRef(null);
  const inspectHandlerRef = useRef(null);
  // Keep the latest callback in a ref so the draw handler stays stable across
  // App re-renders (simulation playback re-renders App every frame).
  const onCustomBBoxRef = useRef(onCustomBBox);
  useEffect(() => {
    onCustomBBoxRef.current = onCustomBBox;
  }, [onCustomBBox]);

  // UI state
  const [isViewerReady, setIsViewerReady] = useState(false);
  const [basemap, setBasemap] = useState('satellite'); // 'satellite' | 'carto' | 'osm'
  const [showRoadsAndLabels, setShowRoadsAndLabels] = useState(true);
  const [terrainExaggeration, setTerrainExaggeration] = useState(2.0);
  const [mouseMode, setMouseMode] = useState('orbit'); // 'orbit' | 'pan'
  const [showLayersMenu, setShowLayersMenu] = useState(false);
  const [showCameraPad, setShowCameraPad] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [layerVisibility, setLayerVisibility] = useState({
    buildings: true,
    hazard: true,
    shelters: true,
    agents: true,
    blockedRoads: true,
    evacRoutes: true,
  });

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawPointA, setDrawPointA] = useState(null);
  const [drawStatusMsg, setDrawStatusMsg] = useState('');
  const drawStateRef = useRef({ startPoint: null, currentPoint: null, isMouseDown: false });

  // 1. Helper to setup imagery layers safely
  const setupImagery = useCallback(async (viewer, basemapType, includeLabels) => {
    if (!viewer || viewer.isDestroyed()) return;

    try {
      viewer.imageryLayers.removeAll();
    } catch {
      return;
    }
    overlayLayersRef.current = [];

    let baseProvider = null;

    if (basemapType === 'satellite') {
      try {
        baseProvider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
          'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'
        );
      } catch (e) {
        console.warn('Fallback satellite to Carto:', e);
        baseProvider = new Cesium.UrlTemplateImageryProvider({
          url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${CARTO_KEY}`,
          maximumLevel: 19,
        });
      }
    } else if (basemapType === 'carto') {
      baseProvider = new Cesium.UrlTemplateImageryProvider({
        url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${CARTO_KEY}`,
        maximumLevel: 19,
      });
    } else {
      baseProvider = new Cesium.UrlTemplateImageryProvider({
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        maximumLevel: 19,
      });
    }

    if (!viewer || viewer.isDestroyed()) return;

    try {
      baseLayerRef.current = viewer.imageryLayers.addImageryProvider(baseProvider);
    } catch {
      return;
    }

    // Overlay transparent roads, street names, and place labels
    if (includeLabels) {
      try {
        const roadsProvider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
          'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer'
        );
        if (!viewer || viewer.isDestroyed()) return;
        const roadsLayer = viewer.imageryLayers.addImageryProvider(roadsProvider);
        overlayLayersRef.current.push(roadsLayer);
      } catch (e) {
        console.warn('Roads overlay error:', e);
      }

      try {
        const placesProvider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
          'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer'
        );
        if (!viewer || viewer.isDestroyed()) return;
        const placesLayer = viewer.imageryLayers.addImageryProvider(placesProvider);
        overlayLayersRef.current.push(placesLayer);
      } catch (e) {
        if (!viewer || viewer.isDestroyed()) return;
        try {
          const cartoLabels = new Cesium.UrlTemplateImageryProvider({
            url: `https://basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png?key=${CARTO_KEY}`,
            maximumLevel: 19,
          });
          const l = viewer.imageryLayers.addImageryProvider(cartoLabels);
          overlayLayersRef.current.push(l);
        } catch {}
      }
    }
  }, []);

  // 2. Configure Mouse Controls for intuitive 3D camera navigation
  const applyCameraControls = useCallback((viewer, mode) => {
    if (!viewer || viewer.isDestroyed()) return;
    try {
      const controller = viewer.scene.screenSpaceCameraController;
      controller.enableInputs = true;
      controller.enableTilt = true;
      controller.enableRotate = true;
      controller.enableTranslate = true;
      controller.enableZoom = true;

      if (mode === 'orbit') {
        controller.tiltEventTypes = [
          Cesium.CameraEventType.LEFT_DRAG,
          Cesium.CameraEventType.RIGHT_DRAG,
          Cesium.CameraEventType.PINCH,
        ];
        controller.rotateEventTypes = [
          Cesium.CameraEventType.LEFT_DRAG,
          Cesium.CameraEventType.MIDDLE_DRAG,
        ];
        controller.translateEventTypes = [
          Cesium.CameraEventType.RIGHT_DRAG,
          {
            eventType: Cesium.CameraEventType.LEFT_DRAG,
            modifier: Cesium.KeyboardEventModifier.SHIFT,
          },
        ];
      } else {
        controller.rotateEventTypes = [Cesium.CameraEventType.LEFT_DRAG];
        controller.translateEventTypes = [Cesium.CameraEventType.LEFT_DRAG];
        controller.tiltEventTypes = [
          Cesium.CameraEventType.RIGHT_DRAG,
          Cesium.CameraEventType.MIDDLE_DRAG,
          Cesium.CameraEventType.PINCH,
        ];
      }
    } catch (e) {
      console.warn('applyCameraControls caught:', e);
    }
  }, []);

  // 3. Initialize Cesium Viewer once
  useEffect(() => {
    if (!containerRef.current) return;
    if (viewerRef.current && !viewerRef.current.isDestroyed()) return;

    try {
      containerRef.current.innerHTML = '';

      const ionToken = import.meta.env.VITE_CESIUM_ION_TOKEN;
      if (ionToken && !ionToken.includes('your_cesium_ion_token')) {
        Cesium.Ion.defaultAccessToken = ionToken;
      }

      const initialBaseProvider = new Cesium.UrlTemplateImageryProvider({
        url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${CARTO_KEY}`,
        maximumLevel: 19,
      });

      const viewer = new Cesium.Viewer(containerRef.current, {
        baseLayer: new Cesium.ImageryLayer(initialBaseProvider),
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        animation: false,
        timeline: false,
        fullscreenButton: false,
        vrButton: false,
        infoBox: false,
        selectionIndicator: false,
        shadows: false,
      });

      // 3D Globe & Elevation Settings
      viewer.scene.globe.depthTestAgainstTerrain = true;
      viewer.scene.globe.enableLighting = true;
      viewer.scene.globe.terrainExaggeration = 2.0;
      viewer.scene.globe.showGroundAtmosphere = true;

      // Load High-Res World 3D Terrain
      const hasValidIonToken = ionToken && !ionToken.includes('your_cesium_ion_token');

      if (hasValidIonToken) {
        try {
          const worldTerrain = Cesium.Terrain.fromWorldTerrain({
            requestVertexNormals: true,
            requestWaterMask: true,
          });
          viewer.scene.setTerrain(worldTerrain);
        } catch (e) {
          console.warn('Cesium Ion terrain error:', e);
        }
      } else {
        Cesium.ArcGISTiledElevationTerrainProvider.fromUrl(
          'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer'
        ).then((arcgisTerrain) => {
          if (!viewer || viewer.isDestroyed()) return;
          try {
            viewer.terrainProvider = arcgisTerrain;
          } catch (err) {
            console.warn('Could not assign terrainProvider:', err);
          }
        }).catch((err) => {
          console.warn('ArcGIS terrain load exception:', err);
        });
      }

      // Upgrade to Satellite + Road labels
      setupImagery(viewer, 'satellite', true);

      // Apply initial camera controls
      applyCameraControls(viewer, 'orbit');

      // Default camera view over India
      viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(78.9629, 20.5937, 3500000),
        orientation: {
          heading: Cesium.Math.toRadians(0),
          pitch: Cesium.Math.toRadians(-55),
          roll: 0.0,
        },
      });

      viewerRef.current = viewer;
      setIsViewerReady(true);
    } catch (err) {
      console.error('Cesium Viewer Initialization Error:', err);
    }

    return () => {
      if (viewerRef.current && !viewerRef.current.isDestroyed()) {
        try {
          viewerRef.current.destroy();
        } catch (e) {
          console.warn('Viewer destroy caught:', e);
        }
      }
      agentPrimitivesRef.current = null;
      viewerRef.current = null;
      setIsViewerReady(false);
    };
  }, []);

  // Update mouse mode when toggled
  useEffect(() => {
    if (viewerRef.current && !viewerRef.current.isDestroyed()) {
      applyCameraControls(viewerRef.current, mouseMode);
    }
  }, [mouseMode, applyCameraControls]);

  // Update Basemap & Road Labels
  const handleBasemapChange = (type) => {
    setBasemap(type);
    if (viewerRef.current && !viewerRef.current.isDestroyed()) {
      setupImagery(viewerRef.current, type, showRoadsAndLabels);
    }
  };

  const handleToggleLabels = () => {
    const next = !showRoadsAndLabels;
    setShowRoadsAndLabels(next);
    if (viewerRef.current && !viewerRef.current.isDestroyed()) {
      setupImagery(viewerRef.current, basemap, next);
    }
  };

  // Terrain Exaggeration Cycle
  const cycleTerrainExaggeration = () => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const next =
      terrainExaggeration === 1.5
        ? 2.5
        : terrainExaggeration === 2.5
        ? 3.5
        : terrainExaggeration === 3.5
        ? 1.0
        : 1.5;
    setTerrainExaggeration(next);
    try {
      viewer.scene.globe.terrainExaggeration = next;
    } catch {}
  };

  // 4. Update Region Elements (Boundary, 3D Extruded Buildings, Shelters)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      // Clean previous entities
      entitiesRef.current.buildings.forEach((bObj) => {
        try { viewer.entities.remove(bObj.entity || bObj); } catch {}
      });
      entitiesRef.current.buildings = [];

      entitiesRef.current.shelters.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.shelters = [];

      if (entitiesRef.current.regionBoundary) {
        try { viewer.entities.remove(entitiesRef.current.regionBoundary); } catch {}
        entitiesRef.current.regionBoundary = null;
      }

      if (entitiesRef.current.hazardEntity) {
        try { viewer.entities.remove(entitiesRef.current.hazardEntity); } catch {}
        entitiesRef.current.hazardEntity = null;
      }

      if (!regionData) {
        if (zone && zone.center && Array.isArray(zone.center) && zone.center.length >= 2) {
          const lat = Number(zone.center[0]);
          const lon = Number(zone.center[1]);
          if (!isNaN(lat) && !isNaN(lon)) {
            viewer.camera.flyTo({
              destination: Cesium.Cartesian3.fromDegrees(lon, lat, 10000),
              orientation: {
                heading: Cesium.Math.toRadians(0),
                pitch: Cesium.Math.toRadians(-38),
                roll: 0,
              },
              duration: 2.0,
            });
          }
        }
        return;
      }

      const { bbox, buildings = [], candidate_shelters = [] } = regionData;

      // Add Region Boundary
      if (bbox && typeof bbox.min_lon === 'number' && !isNaN(bbox.min_lon)) {
        const rectangle = Cesium.Rectangle.fromDegrees(
          bbox.min_lon,
          bbox.min_lat,
          bbox.max_lon,
          bbox.max_lat
        );

        entitiesRef.current.regionBoundary = viewer.entities.add({
          rectangle: {
            coordinates: rectangle,
            material: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.08),
            classificationType: Cesium.ClassificationType.TERRAIN,
          },
          polyline: {
            positions: Cesium.Cartesian3.fromDegreesArray([
              bbox.min_lon, bbox.min_lat,
              bbox.max_lon, bbox.min_lat,
              bbox.max_lon, bbox.max_lat,
              bbox.min_lon, bbox.max_lat,
              bbox.min_lon, bbox.min_lat,
            ]),
            width: 3,
            material: Cesium.Color.fromCssColorString('#0284c7'),
            clampToGround: true,
          },
        });
      }

      // Add 3D Extruded Buildings
      if (buildings && buildings.length > 0) {
        const buildingEntities = [];
        const buildingLimit = Math.min(buildings.length, 300);

        buildings.slice(0, buildingLimit).forEach((b) => {
          let coords = [];
          if (b.footprint && b.footprint.length >= 3) {
            b.footprint.forEach(([lon, lat]) => {
              if (typeof lon === 'number' && typeof lat === 'number' && !isNaN(lon) && !isNaN(lat)) {
                coords.push(lon, lat);
              }
            });
          } else if (typeof b.lon === 'number' && typeof b.lat === 'number' && !isNaN(b.lon) && !isNaN(b.lat)) {
            const d = 0.00012; // ~13m box
            coords = [
              b.lon - d, b.lat - d,
              b.lon + d, b.lat - d,
              b.lon + d, b.lat + d,
              b.lon - d, b.lat + d,
            ];
          }

          if (coords.length >= 6 && coords.every((c) => typeof c === 'number' && !isNaN(c))) {
            let color = '#cbd5e1';
            if (b.type === 'hospital') color = '#ef4444';
            else if (b.type === 'school') color = '#f59e0b';
            else if (b.type === 'commercial') color = '#06b6d4';
            else if (b.type === 'residential') color = '#94a3b8';

            const height = b.height_m && b.height_m > 3 ? b.height_m : 16;

            try {
              const entity = viewer.entities.add({
                properties: { kind: 'building', meta: b },
                polygon: {
                  hierarchy: Cesium.Cartesian3.fromDegreesArray(coords),
                  height: 0,
                  heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                  extrudedHeight: height,
                  extrudedHeightReference: Cesium.HeightReference.RELATIVE_TO_GROUND,
                  material: Cesium.Color.fromCssColorString(color).withAlpha(0.9),
                },
              });
              buildingEntities.push({
                entity,
                row: b.row,
                col: b.col,
                baseColor: color,
                tier: 'safe',
                meta: b,
              });
            } catch {
              // skip
            }
          }
        });
        entitiesRef.current.buildings = buildingEntities;
      }

      // Add Shelters as 3D Billboards
      if (candidate_shelters && candidate_shelters.length > 0) {
        const shelterEntities = [];
        candidate_shelters.forEach((s) => {
          if (typeof s.lon === 'number' && typeof s.lat === 'number' && !isNaN(s.lon) && !isNaN(s.lat)) {
            try {
              const entity = viewer.entities.add({
                properties: { kind: 'shelter', meta: s },
                position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat),
                point: {
                  pixelSize: 14,
                  color: Cesium.Color.fromCssColorString('#10b981'),
                  outlineColor: Cesium.Color.WHITE,
                  outlineWidth: 3,
                  heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                },
                label: {
                  text: `🏥 ${s.name || 'Shelter'} (${s.capacity || 100})`,
                  font: 'bold 11px sans-serif',
                  fillColor: Cesium.Color.WHITE,
                  showBackground: true,
                  backgroundColor: Cesium.Color.fromCssColorString('#064e3b').withAlpha(0.88),
                  verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                  pixelOffset: new Cesium.Cartesian2(0, -14),
                  heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                },
              });
              shelterEntities.push(entity);
            } catch {}
          }
        });
        entitiesRef.current.shelters = shelterEntities;
      }

      // Fly camera to region in 3D perspective
      if (bbox) {
        const centerLon = (bbox.min_lon + bbox.max_lon) / 2;
        const centerLat = (bbox.min_lat + bbox.max_lat) / 2;
        if (!isNaN(centerLon) && !isNaN(centerLat)) {
          const range = Math.max(
            (bbox.max_lon - bbox.min_lon) * 111000 * 1.4,
            (bbox.max_lat - bbox.min_lat) * 111000 * 1.4,
            5000
          );

          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(centerLon, centerLat - 0.025, range),
            orientation: {
              heading: Cesium.Math.toRadians(0),
              pitch: Cesium.Math.toRadians(-35),
              roll: 0.0,
            },
            duration: 2.2,
          });
        }
      }
    } catch (e) {
      console.warn('Region update caught error:', e);
    }
  }, [regionData, zone, isViewerReady]);

  // 5. Generate Simulation Hazard Texture for 3D ground draping
  const hazardCanvas = useMemo(() => {
    if (!simulation || !simulation.snapshots?.[step]) return null;
    const snap = simulation.snapshots[step];
    if (!snap.hazard_grid || snap.hazard_grid.length === 0) return null;

    const grid = snap.hazard_grid;
    const rows = grid.length;
    const cols = grid[0].length;
    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(cols, rows);
    const palette = HAZARD_PALETTES[hazard] || HAZARD_PALETTES.flood;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const val = grid[r][c];
        const idx = (r * cols + c) * 4;
        if (val > 0.03) {
          const colorIdx = Math.min(
            Math.floor(val * (palette.length - 1)),
            palette.length - 1
          );
          const hex = palette[colorIdx];
          imgData.data[idx] = parseInt(hex.slice(1, 3), 16);
          imgData.data[idx + 1] = parseInt(hex.slice(3, 5), 16);
          imgData.data[idx + 2] = parseInt(hex.slice(5, 7), 16);
          // Modulate alpha by hazard intensity
          imgData.data[idx + 3] = Math.min(240, Math.floor(val * 240 + 35));
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }, [simulation, step, hazard]);

  // 6. Smoothly Update Hazard draped overlay on 3D terrain
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      if (!hazardCanvas || !regionData?.bbox || !layerVisibility.hazard) {
        if (entitiesRef.current.hazardEntity) {
          try { viewer.entities.remove(entitiesRef.current.hazardEntity); } catch {}
          entitiesRef.current.hazardEntity = null;
        }
        return;
      }

      const { bbox } = regionData;
      const rectangle = Cesium.Rectangle.fromDegrees(
        bbox.min_lon,
        bbox.min_lat,
        bbox.max_lon,
        bbox.max_lat
      );

      if (entitiesRef.current.hazardEntity) {
        // Smoothly update material image without tearing down the entity!
        entitiesRef.current.hazardEntity.rectangle.material = new Cesium.ImageMaterialProperty({
          image: hazardCanvas,
          transparent: true,
        });
        entitiesRef.current.hazardEntity.show = true;
      } else {
        entitiesRef.current.hazardEntity = viewer.entities.add({
          rectangle: {
            coordinates: rectangle,
            material: new Cesium.ImageMaterialProperty({
              image: hazardCanvas,
              transparent: true,
            }),
            classificationType: Cesium.ClassificationType.TERRAIN,
          },
        });
      }
    } catch (e) {
      console.warn('Hazard entity caught error:', e);
    }
  }, [hazardCanvas, regionData, layerVisibility.hazard, isViewerReady]);

  // 7. Update Evacuation Agents Live on 3D Ground
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      if (!simulation || !simulation.snapshots?.[step] || !layerVisibility.agents) {
        if (agentPrimitivesRef.current && !agentPrimitivesRef.current.isDestroyed()) {
          try { viewer.scene.primitives.remove(agentPrimitivesRef.current); } catch {}
        }
        agentPrimitivesRef.current = null;
        return;
      }

      const snap = simulation.snapshots[step];
      if (!snap.agents || snap.agents.length === 0) return;

      if (!agentPrimitivesRef.current || agentPrimitivesRef.current.isDestroyed()) {
        agentPrimitivesRef.current = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
      }
      const collection = agentPrimitivesRef.current;
      collection.removeAll();

      const agents = snap.agents;
      const maxAgentsToRender = Math.min(agents.length, 1200);
      const bbox = regionData?.bbox;
      const elevGrid = regionData?.elevation_grid;
      const rows = regionData?.rows || 48;
      const cols = regionData?.cols || 48;

      for (let i = 0; i < maxAgentsToRender; i++) {
        const a = agents[i];
        const aLon = typeof a.lon === 'number' ? a.lon : a.x;
        const aLat = typeof a.lat === 'number' ? a.lat : a.y;
        if (typeof aLon === 'number' && typeof aLat === 'number' && !isNaN(aLon) && !isNaN(aLat)) {
          let color = Cesium.Color.ORANGE;
          let size = 6;
          if (a.status === 'safe' || a.status === 'rescued') {
            color = Cesium.Color.LIME;
            size = 7;
          } else if (a.status === 'trapped') {
            color = Cesium.Color.RED;
            size = 8;
          }

          // Sample elevation grid height so points sit visibly on 3D terrain
          let groundAlt = 15;
          if (bbox && elevGrid && elevGrid.length > 0) {
            const rf = (bbox.max_lat - aLat) / Math.max(1e-9, bbox.max_lat - bbox.min_lat);
            const cf = (aLon - bbox.min_lon) / Math.max(1e-9, bbox.max_lon - bbox.min_lon);
            const r = Math.min(rows - 1, Math.max(0, Math.round(rf * (rows - 1))));
            const c = Math.min(cols - 1, Math.max(0, Math.round(cf * (cols - 1))));
            const cellElev = Number(elevGrid[r]?.[c] ?? 0);
            groundAlt = Math.max(0, cellElev) * terrainExaggeration + 5;
          }

          collection.add({
            position: Cesium.Cartesian3.fromDegrees(aLon, aLat, groundAlt),
            pixelSize: size,
            color: color,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 1.5,
            disableDepthTestDistance: 5000,
          });
        }
      }
    } catch (e) {
      console.warn('Agents primitive caught error:', e?.message || e);
    }
  }, [simulation, step, layerVisibility.agents, regionData, terrainExaggeration, isViewerReady]);

  // 8. Highlight Blocked Roads on Terrain in Real Time
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      entitiesRef.current.blockedRoads.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.blockedRoads = [];

      if (!simulation || !simulation.snapshots?.[step] || !regionData?.edges || !layerVisibility.blockedRoads) {
        return;
      }

      const snap = simulation.snapshots[step];
      const blockedSet = new Set(snap.blocked_edges || []);
      if (blockedSet.size === 0) return;

      const edgeMap = new Map();
      regionData.edges.forEach((e) => edgeMap.set(e.id, e));

      const added = [];
      blockedSet.forEach((edgeId) => {
        const edge = edgeMap.get(edgeId);
        if (edge && edge.coords && edge.coords.length >= 2) {
          const flat = [];
          edge.coords.forEach(([lat, lon]) => flat.push(lon, lat));
          if (flat.length >= 4) {
            try {
              const ent = viewer.entities.add({
                polyline: {
                  positions: Cesium.Cartesian3.fromDegreesArray(flat),
                  width: 5,
                  material: Cesium.Color.RED.withAlpha(0.85),
                  clampToGround: true,
                },
              });
              added.push(ent);
            } catch {}
          }
        }
      });
      entitiesRef.current.blockedRoads = added;
    } catch (e) {
      console.warn('Blocked roads error:', e);
    }
  }, [simulation, step, regionData, layerVisibility.blockedRoads, isViewerReady]);

  // 8a. Weather & Atmospheric Effects (Rain, Fog, Wildfire Atmospheric Haze)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      if (isWeatherEffectsEnabled && (hazard === 'flood' || hazard === 'cyclone')) {
        viewer.scene.fog.enabled = true;
        viewer.scene.fog.density = 0.00035;
        if (!rainStageRef.current && Cesium.PostProcessStageLibrary?.isRainSupported?.(viewer.scene)) {
          try {
            rainStageRef.current = Cesium.PostProcessStageLibrary.createRainStage();
            viewer.scene.postProcessStages.add(rainStageRef.current);
          } catch (e) {
            console.warn('Rain stage create caught:', e);
          }
        }
      } else {
        viewer.scene.fog.density = 0.0001;
        if (rainStageRef.current) {
          try {
            viewer.scene.postProcessStages.remove(rainStageRef.current);
          } catch {}
          rainStageRef.current = null;
        }
      }

      // Wildfire atmosphere color modulation
      if (isWeatherEffectsEnabled && hazard === 'wildfire') {
        viewer.scene.globe.atmosphereHueShift = -0.3;
        viewer.scene.globe.atmosphereSaturationShift = 0.5;
      } else {
        viewer.scene.globe.atmosphereHueShift = 0.0;
        viewer.scene.globe.atmosphereSaturationShift = 0.0;
      }
    } catch (e) {
      console.warn('Weather effect exception:', e);
    }
  }, [isWeatherEffectsEnabled, hazard, isViewerReady]);

  // 8a-2. Day / Night / Blackout Lighting Mode
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    try {
      const layers = viewer.imageryLayers;
      const count = layers.length;
      if (lightingMode === 'day') {
        viewer.scene.globe.enableLighting = false;
        viewer.scene.globe.atmosphereBrightnessShift = 0.0;
        for (let i = 0; i < count; i++) {
          layers.get(i).brightness = 1.0;
          layers.get(i).contrast = 1.0;
        }
      } else if (lightingMode === 'night') {
        viewer.scene.globe.enableLighting = true;
        viewer.scene.globe.atmosphereBrightnessShift = -0.35;
        for (let i = 0; i < count; i++) {
          layers.get(i).brightness = 0.45;
          layers.get(i).contrast = 1.15;
        }
      } else if (lightingMode === 'blackout') {
        viewer.scene.globe.enableLighting = true;
        viewer.scene.globe.atmosphereBrightnessShift = -0.7;
        for (let i = 0; i < count; i++) {
          layers.get(i).brightness = 0.22;
          layers.get(i).contrast = 1.3;
        }
      }
    } catch (e) {
      console.warn('Lighting mode error:', e);
    }
  }, [lightingMode, isViewerReady]);

  // 8a-3. Sync Entity Visibility for Buildings & Shelters
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    try {
      entitiesRef.current.buildings.forEach((bObj) => {
        if (bObj.entity) bObj.entity.show = layerVisibility.buildings;
      });
      entitiesRef.current.shelters.forEach((e) => {
        e.show = layerVisibility.shelters;
      });
      entitiesRef.current.customShelters.forEach((e) => {
        e.show = layerVisibility.shelters;
      });
      entitiesRef.current.evacRoutes.forEach((e) => {
        e.show = layerVisibility.evacRoutes;
      });
    } catch {}
  }, [layerVisibility.buildings, layerVisibility.shelters, layerVisibility.evacRoutes, isViewerReady]);

  // 8a-4. Dynamic 3D Building Flood & Structural Damage Coloring
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    const grid = simulation?.snapshots?.[step]?.hazard_grid;
    if (!grid || !entitiesRef.current.buildings.length) return;

    try {
      entitiesRef.current.buildings.forEach((bObj) => {
        const val = grid[bObj.row]?.[bObj.col] ?? 0;
        const nextTier = val >= 0.60 ? 'severe' : val >= 0.25 ? 'warn' : 'safe';
        if (bObj.tier !== nextTier) {
          bObj.tier = nextTier;
          const hex =
            nextTier === 'severe'
              ? '#ef4444'
              : nextTier === 'warn'
              ? '#f59e0b'
              : bObj.baseColor;
          bObj.entity.polygon.material = Cesium.Color.fromCssColorString(hex).withAlpha(
            nextTier === 'safe' ? 0.9 : 0.96
          );
        }
      });
    } catch {}
  }, [simulation, step, isViewerReady]);

  // 8a-5. Custom User-Placed Relief Camps (Shelters)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    try {
      entitiesRef.current.customShelters.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.customShelters = [];

      const added = [];
      customShelters.forEach((s) => {
        const ent = viewer.entities.add({
          properties: { kind: 'custom_shelter', meta: s },
          position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat),
          point: {
            pixelSize: 16,
            color: Cesium.Color.fromCssColorString('#06b6d4'),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 3,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          },
          label: {
            text: `🏕️ ${s.name} (${s.capacity})`,
            font: 'bold 11px sans-serif',
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('#0e7490').withAlpha(0.92),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -16),
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          },
        });
        added.push(ent);
      });
      entitiesRef.current.customShelters = added;
    } catch {}
  }, [customShelters, isViewerReady]);

  // 8a-6. Manual Road Closures / Barricades
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    try {
      entitiesRef.current.manualRoadblocks.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.manualRoadblocks = [];

      if (!closedEdgeIds.length || !regionData?.edges?.length) return;
      const edgeMap = new Map(regionData.edges.map((e) => [e.id, e]));
      const added = [];
      closedEdgeIds.forEach((eid) => {
        const edge = edgeMap.get(eid);
        if (edge && edge.coords?.length >= 2) {
          const flat = [];
          edge.coords.forEach(([lat, lon]) => flat.push(lon, lat));
          const mid = edge.coords[Math.floor(edge.coords.length / 2)];
          const ent = viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(mid[1], mid[0]),
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(flat),
              width: 6,
              material: new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString('#f59e0b'),
                dashLength: 16.0,
              }),
              clampToGround: true,
            },
            label: {
              text: '🚧 BARRIER',
              font: 'bold 10px sans-serif',
              fillColor: Cesium.Color.BLACK,
              showBackground: true,
              backgroundColor: Cesium.Color.fromCssColorString('#fbbf24').withAlpha(0.95),
              pixelOffset: new Cesium.Cartesian2(0, -12),
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            },
          });
          added.push(ent);
        }
      });
      entitiesRef.current.manualRoadblocks = added;
    } catch {}
  }, [closedEdgeIds, regionData, isViewerReady]);

  // 8a-7. Custom Disaster Origin / Epicenter Beacon
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    try {
      if (entitiesRef.current.epicenterMarker) {
        try { viewer.entities.remove(entitiesRef.current.epicenterMarker); } catch {}
        entitiesRef.current.epicenterMarker = null;
      }
      if (!customEpicenter) return;
      entitiesRef.current.epicenterMarker = viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(customEpicenter.lon, customEpicenter.lat),
        ellipse: {
          semiMajorAxis: 320,
          semiMinorAxis: 320,
          material: Cesium.Color.fromCssColorString('#ef4444').withAlpha(0.30),
          classificationType: Cesium.ClassificationType.TERRAIN,
        },
        point: {
          pixelSize: 16,
          color: Cesium.Color.fromCssColorString('#ef4444'),
          outlineColor: Cesium.Color.YELLOW,
          outlineWidth: 3,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        },
        label: {
          text: '🎯 DISASTER ORIGIN',
          font: 'bold 11px sans-serif',
          fillColor: Cesium.Color.YELLOW,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#7f1d1d').withAlpha(0.92),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -18),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        },
      });
    } catch {}
  }, [customEpicenter, isViewerReady]);

  // 8a-8. Glowing Evacuation Corridors to Shelters
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;
    try {
      entitiesRef.current.evacRoutes.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.evacRoutes = [];

      if (!layerVisibility.evacRoutes || !regionData?.nodes?.length) return;
      const allShelters = [...(regionData.candidate_shelters || []), ...customShelters];
      if (!allShelters.length) return;

      const added = [];
      const stride = Math.max(1, Math.floor(regionData.nodes.length / 8));
      for (let i = 0; i < regionData.nodes.length; i += stride) {
        const nd = regionData.nodes[i];
        let bestS = null;
        let bestD = Infinity;
        allShelters.forEach((s) => {
          const d = (s.lat - nd.lat) ** 2 + (s.lon - nd.lon) ** 2;
          if (d < bestD) {
            bestD = d;
            bestS = s;
          }
        });
        if (bestS && bestD > 1e-7) {
          const ent = viewer.entities.add({
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray([nd.lon, nd.lat, bestS.lon, bestS.lat]),
              width: 3,
              material: new Cesium.PolylineGlowMaterialProperty({
                glowPower: 0.25,
                color: Cesium.Color.fromCssColorString('#10b981').withAlpha(0.75),
              }),
              clampToGround: true,
            },
          });
          added.push(ent);
        }
      }
      entitiesRef.current.evacRoutes = added;
    } catch {}
  }, [regionData, customShelters, layerVisibility.evacRoutes, isViewerReady]);

  // 8a-9. Camera Fly Target (Geocoder / Live Fire / Live Earthquake Jump)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady || !flyTarget) return;
    try {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(
          flyTarget.lon,
          flyTarget.lat - 0.015,
          flyTarget.range || 6500
        ),
        orientation: {
          heading: Cesium.Math.toRadians(0),
          pitch: Cesium.Math.toRadians(-38),
          roll: 0,
        },
        duration: 1.8,
      });
    } catch {}
  }, [flyTarget, isViewerReady]);

  // 8b. Dynamic 3D Water Surface Volume
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      if (entitiesRef.current.waterPlane) {
        try { viewer.entities.remove(entitiesRef.current.waterPlane); } catch {}
        entitiesRef.current.waterPlane = null;
      }

      const snap = simulation?.snapshots?.[step];
      if (!snap || !regionData?.bbox || (hazard !== 'flood' && hazard !== 'cyclone')) return;

      const waterHeight = snap.water_surface_height_m;
      if (waterHeight && !isNaN(waterHeight)) {
        const { bbox } = regionData;
        const rect = Cesium.Rectangle.fromDegrees(bbox.min_lon, bbox.min_lat, bbox.max_lon, bbox.max_lat);

        entitiesRef.current.waterPlane = viewer.entities.add({
          rectangle: {
            coordinates: rect,
            height: Math.max(1, waterHeight),
            material: new Cesium.Color(0.06, 0.45, 0.90, 0.42),
          },
        });
      }
    } catch (e) {
      console.warn('Water plane error:', e);
    }
  }, [simulation, step, regionData, hazard, isViewerReady]);

  // 8c. Critical Lifeline Facilities 3D Beacons
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      entitiesRef.current.facilities.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.facilities = [];

      const snap = simulation?.snapshots?.[step];
      const facilities = snap?.critical_facilities || regionData?.critical_facilities || [];
      if (!facilities || facilities.length === 0) return;

      const icons = {
        hospital: '🏥',
        substation: '⚡',
        telecom: '📡',
        water_plant: '💧',
        fire_station: '🚒',
      };

      const added = [];
      facilities.forEach((fac) => {
        if (typeof fac.lat !== 'number' || typeof fac.lon !== 'number') return;

        const isOffline = fac.status === 'offline';
        const isWarning = fac.status === 'warning';
        const colorHex = isOffline ? '#ef4444' : isWarning ? '#f59e0b' : '#10b981';
        const icon = icons[fac.facility_type] || '🏛️';

        const entity = viewer.entities.add({
          properties: { kind: 'facility', meta: fac },
          position: Cesium.Cartesian3.fromDegrees(fac.lon, fac.lat),
          point: {
            pixelSize: isOffline ? 16 : 14,
            color: Cesium.Color.fromCssColorString(colorHex),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          },
          label: {
            text: `${icon} ${fac.name}\n[${fac.status.toUpperCase()}]`,
            font: 'bold 11px sans-serif',
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: isOffline
              ? Cesium.Color.fromCssColorString('#7f1d1d').withAlpha(0.9)
              : isWarning
              ? Cesium.Color.fromCssColorString('#78350f').withAlpha(0.9)
              : Cesium.Color.fromCssColorString('#064e3b').withAlpha(0.85),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -16),
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          },
        });
        added.push(entity);
      });
      entitiesRef.current.facilities = added;
    } catch (e) {
      console.warn('Facilities beacon error:', e);
    }
  }, [simulation, step, regionData, isViewerReady]);

  // 8d. Autonomous NDRF Rescue Missions (Boats & Drones)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      entitiesRef.current.rescueMissions.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.rescueMissions = [];

      const snap = simulation?.snapshots?.[step];
      const missions = snap?.rescue_missions || [];
      if (!missions || missions.length === 0) return;

      const added = [];
      missions.forEach((m) => {
        const isDrone = m.asset_type === 'drone';
        const icon = isDrone ? '🛸' : '🚤';

        // Trajectory polyline
        if (m.trajectory && m.trajectory.length >= 2) {
          const flat = [];
          m.trajectory.forEach(([lat, lon]) => flat.push(lon, lat));
          if (flat.length >= 4) {
            const pathEnt = viewer.entities.add({
              polyline: {
                positions: Cesium.Cartesian3.fromDegreesArray(flat),
                width: 3,
                material: new Cesium.PolylineGlowMaterialProperty({
                  glowPower: 0.25,
                  color: Cesium.Color.fromCssColorString('#06b6d4'),
                }),
                clampToGround: !isDrone,
              },
            });
            added.push(pathEnt);
          }
        }

        // Vehicle marker
        const vehicleEnt = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(m.current_lon, m.current_lat, isDrone ? 45 : 0),
          point: {
            pixelSize: 15,
            color: Cesium.Color.fromCssColorString(isDrone ? '#8b5cf6' : '#0284c7'),
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
            heightReference: isDrone ? Cesium.HeightReference.RELATIVE_TO_GROUND : Cesium.HeightReference.CLAMP_TO_GROUND,
          },
          label: {
            text: `${icon} ${m.unit_name}\n[${m.status.toUpperCase()} • Rescued: ${m.evacuees_carried}]`,
            font: 'bold 11px sans-serif',
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('#083344').withAlpha(0.85),
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -16),
            heightReference: isDrone ? Cesium.HeightReference.RELATIVE_TO_GROUND : Cesium.HeightReference.CLAMP_TO_GROUND,
          },
        });
        added.push(vehicleEnt);
      });
      entitiesRef.current.rescueMissions = added;
    } catch (e) {
      console.warn('Rescue mission render error:', e);
    }
  }, [simulation, step, isViewerReady]);

  // 8e. Live Feeds on 3D Globe
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    try {
      entitiesRef.current.liveFeeds.forEach((e) => {
        try { viewer.entities.remove(e); } catch {}
      });
      entitiesRef.current.liveFeeds = [];

      const added = [];

      // NASA FIRMS Fires
      if (liveFires && liveFires.length > 0) {
        liveFires.forEach((f) => {
          const ent = viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(f.lon, f.lat),
            point: {
              pixelSize: 13,
              color: Cesium.Color.fromCssColorString('#ea580c'),
              outlineColor: Cesium.Color.YELLOW,
              outlineWidth: 2,
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            },
            label: {
              text: `🔥 NASA Hotspot (${f.frp_mw}MW)`,
              font: 'bold 10px sans-serif',
              fillColor: Cesium.Color.YELLOW,
              showBackground: true,
              backgroundColor: Cesium.Color.BLACK.withAlpha(0.75),
              pixelOffset: new Cesium.Cartesian2(0, -12),
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            },
          });
          added.push(ent);
        });
      }

      // USGS Earthquakes
      if (liveEarthquakes && liveEarthquakes.length > 0) {
        liveEarthquakes.forEach((eq) => {
          const ent = viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(eq.lon, eq.lat),
            ellipse: {
              semiMajorAxis: Math.max(1500, eq.magnitude * 2500),
              semiMinorAxis: Math.max(1500, eq.magnitude * 2500),
              material: Cesium.Color.fromCssColorString('#dc2626').withAlpha(0.2),
              classificationType: Cesium.ClassificationType.TERRAIN,
            },
            label: {
              text: `⚡ M${eq.magnitude} ${eq.place}`,
              font: 'bold 10px sans-serif',
              fillColor: Cesium.Color.WHITE,
              showBackground: true,
              backgroundColor: Cesium.Color.fromCssColorString('#7f1d1d').withAlpha(0.85),
              pixelOffset: new Cesium.Cartesian2(0, -14),
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            },
          });
          added.push(ent);
        });
      }

      entitiesRef.current.liveFeeds = added;
    } catch (e) {
      console.warn('Live feeds render error:', e);
    }
  }, [liveFires, liveEarthquakes, isViewerReady]);

  // 9. Custom Region Polygon / Bounding Box Drawing Tool
  const pickCoordinates = useCallback((viewer, windowPosition) => {
    if (!viewer || viewer.isDestroyed() || !windowPosition) return null;
    try {
      const ray = viewer.camera.getPickRay(windowPosition);
      let cartesian = viewer.scene.globe.pick(ray, viewer.scene);
      if (!cartesian) {
        cartesian = viewer.camera.pickEllipsoid(windowPosition, viewer.scene.globe.ellipsoid);
      }
      if (!cartesian) return null;
      const carto = Cesium.Cartographic.fromCartesian(cartesian);
      const lon = Cesium.Math.toDegrees(carto.longitude);
      const lat = Cesium.Math.toDegrees(carto.latitude);
      if (isNaN(lon) || isNaN(lat)) return null;
      return { lon, lat };
    } catch {
      return null;
    }
  }, []);

  const finishDrawing = useCallback((start, end) => {
    const min_lon = Math.min(start.lon, end.lon);
    const max_lon = Math.max(start.lon, end.lon);
    const min_lat = Math.min(start.lat, end.lat);
    const max_lat = Math.max(start.lat, end.lat);

    const spanLon = Math.abs(max_lon - min_lon);
    const spanLat = Math.abs(max_lat - min_lat);

    if (spanLon < 0.005 || spanLat < 0.005) {
      setDrawStatusMsg('Region is too small. Please click two distinct corners.');
      return;
    }

    // Guard against drawing an India-wide box: huge bboxes make DEM/OSM
    // fetching slow and produce an unusable simulation grid.
    const MAX_SPAN_DEG = 0.4; // ~44 km
    if (spanLon > MAX_SPAN_DEG || spanLat > MAX_SPAN_DEG) {
      const approxKm = Math.round(Math.max(spanLon, spanLat) * 111);
      setDrawStatusMsg(`Too large (~${approxKm} km). Zoom in and draw a smaller area.`);
      drawStateRef.current = { startPoint: null, currentPoint: null, isMouseDown: false };
      setDrawPointA(null);
      const v = viewerRef.current;
      if (v && !v.isDestroyed() && entitiesRef.current.drawPreview) {
        try { v.entities.remove(entitiesRef.current.drawPreview); } catch {}
        entitiesRef.current.drawPreview = null;
      }
      return;
    }

    const viewer = viewerRef.current;
    if (viewer && !viewer.isDestroyed()) {
      if (entitiesRef.current.drawPreview) {
        try { viewer.entities.remove(entitiesRef.current.drawPreview); } catch {}
        entitiesRef.current.drawPreview = null;
      }
    }

    setIsDrawing(false);
    setDrawPointA(null);
    setDrawStatusMsg('');
    drawStateRef.current = { startPoint: null, currentPoint: null, isMouseDown: false };

    if (onCustomBBoxRef.current) {
      onCustomBBoxRef.current({ min_lat, min_lon, max_lat, max_lon });
    }
  }, []);

  const cancelDrawing = useCallback(() => {
    const viewer = viewerRef.current;
    if (viewer && !viewer.isDestroyed()) {
      if (entitiesRef.current.drawPreview) {
        try { viewer.entities.remove(entitiesRef.current.drawPreview); } catch {}
        entitiesRef.current.drawPreview = null;
      }
    }
    setIsDrawing(false);
    setDrawPointA(null);
    setDrawStatusMsg('');
    drawStateRef.current = { startPoint: null, currentPoint: null, isMouseDown: false };
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady) return;

    if (!isDrawing) {
      if (drawHandlerRef.current && !drawHandlerRef.current.isDestroyed()) {
        try { drawHandlerRef.current.destroy(); } catch {}
        drawHandlerRef.current = null;
      }
      applyCameraControls(viewer, mouseMode);
      return;
    }

    // Cancel any in-progress camera flight. Cesium re-enables camera inputs
    // when a flight completes, which would otherwise hijack the draw drag.
    try { viewer.camera.cancelFlight(); } catch {}

    // Disable pan / rotate / tilt while drawing so a click-drag draws a
    // rectangle instead of moving the globe. Keep wheel-zoom enabled so the
    // user can zoom in mid-draw if their first box was too large.
    const controller = viewer.scene.screenSpaceCameraController;
    controller.enableInputs = true;
    controller.enableRotate = false;
    controller.enableTranslate = false;
    controller.enableTilt = false;
    controller.enableZoom = true;

    setDrawStatusMsg('Click first corner on map (or drag to draw)');

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    drawHandlerRef.current = handler;

    handler.setInputAction((movement) => {
      const coords = pickCoordinates(viewer, movement.position);
      if (!coords) return;

      if (!drawStateRef.current.startPoint) {
        drawStateRef.current.startPoint = coords;
        drawStateRef.current.currentPoint = coords;
        drawStateRef.current.isMouseDown = true;
        setDrawPointA(coords);
        setDrawStatusMsg('Click opposite corner to finish region');

        if (entitiesRef.current.drawPreview) {
          try { viewer.entities.remove(entitiesRef.current.drawPreview); } catch {}
        }
        entitiesRef.current.drawPreview = viewer.entities.add({
          rectangle: {
            coordinates: new Cesium.CallbackProperty(() => {
              const start = drawStateRef.current.startPoint;
              const curr = drawStateRef.current.currentPoint || start;
              if (!start) return Cesium.Rectangle.fromDegrees(0, 0, 0, 0);
              return Cesium.Rectangle.fromDegrees(
                Math.min(start.lon, curr.lon),
                Math.min(start.lat, curr.lat),
                Math.max(start.lon, curr.lon),
                Math.max(start.lat, curr.lat)
              );
            }, false),
            material: Cesium.Color.CYAN.withAlpha(0.25),
            classificationType: Cesium.ClassificationType.TERRAIN,
          },
        });
      } else {
        finishDrawing(drawStateRef.current.startPoint, coords);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    handler.setInputAction((movement) => {
      if (!drawStateRef.current.startPoint) return;
      const coords = pickCoordinates(viewer, movement.endPosition);
      if (!coords) return;
      drawStateRef.current.currentPoint = coords;
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    handler.setInputAction((movement) => {
      if (!drawStateRef.current.isMouseDown || !drawStateRef.current.startPoint) return;
      drawStateRef.current.isMouseDown = false;
      const coords = pickCoordinates(viewer, movement.position);
      if (!coords) return;

      const start = drawStateRef.current.startPoint;
      if (Math.abs(start.lon - coords.lon) > 0.015 && Math.abs(start.lat - coords.lat) > 0.015) {
        finishDrawing(start, coords);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_UP);

    return () => {
      if (handler && !handler.isDestroyed()) {
        try { handler.destroy(); } catch {}
      }
      if (viewer && !viewer.isDestroyed()) {
        applyCameraControls(viewer, mouseMode);
      }
    };
  }, [isDrawing, pickCoordinates, finishDrawing, applyCameraControls, mouseMode]);

  // 9b. Tactical Click Handler (Inspect / +Shelter / +Roadblock / Set Epicenter)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !isViewerReady || isDrawing) {
      if (inspectHandlerRef.current && !inspectHandlerRef.current.isDestroyed()) {
        try { inspectHandlerRef.current.destroy(); } catch {}
        inspectHandlerRef.current = null;
      }
      return;
    }

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    inspectHandlerRef.current = handler;

    handler.setInputAction((movement) => {
      if (!movement?.position) return;

      // 1. Tactical placement modes
      if (mapToolMode === 'add_shelter') {
        const coords = pickCoordinates(viewer, movement.position);
        if (coords && onAddCustomShelter) {
          onAddCustomShelter({
            id: `cs_${Date.now()}`,
            name: `Relief Camp #${customShelters.length + 1}`,
            lat: Number(coords.lat.toFixed(6)),
            lon: Number(coords.lon.toFixed(6)),
            capacity: 250,
          });
        }
        return;
      }

      if (mapToolMode === 'add_roadblock') {
        const coords = pickCoordinates(viewer, movement.position);
        if (coords && regionData?.edges?.length && onToggleClosedEdge) {
          let bestEdge = null;
          let bestDist = Infinity;
          regionData.edges.forEach((edge) => {
            if (!edge.coords?.length) return;
            const mid = edge.coords[Math.floor(edge.coords.length / 2)];
            const d = (mid[0] - coords.lat) ** 2 + (mid[1] - coords.lon) ** 2;
            if (d < bestDist) {
              bestDist = d;
              bestEdge = edge;
            }
          });
          if (bestEdge && bestDist < 0.00004) {
            onToggleClosedEdge(bestEdge.id);
          }
        }
        return;
      }

      if (mapToolMode === 'set_epicenter') {
        const coords = pickCoordinates(viewer, movement.position);
        if (coords && onSetCustomEpicenter) {
          onSetCustomEpicenter({
            lat: Number(coords.lat.toFixed(6)),
            lon: Number(coords.lon.toFixed(6)),
          });
        }
        return;
      }

      // 2. Inspect mode: check clicked Cesium entity first
      const picked = viewer.scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id?.properties) {
        const kind = picked.id.properties.kind?.getValue?.();
        const meta = picked.id.properties.meta?.getValue?.();
        const snap = simulation?.snapshots?.[step];

        if (kind === 'facility' && meta) {
          onInspectFeature &&
            onInspectFeature({
              title: meta.name,
              subtitle: `Critical Lifeline • ${meta.facility_type?.replace('_', ' ').toUpperCase()}`,
              badge: meta.status?.toUpperCase(),
              badgeTone: meta.status === 'offline' ? 'rose' : meta.status === 'warning' ? 'amber' : 'emerald',
              metrics: [
                { label: 'Elevation', value: `${meta.elevation?.toFixed(1) || 0} m` },
                { label: 'Flood Threshold', value: `${meta.flood_threshold_m} m` },
                { label: 'Backup Power', value: `${meta.backup_power_hours} hrs` },
                { label: 'Status Note', value: meta.failure_reason || 'Operating normally' },
              ],
            });
          return;
        }

        if ((kind === 'shelter' || kind === 'custom_shelter') && meta) {
          const liveS = snap?.shelter_status?.find((s) => s.id === meta.id);
          onInspectFeature &&
            onInspectFeature({
              title: meta.name || 'Emergency Shelter',
              subtitle: kind === 'custom_shelter' ? 'User-Deployed Field Relief Camp' : 'Designated NDMA Relief Shelter',
              badge: liveS ? `${liveS.occupied}/${liveS.capacity}` : `Cap ${meta.capacity}`,
              badgeTone: 'emerald',
              metrics: [
                { label: 'Capacity', value: `${meta.capacity} people` },
                { label: 'Occupied', value: liveS ? `${liveS.occupied}` : '0' },
                { label: 'Overload', value: liveS ? `${liveS.overload_pct}%` : '0%' },
                { label: 'Coordinates', value: `${meta.lat.toFixed(4)}°N, ${meta.lon.toFixed(4)}°E` },
              ],
            });
          return;
        }

        if (kind === 'building' && meta) {
          const hVal = snap?.hazard_grid?.[meta.row]?.[meta.col] ?? 0;
          const damage = hVal >= 0.60 ? 'SEVERE IMPACT' : hVal >= 0.25 ? 'MODERATE RISK' : 'SAFE';
          onInspectFeature &&
            onInspectFeature({
              title: `Structure #${meta.id}`,
              subtitle: `3D Building • ${meta.height_m?.toFixed(0) || 12}m Height`,
              badge: damage,
              badgeTone: hVal >= 0.60 ? 'rose' : hVal >= 0.25 ? 'amber' : 'emerald',
              metrics: [
                { label: 'Hazard Exposure', value: `${Math.round(hVal * 100)}%` },
                { label: 'Est. Occupancy', value: `${meta.occupancy || 12} people` },
                { label: 'Fragility Index', value: `${(meta.fragility || 0.45).toFixed(2)}` },
                { label: 'Grid Cell', value: `R${meta.row} / C${meta.col}` },
              ],
            });
          return;
        }
      }

      // 3. Fallback: inspect terrain cell hazard & elevation
      const coords = pickCoordinates(viewer, movement.position);
      if (coords && regionData?.bbox && onInspectFeature) {
        const { bbox, rows = 48, cols = 48 } = regionData;
        if (
          coords.lat >= bbox.min_lat &&
          coords.lat <= bbox.max_lat &&
          coords.lon >= bbox.min_lon &&
          coords.lon <= bbox.max_lon
        ) {
          const rf = (bbox.max_lat - coords.lat) / Math.max(1e-9, bbox.max_lat - bbox.min_lat);
          const cf = (coords.lon - bbox.min_lon) / Math.max(1e-9, bbox.max_lon - bbox.min_lon);
          const r = Math.min(rows - 1, Math.max(0, Math.round(rf * (rows - 1))));
          const c = Math.min(cols - 1, Math.max(0, Math.round(cf * (cols - 1))));
          const elev = regionData.elevation_grid?.[r]?.[c] ?? 0;
          const slope = regionData.slope_grid?.[r]?.[c] ?? 0;
          const hazVal = simulation?.snapshots?.[step]?.hazard_grid?.[r]?.[c] ?? 0;
          onInspectFeature({
            title: `Terrain Cell (R${r}, C${c})`,
            subtitle: `${coords.lat.toFixed(4)}°N, ${coords.lon.toFixed(4)}°E`,
            badge: hazVal >= 0.6 ? 'HIGH RISK' : hazVal >= 0.25 ? 'MODERATE' : 'LOW RISK',
            badgeTone: hazVal >= 0.6 ? 'rose' : hazVal >= 0.25 ? 'amber' : 'emerald',
            metrics: [
              { label: 'Ground Elevation', value: `${Number(elev).toFixed(1)} m` },
              { label: 'Terrain Slope', value: `${Number(slope).toFixed(1)}°` },
              { label: 'Hazard Intensity', value: `${Math.round(hazVal * 100)}%` },
              { label: 'Passability', value: hazVal >= 0.45 ? 'Blocked / Hazardous' : 'Passable' },
            ],
          });
        }
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    return () => {
      if (handler && !handler.isDestroyed()) {
        try { handler.destroy(); } catch {}
      }
      inspectHandlerRef.current = null;
    };
  }, [
    isDrawing,
    isViewerReady,
    mapToolMode,
    regionData,
    simulation,
    step,
    customShelters.length,
    pickCoordinates,
    onAddCustomShelter,
    onToggleClosedEdge,
    onSetCustomEpicenter,
    onInspectFeature,
  ]);

  // 10. Camera Action Controls
  const tiltCamera = (deltaDegrees) => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      const currentPitch = Cesium.Math.toDegrees(viewer.camera.pitch);
      const newPitch = Math.max(-89.9, Math.min(-10, currentPitch + deltaDegrees));
      viewer.camera.flyTo({
        destination: viewer.camera.position,
        orientation: {
          heading: viewer.camera.heading,
          pitch: Cesium.Math.toRadians(newPitch),
          roll: 0,
        },
        duration: 0.6,
      });
    } catch {}
  };

  const rotateCamera = (deltaDegrees) => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      const currentHeading = Cesium.Math.toDegrees(viewer.camera.heading);
      viewer.camera.flyTo({
        destination: viewer.camera.position,
        orientation: {
          heading: Cesium.Math.toRadians(currentHeading + deltaDegrees),
          pitch: viewer.camera.pitch,
          roll: 0,
        },
        duration: 0.6,
      });
    } catch {}
  };

  const zoomCamera = (factor) => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      if (factor > 0) {
        viewer.camera.zoomIn(viewer.camera.positionCartographic.height * 0.35);
      } else {
        viewer.camera.zoomOut(viewer.camera.positionCartographic.height * 0.35);
      }
    } catch {}
  };

  const setPerspective3D = () => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      viewer.camera.flyTo({
        destination: viewer.camera.position,
        orientation: {
          heading: viewer.camera.heading,
          pitch: Cesium.Math.toRadians(-35),
          roll: 0,
        },
        duration: 1.0,
      });
    } catch {}
  };

  const setTopDown2D = () => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    try {
      viewer.camera.flyTo({
        destination: viewer.camera.position,
        orientation: {
          heading: 0,
          pitch: Cesium.Math.toRadians(-89.5),
          roll: 0,
        },
        duration: 1.0,
      });
    } catch {}
  };

  const resetCamera = () => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    try {
      if (regionData?.bbox) {
        const { bbox } = regionData;
        const centerLon = (bbox.min_lon + bbox.max_lon) / 2;
        const centerLat = (bbox.min_lat + bbox.max_lat) / 2;
        const range = Math.max((bbox.max_lon - bbox.min_lon) * 111000 * 1.5, 6000);
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(centerLon, centerLat - 0.02, range),
          orientation: {
            heading: 0,
            pitch: Cesium.Math.toRadians(-35),
            roll: 0,
          },
          duration: 1.5,
        });
      } else {
        viewer.camera.flyTo({
          destination: Cesium.Cartesian3.fromDegrees(78.9629, 20.5937, 3500000),
          orientation: {
            heading: 0,
            pitch: Cesium.Math.toRadians(-55),
            roll: 0,
          },
          duration: 1.5,
        });
      }
    } catch {}
  };

  // Helper for current snapshot stats
  const currentSnap = simulation?.snapshots?.[step];
  const maxSteps = Math.max(0, (simulation?.snapshots?.length || 1) - 1);
  const timeMin = step * (simulation?.dt_min || 5);

  const hasInterventions = customShelters.length > 0 || closedEdgeIds.length > 0 || Boolean(customEpicenter);

  return (
    <div
      className={`relative w-full h-full select-none overflow-hidden bg-slate-950 font-sans ${
        isDrawing || mapToolMode !== 'inspect' ? 'cursor-crosshair' : ''
      }`}
    >
      {/* 3D WebGL Canvas */}
      <div ref={containerRef} className="w-full h-full" />

      {/* Top Left: Tactical Action Modes + Draw Custom Region */}
      <div className="absolute top-3.5 left-3.5 z-20 flex flex-col gap-2 pointer-events-auto max-w-[calc(100%-24rem)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tactical Click Mode Switcher */}
          <div className="flex items-center bg-slate-950/90 backdrop-blur-md p-1 rounded-xl border border-slate-800/90 shadow-lg">
            {[
              { id: 'inspect', label: 'Inspect', icon: Info, activeCls: 'bg-slate-700 text-white', tip: 'Click any building, shelter, lifeline, or terrain cell' },
              { id: 'add_shelter', label: '+ Shelter', icon: PlusCircle, activeCls: 'bg-cyan-600 text-white', tip: 'Click on 3D map to deploy a new Relief Camp (250 cap)' },
              { id: 'add_roadblock', label: '+ Barricade', icon: Ban, activeCls: 'bg-amber-600 text-white', tip: 'Click near any road to toggle closure / diversion' },
              { id: 'set_epicenter', label: 'Epicenter', icon: Crosshair, activeCls: 'bg-rose-600 text-white', tip: 'Click map to set custom Disaster Origin / Breach Point' },
            ].map((t) => {
              const Icon = t.icon;
              const active = !isDrawing && mapToolMode === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => {
                    if (isDrawing) cancelDrawing();
                    onChangeMapToolMode && onChangeMapToolMode(t.id);
                  }}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                    active ? t.activeCls : 'text-slate-400 hover:text-white hover:bg-slate-900'
                  }`}
                  title={t.tip}
                >
                  <Icon className="w-3 h-3" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {!isDrawing ? (
            <button
              onClick={() => {
                // Reset any leftover draw state from a previous attempt.
                drawStateRef.current = { startPoint: null, currentPoint: null, isMouseDown: false };
                const viewer = viewerRef.current;
                if (viewer && !viewer.isDestroyed()) {
                  try { viewer.camera.cancelFlight(); } catch {}
                  if (entitiesRef.current.drawPreview) {
                    try { viewer.entities.remove(entitiesRef.current.drawPreview); } catch {}
                    entitiesRef.current.drawPreview = null;
                  }
                }
                setDrawPointA(null);
                setIsDrawing(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-950/90 hover:bg-blue-600 text-slate-100 hover:text-white text-[11px] font-semibold rounded-xl shadow-lg border border-slate-700/80 hover:border-blue-400/50 backdrop-blur-md transition-all"
              title="Click and drag on the 3D map to simulate any custom region"
            >
              <Edit3 className="w-3.5 h-3.5 text-cyan-400" />
              <span>Draw Area</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 bg-amber-500 text-slate-950 px-3 py-1.5 rounded-xl text-[11px] font-bold shadow-xl border border-amber-300">
              <span>{drawStatusMsg}</span>
              <button
                onClick={cancelDrawing}
                className="p-0.5 rounded bg-slate-900/20 hover:bg-slate-900/40 text-slate-900"
                title="Cancel drawing"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {hasInterventions && onClearInterventions && (
            <button
              onClick={onClearInterventions}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-950/85 hover:bg-rose-900 text-rose-200 text-[11px] font-semibold rounded-xl border border-rose-700/60 shadow-lg backdrop-blur-md transition"
              title="Clear custom shelters, barricades & epicenter"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
        </div>

        {/* Tactical Placement Active Hint */}
        {!isDrawing && mapToolMode !== 'inspect' && (
          <div className="self-start bg-slate-950/90 backdrop-blur-md border border-cyan-500/40 text-cyan-200 px-3 py-1 rounded-lg text-[11px] font-medium shadow-lg">
            {mapToolMode === 'add_shelter' && 'Click anywhere on the 3D terrain to deploy a field relief camp (re-run Simulate to route evacuees).'}
            {mapToolMode === 'add_roadblock' && 'Click near any road corridor to toggle a barricade / road closure.'}
            {mapToolMode === 'set_epicenter' && 'Click anywhere in the zone to move the disaster origin / epicenter.'}
          </div>
        )}

        {/* Floating 3D Feature Inspector Card */}
        {inspectedFeature && (
          <div className="w-72 bg-slate-950/92 backdrop-blur-xl border border-slate-700/80 rounded-xl p-3 shadow-2xl space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">{inspectedFeature.title}</div>
                <div className="text-[10px] text-slate-400 truncate">{inspectedFeature.subtitle}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {inspectedFeature.badge && (
                  <span
                    className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                      inspectedFeature.badgeTone === 'rose'
                        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                        : inspectedFeature.badgeTone === 'amber'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    {inspectedFeature.badge}
                  </span>
                )}
                <button
                  onClick={() => onInspectFeature && onInspectFeature(null)}
                  className="p-0.5 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {(inspectedFeature.metrics || []).map((m, idx) => (
                <div key={idx} className="bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1.5">
                  <div className="text-[9px] text-slate-400 uppercase tracking-wider">{m.label}</div>
                  <div className="text-[11px] font-mono font-semibold text-slate-100 truncate mt-0.5">
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Top Center: Region loading banner */}
      {isLoadingRegion && !isSimulating && (
        <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 backdrop-blur-md px-4 py-1.5 rounded-full text-amber-200 font-semibold text-xs shadow-xl flex items-center gap-2 border border-amber-500/40 pointer-events-none">
          <div className="w-3 h-3 border-2 border-amber-300 border-t-transparent rounded-full animate-spin" />
          <span>Loading terrain &amp; road network for selected area…</span>
        </div>
      )}

      {/* Top Center: Simulating Banner */}
      {isSimulating && (
        <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-30 bg-blue-600/95 backdrop-blur-md px-4 py-1.5 rounded-full text-white font-semibold text-xs shadow-xl flex items-center gap-2 border border-blue-400/40 pointer-events-none">
          <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
          <span>Running NDMA Physics & Evacuation…</span>
        </div>
      )}

      {/* Top Right: Compact Map Environment Controls */}
      <div className="absolute top-3.5 right-3.5 z-20 flex items-center gap-1.5 bg-slate-950/85 backdrop-blur-md p-1 rounded-xl border border-slate-800/90 shadow-lg pointer-events-auto">
        <div className="flex items-center bg-slate-900/90 p-0.5 rounded-lg border border-slate-800">
          {[
            { id: 'satellite', label: 'Sat' },
            { id: 'carto', label: 'Map' },
            { id: 'osm', label: 'OSM' },
          ].map((b) => (
            <button
              key={b.id}
              onClick={() => handleBasemapChange(b.id)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition ${
                basemap === b.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        <button
          onClick={handleToggleLabels}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
            showRoadsAndLabels
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
          title="Toggle Roads & Labels Overlay"
        >
          <Tag className="w-3 h-3" />
          <span className="hidden md:inline">Labels</span>
        </button>

        <button
          onClick={onToggleWeatherEffects}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
            isWeatherEffectsEnabled
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
          title="Toggle 3D Rain, Fog & Wildfire Haze"
        >
          <CloudRain className="w-3 h-3" />
          <span className="hidden md:inline">FX</span>
        </button>

        <button
          onClick={() => {
            const nextMode = lightingMode === 'day' ? 'night' : lightingMode === 'night' ? 'blackout' : 'day';
            onSetLightingMode && onSetLightingMode(nextMode);
          }}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
            lightingMode === 'blackout'
              ? 'bg-rose-500/25 text-rose-300 border border-rose-500/40'
              : lightingMode === 'night'
              ? 'bg-indigo-500/25 text-indigo-300 border border-indigo-500/40'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
          title="Cycle Lighting: Day → Night → Grid Blackout"
        >
          {lightingMode === 'blackout' ? (
            <Zap className="w-3 h-3 text-rose-400" />
          ) : lightingMode === 'night' ? (
            <Moon className="w-3 h-3 text-indigo-300" />
          ) : (
            <Sun className="w-3 h-3 text-amber-400" />
          )}
          <span className="capitalize">{lightingMode}</span>
        </button>
      </div>

      {/* Right Floating Compact Tools (Camera + Layers Popover) */}
      <div className="absolute right-3.5 top-16 z-20 flex flex-col items-end gap-1.5 pointer-events-auto">
        {/* Compact Quick Bar */}
        <div className="flex items-center gap-1 bg-slate-950/85 backdrop-blur-md p-1 rounded-xl border border-slate-800/90 shadow-lg">
          <button
            onClick={() => setMouseMode(mouseMode === 'orbit' ? 'pan' : 'orbit')}
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              mouseMode === 'orbit'
                ? 'bg-indigo-600/80 text-white'
                : 'bg-slate-800 text-slate-300'
            }`}
            title="Switch Left-Click Mode: 3D Orbit vs Pan"
          >
            {mouseMode === 'orbit' ? <Move3d className="w-3.5 h-3.5" /> : <MousePointer className="w-3.5 h-3.5" />}
            <span>{mouseMode === 'orbit' ? 'Orbit' : 'Pan'}</span>
          </button>

          <button
            onClick={() => zoomCamera(1)}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => zoomCamera(-1)}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={resetCamera}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800"
            title="Recenter Region"
          >
            <Compass className="w-3.5 h-3.5 text-cyan-400" />
          </button>

          <div className="w-px h-4 bg-slate-800 mx-0.5" />

          <button
            onClick={() => {
              setShowCameraPad(!showCameraPad);
              setShowLayersMenu(false);
            }}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              showCameraPad ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
            title="3D Tilt & Rotation Controls"
          >
            Cam
          </button>

          <button
            onClick={() => {
              setShowLayersMenu(!showLayersMenu);
              setShowCameraPad(false);
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              showLayersMenu ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
            title="Toggle 3D Map Layers"
          >
            <Layers className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Expandable 3D Camera Pad */}
        {showCameraPad && (
          <div className="w-44 bg-slate-950/92 backdrop-blur-xl p-2 rounded-xl border border-slate-800 shadow-2xl flex flex-col gap-1.5">
            <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider px-1">
              3D Camera Steering
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() => tiltCamera(12)}
                className="px-2 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1"
              >
                <ArrowDown className="w-3 h-3 text-blue-400" /> Tilt ↓
              </button>
              <button
                onClick={() => tiltCamera(-12)}
                className="px-2 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1"
              >
                <ArrowUp className="w-3 h-3 text-blue-400" /> Tilt ↑
              </button>
              <button
                onClick={() => rotateCamera(-30)}
                className="px-2 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3 h-3 text-amber-400" /> Left
              </button>
              <button
                onClick={() => rotateCamera(30)}
                className="px-2 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1"
              >
                <RotateCw className="w-3 h-3 text-amber-400" /> Right
              </button>
              <button
                onClick={setPerspective3D}
                className="px-2 py-1 bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 rounded-lg text-[11px] font-semibold"
              >
                3D View
              </button>
              <button
                onClick={setTopDown2D}
                className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-lg text-[11px] font-semibold"
              >
                2D Flat
              </button>
            </div>
          </div>
        )}

        {/* Expandable 3D Layers Popover */}
        {showLayersMenu && (
          <div className="w-44 bg-slate-950/92 backdrop-blur-xl p-2 rounded-xl border border-slate-800 shadow-2xl flex flex-col gap-1">
            <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider px-1 mb-0.5">
              Map Layers
            </div>
            {[
              { key: 'buildings', label: '3D Buildings', icon: Building2, color: 'text-cyan-400' },
              { key: 'hazard', label: 'Hazard Overlay', icon: Activity, color: 'text-rose-400' },
              { key: 'shelters', label: 'Shelters', icon: Shield, color: 'text-emerald-400' },
              { key: 'evacRoutes', label: 'Evac Corridors', icon: Navigation, color: 'text-emerald-300' },
              { key: 'agents', label: 'Evacuees', icon: Users, color: 'text-amber-400' },
              { key: 'blockedRoads', label: 'Blocked Roads', icon: AlertTriangle, color: 'text-red-400' },
            ].map((item) => {
              const Icon = item.icon;
              const active = layerVisibility[item.key];
              return (
                <button
                  key={item.key}
                  onClick={() => setLayerVisibility((v) => ({ ...v, [item.key]: !v[item.key] }))}
                  className={`flex items-center justify-between px-2 py-1.5 rounded-lg text-[11px] font-medium transition ${
                    active ? 'bg-slate-900 text-slate-100' : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Icon className={`w-3.5 h-3.5 ${active ? item.color : 'text-slate-600'}`} />
                    {item.label}
                  </span>
                  {active ? <Eye className="w-3 h-3 text-slate-300" /> : <EyeOff className="w-3 h-3" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Center: Clean Floating Simulation Playback Dock */}
      {simulation && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[94%] max-w-xl bg-slate-950/90 backdrop-blur-xl px-4 py-3 rounded-2xl border border-slate-800/90 shadow-2xl pointer-events-auto flex flex-col gap-2">
          {/* Row 1: Status + Controls + Scrubber */}
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setAnimationStep && setAnimationStep(Math.max(0, step - 1))}
              className="p-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 transition"
              title="Previous Step"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setIsPlaying && setIsPlaying(!isPlaying)}
              className="p-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl shadow-md transition"
              title={isPlaying ? 'Pause Simulation' : 'Play Simulation'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-white" />}
            </button>

            <button
              onClick={() => setAnimationStep && setAnimationStep(Math.min(maxSteps, step + 1))}
              className="p-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 transition"
              title="Next Step"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <div className="flex-1 px-1 flex items-center">
              <input
                type="range"
                min="0"
                max={maxSteps}
                value={step}
                onChange={(e) => setAnimationStep && setAnimationStep(Number(e.target.value))}
                className="w-full cmd-slider"
              />
            </div>

            <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-900 text-cyan-300 font-semibold border border-slate-800 tabular-nums">
              T+{timeMin}m
            </span>

            {setPlaySpeed && (
              <div className="hidden sm:flex items-center bg-slate-900 rounded-lg p-0.5 border border-slate-800">
                {[0.5, 1, 2, 4].map((spd) => (
                  <button
                    key={spd}
                    onClick={() => setPlaySpeed(spd)}
                    className={`px-1.5 py-0.5 text-[10px] font-semibold rounded transition ${
                      playSpeed === spd ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Row 2: Compact Live KPI Strip */}
          {currentSnap && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px] tabular-nums">
              <div className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${isPlaying ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'}`} />
                <span className="text-slate-400 uppercase text-[10px] font-semibold tracking-wider">
                  {hazard}
                </span>
              </div>

              <div className="flex items-center gap-3 font-mono">
                <span className="text-slate-400">
                  Peak <strong className="text-cyan-300">{currentSnap.physical_max?.toFixed(1) || '0'}</strong>
                </span>
                <span className="text-slate-400">
                  Area <strong className="text-amber-300">{currentSnap.affected_area_pct?.toFixed(0) || '0'}%</strong>
                </span>
                <span className="text-slate-400">
                  Safe <strong className="text-emerald-400">{currentSnap.counts?.safe ?? 0}</strong>
                </span>
                <span className="text-slate-400">
                  Moving <strong className="text-orange-400">{currentSnap.counts?.evacuating ?? 0}</strong>
                </span>
                <span className="text-slate-400">
                  Trapped <strong className="text-rose-400">{currentSnap.counts?.trapped ?? 0}</strong>
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Left: Collapsible Map Legend */}
      <div className="absolute bottom-4 left-3.5 z-20 pointer-events-auto flex flex-col items-start gap-1.5">
        {showLegend && (
          <div className="w-52 bg-slate-950/92 backdrop-blur-xl p-2.5 rounded-xl border border-slate-800 shadow-2xl text-[11px] space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              3D Operational Legend
            </div>
            <div className="grid grid-cols-1 gap-1 text-slate-300">
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-sm bg-slate-300" /> Safe Building</div>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Moderate Damage / Risk</div>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> Severe Inundation / Collapse</div>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> Safe Evacuee / Shelter</div>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-orange-400" /> Evacuating Resident</div>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-red-500" /> Trapped Resident</div>
              <div className="flex items-center gap-2"><span className="w-4 h-0.5 bg-emerald-400" /> Evacuation Corridor</div>
              <div className="flex items-center gap-2"><span className="w-4 h-0.5 bg-red-500" /> Flooded / Blocked Road</div>
            </div>
          </div>
        )}
        <button
          onClick={() => setShowLegend(!showLegend)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-950/85 hover:bg-slate-900 text-slate-300 hover:text-white rounded-xl border border-slate-800/90 text-[11px] font-semibold shadow-lg backdrop-blur-md transition"
          title="Toggle 3D Map Color & Symbol Legend"
        >
          <Layers className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden lg:inline">Legend</span>
        </button>
      </div>
    </div>
  );
}
