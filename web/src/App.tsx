import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  CalendarRange,
  Check,
  Database,
  GitCompareArrows,
  Link2,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { api, buildShareableSearch, parseUrlState, type TabId } from './api';
import type {
  BacktestParams,
  BacktestResponse,
  CompareResponse,
  DataIntegrityResponse,
  HealthResponse,
  StrategyId,
} from './types';
import { ControlRail } from './components/ControlRail';
import { OverviewTab } from './components/OverviewTab';
import { AttributionTab } from './components/AttributionTab';
import { ValidationTab } from './components/ValidationTab';
import { CompareTab } from './components/CompareTab';
import { DataIntegrityTab } from './components/DataIntegrityTab';

const STRESS_PILLS: Array<{ id: string | null; label: string }> = [
  { id: null, label: 'Full Period' },
  { id: 'covid_2020', label: '2020 COVID' },
  { id: 'rate_hike_2022', label: '2022 Rates' },
  { id: 'q4_2018', label: '2018 Q4' },
  { id: 'blind_oos', label: 'Blind OOS' },
];

export default function App() {
  const [initial] = useState(() => parseUrlState());
  const [params, setParams] = useState<BacktestParams>(initial.params);
  const [activeTab, setActiveTab] = useState<TabId>(initial.tab);
  const [copiedLink, setCopiedLink] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [integrity, setIntegrity] = useState<DataIntegrityResponse | null>(null);
  const [backtest, setBacktest] = useState<BacktestResponse | null>(null);
  const [compare, setCompare] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [compareLoading, setCompareLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const btAbortRef = useRef<AbortController | null>(null);
  const cmpAbortRef = useRef<AbortController | null>(null);

  // Keep shareable URL query string synchronized cleanly without polluting browser history
  useEffect(() => {
    const search = buildShareableSearch(params, activeTab);
    if (window.location.search !== search) {
      window.history.replaceState(null, '', `${window.location.pathname}${search}`);
    }
  }, [params, activeTab]);

  const handleCopyShareLink = useCallback(() => {
    const url = `${window.location.origin}${window.location.pathname}${buildShareableSearch(params, activeTab)}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  }, [params, activeTab]);

  // Load health & data integrity audit once at startup
  useEffect(() => {
    api.health().then(setHealth).catch((e) => setError(String(e)));
    api.dataIntegrity().then(setIntegrity).catch(() => {});
  }, []);

  const executeBacktest = useCallback(async (cfg: BacktestParams) => {
    if (btAbortRef.current) btAbortRef.current.abort();
    const ctrl = new AbortController();
    btAbortRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as BacktestResponse;
      setBacktest(data);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (btAbortRef.current === ctrl) setLoading(false);
    }
  }, []);

  const executeCompare = useCallback(async (cfg: BacktestParams) => {
    if (cmpAbortRef.current) cmpAbortRef.current.abort();
    const ctrl = new AbortController();
    cmpAbortRef.current = ctrl;
    setCompareLoading(true);
    try {
      const res = await fetch('/api/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`API ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as CompareResponse;
      setCompare(data);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (cmpAbortRef.current === ctrl) setCompareLoading(false);
    }
  }, []);

  // Auto-run debounced backtest ONLY when params change (never when switching tabs!)
  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      executeBacktest(params);
      setCompare(null); // Mark compare stale when params change
    }, 180);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [params, executeBacktest]);

  // Lazy-fetch compare when Compare tab is open and cache is stale
  useEffect(() => {
    if (activeTab === 'compare' && !compare && !compareLoading && !loading) {
      executeCompare(params);
    }
  }, [activeTab, compare, compareLoading, loading, executeCompare, params]);

  const handleSelectFromCompare = (sid: StrategyId) => {
    setParams((prev) => ({ ...prev, strategy_id: sid }));
    setActiveTab('overview');
  };

  const tabs: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
    { id: 'overview', label: 'Overview & Curves', icon: Activity },
    { id: 'attribution', label: 'Factor Attribution', icon: BarChart3 },
    { id: 'validation', label: 'IS/OOS & Walk-Forward', icon: CalendarRange },
    { id: 'compare', label: 'Pod Blend & Compare', icon: GitCompareArrows },
    { id: 'integrity', label: 'Data Integrity & Bias', icon: Database },
  ];

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#080c12] text-slate-100">
      {/* Top Institutional Header Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 bg-[#0b1018] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
            <Terminal className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-white">
                ORTHOGON <span className="font-normal text-slate-500">//</span> Market-Neutral L/S Backtester &amp; Factor
                Risk Engine
              </h1>
              <span className="hidden rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono-num text-[10px] font-medium text-emerald-300 sm:inline-flex sm:items-center sm:gap-1">
                <ShieldCheck className="h-3 w-3" /> PIT ZERO LOOK-AHEAD
              </span>
            </div>
            <div className="font-mono-num text-[11px] text-slate-500">
              {health
                ? `Parquet / DuckDB • ${health.date_start} → ${health.date_end} • ${health.tickers} PIT Equities • ${health.sec_filings.toLocaleString()} SEC Filings`
                : 'Connecting to local point-in-time market store...'}
            </div>
          </div>
        </div>

        {/* Stress Window Quick Pills + Share + Runtime */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-slate-800 bg-[#080c12] p-0.5">
            {STRESS_PILLS.map((p) => {
              const active = params.stress_window === p.id;
              return (
                <button
                  key={String(p.id)}
                  type="button"
                  onClick={() => setParams((prev) => ({ ...prev, stress_window: p.id }))}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                    active ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleCopyShareLink}
            title="Copy shareable URL with current strategy & risk parameters"
            className="flex items-center gap-1.5 rounded-md border border-slate-800 bg-[#080c12] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300"
          >
            {copiedLink ? <Check className="h-3 w-3 text-emerald-400" /> : <Link2 className="h-3 w-3" />}
            {copiedLink ? 'Copied' : 'Share'}
          </button>

          {(activeTab === 'compare' ? compare : backtest) && (
            <span className="rounded border border-slate-800 bg-[#080c12] px-2 py-1 font-mono-num text-[11px] text-emerald-400">
              {(() => {
                const ms = activeTab === 'compare' ? compare!.runtime_ms : backtest!.runtime_ms;
                return ms < 1 ? '<1 ms' : `${ms.toFixed(0)} ms`;
              })()}
            </span>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ControlRail
          params={params}
          onChange={setParams}
          onRun={() => executeBacktest(params)}
          loading={loading}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Sub-Nav Tabs + Active Constraint Chips */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0a0f17] px-4 py-2">
            <nav className="flex flex-wrap items-center gap-1">
              {tabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? 'bg-slate-800 text-white shadow-sm'
                        : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? 'text-emerald-400' : 'text-slate-500'}`} />
                    {t.label}
                  </button>
                );
              })}
            </nav>

            <div className="hidden items-center gap-1.5 font-mono-num text-[10px] xl:flex">
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">DOLLAR-NEUTRAL</span>
              {params.sector_neutral && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">SECTOR-NEUTRAL</span>
              )}
              {params.beta_neutral && (
                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">BETA-NEUTRAL</span>
              )}
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                {params.execution_mode === 't1_close' ? 't+1 CLOSE' : 't+1 OPEN'}
              </span>
              {params.circuit_breaker && (
                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                  CB -{(params.cb_trigger_dd * 100).toFixed(0)}%
                </span>
              )}
            </div>
          </div>

          {/* Active Tab Content */}
          <div className="flex-1 overflow-y-auto p-4">
            {error && (
              <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 font-mono-num text-xs text-rose-200">
                {error}
              </div>
            )}

            {activeTab === 'integrity' ? (
              <DataIntegrityTab integrity={integrity} />
            ) : activeTab === 'compare' ? (
              <CompareTab
                compare={compare}
                loading={compareLoading}
                onSelectStrategy={handleSelectFromCompare}
              />
            ) : !backtest ? (
              <div className="flex h-64 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131d] font-mono-num text-xs text-slate-400">
                Running vectorized backtest from local DuckDB cache...
              </div>
            ) : activeTab === 'overview' ? (
              <OverviewTab data={backtest} params={params} />
            ) : activeTab === 'attribution' ? (
              <AttributionTab data={backtest} />
            ) : (
              <ValidationTab data={backtest} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
