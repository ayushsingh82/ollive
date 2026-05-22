import { useEffect, useState, useCallback } from 'react';
import { api, type Conversation } from './api.js';
import { ConversationList } from './components/ConversationList.js';
import { ChatPanel } from './components/ChatPanel.js';
import { Dashboard } from './components/Dashboard.js';

type Tab = 'chat' | 'dashboard';

export function App() {
  const [tab, setTab] = useState<Tab>('chat');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [providers, setProviders] = useState<{ default: string; providers: string[]; models: Record<string, string> }>({
    default: 'gemini',
    providers: [],
    models: {},
  });
  const [health, setHealth] = useState({ chatbot: false, ingestion: false });

  const refresh = useCallback(async () => {
    const { conversations } = await api.listConversations();
    setConversations(conversations);
  }, []);

  useEffect(() => {
    refresh();
    api.providers().then(setProviders).catch(() => {});
    const tick = () => api.health().then(setHealth).catch(() => {});
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  const newChat = useCallback(async () => {
    const conv = await api.createConversation();
    await refresh();
    setActiveId(conv.id);
    setTab('chat');
  }, [refresh]);

  const removeConversation = useCallback(
    async (id: string) => {
      await api.deleteConversation(id);
      if (activeId === id) setActiveId(null);
      await refresh();
    },
    [activeId, refresh],
  );

  return (
    <div className="app">
      <div className="topbar">
        <h1>🛰️ LLM Chat + Inference Logging</h1>
        <div className="health">
          <span className={`dot ${health.chatbot ? 'up' : 'down'}`} title="chatbot-api" />
          api
          <span className={`dot ${health.ingestion ? 'up' : 'down'}`} title="ingestion" />
          ingestion
        </div>
        <div className="spacer" />
        <div className="tabs">
          <div className={`tab ${tab === 'chat' ? 'active' : ''}`} onClick={() => setTab('chat')}>
            Chat
          </div>
          <div className={`tab ${tab === 'dashboard' ? 'active' : ''}`} onClick={() => setTab('dashboard')}>
            Dashboard
          </div>
        </div>
      </div>

      <div className="main">
        {tab === 'chat' ? (
          <>
            <ConversationList
              conversations={conversations}
              activeId={activeId}
              onSelect={setActiveId}
              onNew={newChat}
              onDelete={removeConversation}
            />
            <ChatPanel
              conversationId={activeId}
              providers={providers}
              onActivity={refresh}
              onNew={newChat}
            />
          </>
        ) : (
          <Dashboard />
        )}
      </div>
    </div>
  );
}
