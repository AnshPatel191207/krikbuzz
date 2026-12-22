/**
 * Small provider-agnostic LLM client.
 * Supports Groq, OpenRouter and any OpenAI-compatible endpoint, plus Gemini.
 * If no key is configured the app still works: callers fall back to
 * deterministic, data-grounded behaviour.
 */

const OPENAI_COMPAT = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1', keyField: 'groq', modelField: 'groq' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', keyField: 'openrouter', modelField: 'openrouter' },
};

export function resolveProvider(cfg) {
  const has = {
    groq: Boolean(cfg.groq?.apiKey),
    gemini: Boolean(cfg.gemini?.apiKey),
    openrouter: Boolean(cfg.openrouter?.apiKey),
    'openai-compatible': Boolean(cfg.generic?.baseUrl && cfg.generic?.model && cfg.generic?.apiKey !== undefined && cfg.generic?.model),
  };
  const order = [];
  if (cfg.provider && has[cfg.provider]) order.push(cfg.provider);
  for (const p of ['groq', 'gemini', 'openrouter', 'openai-compatible']) {
    if (has[p] && !order.includes(p)) order.push(p);
  }
  if (order.length === 0) return null;
  const provider = order[0];
  if (provider === 'groq') return { provider, apiKey: cfg.groq.apiKey, model: cfg.groq.model, baseUrl: OPENAI_COMPAT.groq.baseUrl };
  if (provider === 'openrouter') return { provider, apiKey: cfg.openrouter.apiKey, model: cfg.openrouter.model, baseUrl: OPENAI_COMPAT.openrouter.baseUrl };
  if (provider === 'openai-compatible') {
    return { provider, apiKey: cfg.generic.apiKey || 'none', model: cfg.generic.model, baseUrl: cfg.generic.baseUrl.replace(/\/+$/, '') };
  }
  return { provider: 'gemini', apiKey: cfg.gemini.apiKey, model: cfg.gemini.model };
}

export function createLLM(cfg) {
  const resolved = resolveProvider(cfg);
  if (!resolved) {
    return {
      enabled: false,
      provider: 'none',
      model: null,
      async chat() {
        throw new Error('No LLM provider configured');
      },
    };
  }

  async function chat(messages, { timeoutMs = 6000, maxTokens = 120, temperature = 0.4 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (resolved.provider === 'gemini') {
        const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
        const contents = messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.model)}:generateContent?key=${encodeURIComponent(resolved.apiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
            contents,
            generationConfig: { temperature, maxOutputTokens: maxTokens },
          }),
        });
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const data = await res.json();
        const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
        if (!text) throw new Error('Gemini returned no text');
        return text;
      }

      const headers = { 'content-type': 'application/json', authorization: `Bearer ${resolved.apiKey}` };
      if (resolved.provider === 'openrouter') {
        headers['http-referer'] = 'https://krikbuzz.local';
        headers['x-title'] = 'Krikbuzz Live';
      }
      const res = await fetch(`${resolved.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model: resolved.model,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: false,
        }),
      });
      if (!res.ok) throw new Error(`${resolved.provider} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      const text = (data.choices?.[0]?.message?.content || '').trim();
      if (!text) throw new Error(`${resolved.provider} returned no text`);
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  return { enabled: true, provider: resolved.provider, model: resolved.model, chat };
}
