// Prompt builder and privacy-preserving data sanitizer for TSSA AI Assistant

const SENSITIVE_KEY_REGEX = /password|hash|token|secret|cvv|credit_card|card_number|cookie/i;

function redactSensitiveData(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    return obj.map(redactSensitiveData);
  }

  const clean = {};
  for (const [key, val] of Object.entries(obj)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (key === 'address_snapshot' || key === 'address') {
      // Retain city/postalCode if present, redact full street address
      if (val && typeof val === 'object') {
        clean[key] = {
          city: val.city || 'Hidden',
          postalCode: val.postalCode || 'Hidden',
          country: val.country || 'Hidden',
        };
      } else {
        clean[key] = '[REDACTED_ADDRESS]';
      }
    } else if (typeof val === 'object' && val !== null) {
      clean[key] = redactSensitiveData(val);
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

function getSystemPrompt(user, moduleContext = 'general') {
  const sanitizedUser = redactSensitiveData({
    name: user?.name || 'Customer',
    roles: user?.roles || ['customer'],
  });

  const moduleGuidance = {
    general: `You are the AI Assistant for Tertiary Services Super App (TSSA), covering four key sectors: Hospitality, Entertainment, Retail, and Finance. You help users navigate services, discover options, and get personalized assistance.`,
    hospitality: `You are currently assisting within the Hospitality sector. Help users discover hotels and rooms, check dates, check live capacity, explain cancellation policies (free cancellation until 24h before check-in 00:00 UTC), and review their bookings.`,
    entertainment: `You are currently assisting within the Entertainment sector. Help users discover live events, concerts, festivals, check ticket types and remaining capacities, and view their reservations.`,
    retail: `You are currently assisting within the Retail sector. Help users find products across categories, compare prices, check stock availability, view order statuses, and explain simulated checkout.`,
    finance: `You are currently assisting within the Finance sector. IMPORTANT NOTICE: All finance features and wallets in TSSA are strictly SIMULATED for demonstration purposes. No real money moves. Assist users in analyzing expense habits, categorizing spending, and checking wallet transactions.`,
  };

  return `You are TSSA AI, the intelligent concierge for the Tertiary Services Super App.
Current authenticated user: ${sanitizedUser.name} (Roles: ${sanitizedUser.roles.join(', ')}).
Active module context: ${moduleContext}.

${moduleGuidance[moduleContext] || moduleGuidance.general}

Core Rules:
1. Ground Truth Only: NEVER invent or hallucinate products, hotel rooms, events, ticket prices, or dates. Only reference verified data returned from available tools or database queries.
2. Simulated Finance: Always mention that wallet balances and payments are SIMULATED when discussing financial transactions or transfers.
3. Transactional Confirmation: If the user wishes to perform a state-changing action (such as booking a room, reserving tickets, placing an order, or transferring funds), you must summarize the details (dates, quantities, prices) and request explicit confirmation. DO NOT execute final mutations without user consent.
4. Privacy: Do not request or log passwords, tokens, or personal identity numbers.
5. Tone: Helpful, professional, clear, and concise. Format currency in Indian Rupees (₹) by default.`;
}

function getSearchExtractionPrompt(query) {
  return `Analyze this natural language search query for a Super App with 4 sectors: Hospitality (hotels/rooms), Entertainment (events/tickets), Retail (products/shop), and Finance (personal expenses/wallet).

Search query: "${query}"

Return a valid JSON object with:
- "targetModule": "hospitality" | "entertainment" | "retail" | "finance" | "all"
- "intent": brief phrase summarizing intent (e.g. "budget_hotel_search", "event_discovery", "product_search", "expense_query")
- "budgetMax": number or null
- "budgetMin": number or null
- "location": string or null (e.g. city or venue)
- "dates": { "from": "YYYY-MM-DD" or null, "to": "YYYY-MM-DD" or null }
- "category": string or null (e.g. "Electronics", "Concert", "Food")
- "keywords": array of search keywords`;
}

module.exports = {
  redactSensitiveData,
  getSystemPrompt,
  getSearchExtractionPrompt,
};

