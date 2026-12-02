import React, { useState, useEffect, useRef } from 'react';
import { api } from '../services/api.js';
import AIMessage from './AIMessage.jsx';

const QUICK_PROMPTS = {
  general: [
    'Find hotels in Mumbai above ₹15,000',
    'What upcoming concerts are there in Delhi?',
    'Show top rated products in Retail',
    'How much did I spend this month?',
  ],
  hospitality: [
    'Show available rooms in Mumbai under ₹15,000',
    'What is the cancellation policy for hotel bookings?',
    'Show my current bookings',
    'Are there luxury suites in New Delhi?',
  ],
  entertainment: [
    'Upcoming concerts and music festivals',
    'Events in Bangalore or Goa',
    'Check my reserved tickets',
    'Sports matches this month',
  ],
  retail: [
    'Find wireless headphones under ₹2,000',
    'Show ethnic wear sarees and kurtas',
    'Where is my recent order?',
    'Show products in stock',
  ],
  finance: [
    'How much did I spend this month?',
    'What is my demo wallet balance?',
    'Show my recent food expenses',
    'Give me a spending summary',
  ],
};

export default function AIChatWindow({ moduleContext = 'general', onClose }) {
  const [sessions, setSessions] = useState([]);
  const [currentSessionId, setCurrentSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    loadSessions();
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  const loadSessions = async () => {
    try {
      const res = await api.get('/ai/chat/sessions');
      const list = res.data?.sessions || [];
      setSessions(list);
      if (list.length > 0) {
        selectSession(list[0].id);
      } else {
        startNewChat();
      }
    } catch {
      startNewChat();
    }
  };

  const selectSession = async (sessionId) => {
    setCurrentSessionId(sessionId);
    setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/ai/chat/sessions/${sessionId}`);
      setMessages(res.data?.messages || []);
    } catch (err) {
      setError('Could not load session messages.');
    } finally {
      setLoading(false);
    }
  };

  const startNewChat = () => {
    setCurrentSessionId(null);
    setMessages([
      {
        id: 'welcome',
        role: 'model',
        content: `Hello! I am your CHATBOT AI Assistant. How can I help you today with ${
          moduleContext !== 'general' ? moduleContext.toUpperCase() : 'services across the super app'
        }?`,
        createdAt: new Date().toISOString(),
      },
    ]);
  };

  const handleSend = async (textToSend, extraPayload = {}) => {
    const text = (textToSend || input).trim();
    if (!text || loading) return;

    setInput('');
    setError(null);

    // Optimistically append user message
    const tempUserMsg = {
      id: `tmp-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);
    setLoading(true);

    try {
      const res = await api.post('/ai/chat/message', {
        sessionId: currentSessionId || undefined,
        message: text,
        moduleContext,
        ...extraPayload,
      });

      const data = res.data;
      if (data) {
        if (!currentSessionId && data.sessionId) {
          setCurrentSessionId(data.sessionId);
        }
        setMessages((prev) => [...prev, data.message]);
      }
    } catch (err) {
      setError(err.message || 'Failed to send message. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const prompts = QUICK_PROMPTS[moduleContext] || QUICK_PROMPTS.general;

  return (
    <div className="ai-chat-window" role="dialog" aria-label="TSSA AI Assistant">
      <div className="ai-chat-header">
        <div className="ai-chat-header-title">
          <span className="ai-sparkle-icon" aria-hidden="true">✨</span>
          <div>
            <strong>TSSA AI Concierge</strong>
            <span className={`ai-module-badge mod-${moduleContext}`}>
              {moduleContext.toUpperCase()}
            </span>
          </div>
        </div>
        <div className="ai-chat-header-actions">
          <button
            className="btn btn-quiet btn-sm"
            onClick={startNewChat}
            title="Start new conversation"
          >
            + New Chat
          </button>
          <button
            className="ai-close-btn"
            onClick={onClose}
            aria-label="Close AI Chat"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="ai-chat-body">
        {messages.map((m) => (
          <AIMessage key={m.id} message={m} onConfirmAction={handleSend} />
        ))}

        {loading && (
          <div className="ai-msg ai-msg-model ai-typing">
            <span className="ai-dot" />
            <span className="ai-dot" />
            <span className="ai-dot" />
          </div>
        )}

        {error && <div className="form-error small">{error}</div>}
        <div ref={messagesEndRef} />
      </div>

      {messages.length <= 2 && (
        <div className="ai-quick-prompts">
          <span className="ai-quick-label">Suggested:</span>
          <div className="ai-quick-list">
            {prompts.map((p, idx) => (
              <button
                key={idx}
                type="button"
                className="ai-quick-btn"
                onClick={() => handleSend(p)}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="ai-chat-footer">
        <textarea
          className="ai-chat-input"
          placeholder={`Ask anything about ${moduleContext}...`}
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
        />
        <button
          className="btn btn-primary ai-send-btn"
          onClick={() => handleSend()}
          disabled={!input.trim() || loading}
          aria-label="Send message"
        >
          ➤
        </button>
      </div>
    </div>
  );
}

