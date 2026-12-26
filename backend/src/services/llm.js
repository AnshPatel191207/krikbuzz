/**
 * LLM client powered by FreeAI (https://www.freeai.com/api/v1).
 * OpenAI-compatible POST /chat/completions using Bearer auth.
 *
 * When FREEAI_API_KEY is not set (or the upstream is temporarily unavailable),
 * callers transparently fall back to deterministic, data-grounded commentary,
 * moderation, and Q&A.
 */

const DEFAULT_BASE_URL = 'https://www.freeai.com/api/v1';
const DEFAULT_MODEL = 'auto/chat:free';

const RATE_LIMIT_COOLDOWN_MS = 2 * 60 * 1000;
const ERROR_COOLDOWN_MS = 20 * 1000;

export function resolveProvider(cfg = {}) {
  const freeai = cfg.freeai || {};
  const apiKey = String(freeai.apiKey || '').trim();
  if (!apiKey) return null;
  return {
    provider: 'freeai',
    apiKey,
    model: String(freeai.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    baseUrl: String(freeai.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
  };
}

export function resolveProviders(cfg = {}) {
  const p = resolveProvider(cfg);
  return p ? [p] : [];
}

async function requestText(provider, messages, { timeoutMs, maxTokens, temperature }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const call = (tokenBudget) =>
      fetch(`${provider.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          messages,
          temperature,
          max_tokens: tokenBudget,
          stream: false,
          // FreeAI auto-routes can select reasoning models (e.g. nemotron) that
          // otherwise spend the entire token budget on hidden reasoning tokens.
          reasoning: { enabled: false },
        }),
      });

    const read = async (res) => {
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        throw new Error(`FreeAI HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
      }
      const data = await res.json();
      if (data?.error) {
        throw new Error(`FreeAI: ${data.error.message || 'request failed'}`);
      }
      return (data?.choices?.[0]?.message?.content || '').trim();
    };

    let text = await read(await call(maxTokens));
    if (!text) {
      // Fallback if an upstream route ignores reasoning: { enabled: false }.
      text = await read(await call(Math.max(maxTokens * 8, 600)));
    }
    if (!text) throw new Error('FreeAI returned no text');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function createLLM(cfg = {}) {
  const provider = resolveProvider(cfg);
  if (!provider) {
    return {
      enabled: false,
      provider: 'none',
      model: null,
      providers: [],
      async chat() {
        const err = new Error('FREEAI_API_KEY is not configured');
        err.silent = true;
        throw err;
      },
    };
  }

  let cooldownUntil = 0;

  async function chat(messages, { timeoutMs = 6000, maxTokens = 140, temperature = 0.4 } = {}) {
    if (cooldownUntil > Date.now()) {
      const err = new Error('FreeAI is cooling down after a recent error');
      err.silent = true;
      throw err;
    }
    try {
      const text = await requestText(provider, messages, { timeoutMs, maxTokens, temperature });
      cooldownUntil = 0;
      return text;
    } catch (err) {
      const message =
        err?.name === 'AbortError'
          ? `freeai timed out after ${timeoutMs} ms`
          : err?.message || String(err);
      const wrapped = err?.name === 'AbortError' ? new Error(message) : err;
      const rateLimited = /HTTP 429|quota|rate.?limit/i.test(message);
      cooldownUntil = Date.now() + (rateLimited ? RATE_LIMIT_COOLDOWN_MS : ERROR_COOLDOWN_MS);
      throw wrapped;
    }
  }

  return {
    enabled: true,
    provider: provider.provider,
    model: provider.model,
    providers: [provider.provider],
    chat,
  };
}
