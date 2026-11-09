// High-level AI service orchestrating Gemini API, tool registry, and fallback NLP
const geminiProvider = require('./ai.provider');
const { toolDefinitions, executeTool } = require('./tool.registry');
const { getSystemPrompt, redactSensitiveData } = require('./prompt.service');
const { checkToolPermission } = require('./permissions');

class AiService {
  /**
   * Process a conversational message turn with tool calling & context
   */
  async processChatMessage({ user, message, history = [], moduleContext = 'general' }) {
    const cleanUser = redactSensitiveData(user);
    const systemPrompt = getSystemPrompt(cleanUser, moduleContext);

    // Prepare full conversation context
    const fullMessages = [
      ...history.map((h) => ({ role: h.role, content: h.content })),
      { role: 'user', content: message },
    ];

    let toolExecutions = [];
    let replyText = '';

    // 1. Try Gemini API first if configured
    if (geminiProvider.isLive()) {
      const geminiResult = await geminiProvider.generateContent({
        systemInstruction: systemPrompt,
        messages: fullMessages,
        tools: toolDefinitions,
      });

      if (geminiResult) {
        if (geminiResult.functionCalls && geminiResult.functionCalls.length > 0) {
          for (const call of geminiResult.functionCalls) {
            if (checkToolPermission(call.name, user)) {
              try {
                const result = await executeTool(call.name, call.args, user);
                toolExecutions.push({ tool: call.name, args: call.args, result });
              } catch (err) {
                toolExecutions.push({ tool: call.name, args: call.args, error: err.message });
              }
            }
          }

          // Generate final answer synthesizing tool results
          const followUpMessages = [
            ...fullMessages,
            {
              role: 'user',
              content: `Tool execution results: ${JSON.stringify(toolExecutions)}. Please provide a clear, helpful response to my original question based strictly on these results.`,
            },
          ];

          const synthesis = await geminiProvider.generateContent({
            systemInstruction: systemPrompt,
            messages: followUpMessages,
            tools: [],
          });

          replyText = synthesis?.text || (toolExecutions[0]?.result ? JSON.stringify(toolExecutions[0].result) : 'I processed your request.');
        } else {
          replyText = geminiResult.text;
        }

        return {
          content: replyText,
          toolCalls: toolExecutions.length ? toolExecutions : null,
          moduleContext,
        };
      }
    }

    // 2. Intelligent Built-in Fallback Assistant (Runs offline / in tests / without API key)
    const fallbackResponse = await this._handleFallbackAssistant({
      user,
      message,
      moduleContext,
    });

    return fallbackResponse;
  }

