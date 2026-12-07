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

const openSpace = {x: Infinity, y: Infinity};

function stepAgainstWall(position: number, velocity: number, destination: number, limit: number,
  radius: number, squash: number, pending: number, dragging: boolean, frequency: number, damping: number, dt: number) {
  'worklet';
  const side = Math.sign(destination);
  const pressure = dragging ? Math.max(0, Math.abs(destination) - limit) : 0;
  const touching = pressure > 0 && side * position >= limit - .5;
  const spring = springStep(position, velocity, touching ? side * limit : destination, frequency, damping, dt);
  let compression = squash * Math.exp(-dt * 10);
  if (touching) {
    const load = side * Math.min(.27, pressure / radius * .8);
    compression += (load - compression) * (1 - Math.exp(-dt * 35));
  }
  const wall = Math.sign(spring.position);
  if (Math.abs(spring.position) < limit || spring.velocity * wall <= 0) {
    return {position: Math.max(-limit, Math.min(limit, spring.position)), velocity: spring.velocity, compression, pending, destination};
  }

  const speed = Math.abs(spring.velocity);
  const impact = Math.min(.29, speed / (radius * 38));
  compression = wall * Math.max(impact, Math.max(0, wall * compression));
  // A held finger keeps pressure on the wall. A free ball converts the stored
  // compression back into velocity and settles on the inward side of contact.
  const kick = dragging ? (touching || speed < 60 ? 0 : speed * .45)
    : Math.min(radius * 20, Math.max((speed + wall * pending) * .84, wall * squash * radius * 33));
  const rebound = -wall * kick;
  return {position: wall * limit, velocity: rebound, compression, pending: 0,
    destination: dragging ? destination : Math.max(-limit, Math.min(limit, wall * limit + rebound * .16))};
}

export const restingMotion = { ...restingBody, remainingImpulse: origin, body: restingBody,
  roll: {position: 0, velocity: 0}, squash: origin, landing: null as Vector | null, time: 0 };

export function advanceMotion(previous: typeof restingMotion, target: Vector | null,
  held: number, contact: Vector, radius: number, elapsed: number, landing: Vector | null = null, grabbedAt = origin, limits = openSpace) {
  'worklet';
  // A moving hand loads the spring. Releasing removes that load, preserving
  // the center, deformation and velocity even when the user grabs it again.
  const steps = Math.max(1, Math.ceil(elapsed * 120));
  const dt = elapsed / steps;
  let destination = target ?? landing ?? origin;
  const frequency = target ? 46 : landing ? 13 : 6.8;
  const damping = target ? .88 : landing ? .85 : .71;
  let {x, y, vx, vy, body, roll, remainingImpulse, squash} = previous;
  const impulseFraction = -Math.expm1(-dt / .032);
  for (let i = 0; i < steps; i++) {
    // Deliver any velocity the last touch sample added between display frames.
    // Spreading it over a short interval keeps the hand-off continuous.
    const dx = remainingImpulse.x * impulseFraction, dy = remainingImpulse.y * impulseFraction;
    remainingImpulse = {x: remainingImpulse.x - dx, y: remainingImpulse.y - dy};
    const horizontal = stepAgainstWall(x, vx + dx, destination.x, limits.x, radius, squash.x, remainingImpulse.x, !!target, frequency, damping, dt);
    const vertical = stepAgainstWall(y, vy + dy, destination.y, limits.y, radius, squash.y, remainingImpulse.y, !!target, frequency, damping, dt);
    x = horizontal.position; y = vertical.position;
    vx = horizontal.velocity; vy = vertical.velocity;
    remainingImpulse = {x: horizontal.pending, y: vertical.pending};
    squash = {x: horizontal.compression, y: vertical.compression};
    if (landing && !target) destination = {x: horizontal.destination, y: vertical.destination};
    body = advanceBody(body, x, y, held, dt, grabbedAt);
    const torque = (contact.x * vy - contact.y * vx) / radius;
    roll = springStep(roll.position, roll.velocity, Math.max(-.52, Math.min(.52, torque * .12)), 13, .65, dt);
  }
  return {x, y, vx, vy, remainingImpulse, body, roll, squash, landing: landing && destination, time: previous.time + elapsed};
}

// Keep ordinary placement close to the fingers. A flick with enough momentum
// to reach a wall needs an unconstrained target until the collision is solved.
export function throwTarget(position: number, speed: number, limit: number) {
  'worklet';
  const coast = position + speed * .12;
  if (Math.abs(coast) >= limit && Math.sign(coast) === Math.sign(speed)) return coast;
  return position + Math.max(-36, Math.min(36, speed * .05));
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
