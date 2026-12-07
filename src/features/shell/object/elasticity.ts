export const restingBody = { x: 0, y: 0, vx: 0, vy: 0 };

// The dragged point follows the finger directly. The rest of the circle has
// mass and a weaker tether to its resting position while the user holds it.
export function advanceBody(body: typeof restingBody, x: number, y: number, held: number, seconds: number) {
  'worklet';
  const { vx, vy } = body;
  let speedX = vx, speedY = vy, bodyX = body.x, bodyY = body.y;
  const targetFraction = 1 - .30 * held;
  const steps = Math.max(1, Math.ceil(seconds * 120));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    speedX += ((x * targetFraction - bodyX) * 150 - speedX * 12) * dt;
    speedY += ((y * targetFraction - bodyY) * 150 - speedY * 12) * dt;
    bodyX += speedX * dt;
    bodyY += speedY * dt;
  }
  return { x: bodyX, y: bodyY, vx: speedX, vy: speedY };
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
