import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import CanvasKitInit from 'canvaskit-wasm';
import { fitPose, grip, moveGrip } from '../src/features/shell/object/interaction.ts';
import { armMode, armTips, idlePlay } from '../src/features/shell/object/arms.ts';
import { hitsBody } from '../src/features/shell/object/elasticity.ts';
import { objectShader } from '../src/features/shell/object/shader.ts';

const bounds = { width: 393, height: 530, radius: 106 };
const origin = { x: 0, y: 0, scale: 1 };
const point = (identifier: number, pageX: number, pageY = 300) => ({ identifier, pageX, pageY });

test('home object remains reachable during extreme drag and pinch on small screens', () => {
  for (const width of [280, 320, 393, 768]) {
    for (const height of [160, 300, 530]) {
      const radius = Math.min(width * .162, height * .28);
      for (const scale of [.01, 1, 100]) {
        const pose = fitPose({ x: 10000, y: -10000, scale }, { width, height, radius });
        assert.ok(Math.abs(pose.x) + radius * pose.scale <= width / 2 + .01);
        assert.ok(Math.abs(pose.y) + radius * pose.scale <= height / 2 + .01);
        assert.ok(pose.scale >= .7 && pose.scale <= 2.8);
      }
    }
  }
});

test('adding and removing a pinch finger rebases without changing the current pose', () => {
  const start = grip([point(1, 100)], origin);
  const dragged = moveGrip(start, [point(1, 140, 320)], origin, bounds);
  assert.deepEqual(dragged.pose, { x: 40, y: 20, scale: 1 });
  const pinch = moveGrip(dragged.grip, [point(1, 140, 320), point(2, 220, 320)], dragged.pose, bounds);
  assert.deepEqual(pinch.pose, dragged.pose);
  const zoom = moveGrip(pinch.grip, [point(1, 120, 320), point(2, 240, 320)], pinch.pose, bounds);
  assert.equal(zoom.pose.scale, 1.5);
  const single = moveGrip(zoom.grip, [point(2, 240, 320)], zoom.pose, bounds);
  assert.deepEqual(single.pose, zoom.pose);
  const continued = moveGrip(single.grip, [point(2, 230, 320)], single.pose, bounds);
  assert.equal(continued.pose.x, single.pose.x - 10);
});

test('extra fingers and reordered native touch arrays do not steal the active pair', () => {
  const start = grip([point(5, 100), point(8, 200)], origin);
  const next = moveGrip(start, [point(99, 1000), point(8, 210), point(5, 110)], origin, bounds);
  assert.deepEqual(next.pose, { x: 10, y: 0, scale: 1 });
  assert.deepEqual(next.grip.ids, [5, 8]);
});

test('grabbing a returning object starts from its current position', () => {
  const moving = { x: 35, y: -45, scale: 1.2 };
  const start = grip([point(3, 120)], moving);
  assert.deepEqual(moveGrip(start, [point(3, 120)], moving, bounds).pose, moving);
});

test('home material compiles with the Skia runtime shader compiler', async () => {
  const require = createRequire(import.meta.url), directory = dirname(require.resolve('canvaskit-wasm'));
  const skia = await CanvasKitInit({ locateFile: file => join(directory, file) });
  let error = '';
  const effect = skia.RuntimeEffect.Make(objectShader, message => { error = message; });
  assert.ok(effect, error);
  effect.delete();
});

// The stretched tail lies outside the resting circle; its narrow side does not.
test('a diagonal stretch can be grabbed along its tail', async () => {
  const pull = { x: .3, y: .3 };
  assert.ok(hitsBody(-1.05, -1.05, pull, { x: 0, y: 0 }));
  assert.ok(!hitsBody(.95, -.95, pull, { x: 0, y: 0 }));
});

