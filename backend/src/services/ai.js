import { templateCommentary, oversText } from '../engine/cricket.js';
import { moderateLocal } from './chatGuard.js';
import { verifyGrounded } from './facts.js';

/**
 * AI service: commentary, moderation and innings summaries.
 * Everything here is additive: if the LLM is missing, slow or returns
 * something ungrounded, the app keeps working with deterministic output.
 */
export function createAI({ llm }) {
  const enabled = Boolean(llm?.enabled);
  const moderationCache = new Map();
  let commentaryPending = 0;
  let moderationPending = 0;

  function cacheSet(key, value) {
    if (moderationCache.size > 500) {
      const first = moderationCache.keys().next().value;
      moderationCache.delete(first);
    }
    moderationCache.set(key, value);
  }

  async function commentaryFor(ball, lang = 'en') {
    if (!enabled) return null;
    if (commentaryPending >= 12) return null; // never let a backlog build up
    commentaryPending += 1;
    try {
      const langInstruction =
        lang === 'hinglish'
          ? 'Write in lively Indian cricket commentary style in Hinglish (Hindi words written in Roman/English letters mixed with cricket English).'
          : lang === 'hi'
            ? 'Write in natural, lively Hindi (Devanagari script) cricket commentary style.'
            : 'Write in crisp English cricket radio commentary style.';
      const facts = {
        batter: ball.batter,
        nonStriker: ball.nonStriker,
        bowler: ball.bowler,
        runsFromThisBall: ball.runs,
        runsOffBat: ball.batRuns,
        extras: ball.extras ? `${ball.extras.runs} ${ball.extras.type}` : null,
        wicket: ball.wicket ? `${ball.wicket.batter} out (${ball.wicket.type})` : null,
        legalBall: ball.legal,
        delivery: ball.label,
        innings: ball.innings,
        over: ball.over,
        overText: ball.overText,
        scoreAfterBall: `${ball.score.battingTeam} ${ball.score.runs}/${ball.score.wickets} in ${ball.score.overs} overs`,
        chase: ball.score.target ? `target ${ball.score.target}` : null,
      };
      const text = await llm.chat(
        [
          {
            role: 'system',
            content:
              `You are a live cricket radio commentator. ${langInstruction} Write ONE short line (maximum 18 words) describing ONLY this delivery, using only the facts in the JSON. Do not invent any statistic, name, score, or event that is not in the JSON. Use the batter and bowler names given. No hashtags, no emojis, no quotation marks. Reply with the line only.`,
          },
          { role: 'user', content: JSON.stringify(facts) },
        ],
        { timeoutMs: 4500, maxTokens: 70, temperature: 0.7 }
      );
      const cleaned = text.replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s+/g, ' ').trim();
      if (!cleaned || cleaned.length > 220) return null;
      const check = verifyGrounded(cleaned, facts, '');
      if (!check.ok) {
        console.warn('[ai] rejected commentary with unknown numbers:', check.bad.join(', '));
        return null;
      }
      return { text: cleaned, source: 'ai', lang };
    } catch (err) {
      if (!err?.silent) console.warn('[ai] commentary fallback:', err.message);
      return null;
    } finally {
      commentaryPending -= 1;
    }
  }

  async function moderate(text) {
    // 1. Fast, deterministic check (always on).
    const local = moderateLocal(text);
    if (local.blocked) return { blocked: true, reason: local.reason, source: 'rules' };
    if (!enabled) return { blocked: false, source: 'rules' };

    // 2. LLM context check for abuse the blocklist does not know.
    const key = String(text).trim().toLowerCase();
    if (moderationCache.has(key)) return moderationCache.get(key);
    if (moderationPending >= 8) return { blocked: false, source: 'rules' };
    moderationPending += 1;
    try {
      const reply = await llm.chat(
        [
          {
            role: 'system',
            content:
              'You moderate a live cricket fan chat. Decide if the message is abuse, harassment, hate speech, threats, sexual content, or spam/scam (not normal cricket banter or criticism of a team or player). Reply with JSON only: {"blocked": true|false, "reason": "short reason"}.',
          },
          { role: 'user', content: `Message: ${JSON.stringify(String(text).slice(0, 500))}` },
        ],
        { timeoutMs: 3000, maxTokens: 60, temperature: 0 }
      );
      const match = /\{[\s\S]*\}/.exec(reply);
      let result = { blocked: false, source: 'llm' };
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          result = {
            blocked: Boolean(parsed.blocked),
            reason: parsed.reason ? String(parsed.reason).slice(0, 120) : 'Flagged by AI moderation',
            source: 'llm',
          };
        } catch {
          result = { blocked: false, source: 'llm' };
        }
      }
      cacheSet(key, result);
      return result;
    } catch (err) {
      if (!err?.silent) console.warn('[ai] moderation fallback:', err.message);
      return { blocked: false, source: 'rules' };
    } finally {
      moderationPending -= 1;
    }
  }

  async function enhanceSummary({ summary, facts }) {
    if (!enabled) return null;
    try {
      const text = await llm.chat(
        [
          {
            role: 'system',
            content:
              'You write a two-sentence summary of a T20 cricket innings for fans. Use ONLY the numbers and names in the JSON facts. Do not invent anything. Mention the final score and one standout performer. No emojis. Reply with the summary only.',
          },
          { role: 'user', content: JSON.stringify(facts) },
        ],
        { timeoutMs: 8000, maxTokens: 120, temperature: 0.4 }
      );
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (!cleaned || cleaned.length > 400) return null;
      const check = verifyGrounded(cleaned, facts, '');
      if (!check.ok) {
        console.warn('[ai] rejected ungrounded innings summary:', check.bad.join(', '));
        return null;
      }
      return cleaned;
    } catch (err) {
      if (!err?.silent) console.warn('[ai] summary fallback:', err.message);
      return null;
    }
  }

  return {
    enabled,
    get provider() {
      return enabled ? llm.provider : 'none';
    },
    get model() {
      return enabled ? llm.model : null;
    },
    commentaryFor,
    moderate,
    enhanceSummary,
    templateCommentary,
  };
}

export { oversText };
