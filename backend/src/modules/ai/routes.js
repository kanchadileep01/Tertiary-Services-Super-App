// AI Module Routes
const express = require('express');
const { requireAuth } = require('../../middleware/auth');
const {
  searchQuerySchema,
  searchSuggestSchema,
  chatMessageSchema,
  createSessionSchema,
  recommendationsQuerySchema,
  insightsQuerySchema,
} = require('./validators');
const { executeSmartSearch, getSearchSuggestions, getSearchHistory, clearSearchHistory } = require('./search');
const { listSessions, createSession, getSessionWithMessages, deleteSession, sendMessage } = require('./chat');
const { getRecommendations } = require('./recommendations');
const { getSpendingInsights } = require('./insights');

const router = express.Router();
router.use(requireAuth);

// ---------- 1. Global AI Smart Search ----------
router.post('/search', async (req, res, next) => {
  try {
    const input = searchQuerySchema.parse(req.body);
    const results = await executeSmartSearch(req.user, input);
    res.json({ data: results });
  } catch (err) {
    next(err);
  }
});

router.get('/search/suggest', async (req, res, next) => {
  try {
    const { q } = searchSuggestSchema.parse(req.query);
    const suggestions = await getSearchSuggestions(req.user, q);
    res.json({ data: suggestions });
  } catch (err) {
    next(err);
  }
});

router.get('/search/history', async (req, res, next) => {
  try {
    const limit = Number(req.query.limit) || 8;
    const history = await getSearchHistory(req.user, limit);
    res.json({ data: history });
  } catch (err) {
    next(err);
  }
});

router.delete('/search/history', async (req, res, next) => {
  try {
    await clearSearchHistory(req.user);
    res.json({
      success: true,
      message: 'Search history cleared successfully',
    });
  } catch (err) {
    next(err);
  }
});

// ---------- 2. AI Chatbot & Conversation History ----------
router.get('/chat/sessions', async (req, res, next) => {
  try {
    const sessions = await listSessions(req.user);
    res.json({ data: sessions });
  } catch (err) {
    next(err);
  }
});

router.post('/chat/sessions', async (req, res, next) => {
  try {
    const input = createSessionSchema.parse(req.body || {});
    const session = await createSession(req.user, input);
    res.status(201).json({ data: session });
  } catch (err) {
    next(err);
  }
});

router.get('/chat/sessions/:id', async (req, res, next) => {
  try {
    const sessionId = Number(req.params.id);
    const data = await getSessionWithMessages(req.user, sessionId);
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.delete('/chat/sessions/:id', async (req, res, next) => {
  try {
    const sessionId = Number(req.params.id);
    const result = await deleteSession(req.user, sessionId);
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

router.post('/chat/message', async (req, res, next) => {
  try {
    const input = chatMessageSchema.parse(req.body);
    const response = await sendMessage(req.user, input);
    res.json({ data: response });
  } catch (err) {
    next(err);
  }
});

// ---------- 3. Recommendations ----------
router.get('/recommendations', async (req, res, next) => {
  try {
    const query = recommendationsQuerySchema.parse(req.query);
    const recommendations = await getRecommendations(req.user, query);
    res.json({ data: recommendations });
  } catch (err) {
    next(err);
  }
});

// ---------- 4. AI Insights ----------
router.get('/insights', async (req, res, next) => {
  try {
    insightsQuerySchema.parse(req.query);
    const insights = await getSpendingInsights(req.user);
    res.json({ data: insights });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
