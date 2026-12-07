import { create } from 'zustand';

export const useStore = create((set) => ({
  // Catalog data
  zones: [],
  hazards: [],
  selectedZoneId: null,
  selectedHazard: 'flood',
  hazardParams: {},

  // Region
  regionData: null,
  customBBox: null,
  isLoadingRegion: false,

  // Tactical Map Interventions (User-placed on 3D Globe)
  mapToolMode: 'inspect', // 'inspect' | 'draw' | 'add_shelter' | 'add_roadblock' | 'set_epicenter'
  customShelters: [], // [{ id, name, lat, lon, capacity }]
  closedEdgeIds: [], // [edgeId, ...]
  customEpicenter: null, // { lat, lon }
  inspectedFeature: null, // { title, subtitle, metrics: [{ label, value, tone }] }

  // Plans & simulation
  planA: null,
  planB: null,
  simulationA: null,
  simulationB: null,
  isSimulating: false,
  simulationError: null,

  // Live telemetry & feeds
  liveWeather: null,
  liveFires: [],
  liveEarthquakes: [],
  liveRiverGauges: [],

  // 3D Visualization controls
  isWeatherEffectsEnabled: true,
  lightingMode: 'day', // 'day' | 'night' | 'blackout'

  // Incident Action Plan & Emergency Broadcast
  activeBroadcast: null,
  activeIAP: null,
  isIAPModalOpen: false,
  isBroadcastModalOpen: false,
  isLoadingReport: false,

  // Command Center Layout State
  leftDrawerOpen: true,
  leftDrawerTab: 'zones', // 'zones' | 'hazard' | 'plan'
  rightDrawerOpen: true,
  rightDrawerTab: 'telemetry', // 'telemetry' | 'feeds' | 'compare'
  activePanel: 'simulate',

  // Playback
  animationStep: 0,
  isPlaying: false,
  playSpeed: 1,

  // Actions
  setZones: (zones) => set({ zones }),
  setHazards: (hazards) => set({ hazards }),
  selectZone: (zoneId) => set({ selectedZoneId: zoneId }),
  selectHazard: (hazardType) => set({ selectedHazard: hazardType }),
  setHazardParams: (params) => set({ hazardParams: params || {} }),
  setHazardParam: (key, value) =>
    set((state) => ({
      hazardParams: { ...state.hazardParams, [key]: value },
    })),
  setCustomBBox: (bbox) => set({ customBBox: bbox }),
  setRegionData: (data) => set({ regionData: data }),
  setLoadingRegion: (loading) => set({ isLoadingRegion: loading }),

  // Tactical Map Tools actions
  setMapToolMode: (mode) => set({ mapToolMode: mode }),
  addCustomShelter: (shelter) =>
    set((state) => ({ customShelters: [...state.customShelters, shelter] })),
  removeCustomShelter: (id) =>
    set((state) => ({
      customShelters: state.customShelters.filter((s) => s.id !== id),
    })),
  toggleClosedEdge: (edgeId) =>
    set((state) => {
      const exists = state.closedEdgeIds.includes(edgeId);
      return {
        closedEdgeIds: exists
          ? state.closedEdgeIds.filter((id) => id !== edgeId)
          : [...state.closedEdgeIds, edgeId],
      };
    }),
  setCustomEpicenter: (epicenter) => set({ customEpicenter: epicenter }),
  setInspectedFeature: (feature) => set({ inspectedFeature: feature }),
  clearMapInterventions: () =>
    set({
      customShelters: [],
      closedEdgeIds: [],
      customEpicenter: null,
      inspectedFeature: null,
    }),

  setPlanA: (plan) => set({ planA: plan }),
  setPlanB: (plan) => set({ planB: plan }),
  setSimulationA: (sim) => set({ simulationA: sim }),
  setSimulationB: (sim) => set({ simulationB: sim }),
  setIsSimulating: (loading) => set({ isSimulating: loading }),
  setSimulationError: (err) => set({ simulationError: err }),
  setLeftDrawerOpen: (open) => set({ leftDrawerOpen: open }),
  setLeftDrawerTab: (tab) => set({ leftDrawerTab: tab }),
  setRightDrawerOpen: (open) => set({ rightDrawerOpen: open }),
  setRightDrawerTab: (tab) => set({ rightDrawerTab: tab }),
  setActivePanel: (panel) =>
    set({
      activePanel: panel,
      rightDrawerTab: panel === 'compare' ? 'compare' : 'telemetry',
      rightDrawerOpen: true,
    }),
  setAnimationStep: (step) =>
    set((state) => ({
      animationStep:
        typeof step === 'function'
          ? Math.max(0, Number(step(state.animationStep || 0)))
          : Math.max(0, Number(step || 0)),
    })),
  setIsPlaying: (playing) => set({ isPlaying: playing }),
  setPlaySpeed: (speed) => set({ playSpeed: speed }),
  setLiveWeather: (weather) => set({ liveWeather: weather }),
  setLiveFires: (fires) => set({ liveFires: fires }),
  setLiveEarthquakes: (quakes) => set({ liveEarthquakes: quakes }),
  setLiveRiverGauges: (gauges) => set({ liveRiverGauges: gauges }),
  setIsWeatherEffectsEnabled: (enabled) => set({ isWeatherEffectsEnabled: enabled }),
  setLightingMode: (mode) => set({ lightingMode: mode }),
  setActiveBroadcast: (bcast) => set({ activeBroadcast: bcast }),
  setActiveIAP: (iap) => set({ activeIAP: iap }),
  setIsIAPModalOpen: (open) => set({ isIAPModalOpen: open }),
  setIsBroadcastModalOpen: (open) => set({ isBroadcastModalOpen: open }),
  setIsLoadingReport: (loading) => set({ isLoadingReport: loading }),
  resetSimulation: () =>
    set({
      simulationA: null,
      simulationB: null,
      planA: null,
      planB: null,
      animationStep: 0,
      isPlaying: false,
      simulationError: null,
    }),
}));