test('spring keeps incoming velocity on reversal and agrees across frame rates', async () => {
  const { springStep } = await import('../src/features/shell/object/elasticity.ts');
  const start = springStep(0, 0, 90, 51, .87, .024);
  const reversal = springStep(start.position, start.velocity, -50, 51, .87, .001);
  assert.ok(reversal.position > start.position);
  const whole = springStep(reversal.position, reversal.velocity, 0, 8.4, .39, .05);
  let split = reversal;
  for (let i = 0; i < 6; i++) split = springStep(split.position, split.velocity, 0, 8.4, .39, .05 / 6);
  assert.ok(Math.abs(whole.position - split.position) < 1e-8);
  assert.ok(Math.abs(whole.velocity - split.velocity) < 1e-8);
});

test('flick carries the last touch velocity into flight; a paused drag returns from rest', async () => {
  const { advanceMotion, releaseImpulse, restingMotion } = await import('../src/features/shell/object/elasticity.ts');
  const center = { x: 0, y: 0 };
  const held = {...restingMotion, x: 80, body: {...restingMotion.body, x: 66}};
  const velocity = {x: 1100, y: 0};
  const release = (age: number) => ({...held, remainingImpulse: releaseImpulse(velocity, held, age)});
  let fast = release(0);
  let slow = release(500);
  for (let i = 0; i < 4; i++) {
    fast = advanceMotion(fast, null, 0, center, 65, 1 / 120);
    slow = advanceMotion(slow, null, 0, center, 65, 1 / 120);
  }
  assert.ok(fast.x > held.x && slow.x < held.x);
  const caught = {...fast, remainingImpulse: center};
  const next = advanceMotion(caught, {x: fast.x, y: fast.y}, 1, center, 65, .001);
  assert.ok(next.x > fast.x && next.x - fast.x < 1);
  for (let i = 0; i < 360; i++) fast = advanceMotion(fast, null, 0, center, 65, 1 / 120);
  assert.ok(Math.abs(fast.x) < .01 && Math.abs(fast.vx) < .01);
});

test('an impact reverses only the normal speed and redirects the landing inside the stage', async () => {
  const {advanceMotion, restingMotion} = await import('../src/features/shell/object/elasticity.ts');
  const limits = {x: 130, y: 180};
  for (const sign of [-1, 1]) {
    const start = {...restingMotion, x: sign * 129, vx: sign * 850, vy: 100};
    const hit = advanceMotion(start, null, 0, origin, 65, 1/120, {x: sign * 160, y: 50}, origin, limits);
    assert.equal(hit.x, sign * limits.x);
    assert.ok(hit.vx * sign < -450 && hit.vy > 0);
    assert.ok(hit.squash.x * sign > .1 && hit.squash.y === 0);
    assert.ok(hit.landing && hit.landing.x * sign < limits.x - 40);
  }
});

test('a faster throw from the same spot reaches the wall and rebounds farther', async () => {
  const {advanceMotion, restingMotion, projectLanding} = await import('../src/features/shell/object/elasticity.ts');
  const limits = {x: 132, y: 170};
  function settle(speed: number) {
    let m = {...restingMotion, x: 78, vx: speed};
    let landing = projectLanding(m, {x: speed, y: 0}, 1);
    let hit = false;
    for (let i = 0; i < 240; i++) {
      m = advanceMotion(m, null, 0, origin, 65, 1/120, landing, origin, limits);
      landing = m.landing!;
      hit ||= m.squash.x > .01;
    }
    return {hit, x: m.x};
  }
  assert.equal(settle(100).hit, false);
  const soft = settle(520), fast = settle(1200);
  assert.ok(soft.hit && fast.hit && soft.x - fast.x > 25);
});

test('pressing into a corner stores compression on both walls and rebounds once on release', async () => {
  const {advanceMotion, isRestingAt, restingMotion} = await import('../src/features/shell/object/elasticity.ts');
  const limits = {x: 120, y: 170}, finger = {x: 140, y: -190};
  let m = restingMotion;
  for (let i=0; i<120; i++) m = advanceMotion(m, finger, 1, origin, 65, 1/60, null, origin, limits);
  assert.ok(m.squash.x > .15 && m.squash.y < -.15);
  m = advanceMotion(m, null, 0, origin, 65, 1/60, finger, origin, limits);
  assert.ok(m.vx < 0 && m.vy > 0);
  for (let i=0; i<120; i++) {
    m = advanceMotion(m, null, 0, origin, 65, 1/60, m.landing, origin, limits);
    assert.ok(Math.abs(m.x) <= limits.x && Math.abs(m.y) <= limits.y);
  }
  assert.ok(m.landing && isRestingAt(m, m.landing));
  assert.ok(m.x < 100 && m.y > -150);
});

