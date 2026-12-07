import {
  Waves,
  Mountain,
  Wind,
  Flame,
  Activity,
  Sliders,
  Play,
  RotateCcw,
} from 'lucide-react';

const HAZARD_STYLES = {
  flood: {
    icon: Waves,
    activeCard: 'bg-blue-500/15 border-blue-500/70 text-blue-200',
    iconWrap: 'bg-blue-500/20 text-blue-400',
  },
  landslide: {
    icon: Mountain,
    activeCard: 'bg-amber-500/15 border-amber-500/70 text-amber-200',
    iconWrap: 'bg-amber-500/20 text-amber-400',
  },
  cyclone: {
    icon: Wind,
    activeCard: 'bg-violet-500/15 border-violet-500/70 text-violet-200',
    iconWrap: 'bg-violet-500/20 text-violet-400',
  },
  wildfire: {
    icon: Flame,
    activeCard: 'bg-orange-500/15 border-orange-500/70 text-orange-200',
    iconWrap: 'bg-orange-500/20 text-orange-400',
  },
  earthquake: {
    icon: Activity,
    activeCard: 'bg-rose-500/15 border-rose-500/70 text-rose-200',
    iconWrap: 'bg-rose-500/20 text-rose-400',
  },
};

const PARAM_LABELS = {
  rainfall_mm_hr: 'Rainfall Intensity',
  river_surge_m: 'River / Drain Surge',
  embankment_breach: 'Embankment / Levee Breach',
  soil_saturation: 'Soil Saturation',
  slope_threshold_deg: 'Critical Slope Angle',
  max_wind_kmh: 'Peak Sustained Wind',
  surge_height_m: 'Coastal Storm Surge',
  storm_speed_kmh: 'Forward Track Speed',
  wind_speed_kmh: 'Wind Speed',
  wind_dir_deg: 'Wind Direction',
  fuel_dryness: 'Fuel Dryness',
  magnitude_mw: 'Magnitude (Mw)',
  focal_depth_km: 'Focal Depth',
  liquefaction_factor: 'Soil Amplification',
};

export function HazardPanel({
  hazards,
  selected,
  onSelect,
  hazardParams = {},
  onChangeParam,
  onResetParams,
  onApplyAndRun,
  isSimulating = false,
  canRun = false,
}) {
  const spec = hazards.find((h) => h.id === selected);
  if (!spec) return null;

  return (
    <div className="space-y-4">
      {/* Hazard Plugin Grid */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            NDMA Hazard Model
          </span>
          <span className="text-[10px] font-mono text-slate-500">{hazards.length} Plugins</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {hazards.map((h) => {
            const isActive = h.id === selected;
            const style = HAZARD_STYLES[h.id] || HAZARD_STYLES.flood;
            const Icon = style.icon;
            return (
              <button
                key={h.id}
                onClick={() => onSelect(h.id)}
                className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all ${
                  isActive
                    ? style.activeCard
                    : 'bg-slate-900/60 border-slate-800/90 text-slate-300 hover:bg-slate-800/70 hover:border-slate-700'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    isActive ? style.iconWrap : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{h.name.split('&')[0].trim()}</div>
                  <div className="text-[10px] text-slate-400 truncate">{h.unit_label}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Model Description */}
      <div className="bg-slate-900/70 border border-slate-800/90 rounded-xl p-3">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-400 mb-1">
          {spec.ndma_category}
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">{spec.description}</p>
      </div>

      {/* Interactive Physics Parameters */}
      <div className="cmd-card space-y-3.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-cyan-400" />
            Physics Parameters
          </span>
          {onResetParams && (
            <button
              onClick={onResetParams}
              className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1"
              title="Reset parameters to defaults"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          )}
        </div>

        <div className="space-y-3.5">
          {spec.params.map((p) => {
            const currentVal = hazardParams[p.key] !== undefined ? hazardParams[p.key] : p.default;
            return (
              <div key={p.key} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    {PARAM_LABELS[p.key] || p.label}
                  </span>
                  {p.type !== 'bool' && (
                    <span className="font-mono text-xs font-semibold text-cyan-300 tabular-nums">
                      {currentVal} {p.unit || ''}
                    </span>
                  )}
                </div>

                {p.type === 'bool' ? (
                  <label className="flex items-center justify-between bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2 cursor-pointer">
                    <span className="text-xs text-slate-300">{p.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(currentVal)}
                      onChange={(e) => onChangeParam && onChangeParam(p.key, e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-500 cursor-pointer"
                    />
                  </label>
                ) : (
                  <>
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={currentVal}
                      onChange={(e) => onChangeParam && onChangeParam(p.key, Number(e.target.value))}
                      className="w-full cmd-slider"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                      <span>{p.min}</span>
                      <span>{p.max}</span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {onApplyAndRun && (
          <button
            onClick={onApplyAndRun}
            disabled={!canRun || isSimulating}
            className="w-full btn-primary flex items-center justify-center gap-2 pt-2"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isSimulating ? 'Running Physics…' : 'Apply & Re-Run Simulation'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
