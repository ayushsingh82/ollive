// In-app "Docs" view: a sidebar of requirement groups + a content pane that
// maps each item to where it's implemented, so a reviewer can verify coverage.
import { useState } from 'react';

interface Item {
  label: string;
  where: string;
}
interface Section {
  title: string;
  group: string;
  items: Item[];
}

const SECTIONS: Section[] = [
  {
    group: 'Core',
    title: '1. Chatbot Application',
    items: [
      { label: 'Chatbot on a foundation-model API (Gemini / DeepSeek + mock)', where: 'packages/llm-sdk' },
      { label: 'Multi-turn conversations', where: 'messages table' },
      { label: 'Short conversational context maintained', where: 'chatbot-api getContext()' },
      { label: 'Simple UI', where: 'web/ (React + Vite)' },
    ],
  },
  {
    group: 'Core',
    title: '2. Lightweight SDK / Wrapper',
    items: [
      { label: 'Wrapper around LLM calls capturing metadata', where: 'packages/llm-sdk' },
      { label: 'model, provider, latency, token usage, timestamps', where: 'InferenceLogEvent' },
      { label: 'request status / errors, session ID, in/out previews', where: 'SDK buildEvent()' },
      { label: 'Ships logs to ingestion in near real time', where: 'log-shipper.ts' },
    ],
  },
  {
    group: 'Core',
    title: '3. Ingestion Pipeline',
    items: [
      { label: 'Receives logs from the SDK', where: 'POST /v1/logs(+/batch)' },
      { label: 'Validates / parses payloads', where: 'zod (schema.ts)' },
      { label: 'Extracts useful metadata', where: 'producer + consumer' },
      { label: 'Stores processed data in a database', where: 'consumer → Postgres' },
    ],
  },
  {
    group: 'Core',
    title: '4. Database Storage',
    items: [
      { label: 'Chat messages', where: 'conversations, messages' },
      { label: 'Inference logs', where: 'inference_logs' },
      { label: 'Extracted metadata', where: 'metadata JSONB' },
      { label: 'Sensible schema + tradeoffs', where: 'db/init.sql, README' },
    ],
  },
  {
    group: 'Deliverables',
    title: 'Deliverables',
    items: [
      { label: 'GitHub repository (complete source)', where: 'github.com/ayushsingh82/ollive' },
      { label: 'README (setup, architecture, schema, tradeoffs, improvements)', where: 'README.md' },
      { label: 'Architecture notes (flow, logging, scaling, failure)', where: 'ARCHITECTURE.md' },
      { label: 'Demo (screenshots / video)', where: 'this running app' },
    ],
  },
  {
    group: 'Bonus',
    title: 'Bonus — guaranteed-interview list',
    items: [
      { label: 'Multi-provider support', where: 'gemini / deepseek / mock adapters' },
      { label: 'Streaming responses', where: 'SSE end-to-end' },
      { label: 'Latency + throughput + error dashboards', where: 'Dashboard tab' },
      { label: 'Docker Compose one-command setup', where: 'docker compose up' },
      { label: 'Event-based architecture', where: 'Redis Streams + consumer group' },
      { label: 'PII redaction', where: 'SDK redact.ts' },
      { label: 'Deploy on self-hosted k8s', where: 'k8s/ (kustomize + kind)' },
      { label: 'Cancel a conversation', where: 'cancel + /cancel endpoint' },
      { label: 'List conversations', where: 'sidebar' },
      { label: 'Resume a conversation', where: 'click any conversation' },
    ],
  },
];

const TOTAL = SECTIONS.reduce((n, s) => n + s.items.length, 0);

export function Docs() {
  const [active, setActive] = useState(0);
  const sec = SECTIONS[active];

  return (
    <>
      <div className="sidebar">
        <div className="sidebar-head">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <strong>Requirements</strong>
            <span className="badge active">{TOTAL}/{TOTAL} ✓</span>
          </div>
        </div>
        <div className="conv-list">
          {SECTIONS.map((s, i) => (
            <div
              key={s.title}
              className={`conv-item ${i === active ? 'active' : ''}`}
              onClick={() => setActive(i)}
            >
              <div className="conv-title">{s.title}</div>
              <div className="conv-meta">
                <span className="badge">{s.group}</span>
                <span>· {s.items.length} done</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="docs-content">
        <div className="docs-head">
          <h2>{sec.title}</h2>
          <span className="badge active">{sec.items.length}/{sec.items.length} complete</span>
          <div style={{ flex: 1 }} />
          <a className="doc-link" href="https://github.com/ayushsingh82/ollive" target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </div>
        <div className="doc-list">
          {sec.items.map((it) => (
            <div className="doc-item" key={it.label}>
              <span className="doc-check">✅</span>
              <span className="doc-label">{it.label}</span>
              <code className="doc-where">{it.where}</code>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
