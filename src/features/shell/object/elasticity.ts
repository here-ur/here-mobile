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

const origin = {x: 0, y: 0};

export function advanceBody(body: typeof restingBody, x: number, y: number, held: number, seconds: number, grabbedAt = origin) {
  'worklet';
  const lag = .21 * held;
  const horizontal = springStep(body.x, body.vx, x - (x - grabbedAt.x) * lag, 13, .68, seconds);
  const vertical = springStep(body.y, body.vy, y - (y - grabbedAt.y) * lag, 13, .68, seconds);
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

// The spring can coast past its target. Compress the last part of the visible
// range continuously so the silhouette never sits on a hard clamp mid-flight.
export function rubberBand(position: number, limit: number) {
  'worklet';
  if (limit <= 0) return 0;
  const margin = Math.min(28, limit * .25);
  const excess = Math.abs(position) - (limit - margin);
  if (excess <= 0) return position;
  return Math.sign(position) * (limit - margin * margin / (margin + excess));
}

export const restingMotion = { ...restingBody, remainingImpulse: {x: 0, y: 0}, body: restingBody, roll: {position: 0, velocity: 0}, time: 0 };

export function advanceMotion(previous: typeof restingMotion, target: Vector | null,
  held: number, contact: Vector, radius: number, elapsed: number, landing: Vector | null = null, grabbedAt = origin) {
  'worklet';
  // A moving hand loads the spring. Releasing removes that load, preserving
  // the center, deformation and velocity even when the user grabs it again.
  const steps = Math.max(1, Math.ceil(elapsed * 120));
  const dt = elapsed / steps;
  const destination = target ?? landing ?? origin;
  const frequency = target ? 46 : landing ? 13 : 6.8;
  const damping = target ? .88 : landing ? .85 : .71;
  let {x, y, vx, vy, body, roll, remainingImpulse} = previous;
  const impulseFraction = -Math.expm1(-dt / .032);
  for (let i = 0; i < steps; i++) {
    // Deliver any velocity the last touch sample added between display frames.
    // Spreading it over a short interval keeps the hand-off continuous.
    const dx = remainingImpulse.x * impulseFraction, dy = remainingImpulse.y * impulseFraction;
    remainingImpulse = {x: remainingImpulse.x - dx, y: remainingImpulse.y - dy};
    const horizontal = springStep(x, vx + dx, destination.x, frequency, damping, dt);
    const vertical = springStep(y, vy + dy, destination.y, frequency, damping, dt);
    x = horizontal.position; y = vertical.position;
    vx = horizontal.velocity; vy = vertical.velocity;
    body = advanceBody(body, x, y, held, dt, grabbedAt);
    const torque = (contact.x * vy - contact.y * vx) / radius;
    roll = springStep(roll.position, roll.velocity, Math.max(-.52, Math.min(.52, torque * .12)), 13, .65, dt);
  }
  return {x, y, vx, vy, remainingImpulse, body, roll, time: previous.time + elapsed};
}

export function releaseImpulse(finger: Vector, motion: typeof restingMotion, ageMs: number) {
  'worklet';
  const weight = .8 * Math.exp(-Math.max(0, ageMs) / 45);
  return {
    x: weight * Math.max(-900, Math.min(900, finger.x - motion.vx)),
    y: weight * Math.max(-900, Math.min(900, finger.y - motion.vy)),
  };
}

// Start the quiet period only after the release momentum has settled.
export const placementIdleMs = 3000;
export function isRestingAt(motion: typeof restingMotion, landing: Vector) {
  'worklet';
  return Math.hypot(motion.vx, motion.vy) < 5 && Math.hypot(motion.x - landing.x, motion.y - landing.y) < 1;
}
