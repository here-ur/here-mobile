import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import CanvasKitInit from 'canvaskit-wasm';
import { fitPose, grip, moveGrip } from '../src/features/shell/object/interaction.ts';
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
        assert.ok(Math.abs(pose.x) + radius * pose.scale <= width / 2 - 15.99);
        assert.ok(Math.abs(pose.y) + radius * pose.scale <= height / 2 - 15.99);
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
  const { hitsBody } = await import('../src/features/shell/object/elasticity.ts');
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
