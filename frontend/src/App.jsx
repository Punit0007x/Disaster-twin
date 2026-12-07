import { useState, useEffect } from 'react';
import { useStore } from './store';
import { zonesApi, hazardsApi, regionApi, simulateApi, liveApi, reportApi } from './services/api';
import { MapViewCesium } from './components/MapViewCesium';
import { ZoneSelector } from './components/ZoneSelector';
import { HazardPanel } from './components/HazardPanel';
import { PlanControls, Scorecard, SimulationView } from './components/PlanControls';
import { BroadcastModal } from './components/BroadcastModal';
import { IAPModal } from './components/IAPModal';
import { LiveFeedsDrawer } from './components/LiveFeedsDrawer';
import {
  Play,
  MapPin,
  RefreshCw,
  Timer,
  ShieldAlert,
  Bell,
  FileText,
  PanelLeft,
  PanelRight,
  Sliders,
  Radio,
  BarChart3,
  Globe,
  Sparkles,
  Search,
  X,
} from 'lucide-react';

export default function App() {
  const store = useStore();
  const {
    zones, hazards, selectedZoneId, selectedHazard, hazardParams, regionData,
    planA, simulationA, simulationB, isSimulating, isLoadingRegion, simulationError,
    animationStep, isPlaying, playSpeed,
    leftDrawerOpen, leftDrawerTab, rightDrawerOpen, rightDrawerTab,
    liveWeather, liveFires, liveEarthquakes, liveRiverGauges,
    isWeatherEffectsEnabled, lightingMode,
    activeBroadcast, activeIAP, isBroadcastModalOpen, isIAPModalOpen, isLoadingReport,
    mapToolMode, customShelters, closedEdgeIds, customEpicenter, inspectedFeature,
    setZones, setHazards, selectZone, selectHazard, setHazardParams, setHazardParam,
    setRegionData, setLoadingRegion, setPlanA, setPlanB, setSimulationA, setSimulationB,
    setIsSimulating, setSimulationError, setActivePanel, setAnimationStep,
    setIsPlaying, setPlaySpeed, resetSimulation,
    setLeftDrawerOpen, setLeftDrawerTab, setRightDrawerOpen, setRightDrawerTab,
    setLiveWeather, setLiveFires, setLiveEarthquakes, setLiveRiverGauges,
    setIsWeatherEffectsEnabled, setLightingMode,
    setActiveBroadcast, setActiveIAP, setIsBroadcastModalOpen, setIsIAPModalOpen, setIsLoadingReport,
    setMapToolMode, addCustomShelter, toggleClosedEdge, setCustomEpicenter,
    setInspectedFeature, clearMapInterventions,
  } = store;

  const [apiReady, setApiReady] = useState(false);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoResults, setGeoResults] = useState([]);
  const [isSearchingGeo, setIsSearchingGeo] = useState(false);
  const [flyTarget, setFlyTarget] = useState(null);

  const refreshLiveFeeds = async (lat, lon) => {
    try {
      const [w, f, q, r] = await Promise.all([
        liveApi.weather(lat, lon).catch(() => null),
        liveApi.fires().catch(() => []),
        liveApi.earthquakes().catch(() => []),
        liveApi.riverGauges().catch(() => []),
      ]);
      if (w) setLiveWeather(w);
      if (f) setLiveFires(f);
      if (q) setLiveEarthquakes(q);
      if (r) setLiveRiverGauges(r);
    } catch (e) {
      console.warn('Live feeds update error:', e);
    }
  };

  // Load catalog and auto-select initial zone
  useEffect(() => {
    Promise.all([zonesApi.list(), hazardsApi.list()])
      .then(([zResp, hResp]) => {
        setZones(zResp.zones);
        setHazards(hResp.hazards);
        setApiReady(true);
        if (zResp.zones && zResp.zones.length > 0 && !selectedZoneId) {
          const defaultZone = zResp.zones.find((z) => z.id === 'chennai-adyar-basin') || zResp.zones[0];
          setTimeout(() => {
            selectAndLoadZone(defaultZone, hResp.hazards);
          }, 50);
        }
      })
      .catch((err) => {
        console.error('Failed to load catalog:', err);
        setApiReady(true);
      });

    refreshLiveFeeds(13.0827, 80.2707);
  }, []);

  const zone = zones.find((z) => z.id === selectedZoneId);
  const hazardSpec = hazards.find((h) => h.id === selectedHazard);

  const buildDefaultParams = (hzId, specsList, targetZone) => {
    const spec = (specsList || hazards).find((h) => h.id === hzId);
    const base = {};
    if (spec?.params) {
      spec.params.forEach((p) => {
        base[p.key] = p.default;
      });
    }
    if (targetZone?.default_params && targetZone.primary_hazard === hzId) {
      Object.assign(base, targetZone.default_params);
    }
    return base;
  };

  const buildPlan = (
    activeRegion,
    name = 'Plan A',
    extraShelters = customShelters,
    closedIds = closedEdgeIds
  ) => {
    const reg = activeRegion || regionData;
    if (!reg) return null;
    const baseShelters = (reg.candidate_shelters || []).slice(0, 4).map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      capacity: s.capacity,
    }));
    const mergedShelters = [
      ...baseShelters,
      ...(extraShelters || []).map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        capacity: s.capacity || 250,
      })),
    ];
    const rescueUnits = (reg.nodes || []).length > 0
      ? [{ id: 'ru_1', lat: reg.nodes[0].lat, lon: reg.nodes[0].lon, capacity: 15 }]
      : [];
    return {
      name,
      shelters: mergedShelters,
      closed_edge_ids: closedIds || [],
      warning_lead_min: 12,
      rescue_units: rescueUnits,
    };
  };

  const runSimulationForData = async (
    activeRegion,
    targetZone,
    targetHazard,
    customParams,
    overrideEpicenter = customEpicenter,
    overrideShelters = customShelters,
    overrideClosed = closedEdgeIds
  ) => {
    if (!activeRegion) return;
    const hz = targetHazard || selectedHazard;
    const paramsToUse = { ...(customParams || hazardParams || targetZone?.default_params || {}) };
    if (overrideEpicenter) {
      paramsToUse.origin_lat = overrideEpicenter.lat;
      paramsToUse.origin_lon = overrideEpicenter.lon;
    }

    setIsSimulating(true);
    setSimulationError(null);
    try {
      const plan = buildPlan(activeRegion, 'Plan A', overrideShelters, overrideClosed);
      setPlanA(plan);
      const sim = await simulateApi.run({
        zone_id: targetZone?.id,
        bbox: targetZone ? undefined : activeRegion.bbox,
        region_type: targetZone ? undefined : activeRegion.region_type,
        hazard_type: hz,
        hazard_params: paramsToUse,
        plan,
        steps: 24,
        dt_min: 5.0,
        agent_count: 200,
      });
      setSimulationA(sim);
      setAnimationStep(0);
      setIsPlaying(true);
      setActivePanel('simulate');
    } catch (err) {
      setSimulationError(err.message);
    } finally {
      setIsSimulating(false);
    }
  };

  const selectAndLoadZone = async (targetZone, specsList) => {
    if (!targetZone) return;
    selectZone(targetZone.id);
    resetSimulation();
    clearMapInterventions();
    setMapToolMode('inspect');
    setActiveBroadcast(null);
    setActiveIAP(null);

    const hz = targetZone.primary_hazard || selectedHazard;
    selectHazard(hz);
    const mergedParams = buildDefaultParams(hz, specsList, targetZone);
    setHazardParams(mergedParams);

    setLoadingRegion(true);
    try {
      const data = await regionApi.load({ zone_id: targetZone.id, force_refresh: false });
      setRegionData(data);
      const cLat = targetZone.center?.[0] || 13.0827;
      const cLon = targetZone.center?.[1] || 80.2707;
      refreshLiveFeeds(cLat, cLon);
      await runSimulationForData(data, targetZone, hz, mergedParams, null, [], []);
    } catch (err) {
      setSimulationError(err.message);
    } finally {
      setLoadingRegion(false);
    }
  };

  const handleZoneSelect = async (id) => {
    const targetZone = zones.find((z) => z.id === id);
    await selectAndLoadZone(targetZone, hazards);
  };

  const handleHazardSelect = async (type) => {
    selectHazard(type);
    setActiveBroadcast(null);
    setActiveIAP(null);
    const mergedParams = buildDefaultParams(type, hazards, zone);
    setHazardParams(mergedParams);
    if (regionData) {
      await runSimulationForData(regionData, zone, type, mergedParams);
    }
  };

  const handleCustomBBox = async (bbox, overrideRegionType, overrideHazard, overrideParams, overrideEpicenter) => {
    setLoadingRegion(true);
    resetSimulation();
    selectZone(null);
    clearMapInterventions();
    setMapToolMode('inspect');
    setActiveBroadcast(null);
    setActiveIAP(null);
    try {
      const centerLat = (bbox.min_lat + bbox.max_lat) / 2;
      const centerLon = (bbox.min_lon + bbox.max_lon) / 2;
      let region_type = overrideRegionType || 'urban_floodplain';
      if (!overrideRegionType) {
        if (centerLat > 28 && centerLon > 75 && centerLon < 82) {
          region_type = 'himalayan_slope';
        } else if (centerLat < 15 || (centerLat < 20 && centerLon > 80)) {
          region_type = 'coastal';
        } else if (centerLat > 20 && centerLat < 28 && centerLon > 72 && centerLon < 80) {
          region_type = 'river_basin';
        }
      }

      const hz = overrideHazard || selectedHazard;
      if (overrideHazard) selectHazard(overrideHazard);
      const paramsToUse = overrideParams
        ? { ...buildDefaultParams(hz, hazards, null), ...overrideParams }
        : hazardParams;
      if (overrideParams) setHazardParams(paramsToUse);
      if (overrideEpicenter) setCustomEpicenter(overrideEpicenter);

      const data = await regionApi.load({
        bbox,
        region_type,
        force_refresh: false,
      });
      setRegionData(data);
      refreshLiveFeeds(centerLat, centerLon);
      await runSimulationForData(data, null, hz, paramsToUse, overrideEpicenter || null, [], []);
    } catch (err) {
      setSimulationError(err.message);
    } finally {
      setLoadingRegion(false);
    }
  };

  // All-India Geocoder Search (Nominatim)
  const handleGeoSearch = async (e) => {
    e.preventDefault();
    const q = geoQuery.trim();
    if (!q) return;
    setIsSearchingGeo(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&countrycodes=in&limit=5&q=${encodeURIComponent(q)}`
      );
      const data = await res.json();
      setGeoResults(Array.isArray(data) ? data : []);
    } catch (err) {
      console.warn('Geocode search error:', err);
      setGeoResults([]);
    } finally {
      setIsSearchingGeo(false);
    }
  };

  const handleSelectGeoResult = async (item) => {
    const lat = parseFloat(item.lat);
    const lon = parseFloat(item.lon);
    if (isNaN(lat) || isNaN(lon)) return;
    setGeoResults([]);
    setGeoQuery(item.display_name.split(',')[0]);
    setFlyTarget({ lat, lon, range: 6500, ts: Date.now() });
    const d = 0.018;
    await handleCustomBBox({
      min_lat: lat - d,
      max_lat: lat + d,
      min_lon: lon - d,
      max_lon: lon + d,
    });
  };

  // Live Feed -> Seed Weather or Fly & Simulate Wildfire/Earthquake
  const handleSeedWeather = async (w) => {
    if (!regionData || !w) return;
    const isWindy = (w.wind_speed_kmh || 0) >= 55;
    const targetHz = isWindy ? 'cyclone' : 'flood';
    selectHazard(targetHz);
    const nextParams = buildDefaultParams(targetHz, hazards, zone);
    if (targetHz === 'flood') {
      nextParams.rainfall_mm_hr = Math.min(200, Math.max(25, Math.round((w.precipitation_mm || 12) * 3.5)));
    } else {
      nextParams.max_wind_kmh = Math.min(250, Math.max(85, Math.round(w.wind_speed_kmh * 1.4)));
    }
    setHazardParams(nextParams);
    setRightDrawerTab('telemetry');
    await runSimulationForData(regionData, zone, targetHz, nextParams);
  };

  const handleFlyAndSimulateEvent = async ({ lat, lon, hazard, regionType, params }) => {
    setFlyTarget({ lat, lon, range: 7000, ts: Date.now() });
    setRightDrawerTab('telemetry');
    const d = 0.018;
    await handleCustomBBox(
      { min_lat: lat - d, max_lat: lat + d, min_lon: lon - d, max_lon: lon + d },
      regionType,
      hazard,
      params || {},
      { lat, lon }
    );
  };

  // Live Simulation ticker loop
  useEffect(() => {
    if (!isPlaying || !simulationA?.snapshots?.length) return;
    const max = simulationA.snapshots.length - 1;
    const intervalTime = Math.max(80, Math.round(450 / (playSpeed || 1)));
    const timer = setInterval(() => {
      setAnimationStep((prev) => (prev >= max ? 0 : prev + 1));
    }, intervalTime);
    return () => clearInterval(timer);
  }, [isPlaying, simulationA, playSpeed, setAnimationStep]);

  const handleRunSimulation = async () => {
    if (!regionData) return;
    await runSimulationForData(regionData, zone, selectedHazard, hazardParams);
  };

  const handleSetCustomEpicenter = async (coords) => {
    setCustomEpicenter(coords);
    setMapToolMode('inspect');
    if (regionData) {
      await runSimulationForData(regionData, zone, selectedHazard, hazardParams, coords);
    }
  };

  const handleComparePlans = async () => {
    if (!regionData) return;
    const basePlan = planA || buildPlan(regionData, 'Plan A');
    setPlanA(basePlan);
    setIsSimulating(true);
    setSimulationError(null);
    try {
      const pB = buildPlan(regionData, 'Plan B (Enhanced)');
      pB.shelters = [
        ...(regionData.candidate_shelters || []).slice(0, 5),
        ...customShelters,
      ].map((s) => ({
        id: s.id,
        name: s.name,
        lat: s.lat,
        lon: s.lon,
        capacity: s.capacity || 200,
      }));
      pB.warning_lead_min = 20;
      setPlanB(pB);

      const paramsToUse = { ...hazardParams };
      if (customEpicenter) {
        paramsToUse.origin_lat = customEpicenter.lat;
        paramsToUse.origin_lon = customEpicenter.lon;
      }

      const result = await simulateApi.compare({
        zone_id: zone?.id,
        bbox: zone ? undefined : regionData.bbox,
        region_type: zone ? undefined : regionData.region_type,
        hazard_type: selectedHazard,
        hazard_params: paramsToUse,
        plan_a: basePlan,
        plan_b: pB,
        steps: 24,
        dt_min: 5.0,
        agent_count: 200,
      });
      setSimulationA(result.plan_a);
      setSimulationB(result.plan_b);
      setAnimationStep(0);
      setActivePanel('compare');
    } catch (err) {
      setSimulationError(err.message);
    } finally {
      setIsSimulating(false);
    }
  };

  const handleOptimize = async () => {
    if (!regionData) return;
    setIsSimulating(true);
    setSimulationError(null);
    try {
      const paramsToUse = { ...hazardParams };
      if (customEpicenter) {
        paramsToUse.origin_lat = customEpicenter.lat;
        paramsToUse.origin_lon = customEpicenter.lon;
      }

      const result = await simulateApi.optimize({
        zone_id: zone?.id,
        bbox: zone ? undefined : regionData.bbox,
        region_type: zone ? undefined : regionData.region_type,
        hazard_type: selectedHazard,
        hazard_params: paramsToUse,
        baseline_plan: planA || buildPlan(regionData, 'Baseline'),
        steps: 24,
        dt_min: 5.0,
        agent_count: 200,
      });
      setSimulationA(result.baseline);
      setSimulationB(result.optimized);
      setPlanA(result.baseline_plan || buildPlan(regionData, 'Baseline'));
      setPlanB(result.optimized_plan);
      setActivePanel('compare');
      setAnimationStep(0);
    } catch (err) {
      setSimulationError(err.message);
    } finally {
      setIsSimulating(false);
    }
  };

  const handleToggleBroadcast = async () => {
    setIsBroadcastModalOpen(true);
    if (activeBroadcast) return;
    setIsLoadingReport(true);
    try {
      const activeZoneId = selectedZoneId || regionData?.region_id || (zones[0]?.id ?? 'chennai-adyar-basin');
      const hasCustomBBox = !selectedZoneId && regionData?.bbox;
      const bcast = await reportApi.broadcast({
        zone_id: hasCustomBBox ? undefined : activeZoneId,
        bbox: hasCustomBBox ? regionData.bbox : undefined,
        region_type: regionData?.region_type || 'urban_floodplain',
        hazard_type: selectedHazard || 'flood',
        hazard_params: hazardParams,
        steps: 16,
        agent_count: 80,
      });
      setActiveBroadcast(bcast);
    } catch (e) {
      setSimulationError(e.message);
    } finally {
      setIsLoadingReport(false);
    }
  };

  const handleToggleIAP = async () => {
    setIsIAPModalOpen(true);
    if (activeIAP) return;
    setIsLoadingReport(true);
    try {
      const activeZoneId = selectedZoneId || regionData?.region_id || (zones[0]?.id ?? 'chennai-adyar-basin');
      const hasCustomBBox = !selectedZoneId && regionData?.bbox;
      const iap = await reportApi.iap({
        zone_id: hasCustomBBox ? undefined : activeZoneId,
        bbox: hasCustomBBox ? regionData.bbox : undefined,
        region_type: regionData?.region_type || 'urban_floodplain',
        hazard_type: selectedHazard || 'flood',
        hazard_params: hazardParams,
        steps: 16,
        agent_count: 80,
      });
      setActiveIAP(iap);
    } catch (e) {
      setSimulationError(e.message);
    } finally {
      setIsLoadingReport(false);
    }
  };

  const currentSnap = simulationA?.snapshots?.[animationStep];
  const cascadingCount = currentSnap?.cascading_events?.length || 0;

  if (!apiReady) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-slate-200">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-medium text-slate-400 tracking-wide">
            Initializing AapdaTwin India Digital Twin…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Unified Slim Command Header */}
      <header className="h-14 shrink-0 bg-slate-950 border-b border-slate-800/90 px-4 flex items-center justify-between gap-3 z-30">
        {/* Left: Brand & Active Zone */}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setLeftDrawerOpen(!leftDrawerOpen)}
            className={`p-2 rounded-lg border transition ${
              leftDrawerOpen
                ? 'bg-slate-800 border-slate-700 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
            title={leftDrawerOpen ? 'Hide Setup Sidebar' : 'Show Setup Sidebar'}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-rose-500/20 to-blue-600/20 border border-rose-500/30 flex items-center justify-center">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
            </div>
            <div className="hidden sm:block">
              <div className="text-sm font-bold tracking-tight text-white leading-none">
                Aapda<span className="text-rose-400">Twin</span>
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">India 3D Disaster Twin</div>
            </div>
          </div>

          <div className="h-5 w-px bg-slate-800 hidden md:block" />

          {/* Active Zone & Hazard Pill */}
          <div className="hidden lg:flex items-center gap-2 min-w-0">
            <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-200 truncate max-w-[190px]">
              {zone
                ? `${zone.name.split('–')[0].trim()}, ${zone.state}`
                : regionData
                ? `${regionData.name}`
                : 'Select zone'}
            </span>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/30 shrink-0">
              {hazardSpec ? hazardSpec.name.split('&')[0].trim() : selectedHazard}
            </span>
          </div>

          {/* All-India City/Place Geocoder Search */}
          <div className="relative hidden md:block ml-1">
            <form onSubmit={handleGeoSearch} className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={geoQuery}
                onChange={(e) => setGeoQuery(e.target.value)}
                placeholder="Jump to any Indian city/town…"
                className="w-52 lg:w-64 bg-slate-900 border border-slate-800 focus:border-blue-500/70 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none transition"
              />
              {geoQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setGeoQuery('');
                    setGeoResults([]);
                  }}
                  className="absolute right-2 text-slate-500 hover:text-slate-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </form>

            {geoResults.length > 0 && (
              <div className="absolute left-0 top-10 w-80 bg-slate-950/95 backdrop-blur-xl border border-slate-700 rounded-xl shadow-2xl overflow-hidden z-50">
                <div className="px-3 py-1.5 bg-slate-900 border-b border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {isSearchingGeo ? 'Searching India…' : 'Select Location to Fly & Simulate'}
                </div>
                {geoResults.map((item) => (
                  <button
                    key={item.place_id}
                    onClick={() => handleSelectGeoResult(item)}
                    className="w-full text-left px-3 py-2 hover:bg-slate-800/80 border-b border-slate-900 text-xs text-slate-200 flex items-start gap-2 transition"
                  >
                    <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                    <span className="line-clamp-2">{item.display_name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Primary Operations & Inspector Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          {isLoadingRegion && (
            <span className="text-[10px] text-amber-300 animate-pulse font-mono hidden xl:inline">
              Loading DEM…
            </span>
          )}

          <button
            onClick={handleRunSimulation}
            disabled={isSimulating || !regionData}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold transition shadow-sm disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isSimulating ? 'Simulating…' : 'Simulate'}</span>
          </button>

          <button
            onClick={handleOptimize}
            disabled={isSimulating || !regionData}
            className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700/80 rounded-lg text-xs font-semibold transition disabled:opacity-40"
            title="Generate AI-Optimized Evacuation & Shelter Plan"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>AI Optimize</span>
          </button>

          <div className="h-5 w-px bg-slate-800 hidden sm:block" />

          <button
            onClick={handleToggleBroadcast}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 rounded-lg text-xs font-semibold transition"
            title="Multilingual Emergency Alert & Siren (EN / HI / TA / BN)"
          >
            <Bell className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Alert</span>
          </button>

          <button
            onClick={handleToggleIAP}
            className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 rounded-lg text-xs font-semibold transition"
            title="NDMA Incident Action Plan & GIS GeoJSON Export"
          >
            <FileText className="w-3.5 h-3.5" />
            <span className="hidden md:inline">IAP Report</span>
          </button>

          <button
            onClick={() => setRightDrawerOpen(!rightDrawerOpen)}
            className={`relative p-2 rounded-lg border transition ${
              rightDrawerOpen
                ? 'bg-slate-800 border-slate-700 text-white'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
            title={rightDrawerOpen ? 'Hide Telemetry Drawer' : 'Show Telemetry & Live Feeds'}
          >
            <PanelRight className="w-4 h-4" />
            {cascadingCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-[9px] font-bold text-white flex items-center justify-center">
                {cascadingCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main 3-Pane Command Workspace */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Collapsible Drawer: Zones | Hazard | Planning */}
        {leftDrawerOpen && (
          <aside className="w-80 shrink-0 bg-slate-950 border-r border-slate-800/90 flex flex-col z-20">
            {/* 3-Tab Switcher */}
            <div className="p-2.5 border-b border-slate-800/90">
              <div className="grid grid-cols-3 gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
                <button
                  onClick={() => setLeftDrawerTab('zones')}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                    leftDrawerTab === 'zones'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Zones</span>
                </button>
                <button
                  onClick={() => setLeftDrawerTab('hazard')}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                    leftDrawerTab === 'hazard'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Hazard</span>
                </button>
                <button
                  onClick={() => setLeftDrawerTab('plan')}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                    leftDrawerTab === 'plan'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Timer className="w-3.5 h-3.5" />
                  <span>Plan</span>
                </button>
              </div>
            </div>

            {/* Active Tab Body */}
            <div className="flex-1 overflow-y-auto p-3.5">
              {leftDrawerTab === 'zones' && (
                <ZoneSelector zones={zones} selectedId={selectedZoneId} onSelect={handleZoneSelect} />
              )}

              {leftDrawerTab === 'hazard' && (
                <HazardPanel
                  hazards={hazards}
                  selected={selectedHazard}
                  onSelect={handleHazardSelect}
                  hazardParams={hazardParams}
                  onChangeParam={setHazardParam}
                  onResetParams={() => setHazardParams(buildDefaultParams(selectedHazard, hazards, zone))}
                  onApplyAndRun={handleRunSimulation}
                  isSimulating={isSimulating}
                  canRun={Boolean(regionData)}
                />
              )}

              {leftDrawerTab === 'plan' && (
                <div className="space-y-3">
                  <PlanControls />

                  <div className="cmd-card space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Scenario Actions
                    </div>
                    <button
                      onClick={handleComparePlans}
                      disabled={isSimulating || !regionData}
                      className="w-full btn-secondary flex items-center justify-center gap-2"
                    >
                      <Timer className="w-3.5 h-3.5 text-cyan-400" />
                      <span>Compare Plan A vs Plan B</span>
                    </button>
                    <button
                      onClick={handleOptimize}
                      disabled={isSimulating || !regionData}
                      className="w-full btn-primary flex items-center justify-center gap-2"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>AI-Optimize Shelters & Lead Time</span>
                    </button>
                    <button
                      onClick={() => {
                        clearMapInterventions();
                        resetSimulation();
                      }}
                      className="w-full py-1.5 text-xs text-slate-400 hover:text-rose-400 flex items-center justify-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3 h-3" /> Reset Simulation & Map
                    </button>
                  </div>
                </div>
              )}

              {simulationError && (
                <div className="mt-3 p-3 rounded-xl bg-rose-950/50 border border-rose-800/70 text-rose-200 text-xs flex items-start justify-between gap-2">
                  <span>{simulationError}</span>
                  <button onClick={() => setSimulationError(null)} className="text-rose-400 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Center: Unobstructed 3D Cesium Viewport */}
        <main className="flex-1 relative bg-slate-950 min-w-0">
          <MapViewCesium
            regionData={regionData}
            zone={zone}
            hazard={selectedHazard}
            simulation={simulationA}
            step={animationStep}
            isPlaying={isPlaying}
            playSpeed={playSpeed}
            setPlaySpeed={setPlaySpeed}
            setIsPlaying={setIsPlaying}
            setAnimationStep={setAnimationStep}
            isSimulating={isSimulating}
            isLoadingRegion={isLoadingRegion}
            onCustomBBox={handleCustomBBox}
            liveFires={liveFires}
            liveEarthquakes={liveEarthquakes}
            liveRiverGauges={liveRiverGauges}
            isWeatherEffectsEnabled={isWeatherEffectsEnabled}
            onToggleWeatherEffects={() => setIsWeatherEffectsEnabled(!isWeatherEffectsEnabled)}
            lightingMode={lightingMode}
            onSetLightingMode={setLightingMode}
            mapToolMode={mapToolMode}
            onChangeMapToolMode={setMapToolMode}
            customShelters={customShelters}
            onAddCustomShelter={addCustomShelter}
            closedEdgeIds={closedEdgeIds}
            onToggleClosedEdge={toggleClosedEdge}
            customEpicenter={customEpicenter}
            onSetCustomEpicenter={handleSetCustomEpicenter}
            inspectedFeature={inspectedFeature}
            onInspectFeature={setInspectedFeature}
            onClearInterventions={clearMapInterventions}
            flyTarget={flyTarget}
          />
        </main>

        {/* Right Collapsible Inspector Drawer: Telemetry | Live Feeds | Compare */}
        {rightDrawerOpen && (
          <aside className="w-[340px] shrink-0 bg-slate-950 border-l border-slate-800/90 flex flex-col z-20">
            {/* 3-Tab Switcher */}
            <div className="p-2.5 border-b border-slate-800/90">
              <div className="grid grid-cols-3 gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
                <button
                  onClick={() => setRightDrawerTab('telemetry')}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                    rightDrawerTab === 'telemetry'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Telemetry</span>
                </button>
                <button
                  onClick={() => setRightDrawerTab('feeds')}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                    rightDrawerTab === 'feeds'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Live Feeds</span>
                </button>
                <button
                  onClick={() => setRightDrawerTab('compare')}
                  className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                    rightDrawerTab === 'compare'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Compare</span>
                </button>
              </div>
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-3.5">
              {rightDrawerTab === 'telemetry' && (
                <SimulationView sim={simulationA} step={animationStep} />
              )}

              {rightDrawerTab === 'feeds' && (
                <LiveFeedsDrawer
                  liveWeather={liveWeather}
                  liveFires={liveFires}
                  liveEarthquakes={liveEarthquakes}
                  liveRiverGauges={liveRiverGauges}
                  onRefresh={() => {
                    const cLat = zone?.center?.[0] || 13.0827;
                    const cLon = zone?.center?.[1] || 80.2707;
                    refreshLiveFeeds(cLat, cLon);
                  }}
                  onSeedWeather={handleSeedWeather}
                  onFlyAndSimulateEvent={handleFlyAndSimulateEvent}
                />
              )}

              {rightDrawerTab === 'compare' && (
                <Scorecard simA={simulationA} simB={simulationB} />
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Multilingual Emergency Broadcast Siren Modal */}
      {isBroadcastModalOpen && (
        <BroadcastModal
          broadcast={activeBroadcast}
          isLoading={isLoadingReport}
          onClose={() => setIsBroadcastModalOpen(false)}
        />
      )}

      {/* NDMA Incident Action Plan (IAP) & GeoJSON Modal */}
      {isIAPModalOpen && (
        <IAPModal
          iap={activeIAP}
          isLoading={isLoadingReport}
          onClose={() => setIsIAPModalOpen(false)}
        />
      )}
    </div>
  );
}
