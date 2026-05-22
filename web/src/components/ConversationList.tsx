import type { Conversation } from '../api.js';

interface Props {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

export function ConversationList({ conversations, activeId, onSelect, onNew, onDelete }: Props) {
  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <button style={{ width: '100%' }} onClick={onNew}>
          + New conversation
        </button>
      </div>
      <div className="conv-list">
        {conversations.length === 0 && <div className="empty">No conversations yet.</div>}
        {conversations.map((c) => (
          <div
            key={c.id}
            className={`conv-item ${activeId === c.id ? 'active' : ''}`}
            onClick={() => onSelect(c.id)}
          >
            <div className="conv-title">{c.title || 'Untitled conversation'}</div>
            <div className="conv-meta">
              <span className={`badge ${c.status}`}>{c.status}</span>
              {c.provider && <span>{c.provider}</span>}
              <span>· {c.message_count ?? 0} msgs</span>
              <span className="spacer" style={{ flex: 1 }} />
              <button
                className="ghost small"
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm('Delete this conversation?')) onDelete(c.id);
                }}
              >
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
