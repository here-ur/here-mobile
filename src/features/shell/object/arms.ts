export type ArmMode = 'hidden' | 'idle' | 'thinking';
export type ArmTips = readonly [number, number, number, number];

// Lengths are in body radii, so the silhouette scales with a pinch.
export const armShoulder = {x: .69, y: .30};
export const shoulderWidth = .39;
export const wristWidth = .275;
export const palmWidth = .33;
export const elbowBow = .63;
export const extendedArmMargin = 1.16;

export function armMode(home: boolean, chatSending: boolean, voicePhase: string): ArmMode {
  if (chatSending || voicePhase === 'thinking') return 'thinking';
  return home && ['idle', 'ended', 'error'].includes(voicePhase) ? 'idle' : 'hidden';
}

export function idlePlay(quietSeconds: number) {
  'worklet';
  // A short gesture, followed by a much longer rest with a plain silhouette.
  const beat = quietSeconds % 16;
  return beat >= 6 && beat < 9.6;
}

function ease(value: number) {
  'worklet';
  const t = Math.min(1, Math.max(0, value));
  return t*t*(3 - 2*t);
}

export function armTips(reveal: number, time: number, thought: number): ArmTips {
  'worklet';
  // A reach, a pause, then the other hand follows. Start at the beginning of
  // the gesture each time the arms appear, regardless of time spent on home.
  const reach = ease((time - .42) / .62) - ease((time - 1.50) / .68);
  const answer = ease((time - 1.36) / .65) - ease((time - 2.60) / .64);
  const sway = Math.sin(time * 2.4);
  const leftX = 1.04 + (1-thought)*(.49*reach - .21*answer) + .06*sway;
  const leftY = 1.62 - (1-thought)*.57*reach - .07*sway;
  const ponder = thought * ease((time - .36) / .85);
  const rightX = 1.12 - .39*ponder + (1-thought)*.37*answer;
  const rightY = 1.54 - .88*ponder - (1-thought)*.55*answer + .055*Math.sin(time*1.8);
  // The hands emerge low and widen on the way out. Stagger the wrists so they
  // do not move as a mirrored pair, even while retracting after a touch.
  const left = ease(reveal);
  const right = ease((reveal - .14) / .86);
  return [
    .57 + left*(leftX-.57) + .22*Math.sin(Math.PI*left), .40 + left*(leftY-.40),
    .57 + right*(rightX-.57) + .26*Math.sin(Math.PI*right), .40 + right*(rightY-.40),
  ];
}

// Use the same quadratic centerline as the shader, including the turn at the wrist.
export function hitsArm(x: number, y: number, tipX: number, tipY: number) {
  'worklet';
  const dx = tipX - armShoulder.x, dy = tipY - armShoulder.y;
  let ax = armShoulder.x, ay = armShoulder.y;
  for (let i = 1; i <= 5; i++) {
    const t = i / 5, bend = 2 * t * (1 - t);
    const bx = armShoulder.x + dx*t + dy*elbowBow*bend;
    const by = armShoulder.y + dy*t - dx*elbowBow*bend;
    const sx = bx-ax, sy = by-ay;
    const u = Math.max(0, Math.min(1, ((x-ax)*sx + (y-ay)*sy) / Math.max(.00001, sx*sx+sy*sy)));
    const along = (i - 1 + u) / 5;
    const width = wristWidth + (shoulderWidth-wristWidth)*(1-along)**2 + (palmWidth-wristWidth)*along**4;
    if (Math.hypot(x-ax-u*sx, y-ay-u*sy) <= width + .14) return true;
    ax = bx; ay = by;
  }
  return false;
}