test('a ball at an off-center placement stays there until its landing target is cleared', async () => {
  const { advanceMotion, isRestingAt, restingMotion } = await import('../src/features/shell/object/elasticity.ts');
  const rest = {x: 88, y: -94}, contact = {x: .5, y: -.4};
  let m = {...restingMotion, ...rest, vx: 160, vy: -100};
  for (let frame = 0; frame < 120; frame++) m = advanceMotion(m, null, 0, contact, 65, 1 / 60, rest);
  assert.ok(isRestingAt(m, rest));
  for (let frame = 0; frame < 240; frame++) m = advanceMotion(m, rest, 1, contact, 65, 1 / 60, null, rest);
  assert.ok(isRestingAt(m, rest));
  assert.ok(Math.hypot(m.body.x - m.x, m.body.y - m.y) < .01);
  for (let frame = 0; frame < 150; frame++) m = advanceMotion(m, null, 0, contact, 65, 1 / 60);
  assert.ok(isRestingAt(m, {x: 0, y: 0}));
});

test('a flick keeps coasting as speed falls, a gentle placement has little runout', async () => {
  const {advanceMotion, restingMotion, projectLanding} = await import('../src/features/shell/object/elasticity.ts');
  const velocity = {x: 380, y: 190};
  const destination = projectLanding(origin, velocity, 1);
  const gentle = projectLanding(origin, {x: 25, y: 0}, 1);
  assert.ok(gentle.x < 1);
  assert.deepEqual(projectLanding(origin, velocity, 0), {x: 0, y: 0});

  function sample(hz: number) {
    let m = {...restingMotion, vx: velocity.x, vy: velocity.y};
    for (let i = 0; i < hz; i++) {
      const next = advanceMotion(m, null, 0, origin, 65, 1/hz, destination);
      assert.ok(next.x > m.x && next.vx > 0 && next.vx < m.vx);
      m = next;
    }
    assert.ok(m.vx > 10 && m.x < destination.x);
    return m;
  }
  const low = sample(30), high = sample(120);
  assert.ok(Math.abs(low.x - high.x) < 1e-6 && Math.abs(low.vx - high.vx) < 1e-6);
});

test('arms play only during a quiet home interval or while a reply is pending', () => {
  assert.equal(armMode(true, false, 'idle'), 'idle');
  assert.equal(armMode(false, false, 'idle'), 'hidden');
  for (const phase of ['preparing', 'listening', 'speaking', 'ending']) {
    assert.equal(armMode(true, false, phase), 'hidden');
  }
  assert.equal(armMode(false, false, 'thinking'), 'thinking');
  assert.equal(armMode(false, true, 'idle'), 'thinking');
  assert.deepEqual([0, 6.5, 12, 22.5].map(idlePlay), [false, true, false, true]);
});

test('a visible hand accepts a grab outside the resting circle', () => {
  const still = {x: 0, y: 0};
  const hands = armTips(1, 1, 0);
  for (const [x, y] of [[-hands[0], hands[1]], [hands[2], hands[3]]]) {
    assert.equal(hitsBody(x, y, still, still, hands), true);
    assert.equal(hitsBody(x, y, still, still), false);
  }
});

test('arms tuck away at rest and settle into distinct play and thinking poses', () => {
  assert.deepEqual(armTips(0, 2, 1), [.57,.40,.57,.40]);
  const playing = armTips(1, 2, 0), thinking = armTips(1, 2, 1);
  assert.ok(thinking[3] < playing[3] && thinking[2] < playing[2]);
  const early = armTips(.13, 0, 0);
  assert.ok(early[0] > early[2]);
});
