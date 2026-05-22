import { useEffect, useState } from 'react';
import { api, type MetricsResponse, type LogRow } from '../api.js';

const WINDOWS = [
  { label: 'Last 15 min', value: 15 },
  { label: 'Last hour', value: 60 },
  { label: 'Last 24h', value: 1440 },
];

export function Dashboard() {
  const [windowMin, setWindowMin] = useState(60);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [auto, setAuto] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const load = () => {
    api.metrics(windowMin).then(setMetrics).catch(() => {});
    api.recentLogs(50).then((r) => setLogs(r.logs)).catch(() => {});
  };

  // Fire a burst of mock chat calls so the charts populate instantly (demo aid).
  const seed = async () => {
    setSeeding(true);
    const prompts = [
      'Summarise the plot of Hamlet.',
      'What is the capital of Japan?',
      'Write a haiku about databases.',
      'Explain TCP vs UDP briefly.',
      'Give me a pasta recipe.',
      'What is 17 * 23?',
    ];
    try {
      const conv = await api.createConversation();
      await Promise.all(prompts.map((p) => api.sendMessage(conv.id, p, 'mock').catch(() => {})));
    } finally {
      setSeeding(false);
      load();
    }
  };

  useEffect(() => {
    load();
    if (!auto) return;
    const t = setInterval(load, 4000); // near-real-time refresh
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowMin, auto]);

  const s = metrics?.summary;
  const maxCalls = Math.max(1, ...(metrics?.timeseries.map((t) => t.calls) ?? [1]));

  return (
    <div className="dashboard">
      <div className="dash-head">
        <h2 style={{ margin: 0, fontSize: 16 }}>Inference Metrics</h2>
        <div className="spacer" style={{ flex: 1 }} />
        <select value={windowMin} onChange={(e) => setWindowMin(Number(e.target.value))}>
          {WINDOWS.map((w) => (
            <option key={w.value} value={w.value}>
              {w.label}
            </option>
          ))}
        </select>
        <button className="ghost small" onClick={() => setAuto((a) => !a)}>
          {auto ? '⏸ Auto' : '▶ Auto'}
        </button>
        <button className="ghost small" onClick={load}>
          ↻ Refresh
        </button>
        <button className="small" onClick={seed} disabled={seeding}>
          {seeding ? 'Generating…' : '⚡ Generate sample traffic'}
        </button>
      </div>

      <div className="cards">
        <Card label="Requests" value={s?.total ?? 0} sub={`${(s?.throughputPerMin ?? 0).toFixed(1)}/min`} />
        <Card
          label="Error rate"
          value={`${((s?.errorRate ?? 0) * 100).toFixed(1)}%`}
          sub={`${s?.errors ?? 0} errors · ${s?.cancelled ?? 0} cancelled`}
        />
        <Card label="Latency p50" value={fmtMs(s?.latency.p50)} sub={`avg ${fmtMs(s?.latency.avg)}`} />
        <Card label="Latency p95" value={fmtMs(s?.latency.p95)} sub={`p99 ${fmtMs(s?.latency.p99)}`} />
        <Card label="Avg TTFT" value={fmtMs(s?.avgTtftMs)} sub="time to first token" />
        <Card label="Tokens" value={fmtNum(s?.totalTokens ?? 0)} sub="total in window" />
      </div>

      <div className="section-title">Throughput (calls / minute)</div>
      <div className="chart">
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 90 }}>
          {(metrics?.timeseries ?? []).length === 0 && <div className="empty">No data in window.</div>}
          {metrics?.timeseries.map((t) => (
            <div
              key={t.bucket}
              title={`${new Date(t.bucket).toLocaleTimeString()} — ${t.calls} calls, ${t.errors} errors, p95 ${fmtMs(t.p95Ms)}`}
              style={{
                flex: 1,
                minWidth: 3,
                height: `${(t.calls / maxCalls) * 100}%`,
                background: t.errors > 0 ? 'var(--danger)' : 'var(--accent)',
                borderRadius: '2px 2px 0 0',
              }}
            />
          ))}
        </div>
      </div>

      <div className="section-title">By provider / model</div>
      <table>
        <thead>
          <tr>
            <th>Provider</th>
            <th>Model</th>
            <th>Calls</th>
            <th>Errors</th>
            <th>Avg latency</th>
            <th>Tokens</th>
          </tr>
        </thead>
        <tbody>
          {(metrics?.byProvider ?? []).length === 0 && (
            <tr>
              <td colSpan={6} className="empty">No data.</td>
            </tr>
          )}
          {metrics?.byProvider.map((p) => (
            <tr key={`${p.provider}/${p.model}`}>
              <td>{p.provider}</td>
              <td className="mono">{p.model}</td>
              <td>{p.calls}</td>
              <td className={p.errors ? 'status-error' : ''}>{p.errors}</td>
              <td>{fmtMs(p.avgMs)}</td>
              <td>{fmtNum(p.totalTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="section-title">Recent inference logs</div>
      <table>
        <thead>
          <tr>
            <th>Time</th>
            <th>Provider</th>
            <th>Status</th>
            <th>Latency</th>
            <th>TTFT</th>
            <th>Tokens</th>
            <th>Input</th>
            <th>Output</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((l) => (
            <tr key={l.request_id}>
              <td>{new Date(l.received_at).toLocaleTimeString()}</td>
              <td>{l.provider}</td>
              <td className={`status-${l.status}`}>{l.status}</td>
              <td>{fmtMs(l.latency_ms)}</td>
              <td>{fmtMs(l.ttft_ms)}</td>
              <td>{l.total_tokens ?? '—'}</td>
              <td title={l.input_preview ?? ''}>{truncate(l.input_preview)}</td>
              <td title={l.output_preview ?? ''}>{truncate(l.output_preview)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Card({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

function fmtMs(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`;
}
function fmtNum(v: number): string {
  return v.toLocaleString();
}
function truncate(s: string | null, n = 40): string {
  if (!s) return '—';
  return s.length > n ? s.slice(0, n) + '…' : s;
}
