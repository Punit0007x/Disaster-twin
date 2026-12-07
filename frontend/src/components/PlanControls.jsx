import { useStore } from '../store';
import {
  Building2,
  Users,
  ShieldAlert,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Zap,
  Shield,
} from 'lucide-react';

export function PlanControls() {
  const { planA, planB, customShelters, closedEdgeIds, customEpicenter } = useStore();

  return (
    <div className="space-y-3">
      {(customShelters.length > 0 || closedEdgeIds.length > 0 || customEpicenter) && (
        <div className="bg-cyan-950/35 border border-cyan-800/50 rounded-xl p-3 space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
            Map Interventions Queued
          </div>
          <div className="text-xs text-slate-300 space-y-0.5 tabular-nums">
            {customShelters.length > 0 && <div>• +{customShelters.length} field relief camp(s)</div>}
            {closedEdgeIds.length > 0 && <div>• {closedEdgeIds.length} road barricade(s)</div>}
            {customEpicenter && (
              <div>• Custom origin ({customEpicenter.lat.toFixed(3)}°N, {customEpicenter.lon.toFixed(3)}°E)</div>
            )}
          </div>
          <div className="text-[10px] text-cyan-400/90">Click "Simulate" to recompute routes & hazard spread.</div>
        </div>
      )}
      {planA ? (
        <div className="cmd-card space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-blue-400" />
              {planA.name || 'Plan A — Baseline'}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 font-mono">
              ACTIVE
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
              <div className="text-[10px] text-slate-400">Shelters</div>
              <div className="font-bold text-slate-100 tabular-nums mt-0.5">{planA.shelters?.length || 0}</div>
            </div>
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
              <div className="text-[10px] text-slate-400">Warning Lead</div>
              <div className="font-bold text-cyan-300 tabular-nums mt-0.5">{planA.warning_lead_min} min</div>
            </div>
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
              <div className="text-[10px] text-slate-400">Road Closures</div>
              <div className="font-bold text-slate-100 tabular-nums mt-0.5">{planA.closed_edge_ids?.length || 0}</div>
            </div>
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
              <div className="text-[10px] text-slate-400">Rescue Units</div>
              <div className="font-bold text-emerald-400 tabular-nums mt-0.5">{planA.rescue_units?.length || 0}</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="cmd-card text-xs text-slate-400">
          Select a zone to initialize baseline response plan.
        </div>
      )}

      {planB && (
        <div className="cmd-card space-y-2.5 border-l-2 border-l-emerald-500">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              {planB.name || 'Plan B — Optimized'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
              <div className="text-[10px] text-slate-400">Shelters</div>
              <div className="font-bold text-emerald-300 tabular-nums mt-0.5">{planB.shelters?.length || 0}</div>
            </div>
            <div className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-2">
              <div className="text-[10px] text-slate-400">Warning Lead</div>
              <div className="font-bold text-emerald-300 tabular-nums mt-0.5">{planB.warning_lead_min} min</div>
            </div>
          </div>
        </div>
      )}

      <div className="cmd-card space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-amber-400" />
          Agent Dynamics
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          200 autonomous agents (60% vehicles, 40% pedestrians) route along real OSM streets using Dijkstra shortest-path avoidance as roads flood or collapse.
        </p>
      </div>
    </div>
  );
}

export function Scorecard({ simA, simB }) {
  const a = simA?.scorecard;
  const b = simB?.scorecard;
  if (!a || !b) {
    return (
      <div className="text-center py-10 px-4 space-y-2">
        <ShieldAlert className="w-8 h-8 text-slate-600 mx-auto" />
        <div className="text-xs font-medium text-slate-300">No Plan Comparison Yet</div>
        <p className="text-[11px] text-slate-500">
          Run <span className="text-slate-300">Compare A vs B</span> or{' '}
          <span className="text-cyan-300">AI-Optimize Plan</span> from the Planning tab or top bar.
        </p>
      </div>
    );
  }

  const better = b.resilience_score >= a.resilience_score ? (b.plan_name || 'Plan B') : (a.plan_name || 'Plan A');
  const delta = (b.resilience_score - a.resilience_score).toFixed(4);

  return (
    <div className="space-y-3.5">
      <div className="bg-gradient-to-br from-blue-950/70 to-slate-900 border border-blue-800/50 rounded-xl p-3.5 flex items-center justify-between">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-blue-400">
            Recommended Plan
          </div>
          <div className="text-sm font-bold text-white mt-0.5">{better}</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Resilience Delta
          </div>
          <div className="text-sm font-mono font-bold text-emerald-400 tabular-nums mt-0.5">
            {Number(delta) >= 0 ? `+${delta}` : delta}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <MetricCard label="Evacuation Rate" a={a.evacuation_rate_pct} b={b.evacuation_rate_pct} unit="%" higherBetter />
        <MetricCard label="People Trapped" a={a.people_trapped} b={b.people_trapped} unit="" higherBetter={false} />
        <MetricCard label="People Rescued" a={a.people_rescued} b={b.people_rescued} unit="" higherBetter />
        <MetricCard
          label="Median Evac Time"
          a={a.median_evacuation_time_min ?? 0}
          b={b.median_evacuation_time_min ?? 0}
          unit="m"
          higherBetter={false}
        />
        <MetricCard label="Shelter Overload" a={a.peak_shelter_overload_pct} b={b.peak_shelter_overload_pct} unit="%" higherBetter={false} />
        <MetricCard label="Roads Blocked" a={a.roads_blocked_pct} b={b.roads_blocked_pct} unit="%" higherBetter={false} />
      </div>

      {(a.top_bottlenecks || []).length > 0 && (
        <div className="cmd-card space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Top Bottleneck Corridors
          </div>
          <div className="space-y-1">
            {a.top_bottlenecks.slice(0, 3).map((road, i) => (
              <div
                key={i}
                className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80"
              >
                <span className="font-medium text-slate-200 capitalize">{road.highway}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                  Blocked
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {(a.shelter_utilization || []).length > 0 && (
        <div className="cmd-card space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Shelter Utilization
          </div>
          <div className="space-y-1.5">
            {a.shelter_utilization.slice(0, 4).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80"
              >
                <span className="font-medium text-slate-200 truncate pr-2" title={s.name}>
                  {s.name}
                </span>
                <span className="font-mono text-[11px] text-cyan-300 shrink-0 tabular-nums">
                  {s.occupied}/{s.capacity}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MetricCard({ label, a, b, unit, higherBetter = true }) {
  const numA = Number(a || 0);
  const numB = Number(b || 0);
  const delta = numB - numA;
  const improved = higherBetter ? delta > 0 : delta < 0;
  const color = delta === 0 ? 'text-slate-400' : improved ? 'text-emerald-400' : 'text-rose-400';
  const sign = delta > 0 ? '+' : '';

  return (
    <div className="bg-slate-900/80 rounded-xl border border-slate-800 p-2.5">
      <div className="text-[10px] text-slate-400 uppercase tracking-wider truncate">{label}</div>
      <div className="flex items-baseline justify-between mt-1">
        <span className="text-sm font-bold text-slate-100 font-mono tabular-nums">
          {numB.toFixed(unit === '%' ? 1 : 0)}{unit}
        </span>
        <span className={`text-[11px] font-mono font-semibold tabular-nums flex items-center gap-0.5 ${color}`}>
          {delta !== 0 && (improved ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />)}
          {sign}{delta.toFixed(1)}{unit}
        </span>
      </div>
      <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
        Baseline: {numA.toFixed(unit === '%' ? 1 : 0)}{unit}
      </div>
    </div>
  );
}

function EvacuationCurveChart({ snapshots, step, totalPop }) {
  const w = 280;
  const h = 86;
  const n = Math.max(1, snapshots.length - 1);

  const toPoints = (getter) =>
    snapshots
      .map((s, idx) => {
        const x = (idx / n) * w;
        const val = Math.min(1, Math.max(0, getter(s)));
        const y = h - val * (h - 10) - 4;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const safePts = toPoints((s) => ((s.counts?.safe || 0) + (s.counts?.rescued || 0)) / Math.max(1, totalPop));
  const trappedPts = toPoints((s) => (s.counts?.trapped || 0) / Math.max(1, totalPop));
  const hazPts = toPoints((s) => (s.affected_area_pct || 0) / 100);
  const playheadX = ((step / n) * w).toFixed(1);

  return (
    <div className="cmd-card space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Evacuation & Impact Timeline
        </span>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          <span className="text-emerald-400">● Safe</span>
          <span className="text-rose-400">● Trapped</span>
          <span className="text-amber-400">● Area</span>
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-22 bg-slate-950/70 rounded-lg border border-slate-800/80 overflow-visible">
        <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="#1e293b" strokeDasharray="3 3" strokeWidth="1" />
        <polyline fill="none" stroke="#f59e0b" strokeWidth="1.6" strokeOpacity="0.8" points={hazPts} />
        <polyline fill="none" stroke="#f43f5e" strokeWidth="1.8" points={trappedPts} />
        <polyline fill="none" stroke="#10b981" strokeWidth="2.2" points={safePts} />
        <line x1={playheadX} y1="0" x2={playheadX} y2={h} stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="2 2" />
      </svg>
    </div>
  );
}

export function SimulationView({ sim, step }) {
  const snap = sim?.snapshots?.[step];
  const scorecard = sim?.scorecard;

  if (!snap) {
    return (
      <div className="text-center py-10 px-4 space-y-2">
        <Shield className="w-8 h-8 text-slate-600 mx-auto" />
        <div className="text-xs font-medium text-slate-300">Ready to Simulate</div>
        <p className="text-[11px] text-slate-500">
          Select a disaster zone or draw a custom region to inspect live evacuation telemetry.
        </p>
      </div>
    );
  }

  const totalPop = scorecard?.total_population || 200;
  const safeTotal = (snap.counts?.safe || 0) + (snap.counts?.rescued || 0);
  const safePct = Math.round((safeTotal / Math.max(1, totalPop)) * 100);
  const facilities = snap.critical_facilities || [];
  const events = snap.cascading_events || [];

  return (
    <div className="space-y-3.5">
      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-2">
        <StatCard
          label="Evacuated / Safe"
          value={`${safeTotal}/${totalPop}`}
          sub={`${safePct}% protected`}
          accent="text-emerald-400"
        />
        <StatCard
          label="Trapped Residents"
          value={snap.counts?.trapped || 0}
          sub={`${snap.counts?.rescued || 0} rescued by NDRF`}
          accent={snap.counts?.trapped > 0 ? 'text-rose-400' : 'text-slate-200'}
        />
        <StatCard
          label="Hazard Coverage"
          value={`${snap.affected_area_pct?.toFixed(1) || 0}%`}
          sub={`Peak: ${snap.physical_max?.toFixed(2) || 0}`}
          accent="text-amber-300"
        />
        <StatCard
          label="Blocked Corridors"
          value={snap.blocked_edges?.length || 0}
          sub={`${scorecard?.roads_blocked_pct ?? 0}% network`}
          accent="text-cyan-300"
        />
      </div>

      {/* Agent Breakdown */}
      <div className="cmd-card space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Population Status
          </span>
          <span className="text-[10px] font-mono text-slate-400 tabular-nums">
            T+{snap.time_min} min
          </span>
        </div>

        {/* Stacked Progress Bar */}
        <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden flex">
          <div
            className="bg-emerald-500 transition-all duration-300"
            style={{ width: `${(safeTotal / Math.max(1, totalPop)) * 100}%` }}
          />
          <div
            className="bg-amber-500 transition-all duration-300"
            style={{ width: `${((snap.counts?.evacuating || 0) / Math.max(1, totalPop)) * 100}%` }}
          />
          <div
            className="bg-rose-500 transition-all duration-300"
            style={{ width: `${((snap.counts?.trapped || 0) / Math.max(1, totalPop)) * 100}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <StatusChip label="Waiting" value={snap.counts?.waiting || 0} color="text-slate-300" />
          <StatusChip label="Moving" value={snap.counts?.evacuating || 0} color="text-amber-400" />
          <StatusChip label="Safe" value={snap.counts?.safe || 0} color="text-emerald-400" />
          <StatusChip label="Trapped" value={snap.counts?.trapped || 0} color="text-rose-400" />
          <StatusChip label="Rescued" value={snap.counts?.rescued || 0} color="text-cyan-400" />
          <StatusChip label="NDRF Units" value={snap.rescue_missions?.length || 0} color="text-violet-400" />
        </div>
      </div>

      {/* Time-Series Evacuation & Hazard Curve */}
      {sim?.snapshots?.length > 2 && (
        <EvacuationCurveChart snapshots={sim.snapshots} step={step} totalPop={totalPop} />
      )}

      {/* Critical Lifelines Status */}
      {facilities.length > 0 && (
        <div className="cmd-card space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            Critical Lifelines
          </div>
          <div className="space-y-1.5">
            {facilities.map((f) => {
              const isOff = f.status === 'offline';
              const isWarn = f.status === 'warning';
              return (
                <div
                  key={f.id}
                  className={`px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between ${
                    isOff
                      ? 'bg-rose-950/35 border-rose-800/60 text-rose-200'
                      : isWarn
                      ? 'bg-amber-950/35 border-amber-800/60 text-amber-200'
                      : 'bg-slate-950/50 border-slate-800/80 text-slate-200'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-medium truncate">{f.name}</div>
                    {f.failure_reason && (
                      <div className="text-[10px] opacity-80 truncate">{f.failure_reason}</div>
                    )}
                  </div>
                  <span
                    className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded shrink-0 flex items-center gap-1 ${
                      isOff
                        ? 'bg-rose-500/20 text-rose-300'
                        : isWarn
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {isOff ? <AlertTriangle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                    {f.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Cascading Failure Events */}
      {events.length > 0 && (
        <div className="cmd-card space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
            Cascading Incident Log ({events.length})
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {events.map((ev, i) => (
              <div
                key={i}
                className="p-2 rounded-lg bg-rose-950/25 border border-rose-900/40 text-[11px] text-slate-200"
              >
                <div className="flex justify-between font-mono text-[10px] text-rose-300 mb-0.5">
                  <span>{ev.event_type.replace(/_/g, ' ').toUpperCase()}</span>
                  <span>T+{ev.time_min}m</span>
                </div>
                <p className="leading-snug text-slate-300">{ev.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, sub, accent = 'text-white' }) {
  return (
    <div className="bg-slate-900/80 rounded-xl border border-slate-800/90 p-2.5">
      <div className="text-[10px] text-slate-400 uppercase tracking-wider">{label}</div>
      <div className={`text-base font-bold font-mono tabular-nums mt-0.5 ${accent}`}>{value}</div>
      <div className="text-[10px] text-slate-500 truncate mt-0.5">{sub}</div>
    </div>
  );
}

function StatusChip({ label, value, color }) {
  return (
    <div className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-slate-950/60 border border-slate-800/80">
      <span className="text-[11px] text-slate-400">{label}</span>
      <span className={`text-xs font-bold font-mono tabular-nums ${color}`}>{value}</span>
    </div>
  );
}
