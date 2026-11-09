import React from 'react';

export default function AIMessage({ message, onConfirmAction }) {
  const isUser = message.role === 'user';
  const toolCalls = message.toolCalls || [];

  return (
    <div className={`ai-msg ${isUser ? 'ai-msg-user' : 'ai-msg-model'}`}>
      <div className="ai-msg-header">
        <span className="ai-msg-author">{isUser ? 'You' : 'TSSA AI Assistant'}</span>
        {message.createdAt && (
          <span className="ai-msg-time">
            {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      {toolCalls.length > 0 && (
        <div className="ai-tool-pills">
          {toolCalls.map((tc, idx) => (
            <span key={idx} className="ai-tool-pill">
              ⚡ Executed <code>{tc.tool}</code>
            </span>
          ))}
        </div>
      )}

      <div className="ai-msg-content">
        {formatContent(message.content)}

        {/* Transactional Confirmation Card if action required */}
        {toolCalls.map((tc, idx) => {
          const res = tc.result;
          if (res && res.actionRequired && res.actionToken) {
            return (
              <div key={idx} className="ai-action-confirm-box">
                <div className="ai-action-confirm-title">
                  ⚠️ Action Confirmation Required
                </div>
                <div className="ai-action-confirm-summary">
                  {Object.entries(res.summary || {}).map(([key, val]) => (
                    <div key={key} className="ai-action-confirm-row">
                      <span className="ai-action-key">{formatKey(key)}:</span>
                      <strong className="ai-action-val">{String(val)}</strong>
                    </div>
                  ))}
                </div>
                <p className="ai-action-prompt">{res.confirmationPrompt}</p>
                <div className="ai-action-buttons">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      if (onConfirmAction) {
                        onConfirmAction(`Confirmed action: ${res.actionType}`, {
                          actionToken: res.actionToken,
                          confirmed: true,
                        });
                      }
                    }}
                  >
                    ✓ Confirm & Proceed
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => {
                      if (onConfirmAction) {
                        onConfirmAction('Cancel this action', { confirmed: false });
                      }
                    }}
                  >
                    ✕ Cancel
                  </button>
                </div>
              </div>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}

function formatKey(key) {
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
}

function formatContent(text) {
  if (!text) return null;

  const lines = text.split('\n');
  const elements = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('>')) {
      elements.push(
        <blockquote key={i} className="ai-blockquote">
          {line.replace(/^>\s*/, '')}
        </blockquote>
      );
    } else if (line.startsWith('•') || line.startsWith('-') || line.startsWith('*')) {
      elements.push(
        <li key={i} className="ai-list-item">
          {renderStyledText(line.replace(/^[•\-*]\s*/, ''))}
        </li>
      );
    } else {
      elements.push(
        <p key={i} className="ai-paragraph">
          {renderStyledText(line)}
        </p>
      );
    }
  }

  return elements;
}

function renderStyledText(txt) {
  const parts = txt.split(/(\*\*.*?\*\*|`.*?`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
}
