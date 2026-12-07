export const restingBody = { x: 0, y: 0, vx: 0, vy: 0 };

// Exact solution of a damped spring for a stationary target during one frame.
// A target or stiffness change preserves both position and incoming velocity.
export function springStep(position: number, velocity: number, target: number,
  frequency: number, damping: number, seconds: number) {
  'worklet';
  const delta = position - target;
  const decay = damping * frequency;
  const rate = frequency * Math.sqrt(1 - damping * damping);
  const cosine = Math.cos(rate * seconds);
  const sine = Math.sin(rate * seconds) / rate;
  const envelope = Math.exp(-decay * seconds);
  return {
    position: target + envelope * (delta * cosine + (velocity + decay * delta) * sine),
    velocity: envelope * (velocity * cosine - (decay * velocity + frequency * frequency * delta) * sine),
  };
}

export function advanceBody(body: typeof restingBody, x: number, y: number, held: number, seconds: number) {
  'worklet';
  const fraction = 1 - .21 * held;
  const horizontal = springStep(body.x, body.vx, x * fraction, 13, .68, seconds);
  const vertical = springStep(body.y, body.vy, y * fraction, 13, .68, seconds);
  return { x: horizontal.position, y: vertical.position, vx: horizontal.velocity, vy: vertical.velocity };
}

export function elasticPull(x: number, y: number, body: typeof restingBody, radius: number) {
  'worklet';
  const dx = (x - body.x) / radius, dy = (y - body.y) / radius;
  const distance = Math.hypot(dx, dy);
  const gain = 1.22 / (.85 + distance);
  return { x: dx * gain, y: dy * gain };
}

// A broad contact patch distributes the pull over the neighboring surface.
export const contactFalloff = .6;

type Vector = { x: number; y: number };

// Inverse of a localized shear: slices near the contact move farther than
// adjacent slices, and the leading surface moves farther than the back.
export function hitsBody(dx: number, dy: number, pull: Vector, contact: Vector) {
  'worklet';
  const strain = Math.hypot(pull.x, pull.y);
  if (strain < .00001) return Math.hypot(dx, dy) <= 1.16;
  const ax = pull.x / strain, ay = pull.y / strain;
  const along = dx * ax + dy * ay + strain;
  const across = dy * ax - dx * ay;
  const side = across - (contact.y * ax - contact.x * ay) * .8;
  const extension = strain * Math.exp(-side * side * contactFalloff);
  const halfChord = Math.sqrt(Math.max(0, 1.16 ** 2 - across ** 2));
  return Math.abs(across) <= 1.16 && along >= -halfChord && along <= halfChord + extension * (.58 + .42 * halfChord);
}
