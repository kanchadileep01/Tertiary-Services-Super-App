// Chatbot controller and conversation history management.
const { pool } = require('../../config/db');
const { notFound } = require('../../utils/errors');
const aiService = require('./ai.service');

/**
 * List all chat sessions for user
 */
async function listSessions(user) {
  const [sessions] = await pool.query(
    `SELECT s.id, s.title, s.module_context, s.created_at, s.updated_at,
            (SELECT content FROM ai_chat_messages WHERE session_id = s.id ORDER BY id DESC LIMIT 1) AS last_message
     FROM ai_chat_sessions s
     WHERE s.user_id = ?
     ORDER BY s.updated_at DESC LIMIT 20`,
    [user.id]
  );
  return { sessions };
}

/**
 * Create a new chat session
 */
async function createSession(user, { title = 'New Conversation', moduleContext = 'general' }) {
  const [res] = await pool.query(
    `INSERT INTO ai_chat_sessions (user_id, title, module_context) VALUES (?, ?, ?)`,
    [user.id, title, moduleContext]
  );
  return {
    id: res.insertId,
    title,
    moduleContext,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Get a specific chat session and its full message history
 */
async function getSessionWithMessages(user, sessionId) {
  const [sessions] = await pool.query(
    `SELECT id, title, module_context, created_at, updated_at
     FROM ai_chat_sessions WHERE id = ? AND user_id = ?`,
    [sessionId, user.id]
  );
  if (!sessions.length) {
    throw notFound('Session not found');
  }

  const [messages] = await pool.query(
    `SELECT id, role, content, tool_calls, tool_results, created_at
     FROM ai_chat_messages WHERE session_id = ? ORDER BY id ASC`,
    [sessionId]
  );

  return {
    session: sessions[0],
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      toolCalls: m.tool_calls ? (typeof m.tool_calls === 'string' ? JSON.parse(m.tool_calls) : m.tool_calls) : null,
      toolResults: m.tool_results ? (typeof m.tool_results === 'string' ? JSON.parse(m.tool_results) : m.tool_results) : null,
      createdAt: m.created_at,
    })),
  };
}

/**
 * Delete a chat session
 */
async function deleteSession(user, sessionId) {
  const [res] = await pool.query(
    `DELETE FROM ai_chat_sessions WHERE id = ? AND user_id = ?`,
    [sessionId, user.id]
  );
  if (res.affectedRows === 0) {
    throw notFound('Session not found');
  }
  return { success: true };
}

/**
 * Send a message within a session (or auto-create session)
 */
async function sendMessage(user, { sessionId, message, moduleContext = 'general', confirmed, actionToken }) {
  let activeSessionId = sessionId;

  // Auto-create session if not provided
  if (!activeSessionId) {
    const title = message.slice(0, 40) + (message.length > 40 ? '...' : '');
    const newSession = await createSession(user, { title, moduleContext });
    activeSessionId = newSession.id;
  } else {
    // Verify session belongs to user
    const [existing] = await pool.query(
      `SELECT id, module_context FROM ai_chat_sessions WHERE id = ? AND user_id = ?`,
      [activeSessionId, user.id]
    );
    if (!existing.length) {
      throw notFound('Session not found');
    }
  }

  // Handle explicit confirmation for transactional actions if submitted
  if (confirmed && actionToken) {
    let confirmReply = '';
    if (actionToken.startsWith('act_hb_')) {
      confirmReply = `Your booking request has been confirmed! Please finalize payment details under your Hospitality bookings page.`;
    } else if (actionToken.startsWith('act_xfer_')) {
      confirmReply = `Simulated transfer approved. You can execute this from your Demo Wallet with your Idempotency key.`;
    } else {
      confirmReply = `Action confirmed successfully.`;
    }

    // Record user confirmation and response
    await pool.query(
      `INSERT INTO ai_chat_messages (session_id, role, content) VALUES (?, 'user', ?)`,
      [activeSessionId, `[Confirmed Action: ${actionToken}]`]
    );
    const [confRes] = await pool.query(
      `INSERT INTO ai_chat_messages (session_id, role, content) VALUES (?, 'model', ?)`,
      [activeSessionId, confirmReply]
    );

    return {
      sessionId: activeSessionId,
      message: {
        id: confRes.insertId,
        role: 'model',
        content: confirmReply,
        toolCalls: null,
      },
    };
  }

  // Fetch recent history for context
  const [historyRows] = await pool.query(
    `SELECT role, content FROM ai_chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 10`,
    [activeSessionId]
  );
  const history = historyRows.reverse();

  // Save user message to database
  await pool.query(
    `INSERT INTO ai_chat_messages (session_id, role, content) VALUES (?, 'user', ?)`,
    [activeSessionId, message]
  );

  // Process message through AI service
  const aiResult = await aiService.processChatMessage({
    user,
    message,
    history,
    moduleContext,
  });

  // Save model response to database
  const [msgRes] = await pool.query(
    `INSERT INTO ai_chat_messages (session_id, role, content, tool_calls) VALUES (?, 'model', ?, ?)`,
    [
      activeSessionId,
      aiResult.content,
      aiResult.toolCalls ? JSON.stringify(aiResult.toolCalls) : null,
    ]
  );

  // Update session timestamp & module context
  await pool.query(
    `UPDATE ai_chat_sessions SET module_context = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [moduleContext, activeSessionId]
  );

  return {
    sessionId: activeSessionId,
    message: {
      id: msgRes.insertId,
      role: 'model',
      content: aiResult.content,
      toolCalls: aiResult.toolCalls,
      createdAt: new Date().toISOString(),
    },
  };
}

module.exports = {
  listSessions,
  createSession,
  getSessionWithMessages,
  deleteSession,
  sendMessage,
};
