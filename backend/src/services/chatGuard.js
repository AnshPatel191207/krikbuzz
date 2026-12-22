/**
 * Fast local moderation. Runs before any LLM check and works with no API key.
 * It is deliberately about abuse (slurs, insults, threats, scams), not normal
 * cricket banter like "we are going to smash them".
 */

const LEET = { '@': 'a', '4': 'a', '0': 'o', '1': 'i', '3': 'e', '$': 's', '5': 's', '7': 't', '8': 'b' };

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[a-z0-9@$]/g, (c) => LEET[c] || c)
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Collapse long runs of the same letter (fuuuck -> fuck) only when 3+.
function collapse(s) {
  return s.replace(/([a-z])\1{2,}/g, '$1$1');
}

const WORDS = [
  'fuck', 'fucker', 'fucking', 'motherfucker', 'motherfucking', 'shit', 'bullshit', 'bitch', 'bitches', 'bastard',
  'asshole', 'arsehole', 'dickhead', 'dick', 'cock', 'cunt', 'whore', 'slut', 'twat', 'wanker', 'prick', 'pussy',
  'retard', 'retarded', 'moron', 'idiot', 'idiots', 'imbecile', 'dumbass', 'dumba', 'stupid', 'stupidity', 'loser',
  'ugly', 'scumbag', 'jackass', 'dipshit', 'douchebag', 'twit', 'numbskull', 'nonsensehead',
  'rape', 'rapist', 'paedo', 'pedo', 'pedophile', 'kys',
  'nigger', 'nigga', 'faggot', 'fag', 'chink', 'kike', 'spic', 'coon', 'tranny',
  'chutiya', 'chutia', 'chutye', 'madarchod', 'madarchhod', 'bhosdi', 'bhosdike', 'bhosdika', 'gaandu', 'gandu',
  'harami', 'haramkhor', 'kamina', 'kamine', 'randi', 'rand', 'lawde', 'laude', 'lodu', 'jhatu', 'terimaa',
  'suck', 'sucks', 'stfu', 'gtfo', 'spam', 'scammer', 'scam',
];

const PHRASES = [
  'kill yourself', 'go die', 'die in a hole', 'tera baap', 'teri maa', 'teri maa', 'you are trash', 'youre trash',
  'shut up', 'nobody likes you', 'no one likes you', 'you suck', 'ur ugly', 'you are ugly', 'buy followers',
  'free followers', 'click here to win', 'dm me on telegram', 'whatsapp me for', 'send me money',
];

const WORD_SET = new Set(WORDS);

export function moderateLocal(text) {
  const raw = String(text || '').trim();
  if (!raw) return { blocked: false };
  const norm = normalize(raw);
  const col = collapse(norm);
  if (!col) return { blocked: false };
  for (const phrase of PHRASES) {
    if (col.includes(phrase)) return { blocked: true, reason: `Abuse or spam (${phrase})` };
  }
  for (const token of col.split(' ')) {
    if (WORD_SET.has(token)) return { blocked: true, reason: `Abuse or spam (${token})` };
  }
  // Spaced-out letters: "f u c k" -> "fuck".
  let run = '';
  for (const token of [...col.split(' '), '']) {
    if (token.length === 1) {
      run += token;
      continue;
    }
    if (run.length >= 3 && WORD_SET.has(run)) return { blocked: true, reason: `Abuse or spam (${run})` };
    run = '';
  }
  // Collapsed forms like "stfuuu" or "idiiiot" are caught by the single-letter
  // collapse only partly, so also check a fully de-duplicated form.
  const squeezed = col.replace(/([a-z])\1+/g, '$1');
  for (const token of squeezed.split(' ')) {
    if (WORD_SET.has(token)) return { blocked: true, reason: `Abuse or spam (${token})` };
  }
  // Repeated shouting or link spam.
  const letters = raw.replace(/[^A-Za-z]/g, '');
  if (letters.length > 24 && letters === letters.toUpperCase()) {
    return { blocked: true, reason: 'All-caps shouting' };
  }
  if ((raw.match(/https?:\/\//gi) || []).length > 0) {
    return { blocked: true, reason: 'Links are not allowed in chat' };
  }
  return { blocked: false };
}

export const BLOCKLIST_SIZE = WORDS.length + PHRASES.length;
