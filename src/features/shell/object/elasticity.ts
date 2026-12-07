export const restingBody = { x: 0, y: 0, vx: 0, vy: 0 };

// The dragged point follows the finger directly. The rest of the circle has
// mass and a weaker tether to its resting position while the user holds it.
export function advanceBody(body: typeof restingBody, x: number, y: number, held: number, seconds: number) {
  'worklet';
  const { vx, vy } = body;
  let speedX = vx, speedY = vy, bodyX = body.x, bodyY = body.y;
  const targetFraction = 1 - .28 * held;
  const steps = Math.max(1, Math.ceil(seconds * 120));
  const dt = seconds / steps;
  for (let i = 0; i < steps; i++) {
    speedX += ((x * targetFraction - bodyX) * 185 - speedX * 17) * dt;
    speedY += ((y * targetFraction - bodyY) * 185 - speedY * 17) * dt;
    bodyX += speedX * dt;
    bodyY += speedY * dt;
  }
  return { x: bodyX, y: bodyY, vx: speedX, vy: speedY };
}

export function elasticPull(x: number, y: number, body: typeof restingBody, radius: number) {
  'worklet';
  const dx = (x - body.x) / radius, dy = (y - body.y) / radius;
  const distance = Math.hypot(dx, dy);
  const gain = .63 / (.82 + distance);
  return { x: dx * gain, y: dy * gain };
}

// Invert the shader's area-preserving stretch so the trailing edge is grabbable.
export function hitsBody(dx: number, dy: number, pull: { x: number; y: number }) {
  'worklet';
  const strain = Math.hypot(pull.x, pull.y);
  if (strain < .00001) return Math.hypot(dx, dy) <= 1.16;
  const ax = pull.x / strain, ay = pull.y / strain;
  const along = (dx * ax + dy * ay + strain) / (1 + strain);
  const across = (dy * ax - dx * ay) * (1 + strain);
  return Math.hypot(along, across) <= 1.16;
}
