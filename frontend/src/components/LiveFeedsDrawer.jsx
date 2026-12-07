import { useState } from 'react';
import {
  CloudRain,
  Flame,
  Activity,
  Waves,
  RefreshCw,
  Crosshair,
  Zap,
} from 'lucide-react';

export function LiveFeedsDrawer({
  liveWeather,
  liveFires = [],
  liveEarthquakes = [],
  liveRiverGauges = [],
  onRefresh,
  onSeedWeather,
  onFlyAndSimulateEvent,
}) {
  const [activeTab, setActiveTab] = useState('weather'); // 'weather' | 'fires' | 'quakes' | 'rivers'

  const alertColorMap = {
    Green: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    Yellow: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    Orange: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    Red: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };

  const weatherBadge = alertColorMap[liveWeather?.ndma_alert_color] || alertColorMap.Green;

  return (
    <div className="space-y-3">
      {/* Header + Refresh */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            IMD • NASA • USGS • CWC
          </span>
        </div>
        {onRefresh && (
          <button
            onClick={onRefresh}
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 transition"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Sync</span>
          </button>
        )}
      </div>

      {/* Clean 4-tab Sub-Navigation */}
      <div className="grid grid-cols-4 gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
        <button
          onClick={() => setActiveTab('weather')}
          className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold transition ${
            activeTab === 'weather' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <CloudRain className="w-3 h-3" />
          <span>IMD</span>
        </button>

        <button
          onClick={() => setActiveTab('fires')}
          className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold transition ${
            activeTab === 'fires' ? 'bg-orange-600 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Flame className="w-3 h-3" />
          <span>Fires</span>
        </button>

        <button
          onClick={() => setActiveTab('quakes')}
          className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold transition ${
            activeTab === 'quakes' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Activity className="w-3 h-3" />
          <span>Quake</span>
        </button>

        <button
          onClick={() => setActiveTab('rivers')}
          className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold transition ${
            activeTab === 'rivers' ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Waves className="w-3 h-3" />
          <span>Rivers</span>
        </button>
      </div>

      {/* Weather Content */}
      {activeTab === 'weather' && (
        <div className="space-y-2.5">
          {liveWeather ? (
            <>
              <div className="cmd-card space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Doppler Weather Bulletin
                  </span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${weatherBadge}`}>
                    {liveWeather.ndma_alert_color} Alert
                  </span>
                </div>
                <div className="text-xs text-slate-200 leading-relaxed">{liveWeather.summary}</div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2.5">
                  <div className="text-[10px] text-slate-400">Temperature</div>
                  <div className="font-mono font-bold text-cyan-300 mt-0.5 tabular-nums">
                    {liveWeather.temperature_c}°C
                  </div>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2.5">
                  <div className="text-[10px] text-slate-400">Precipitation</div>
                  <div className="font-mono font-bold text-blue-400 mt-0.5 tabular-nums">
                    {liveWeather.precipitation_mm} mm
                  </div>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2.5">
                  <div className="text-[10px] text-slate-400">Wind Speed</div>
                  <div className="font-mono font-bold text-emerald-400 mt-0.5 tabular-nums">
                    {liveWeather.wind_speed_kmh} km/h
                  </div>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2.5">
                  <div className="text-[10px] text-slate-400">Radar Echo</div>
                  <div className="font-mono font-bold text-amber-400 mt-0.5 tabular-nums">
                    {liveWeather.radar_reflectivity_dbz} dBZ
                  </div>
                </div>
              </div>

              {onSeedWeather && (
                <button
                  onClick={() => onSeedWeather(liveWeather)}
                  className="w-full btn-secondary flex items-center justify-center gap-1.5 text-cyan-300 border-cyan-500/30 hover:bg-cyan-950/40"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Seed Simulation with Live Weather</span>
                </button>
              )}
            </>
          ) : (
            <div className="text-center py-8 text-xs text-slate-500">Fetching live Doppler telemetry…</div>
          )}
        </div>
      )}

      {/* NASA FIRMS Content */}
      {activeTab === 'fires' && (
        <div className="space-y-2">
          {liveFires.length > 0 ? (
            liveFires.map((fire) => (
              <div
                key={fire.id}
                className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-orange-300 flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5" />
                      <span>Thermal Anomaly</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 font-mono tabular-nums">
                      {fire.lat.toFixed(2)}°N, {fire.lon.toFixed(2)}°E • {fire.satellite}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="font-bold text-amber-300">{fire.frp_mw} MW</div>
                    <div className="text-[10px] text-slate-500">{fire.brightness_kelvin} K</div>
                  </div>
                </div>

                {onFlyAndSimulateEvent && (
                  <button
                    onClick={() =>
                      onFlyAndSimulateEvent({
                        lat: fire.lat,
                        lon: fire.lon,
                        hazard: 'wildfire',
                        regionType: 'forest_ridge',
                        label: `NASA FIRMS Hotspot (${fire.frp_mw} MW)`,
                      })
                    }
                    className="w-full py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>Fly & Simulate Wildfire Here</span>
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="text-center py-8 text-xs text-slate-500">No active thermal hotspots detected.</div>
          )}
        </div>
      )}

      {/* USGS Earthquakes */}
      {activeTab === 'quakes' && (
        <div className="space-y-2">
          {liveEarthquakes.length > 0 ? (
            liveEarthquakes.map((eq) => (
              <div
                key={eq.id}
                className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 font-mono text-[10px] shrink-0">
                        M {eq.magnitude}
                      </span>
                      <span className="truncate">{eq.place}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1 font-mono tabular-nums">
                      Depth {eq.depth_km}km • Est. PGA {eq.pga_estimate_g}g
                    </div>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300 shrink-0">
                    {eq.severity}
                  </span>
                </div>

                {onFlyAndSimulateEvent && (
                  <button
                    onClick={() =>
                      onFlyAndSimulateEvent({
                        lat: eq.lat,
                        lon: eq.lon,
                        hazard: 'earthquake',
                        regionType: 'seismic_basin',
                        params: { magnitude_mw: Math.max(5.2, eq.magnitude), focal_depth_km: eq.depth_km },
                        label: `M${eq.magnitude} ${eq.place}`,
                      })
                    }
                    className="w-full py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition"
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>Fly & Simulate Quake Here</span>
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="text-center py-8 text-xs text-slate-500">No recent seismic events detected.</div>
          )}
        </div>
      )}

      {/* CWC River Gauges */}
      {activeTab === 'rivers' && (
        <div className="space-y-2">
          {liveRiverGauges.length > 0 ? (
            liveRiverGauges.map((g) => {
              const isDanger = g.current_water_level_m >= g.danger_level_m;
              const isWarning = g.current_water_level_m >= g.warning_level_m;
              return (
                <div
                  key={g.station_id}
                  className={`p-2.5 rounded-xl border text-xs flex items-center justify-between ${
                    isDanger
                      ? 'bg-rose-950/35 border-rose-800/60'
                      : isWarning
                      ? 'bg-amber-950/35 border-amber-800/60'
                      : 'bg-slate-900/80 border-slate-800'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-semibold text-slate-100 truncate">
                      {g.river_name} • {g.station_name}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                      Danger: {g.danger_level_m}m • Trend: <span className="capitalize text-slate-300">{g.trend}</span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      className={`font-mono font-bold tabular-nums ${
                        isDanger ? 'text-rose-400' : isWarning ? 'text-amber-400' : 'text-cyan-300'
                      }`}
                    >
                      {g.current_water_level_m}m
                    </div>
                    <div className="text-[9px] font-semibold uppercase text-slate-400">
                      {isDanger ? 'Above Danger' : isWarning ? 'Warning' : 'Normal'}
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-center py-8 text-xs text-slate-500">Loading river telemetry…</div>
          )}
        </div>
      )}
    </div>
  );
}
