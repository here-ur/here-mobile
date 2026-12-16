// Live can split even a single sound label across several timed deltas.
// Match known annotations only. A spoken word like "침묵" is valid speech.
const sounds = [
  'lip smack', 'lip smacks', 'lips smacking', 'lip smacking', 'mouth noise', 'click', 'clicking',
  'breath', 'breathing', 'inhale', 'exhale', 'sigh', 'sighs', 'cough', 'coughing', 'coughs',
  'throat clearing', 'clears throat', 'sniff', 'sniffing', 'sneeze', 'silence', 'pause',
  'background noise', 'background speech', 'noise', 'static', 'wind', 'rustling', 'typing',
  'keyboard', 'keyboard typing', 'inaudible', 'unintelligible', 'music', 'no speech',
  '입술 소리', '입맛 다시는 소리', '숨소리', '기침', '한숨', '침묵', '정적', '무음', '잡음', '소음', '배경 소음',
];
const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
const labels = new Set(sounds);
const tag = /[[（(【〈<]([^\]）)】〉>[(（【〈<\n]{0,64})([\]）)】〉>]|$)/gu;

export function speechText(raw: string) {
  const cleaned = raw.replace(tag, (whole, body: string, end: string) => {
    const label = normalize(body);
    if (labels.has(label)) return '';
    if (!end) {
      if (sounds.some(sound => sound.startsWith(label))) return '';
      // The provider may omit the closing bracket before the next words.
      const prefix = body.match(/^([^가-힣]+)(?=[가-힣])/u);
      if (prefix && labels.has(normalize(prefix[1]))) return body.slice(prefix[0].length);
    }
    return whole;
  });
  return /[\p{L}\p{N}]/u.test(cleaned) ? cleaned : '';
}

// Estimate steady background from the lower quartile of the last two seconds.
// Only the meter uses this value. Never cut the media track or reject quiet words.
export class InputMeter {
  private levels: number[] = [];
  sample(level: number) {
    this.levels.push(level);
    if (this.levels.length > 20) this.levels.shift();
    if (this.levels.length < 5) return level;
    const sorted = [...this.levels].sort((a, b) => a - b);
    const floor = sorted[Math.floor(sorted.length / 4)];
    return Math.max(0, level - floor * 1.25);
  }
}
