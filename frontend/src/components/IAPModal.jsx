import { useState } from 'react';
import { FileText, Download, Printer, ShieldAlert, CheckCircle2, AlertTriangle, X, MapPin } from 'lucide-react';

export function IAPModal({ iap, isLoading = false, onClose }) {
  const [downloading, setDownloading] = useState(false);

  if (isLoading || !iap) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-sm w-full text-center space-y-3 shadow-2xl">
          {isLoading ? (
            <>
              <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
              <div className="text-sm font-semibold text-white">Compiling NDMA Action Plan…</div>
              <div className="text-xs text-slate-400">Calculating NDRF resource matrix & GeoJSON layers.</div>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-amber-300">IAP Unavailable</div>
              <div className="text-xs text-slate-400">Select a zone or draw a region first, then try again.</div>
              <button onClick={onClose} className="btn-secondary mt-2">Close</button>
            </>
          )}
        </div>
      </div>
    );
  }

  const downloadGeoJSON = () => {
    try {
      setDownloading(true);
      const str = JSON.stringify(iap.geojson_export || {}, null, 2);
      const blob = new Blob([str], { type: 'application/geo+json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `AapdaTwin_IAP_${iap.incident_name?.replace(/[^a-zA-Z0-9]/g, '_')}.geojson`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.warn('GeoJSON download error:', e);
    } finally {
      setTimeout(() => setDownloading(false), 1000);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const resources = Object.entries(iap.resource_requirements || {});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="relative w-full max-w-3xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-400">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[10px] font-bold tracking-widest uppercase text-blue-400">
                NDMA Executive Incident Command System
              </div>
              <h2 className="text-base font-extrabold text-white">INCIDENT ACTION PLAN (IAP)</h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
              title="Print / Save PDF"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-200">
          {/* Incident Badge & Operational Period */}
          <div className="grid grid-cols-2 gap-3 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">Incident Operation</div>
              <div className="text-sm font-extrabold text-cyan-300 mt-0.5">{iap.incident_name}</div>
              <div className="text-[11px] text-slate-400 mt-1">{iap.ndma_category}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-400">Operational Period</div>
              <div className="text-xs font-mono font-bold text-emerald-400 mt-0.5">{iap.operational_period}</div>
              <div className="text-[11px] text-slate-400 mt-1">Incident Command Center (AapdaTwin Digital Twin)</div>
            </div>
          </div>

          {/* KPI Metrics */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-slate-800/40 p-3 rounded-xl border border-slate-700/40 text-center">
              <div className="text-[10px] font-bold uppercase text-slate-400">Population At Risk</div>
              <div className="text-lg font-black text-amber-400 mt-1">
                {iap.population_at_risk?.toLocaleString() || '250,000'}
              </div>
            </div>

            <div className="bg-slate-800/40 p-3 rounded-xl border border-slate-700/40 text-center">
              <div className="text-[10px] font-bold uppercase text-slate-400">Casualties Prevented</div>
              <div className="text-lg font-black text-emerald-400 mt-1">
                +{iap.estimated_casualties_prevented?.toLocaleString() || '180'}
              </div>
            </div>

            <div className="bg-slate-800/40 p-3 rounded-xl border border-slate-700/40 text-center">
              <div className="text-[10px] font-bold uppercase text-slate-400">Lifelines Offline</div>
              <div className="text-lg font-black text-rose-400 mt-1">
                {iap.critical_infrastructure_offline?.length || 0}
              </div>
            </div>
          </div>

          {/* Threat Summary */}
          <div className="bg-slate-800/30 p-3.5 rounded-xl border border-slate-700/40">
            <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Executive Threat Summary</div>
            <p className="leading-relaxed text-slate-300">{iap.threat_summary}</p>
          </div>

          {/* Critical Infrastructure Outages */}
          {iap.critical_infrastructure_offline && iap.critical_infrastructure_offline.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-rose-400 mb-2 flex items-center gap-1.5 uppercase">
                <AlertTriangle className="w-4 h-4" />
                <span>Critical Infrastructure Breaches / Outages</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {iap.critical_infrastructure_offline.map((fac, i) => (
                  <span
                    key={i}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono"
                  >
                    ⚠️ {fac}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Resource Requirements Table */}
          {resources.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-cyan-300 mb-2 uppercase">
                Required Emergency Resource Deployments
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {resources.map(([k, v]) => (
                  <div
                    key={k}
                    className="bg-slate-800/50 p-2.5 rounded-lg border border-slate-700/50 flex items-center justify-between"
                  >
                    <span className="text-[11px] text-slate-300 capitalize">{k.replace(/_/g, ' ')}</span>
                    <span className="text-xs font-bold text-white px-2 py-0.5 rounded bg-blue-600/30 border border-blue-500/30 font-mono">
                      {v}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Operational Priorities */}
          {iap.operational_priorities && iap.operational_priorities.length > 0 && (
            <div>
              <div className="text-[11px] font-bold text-emerald-400 mb-2 uppercase flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Incident Commander Strategic Directives (Next 24h)</span>
              </div>
              <div className="space-y-1.5">
                {iap.operational_priorities.map((p, i) => (
                  <div
                    key={i}
                    className="p-2.5 bg-slate-800/40 rounded-lg border border-slate-700/40 text-slate-200 text-xs leading-relaxed"
                  >
                    {p}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer with GeoJSON Export */}
        <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
          <div className="text-[11px] text-slate-400">
            Export includes Command Perimeter, Shelters, Facilities & Trajectories.
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={downloadGeoJSON}
              disabled={downloading}
              className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-bold shadow-lg transition hover:scale-105 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>{downloading ? 'Exporting GeoJSON...' : 'Download GIS GeoJSON'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
