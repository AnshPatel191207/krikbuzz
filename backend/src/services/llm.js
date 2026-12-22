/**
 * Small provider-agnostic LLM client.
 * Supports Groq, Gemini, OpenRouter and any OpenAI-compatible endpoint.
 * If several keys are configured, providers are tried in order; a provider
 * that errors (rate limit, quota, timeout, bad model) is skipped for a
 * cooldown period so the next one takes over automatically.
 * If no key is configured the app still works: callers fall back to
 * deterministic, data-grounded behaviour.
 */

const OPENAI_COMPAT = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1' },
};

const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
const ERROR_COOLDOWN_MS = 30 * 1000;

function resolveOne(cfg, provider) {
  if (provider === 'groq') {
    return { provider, apiKey: cfg.groq.apiKey, model: cfg.groq.model, baseUrl: OPENAI_COMPAT.groq.baseUrl };
  }
  if (provider === 'openrouter') {
    return { provider, apiKey: cfg.openrouter.apiKey, model: cfg.openrouter.model, baseUrl: OPENAI_COMPAT.openrouter.baseUrl };
  }
  if (provider === 'openai-compatible') {
    return {
      provider,
      apiKey: cfg.generic.apiKey || 'none',
      model: cfg.generic.model,
      baseUrl: cfg.generic.baseUrl.replace(/\/+$/, ''),
    };
  }
  return { provider: 'gemini', apiKey: cfg.gemini.apiKey, model: cfg.gemini.model };
}

/** All configured providers, in the order they should be tried. */
export function resolveProviders(cfg) {
  const has = {
    groq: Boolean(cfg.groq?.apiKey),
    gemini: Boolean(cfg.gemini?.apiKey),
    openrouter: Boolean(cfg.openrouter?.apiKey),
    'openai-compatible': Boolean(cfg.generic?.baseUrl && cfg.generic?.model),
  };
  const order = [];
  if (cfg.provider && has[cfg.provider]) order.push(cfg.provider);
  for (const p of ['groq', 'gemini', 'openrouter', 'openai-compatible']) {
    if (has[p] && !order.includes(p)) order.push(p);
  }
  return order.map((p) => resolveOne(cfg, p));
}

/** First configured provider (kept for callers that only need one). */
export function resolveProvider(cfg) {
  return resolveProviders(cfg)[0] || null;
}

async function requestText(provider, messages, { timeoutMs, maxTokens, temperature }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (provider.provider === 'gemini') {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const contents = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;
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

    const headers = { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` };
    if (provider.provider === 'openrouter') {
      headers['http-referer'] = 'https://krikbuzz.local';
      headers['x-title'] = 'Krikbuzz Live';
    }
    const isOpenRouter = provider.provider === 'openrouter';
    const call = (tokenBudget) =>
      fetch(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model: provider.model,
          messages,
          temperature,
          max_tokens: tokenBudget,
          stream: false,
          // OpenRouter free routing can pick reasoning models that spend the
          // whole token budget on hidden reasoning and return empty content.
          ...(isOpenRouter ? { reasoning: { enabled: false } } : {}),
        }),
      });
    const read = async (res) => {
      if (!res.ok) throw new Error(`${provider.provider} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      if (data.error) throw new Error(`${provider.provider}: ${data.error.message || 'request failed'}`);
      return (data.choices?.[0]?.message?.content || '').trim();
    };
    let text = await read(await call(maxTokens));
    if (!text && isOpenRouter) {
      // Some routes ignore the reasoning flag; retry once with a larger budget.
      text = await read(await call(Math.max(maxTokens * 8, 800)));
    }
    if (!text) throw new Error(`${provider.provider} returned no text`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function createLLM(cfg) {
  const providers = resolveProviders(cfg);
  if (providers.length === 0) {
    return {
      enabled: false,
      provider: 'none',
      model: null,
      async chat() {
        const err = new Error('No LLM provider configured');
        err.silent = true;
        throw err;
      },
    };
  }

  // provider name -> timestamp until which it is skipped after a failure.
  const cooldownUntil = new Map();
  const isCoolingDown = (name) => (cooldownUntil.get(name) || 0) > Date.now();
  const current = () => providers.find((p) => !isCoolingDown(p.provider)) || providers[0];

  async function chat(messages, { timeoutMs = 6000, maxTokens = 120, temperature = 0.4 } = {}) {
    const opts = { timeoutMs, maxTokens, temperature };
    const ready = providers.filter((p) => !isCoolingDown(p.provider));
    if (ready.length === 0) {
      const err = new Error('All LLM providers are cooling down after recent errors');
      err.silent = true;
      throw err;
    }
    let lastErr = null;
    for (let i = 0; i < ready.length; i += 1) {
      const p = ready[i];
      try {
        const text = await requestText(p, messages, opts);
        cooldownUntil.delete(p.provider);
        return text;
      } catch (err) {
        lastErr = err;
        if (err?.name === 'AbortError') err.message = `${p.provider} timed out after ${timeoutMs} ms`;
        const rateLimited = /HTTP 429|quota|rate.?limit/i.test(err.message || '');
        cooldownUntil.set(p.provider, Date.now() + (rateLimited ? RATE_LIMIT_COOLDOWN_MS : ERROR_COOLDOWN_MS));
        const next = ready[i + 1];
        if (next) {
          console.warn(`[llm] ${p.provider} failed (${err.message}); trying ${next.provider}`);
        }
      }
    }
    throw lastErr;
  }

  return {
    enabled: true,
    get provider() {
      return current().provider;
    },
    get model() {
      return current().model;
    },
    providers: providers.map((p) => p.provider),
    chat,
  };
}