  /**
   * Built-in deterministic semantic processor for TSSA sectors
   */
  async _handleFallbackAssistant({ user, message, moduleContext }) {
    const lower = message.toLowerCase();
    const toolExecutions = [];
    let reply = '';

    // Hospitality sector intents
    if (moduleContext === 'hospitality' || /hotel|room|suite|stay|booking|check-in|check-out/i.test(lower)) {
      if (/cancel|policy|refund/i.test(lower)) {
        const result = await executeTool('getCancellationPolicy', {}, user);
        toolExecutions.push({ tool: 'getCancellationPolicy', args: {}, result });
        reply = `**Hospitality Cancellation Policy:**\n${result.policy}\n\nYou can view and cancel any confirmed reservations from your **My Bookings** page at least 24 hours prior to check-in.`;
      } else if (/my booking|reservation/i.test(lower)) {
        const result = await executeTool('getMyBookings', {}, user);
        toolExecutions.push({ tool: 'getMyBookings', args: {}, result });
        if (!result.bookings?.length) {
          reply = `You do not have any hotel bookings on file currently. Would you like me to help you find a room in Mumbai, Delhi, or Shimla?`;
        } else {
          const list = result.bookings.map((b) => `• **${b.property_name}** (${b.room_type}) - Check-in: ${b.check_in}, Status: \`${b.status}\` [Ref: ${b.reference}]`).join('\n');
          reply = `Here are your recent hotel bookings:\n\n${list}`;
        }
      } else {
        // Room discovery
        const maxPriceMatch = lower.match(/(?:under|below|less than|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i);
        const maxPrice = maxPriceMatch ? Number(maxPriceMatch[1]) : undefined;
        let location = undefined;
        for (const city of ['Mumbai', 'Delhi', 'Shimla', 'Hyderabad', 'Goa', 'Bangalore', 'Jaipur']) {
          if (new RegExp(city, 'i').test(lower)) {
            location = city;
            break;
          }
        }
        const result = await executeTool('searchRooms', { location, maxPrice }, user);
        toolExecutions.push({ tool: 'searchRooms', args: { location, maxPrice }, result });
        if (!result.rooms?.length) {
          reply = `I could not find any available rooms matching your criteria. Try adjusting your destination or budget!`;
        } else {
          const items = result.rooms.slice(0, 4).map((r) =>
            `• **${r.property.name}** - ${r.roomType} (Capacity: ${r.capacity} guests) at **₹${r.nightlyPrice}**/night in ${r.property.location}`
          ).join('\n');
          reply = `Here are available hotel rooms matching your request:\n\n${items}\n\nWould you like more details or availability for specific dates?`;
        }
      }
    }

    // Entertainment sector intents
    else if (moduleContext === 'entertainment' || /event|concert|festival|ticket|match|show/i.test(lower)) {
      if (/my ticket|my reservation/i.test(lower)) {
        const result = await executeTool('getMyTickets', {}, user);
        toolExecutions.push({ tool: 'getMyTickets', args: {}, result });
        if (!result.tickets?.length) {
          reply = `You haven't reserved any event tickets yet. Explore upcoming concerts and festivals in the Entertainment section!`;
        } else {
          const list = result.tickets.map((t) => `• **${t.event_title}** (${t.ticket_type_name} x${t.quantity}) - Ref: ${t.reference}, Status: \`${t.status}\``).join('\n');
          reply = `Here are your reserved tickets:\n\n${list}`;
        }
      } else {
        let city = undefined;
        for (const c of ['Delhi', 'Goa', 'Bangalore', 'Mumbai', 'Ahmedabad', 'Jaipur', 'Kochi', 'Varanasi', 'Pushkar']) {
          if (new RegExp(c, 'i').test(lower)) { city = c; break; }
        }
        let category = undefined;
        for (const cat of ['Concert', 'Music Festival', 'Sports', 'Cultural', 'Literature', 'Film', 'Food', 'Art', 'Technology']) {
          if (new RegExp(cat, 'i').test(lower)) { category = cat; break; }
        }
        const maxPriceMatch = lower.match(/(?:under|below|less than)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i);
        const maxPrice = maxPriceMatch ? Number(maxPriceMatch[1]) : undefined;

        const result = await executeTool('searchEvents', { city, category, maxPrice }, user);
        toolExecutions.push({ tool: 'searchEvents', args: { city, category, maxPrice }, result });
        if (!result.events?.length) {
          reply = `I couldn't find any upcoming events matching those filters. Try searching by city or category like Concert or Sports.`;
        } else {
          const list = result.events.slice(0, 4).map((e) =>
            `• **${e.title}** (${e.category}) at ${e.venue}, ${e.city} - Tickets from **₹${e.minPrice}**`
          ).join('\n');
          reply = `Here are exciting upcoming events in Entertainment:\n\n${list}\n\nLet me know if you would like ticket options or details for any of these!`;
        }
      }
    }

    // Retail sector intents
    else if (moduleContext === 'retail' || /product|shop|cart|buy|order|price|item|headphone|saree|kurta|watch/i.test(lower)) {
      if (/order/i.test(lower)) {
        const result = await executeTool('getMyOrders', {}, user);
        toolExecutions.push({ tool: 'getMyOrders', args: {}, result });
        if (!result.orders?.length) {
          reply = `You have no past retail orders. Visit our Shop to browse electronics, ethnic wear, books, and home essentials!`;
        } else {
          const list = result.orders.map((o) => `• Order **${o.reference}**: ₹${o.total} (\`${o.status}\`, ${new Date(o.created_at).toLocaleDateString()})`).join('\n');
          reply = `Here is your recent order history:\n\n${list}`;
        }
      } else {
        const maxPriceMatch = lower.match(/(?:under|below|less than)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i);
        const maxPrice = maxPriceMatch ? Number(maxPriceMatch[1]) : undefined;
        const keywords = lower.replace(/(?:find|show|search|products?|items?|under|below|rs|inr|\d+)/gi, '').trim();

        const result = await executeTool('searchProducts', { query: keywords || undefined, maxPrice }, user);
        toolExecutions.push({ tool: 'searchProducts', args: { query: keywords, maxPrice }, result });
        if (!result.products?.length) {
          reply = `I couldn't find any products matching "${keywords || message}". Try checking our categories in the Retail store.`;
        } else {
          const list = result.products.slice(0, 4).map((p) =>
            `• **${p.name}** (${p.category}) - **₹${p.price}** [${p.inStock ? 'In Stock' : 'Out of Stock'}]`
          ).join('\n');
          reply = `Here are matching products from our Retail catalogue:\n\n${list}\n\nYou can add them to your cart directly from the Shop!`;
        }
      }
    }

    // Finance sector intents
    else if (moduleContext === 'finance' || /spend|expense|wallet|budget|balance|money|transaction|cost/i.test(lower)) {
      if (/wallet|balance/i.test(lower)) {
        const result = await executeTool('getWalletBalance', {}, user);
        toolExecutions.push({ tool: 'getWalletBalance', args: {}, result });
        reply = `> ⚠️ **Simulated Finance Notice**: All demo funds and transactions in TSSA are strictly simulated.\n\nYour current simulated wallet balance is **₹${result.balance}** ${result.currency}.`;
      } else {
        const result = await executeTool('getExpenseSummary', {}, user);
        toolExecutions.push({ tool: 'getExpenseSummary', args: {}, result });
        const cats = (result.categories || []).map((c) => `• ${c.name}: ₹${Number(c.total).toFixed(2)} (${c.count} items)`).join('\n');
        reply = `> ⚠️ **Simulated Finance Notice**: Personal expense figures are for demo tracking only.\n\n**Expense Summary for Month ${result.month}/${result.year}:**\nTotal spent: **₹${Number(result.totalSpent).toFixed(2)}** across ${result.expenseCount} expenses.\n\n**Breakdown:**\n${cats || 'No expenses recorded for this month.'}`;
      }
    }

    // General greeting or fallback
    else {
      reply = `Hello ${user?.name || 'there'}! I am your TSSA AI Assistant. I can help you with:\n\n` +
        `• **Hospitality**: Find luxury hotels and rooms, check dates, and review booking policies.\n` +
        `• **Entertainment**: Discover live concerts, festivals, sports, and check ticket capacity.\n` +
        `• **Retail**: Browse products, compare electronics & fashion, and track orders.\n` +
        `• **Finance**: Review your personal expense breakdowns and check your demo wallet.\n\n` +
        `How may I assist you today?`;
    }

    return {
      content: reply,
      toolCalls: toolExecutions.length ? toolExecutions : null,
      moduleContext,
    };
  }

  /**
   * Parse a natural language search query into structured search intent & filters
   */
  parseSearchQuery(query) {
    const q = query.toLowerCase();

    // Extract budget limit
    const maxMatch = q.match(/(?:under|below|less than|up to|max(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i);
    const minMatch = q.match(/(?:above|more than|min(?:imum)?)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i);
    const budgetMax = maxMatch ? Number(maxMatch[1]) : null;
    const budgetMin = minMatch ? Number(minMatch[1]) : null;

    // Detect target module
    let targetModule = 'all';
    if (/hotel|room|suite|resort|stay|night|check-in|check-out/i.test(q)) {
      targetModule = 'hospitality';
    } else if (/event|concert|festival|show|ticket|match|summit|fair|performance/i.test(q)) {
      targetModule = 'entertainment';
    } else if (/buy|shop|product|kurta|saree|headphone|charger|watch|tea|bottle|flask|book/i.test(q)) {
      targetModule = 'retail';
    } else if (/expense|spend|spent|wallet|balance|cost|budget|food bill|travel bill/i.test(q)) {
      targetModule = 'finance';
    }

    // Detect location if mentioned
    const cities = ['Mumbai', 'New Delhi', 'Delhi', 'Bangalore', 'Goa', 'Shimla', 'Hyderabad', 'Ahmedabad', 'Jaipur', 'Kochi', 'Varanasi', 'Pushkar', 'Alleppey'];
    let location = null;
    for (const city of cities) {
      if (new RegExp(`\\b${city}\\b`, 'i').test(q)) {
        location = city;
        break;
      }
    }

    // Clean keywords
    const stopWords = [
      'find', 'search', 'show', 'me', 'the', 'best', 'in', 'at', 'for', 'under', 'below',
      'above', 'rs', 'inr', 'rupees', 'product', 'products', 'item', 'items', 'hotel', 'hotels',
      'room', 'rooms', 'event', 'events', 'booking', 'bookings', 'ticket', 'tickets', 'expense', 'expenses'
    ];
    const words = q.split(/\s+/).filter((w) => w.length > 2 && !stopWords.includes(w) && !/^\d+$/.test(w));

    return {
      targetModule,
      intent: `${targetModule}_query`,
      budgetMax,
      budgetMin,
      location,
      keywords: words,
      originalQuery: query,
    };
  }
}

module.exports = new AiService();
