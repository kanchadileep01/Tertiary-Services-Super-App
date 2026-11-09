// Gemini API Provider with resilient offline/fallback semantic assistant
const env = require('../../config/env');
const { toolDefinitions, executeTool } = require('./tool.registry');
const { getSystemPrompt } = require('./prompt.service');

class GeminiProvider {
  constructor() {
    this.apiKey = env.geminiApiKey;
    this.model = env.geminiModel || 'gemini-3.8-flash';
  }

  isLive() {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0 && !env.isTest);
  }

  async generateContent({ systemInstruction, messages, tools = toolDefinitions }) {
    if (!this.isLive()) {
      return null; // fallback will be used
    }

    try {
      // Map system instruction and history to Gemini REST v1beta format
      const contents = messages.map((m) => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

      const functionDeclarations = tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      }));

      const requestBody = {
        contents,
        systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
        tools: functionDeclarations.length ? [{ functionDeclarations }] : undefined,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 1024,
        },
      };

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(`[GeminiProvider] API request failed (${res.status}): ${errText}`);
        return null;
      }

      const json = await res.json();
      const candidate = json.candidates?.[0]?.content;
      if (!candidate) return null;

      // Check if candidate includes functionCall
      const functionCalls = [];
      let textOutput = '';

      for (const part of candidate.parts || []) {
        if (part.text) textOutput += part.text;
        if (part.functionCall) {
          functionCalls.push({
            name: part.functionCall.name,
            args: part.functionCall.args || {},
          });
        }
      }

      return {
        text: textOutput.trim(),
        functionCalls,
      };
    } catch (err) {
      console.warn('[GeminiProvider] Error calling Gemini API:', err.message);
      return null;
    }
  }
}

module.exports = new GeminiProvider();

