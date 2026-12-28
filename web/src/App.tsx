import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { api, buildShareableSearch, DEFAULT_PARAMS, parseUrlState, type TabId } from './api';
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
  { id: null, label: 'Full Sample' },
  { id: 'covid_2020', label: '2020 COVID' },
  { id: 'rate_hike_2022', label: '2022 Rates' },
  { id: 'q4_2018', label: '2018 Q4' },
  { id: 'blind_oos', label: 'Blind OOS' },
];

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'attribution', label: 'Factor Attribution' },
  { id: 'validation', label: 'Out-of-Sample & Stress' },
  { id: 'compare', label: 'Compare Sleeves' },
  { id: 'integrity', label: 'Data & Methodology' },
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

  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      executeBacktest(params);
      setCompare(null);
    }, 180);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [params, executeBacktest]);

  useEffect(() => {
    if (activeTab === 'compare' && !compare && !compareLoading && !loading) {
      executeCompare(params);
    }
  }, [activeTab, compare, compareLoading, loading, executeCompare, params]);

  const handleSelectFromCompare = (sid: StrategyId) => {
    setParams((prev) => ({
      ...prev,
      strategy_id: sid,
      reversal_window: DEFAULT_PARAMS.reversal_window,
      momentum_vol_scale: DEFAULT_PARAMS.momentum_vol_scale,
    }));
    setActiveTab('overview');
  };

  const activeLatency = activeTab === 'compare' ? compare?.runtime_ms : backtest?.runtime_ms;
  const isBusy = loading || (activeTab === 'compare' && compareLoading);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F7F6F2] text-[#141413]">
      {/* Masthead */}
      <header className="relative flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#DFDCD2] bg-[#FFFFFF] px-5 py-2.5">
        <div className="flex items-baseline gap-3">
          <h1 className="font-serif-display text-[20px] font-semibold leading-none text-[#141413]">
            Orthogon
          </h1>
          <span className="hidden text-[12px] text-[#78716C] sm:inline">
            Equity Long/Short Backtester &amp; Factor Risk Engine
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="hidden font-mono-num text-[11px] text-[#78716C] lg:block">
            {health
              ? `${health.date_start} to ${health.date_end} · ${health.tickers} S&P 500 PIT equities · ${health.sec_filings.toLocaleString()} SEC filings`
              : 'Loading market panel…'}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyShareLink}
              title="Copy link with current strategy & risk specification"
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#D5D1C7] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-medium text-[#44403C] transition-colors hover:border-[#1B365D] hover:text-[#1B365D]"
            >
              {copiedLink ? <Check className="h-3 w-3 text-[#0F6B4A]" /> : <Link2 className="h-3 w-3" />}
              {copiedLink ? 'Link copied' : 'Copy link'}
            </button>

            {activeLatency !== undefined && (
              <span className="font-mono-num text-[11px] text-[#78716C]">
                {activeLatency < 1 ? '<1 ms' : `${activeLatency.toFixed(0)} ms`}
              </span>
            )}
          </div>
        </div>

        {/* Hairline loading bar — zero layout shift */}
        {isBusy && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#ECE9E2]">
            <div className="animate-loading-bar h-full w-2/5 bg-[#1B365D]" />
          </div>
        )}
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
          {/* Underline Navigation + Window Filter Strip */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#DFDCD2] bg-[#FAF9F6] px-5">
            <nav className="flex items-center gap-5" aria-label="Research views">
              {TABS.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative py-2.5 text-[12.5px] transition-colors ${
                      active
                        ? 'font-semibold text-[#141413]'
                        : 'font-medium text-[#78716C] hover:text-[#141413]'
                    }`}
                  >
                    {t.label}
                    {active && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#1B365D]" />}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-1 py-1.5">
              <span className="mr-1 hidden text-[10.5px] uppercase tracking-[0.06em] text-[#827C73] xl:inline">
                Window
              </span>
              <div className="flex border border-[#D5D1C7] bg-[#FFFFFF]">
                {STRESS_PILLS.map((p, i) => {
                  const active = params.stress_window === p.id;
                  return (
                    <button
                      key={String(p.id)}
                      type="button"
                      onClick={() => setParams((prev) => ({ ...prev, stress_window: p.id }))}
                      className={`px-2 py-0.5 text-[11px] transition-colors ${
                        i > 0 ? 'border-l border-[#E2DFD7]' : ''
                      } ${
                        active
                          ? 'bg-[#141413] font-medium text-[#F7F6F2]'
                          : 'text-[#57534E] hover:bg-[#F7F6F2] hover:text-[#141413]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Active Research Canvas */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {error && (
              <div className="mb-4 border-l-2 border-[#B42318] bg-[#FCECEB] px-3.5 py-2.5 font-mono-num text-[11.5px] text-[#7A1811]">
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
              <div className="flex h-64 items-center justify-center border border-[#E2DFD7] bg-[#FFFFFF] font-mono-num text-[12px] text-[#78716C]">
                Running point-in-time simulation…
              </div>
            ) : activeTab === 'overview' ? (
              <OverviewTab data={backtest} params={params} />
            ) : activeTab === 'attribution' ? (
              <AttributionTab data={backtest} />
            ) : (
              <ValidationTab data={backtest} activeWindow={params.stress_window} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
