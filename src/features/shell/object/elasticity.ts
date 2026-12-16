import { hitsArm, type ArmTips } from './arms.ts';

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

// Match the inverse stretch in objectShader before applying the touch margin.
export function hitsBody(dx: number, dy: number, pull: Vector, contact: Vector, tips?: ArmTips) {
  'worklet';
  const strain = Math.hypot(pull.x, pull.y);
  if (strain >= .00001) {
    const ax = pull.x / strain, ay = pull.y / strain;
    const along = dx * ax + dy * ay + strain;
    const across = dy * ax - dx * ay;
    const side = across - (contact.y * ax - contact.x * ay) * .8;
    const extension = strain * (.45 + .55 * Math.exp(-side * side * contactFalloff));
    const halfReach = .5 * extension;
    const unstretched = (along - halfReach) / (1 + halfReach);
    dx = ax * unstretched - ay * across;
    dy = ay * unstretched + ax * across;
  }
  if (Math.hypot(dx, dy) <= 1.16) return true;
  if (!tips) return false;
  const side = dx < 0 ? 0 : 2;
  return hitsArm(Math.abs(dx), dy, tips[side], tips[side+1]);
}

const openSpace = {x: Infinity, y: Infinity};

// On release, velocity decays by the same proportion per second on every display.
const coastRate = 2.8;
const handoffRate = 18;
function coastStep(position: number, velocity: number, destination: number, dt: number) {
  'worklet';
  // The fast term absorbs any gap between finger and body at lift-off. After a
  // rebound the landing equals position + velocity / coastRate, so only the
  // slow exponential remains and the ball glides without overshooting.
  const gap = position - destination;
  const fast = -(velocity + coastRate * gap) / (handoffRate - coastRate);
  const handoff = fast * Math.exp(-handoffRate * dt);
  const coast = (gap - fast) * Math.exp(-coastRate * dt);
  return {position: destination + handoff + coast, velocity: -handoffRate * handoff - coastRate * coast};
}

function stepAgainstWall(position: number, velocity: number, destination: number, limit: number,
  radius: number, squash: number, pending: number, dragging: boolean, coasting: boolean, dt: number) {
  'worklet';
  const side = Math.sign(destination);
  const pressure = dragging ? Math.max(0, Math.abs(destination) - limit) : 0;
  const touching = pressure > 0 && side * position >= limit - .5;
  const spring = coasting
    ? coastStep(position, velocity, destination, dt)
    : springStep(position, velocity, touching ? side * limit : destination, dragging ? 46 : 6.8, dragging ? .88 : .71, dt);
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
    destination: coasting ? wall * limit + rebound / coastRate : destination};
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
  const coasting = !target && landing !== null;
  let {x, y, vx, vy, body, roll, remainingImpulse, squash} = previous;
  const impulseFraction = -Math.expm1(-dt / .032);
  for (let i = 0; i < steps; i++) {
    // Deliver any velocity the last touch sample added between display frames.
    // Spreading it over a short interval keeps the hand-off continuous.
    const dx = remainingImpulse.x * impulseFraction, dy = remainingImpulse.y * impulseFraction;
    remainingImpulse = {x: remainingImpulse.x - dx, y: remainingImpulse.y - dy};
    const horizontal = stepAgainstWall(x, vx + dx, destination.x, limits.x, radius, squash.x, remainingImpulse.x, !!target, coasting, dt);
    const vertical = stepAgainstWall(y, vy + dy, destination.y, limits.y, radius, squash.y, remainingImpulse.y, !!target, coasting, dt);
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

export function projectLanding(position: Vector, velocity: Vector, freshness: number) {
  'worklet';
  const speed = Math.hypot(velocity.x, velocity.y) * freshness;
  // A deliberate placement travels very little. A flick carries its heading
  // through open space and may reach another wall before it comes to rest.
  const carry = freshness / coastRate * (speed * speed / (speed * speed + 140 * 140));
  return {x: position.x + velocity.x * carry, y: position.y + velocity.y * carry};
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
