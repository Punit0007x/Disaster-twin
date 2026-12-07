import { useState, useMemo } from 'react';
import {
  MapPin,
  Search,
  Waves,
  Mountain,
  Wind,
  Flame,
  Activity,
  X,
  Users,
} from 'lucide-react';

const HAZARD_META = {
  flood: {
    label: 'Flood',
    icon: Waves,
    badge: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    dot: 'bg-blue-400',
  },
  landslide: {
    label: 'Landslide',
    icon: Mountain,
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
  },
  cyclone: {
    label: 'Cyclone',
    icon: Wind,
    badge: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    dot: 'bg-violet-400',
  },
  wildfire: {
    label: 'Wildfire',
    icon: Flame,
    badge: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    dot: 'bg-orange-400',
  },
  earthquake: {
    label: 'Quake',
    icon: Activity,
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400',
  },
};

const REGION_LABELS = {
  river_basin: 'River Basin',
  coastal: 'Coastal',
  himalayan_slope: 'Himalayan Slope',
  urban_floodplain: 'Urban Basin',
  forest_ridge: 'Forest Ridge',
  seismic_basin: 'Seismic Zone',
};

export function ZoneSelector({ zones, selectedId, onSelect }) {
  const [query, setQuery] = useState('');
  const [hazardFilter, setHazardFilter] = useState('all');

  const filteredZones = useMemo(() => {
    const q = query.trim().toLowerCase();
    return zones.filter((z) => {
      const matchesHazard = hazardFilter === 'all' || z.primary_hazard === hazardFilter;
      const matchesQuery =
        !q ||
        z.name?.toLowerCase().includes(q) ||
        z.state?.toLowerCase().includes(q) ||
        z.region_type?.toLowerCase().includes(q);
      return matchesHazard && matchesQuery;
    });
  }, [zones, query, hazardFilter]);

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* Search Input */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search city, basin, or state…"
          className="w-full bg-slate-900/90 border border-slate-800 rounded-lg pl-8 pr-8 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500/70 transition"
        />
        {query && (
          <button
            onClick={() => setQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
            aria-label="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Hazard Filter Pills */}
      <div className="flex flex-wrap gap-1">
        <button
          onClick={() => setHazardFilter('all')}
          className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
            hazardFilter === 'all'
              ? 'bg-blue-600 text-white'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
          }`}
        >
          All ({zones.length})
        </button>
        {Object.entries(HAZARD_META).map(([key, meta]) => (
          <button
            key={key}
            onClick={() => setHazardFilter(key)}
            className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
              hazardFilter === key
                ? 'bg-slate-700 text-white border border-slate-500'
                : 'bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800'
            }`}
          >
            {meta.label}
          </button>
        ))}
      </div>

      {/* Zone List */}
      <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
        {filteredZones.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-500">
            No zones match your filter.
          </div>
        ) : (
          filteredZones.map((z) => {
            const isSelected = z.id === selectedId;
            const meta = HAZARD_META[z.primary_hazard] || HAZARD_META.flood;
            const Icon = meta.icon;
            return (
              <button
                key={z.id}
                onClick={() => onSelect(z.id)}
                className={`w-full text-left flex items-start gap-2.5 p-2.5 rounded-xl border transition-all ${
                  isSelected
                    ? 'bg-blue-600/15 border-blue-500/60 shadow-sm shadow-blue-950/40'
                    : 'bg-slate-900/60 border-slate-800/80 hover:bg-slate-800/70 hover:border-slate-700'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex-shrink-0 flex items-center justify-center border mt-0.5 ${meta.badge}`}
                >
                  <Icon className="w-4 h-4" />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {z.name.split('–')[0].trim()}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 ${meta.badge}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {z.state} • {REGION_LABELS[z.region_type] || z.region_type}
                  </div>

                  {z.population_estimate && (
                    <div className="flex items-center gap-1 text-[10px] text-slate-500 mt-1 tabular-nums">
                      <Users className="w-3 h-3" />
                      <span>Est. {(z.population_estimate / 1000).toFixed(0)}k residents</span>
                    </div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Footer Hint */}
      <div className="text-[11px] text-slate-400 bg-slate-900/70 border border-slate-800/80 rounded-lg px-3 py-2 flex items-center gap-2">
        <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span>
          Or use <span className="text-cyan-300 font-medium">Draw Custom Region</span> on the 3D map.
        </span>
      </div>
    </div>
  );
}
