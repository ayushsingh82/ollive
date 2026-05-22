import { useEffect, useRef, useState } from 'react';
import { api, streamChat, type InferenceMeta, type Message } from '../api.js';

interface Props {
  conversationId: string | null;
  providers: { default: string; providers: string[]; models: Record<string, string> };
  onActivity: () => void;
  onNew: () => void;
}

export function ChatPanel({ conversationId, providers, onActivity, onNew }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [provider, setProvider] = useState(providers.default);
  const ctrlRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // load messages when the selected conversation changes
  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      return;
    }
    api.getConversation(conversationId).then(({ conversation, messages }) => {
      setMessages(messages.filter((m) => m.role !== 'system'));
      if (conversation.provider) setProvider(conversation.provider);
    });
  }, [conversationId]);

  useEffect(() => {
    setProvider(providers.default);
  }, [providers.default]);

  // autoscroll
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);

  const appendToAssistant = (id: string, delta: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, content: m.content + delta } : m)),
    );
  };

  const send = () => {
    const content = input.trim();
    if (!content || !conversationId || streaming) return;
    setInput('');

    const userMsg: Message = {
      id: crypto.randomUUID(),
      conversation_id: conversationId,
      role: 'user',
      content,
      created_at: new Date().toISOString(),
    };
    const assistantId = crypto.randomUUID();
    const assistantMsg: Message = {
      id: assistantId,
      conversation_id: conversationId,
      role: 'assistant',
      content: '',
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setStreaming(true);

    ctrlRef.current = streamChat(
      conversationId,
      content,
      { provider, model: providers.models[provider] },
      {
        onDelta: (text) => appendToAssistant(assistantId, text),
        onDone: (m) => {
          if (m.meta) {
            setMessages((prev) =>
              prev.map((x) => (x.id === assistantId ? { ...x, meta: m.meta } : x)),
            );
          }
          setStreaming(false);
          onActivity();
        },
        onCancelled: () => {
          appendToAssistant(assistantId, '\n\n_(cancelled)_');
          setStreaming(false);
          onActivity();
        },
        onError: (message) => {
          appendToAssistant(assistantId, `\n\n⚠️ ${message}`);
          setStreaming(false);
          onActivity();
        },
      },
    );
  };

  const cancel = async () => {
    ctrlRef.current?.abort(); // stop reading client-side
    if (conversationId) await api.cancelConversation(conversationId); // abort upstream LLM call
    setStreaming(false);
    onActivity();
  };

  if (!conversationId) {
    return (
      <div className="chat">
        <div className="empty">
          <p>Select a conversation or start a new one.</p>
          <button onClick={onNew}>+ New conversation</button>
        </div>
      </div>
    );
  }

  return (
    <div className="chat">
      <div className="messages" ref={scrollRef}>
        {messages.length === 0 && <div className="empty">Say hello to start the conversation 👋</div>}
        {messages.map((m, i) => (
          <div key={m.id} className="msg-row">
            <div className={`msg ${m.role}`}>
              {m.content}
              {streaming && m.role === 'assistant' && i === messages.length - 1 && !m.content && (
                <span className="cursor">&nbsp;</span>
              )}
            </div>
            {m.role === 'assistant' && m.meta && <MessageMeta meta={m.meta} />}
          </div>
        ))}
      </div>

      <div className="composer">
        <select value={provider} onChange={(e) => setProvider(e.target.value)} disabled={streaming}>
          {providers.providers.length === 0 && <option>{providers.default}</option>}
          {providers.providers.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <textarea
          value={input}
          placeholder="Type a message… (Enter to send, Shift+Enter for newline)"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          disabled={streaming}
        />
        {streaming ? (
          <button className="danger" onClick={cancel}>
            ◼ Cancel
          </button>
        ) : (
          <button onClick={send} disabled={!input.trim()}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}

/** Small footer under an assistant reply showing the captured inference metadata. */
function MessageMeta({ meta }: { meta: InferenceMeta }) {
  const fmtMs = (v?: number) => (v === undefined ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${v}ms`);
  return (
    <div className="msg-meta">
      <span className="chip">{meta.provider}</span>
      <span className="chip">{meta.model}</span>
      <span>⚡ {fmtMs(meta.latencyMs)}</span>
      {meta.ttftMs !== undefined && <span>⏱ TTFT {fmtMs(meta.ttftMs)}</span>}
      {meta.usage.totalTokens !== undefined && <span>🔢 {meta.usage.totalTokens} tok</span>}
    </div>
  );
}
