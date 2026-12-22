export function chipClass(label) {
  const l = String(label ?? '');
  if (l === 'W' || l.endsWith('+W')) return 'chip--wicket';
  if (l === '4') return 'chip--four';
  if (l === '6') return 'chip--six';
  if (/wd|nb|b$|lb$/.test(l)) return 'chip--extra';
  if (l === '0') return 'chip--dot';
  return 'chip--run';
}

export function labelAria(label, wicket) {
  const l = String(label ?? '');
  if (wicket) return 'Wicket';
  if (l === '4') return 'Four runs';
  if (l === '6') return 'Six runs';
  if (l === 'wd') return 'Wide';
  if (/nb$/.test(l)) return 'No ball';
  if (/lb$/.test(l)) return `${l.replace('lb', '')} leg bye${l === '1lb' ? '' : 's'}`;
  if (/b$/.test(l)) return `${l.replace('b', '')} bye${l === '1b' ? '' : 's'}`;
  if (l === '0') return 'Dot ball';
  return `${l} run${l === '1' ? '' : 's'}`;
}

export function formatTime(value) {
  try {
    return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

const NAME_TONES = ['tone-a', 'tone-b', 'tone-c', 'tone-d', 'tone-e', 'tone-f'];
export function nameTone(id) {
  const s = String(id || '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 9973;
  return NAME_TONES[h % NAME_TONES.length];
}

export function oversFromBalls(legalBalls) {
  const lb = Math.max(0, Number(legalBalls) || 0);
  return `${Math.floor(lb / 6)}.${lb % 6}`;
}
