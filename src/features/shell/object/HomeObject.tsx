import { memo, useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { Canvas, Rect, Shader, Skia } from '@shopify/react-native-skia';
import { GestureDetector, GestureStateManager, useManualGesture, type GestureTouchEvent } from 'react-native-gesture-handler';
import { cancelAnimation, useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { clamp, fitPose, grip, moveGrip, type Grip, type Pose } from './interaction';
import { advanceMotion, contactFalloff, elasticPull, hitsBody, isRestingAt, placementIdleMs, releaseImpulse, restingMotion, projectLanding } from './elasticity';
import { objectSizes, useObjectSize } from './useObjectSize';
import { armTips, extendedArmMargin, idlePlay, type ArmMode } from './arms';
import { glowRadius, objectShader } from './shader';

const material = (() => {
  const effect = Skia.RuntimeEffect.Make(objectShader);
  if (!effect) throw new Error('Home object shader could not compile');
  return effect;
})();
type Touch = { velocity: {x: number; y: number}; grip: Grip; pose: Pose; moved: boolean; pinched: boolean; at: number; lastAt: number };
function points(event: GestureTouchEvent) {
  'worklet';
  return event.allTouches.map(p => ({ identifier: p.id, pageX: p.absoluteX, pageY: p.absoluteY }));
}

export const HomeObject = memo(function HomeObject({mode}: {mode: ArmMode}) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [size, setSize] = useState({ width: 1, height: 1 });
  const reduced = useReducedMotion();
  // Measured from the user's mirrored Tolan home: body diameter / screen width = .324.
  const {size: preferredSize} = useObjectSize();
  const radius = objectSizes[preferredSize] * Math.max(1, Math.min(size.width * .162, size.height * .28));
  const bounds = { ...size, radius };
  const motion = useSharedValue(restingMotion);
  const scale = useSharedValue(1);
  const contact = useSharedValue({ x: 0, y: 0 });
  const settledAt = useSharedValue<number | null>(null);
  const grabbedAt = useSharedValue({x: 0, y: 0});
  const held = useSharedValue(0), pulse = useSharedValue(0);
  const touch = useSharedValue<Touch | null>(null);
  const quietSince = useSharedValue<number | null>(null);
  const arms = useSharedValue(0);
  const gestureTime = useSharedValue(0);
  const thought = useSharedValue(0);
  const idleWeight = useSharedValue(1);
  const idle = useDerivedValue(() => reduced ? { x: 0, y: 0 } : {
    x: Math.sin(motion.get().time * .83) * 3.5 * idleWeight.get(),
    y: Math.sin(motion.get().time * 1.13) * 6 * idleWeight.get(),
  });
  const reset = useCallback(() => {
    touch.set(null);
    settledAt.set(null);
    quietSince.set(null); arms.set(0); gestureTime.set(0); thought.set(0);
    cancelAnimation(idleWeight); idleWeight.set(1);
    for (const value of [held, pulse]) { cancelAnimation(value); value.set(0); }
    motion.set(restingMotion);
    cancelAnimation(scale); scale.set(1);
  }, [arms, gestureTime, thought, quietSince, held, idleWeight, motion, pulse, settledAt, scale, touch]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => { if (!focused || !foreground) reset(); }, [focused, foreground, reset]);
  useEffect(() => reset(), [size.width, size.height, reset]);

  const frame = useFrameCallback(info => {
    const current = touch.get();
    const m = motion.get();
    let rest = m.landing;
    if (!current && rest && isRestingAt(m, rest)) {
      const since = settledAt.get();
      if (since === null) settledAt.set(info.timestamp);
      else if (info.timestamp - since >= placementIdleMs) {
        rest = null;
        settledAt.set(null);
        if (reduced) motion.set(restingMotion);
      }
    }
    const dt = clamp((info.timeSincePreviousFrame ?? 0) / 1000, 0, .1);
    const quiet = mode === 'idle' && !current && !reduced && Math.hypot(m.vx, m.vy) < 5;
    const since = quiet ? quietSince.get() ?? info.timestamp : null;
    if (quietSince.get() !== since) quietSince.set(since);
    const play = since !== null && idlePlay((info.timestamp - since) / 1000);
    const target = !current && (mode === 'thinking' || play) ? 1 : 0;
    const previous = arms.get();
    if (previous || target) {
      if (!reduced) gestureTime.set(gestureTime.get() + dt);
      const pose = mode === 'thinking' ? 1 : 0;
      if (target && thought.get() !== pose) {
        const blend = reduced || !previous ? 1 : -Math.expm1(-dt * 7);
        thought.set(thought.get() + (pose - thought.get()) * blend);
      }
    } else if (gestureTime.get()) gestureTime.set(0);
    if (previous !== target) {
      const next = previous + (target - previous) * -Math.expm1(-dt * (target ? 5 : 9));
      arms.set(reduced || Math.abs(next - target) < .002 ? target : next);
    }
    if (reduced) return;
    const r = radius * scale.get();
    const limits = {x: Math.max(0, size.width / 2 - r), y: Math.max(0, size.height / 2 - r)};
    motion.set(advanceMotion(m, current?.pose ?? null, held.get(), contact.get(), r, dt, rest, grabbedAt.get(), limits));
  }, false);
  useEffect(() => {
    frame.setActive(focused && foreground);
    return () => frame.setActive(false);
  }, [focused, foreground, frame]);
  const geometry = useDerivedValue(() => {
    const m = motion.get();
    const r = radius * scale.get();
    const sx = 1 - Math.abs(m.squash.x) + .48 * Math.abs(m.squash.y);
    const sy = 1 - Math.abs(m.squash.y) + .48 * Math.abs(m.squash.x);
    const limitX = Math.max(0, size.width / 2 - r * sx);
    const limitY = Math.max(0, size.height / 2 - r * sy);
    const centerX = clamp(m.x + idle.get().x + r * m.squash.x, -limitX, limitX);
    const centerY = clamp(m.y + idle.get().y + r * m.squash.y, -limitY, limitY);
    const pull = reduced ? {x: 0, y: 0} : elasticPull(m.x, m.y, m.body, r);
    // Close to a wall the contact squash takes over from the trailing drag shape.
    const clearance = Math.min(limitX - Math.abs(centerX), limitY - Math.abs(centerY));
    const gain = clamp(clearance / (.5 * r), 0, 1);
    return {centerX, centerY, sx, sy, pull: {x: pull.x * gain, y: pull.y * gain}, r};
  });
  const tips = useDerivedValue(() => armTips(arms.get(), reduced ? 1.5 : gestureTime.get(), thought.get()));
  const uniforms = useDerivedValue(() => {
    const {centerX, centerY, pull, sx, sy} = geometry.get();
    const m = motion.get();
    return {size: [size.width, size.height], offset: [centerX, centerY], radius, scale: scale.get(),
      arms: arms.get(), armTips: [...tips.get()],
      wallScale: [sx, sy], pull: [pull.x, pull.y], contactFalloff, roll: m.roll.position, contact: [contact.get().x, contact.get().y], time: m.time,
      held: held.get(), pulse: pulse.get(), reduced: reduced ? 1 : 0,
      blur: [clamp(m.vx * .003, -5, 5), clamp(m.vy * .003, -5, 5)]};
  });
  const paintBounds = useDerivedValue(() => {
    const {centerX, centerY, pull, r} = geometry.get();
    const objectExtent = r * (1.65 + extendedArmMargin * arms.get() + 2 * Math.hypot(pull.x, pull.y)) + 30;
    const extent = Math.ceil(Math.max(r * glowRadius, objectExtent));
    return {x: size.width / 2 + centerX - extent, y: size.height / 2 + centerY - extent, width: 2 * extent, height: 2 * extent};
  });
  function catchPose(): Pose {
    'worklet';
    const m = motion.get(), drift = idle.get();
    const pose = {x: m.x + drift.x, y: m.y + drift.y, scale: scale.get()};
    motion.set({...m, x: pose.x, y: pose.y, landing: null, remainingImpulse: {x: 0, y: 0}, body: {...m.body, x: m.body.x + drift.x, y: m.body.y + drift.y}});
    cancelAnimation(idleWeight); idleWeight.set(0);
    return pose;
  }
  function react() {
    'worklet';
    pulse.set(1);
    pulse.set(withTiming(0, { duration: reduced ? 180 : 650 }));
  }
  function move(event: GestureTouchEvent) {
    'worklet';
    const current = touch.get();
    if (!current || !event.allTouches.length) return;
    const next = moveGrip(current.grip, points(event), current.pose, bounds);
    const now = Date.now();
    const dt = Math.max(1, now - current.lastAt) / 1000;
    const blend = -Math.expm1(-dt / .04);
    const velocity = {
      x: current.velocity.x + blend * ((next.pose.x - current.pose.x) / dt - current.velocity.x),
      y: current.velocity.y + blend * ((next.pose.y - current.pose.y) / dt - current.velocity.y),
    };
    touch.set({ ...current, velocity, grip: next.grip, pose: next.pose, lastAt: now,
      moved: current.moved || Math.hypot(next.pose.x - current.grip.pose.x, next.pose.y - current.grip.pose.y) > 5,
      pinched: current.pinched || event.numberOfTouches > 1 });
    if (reduced) { const safe = fitPose(next.pose, bounds); motion.set({...restingMotion, x: safe.x, y: safe.y}); }
    scale.set(next.pose.scale);
  }
  function finish(cancelled: boolean) {
    'worklet';
    const current = touch.get();
    if (!current) return;
    touch.set(null);
    const age = Date.now() - current.lastAt;
    const glide = !reduced && !cancelled && current.moved && !current.pinched;
    const freshness = glide ? Math.exp(-age / 45) : 0;
    const projected = projectLanding(current.pose, current.velocity, freshness);
    const rest = reduced ? fitPose({...projected, scale: current.pose.scale}, bounds) : projected;
    settledAt.set(null);
    const m = motion.get();
    if (reduced) motion.set({...restingMotion, x: rest.x, y: rest.y, landing: rest});
    else motion.set({...m, landing: rest, remainingImpulse: glide ? releaseImpulse(current.velocity, m, age) : {x: 0, y: 0}});
    held.set(withTiming(0, {duration: 110}));
    idleWeight.set(withTiming(1, {duration: 900}));
    if (!cancelled && !current.moved && !current.pinched && Date.now() - current.at < 450) react();
  }
  const gesture = useManualGesture({
    enabled: focused && foreground && size.width > 1,
    runOnJS: false,
    shouldCancelWhenOutside: false,
    onTouchesDown: event => {
      'worklet';
      if (touch.get()) { move(event); return; }
      const p = event.changedTouches[0];
      const {centerX, centerY, r, pull, sx, sy} = geometry.get();
      if (!p) { GestureStateManager.fail(event.handlerTag); return; }
      const dx = (p.x - size.width / 2 - centerX) / (r * sx);
      const dy = (p.y - size.height / 2 - centerY) / (r * sy);
      if (!hitsBody(dx, dy, pull, contact.get(), arms.get() > .1 ? tips.get() : undefined)) { GestureStateManager.fail(event.handlerTag); return; }
      contact.set(withTiming({x: clamp(dx, -1, 1), y: clamp(dy, -1, 1)}, {duration: reduced ? 0 : 70}));
      cancelAnimation(scale);
      const pose = catchPose();
      settledAt.set(null); grabbedAt.set({x: pose.x, y: pose.y});
      const now = Date.now();
      touch.set({ velocity: {x: 0, y: 0}, grip: grip(points(event), pose), pose, moved: false, pinched: event.numberOfTouches > 1, at: now, lastAt: now });
      held.set(withTiming(1, { duration: 90 }));
      GestureStateManager.activate(event.handlerTag);
    },
    onTouchesMove: move,
    onTouchesUp: event => {
      'worklet';
      if (!event.numberOfTouches) { finish(false); GestureStateManager.deactivate(event.handlerTag); }
      else move({ ...event, allTouches: event.allTouches.filter(p => !event.changedTouches.some(ended => ended.id === p.id)) });
    },
    onTouchesCancel: event => { 'worklet'; finish(true); GestureStateManager.fail(event.handlerTag); },
    onFinalize: () => { 'worklet'; finish(true); },
  });
  return <GestureDetector gesture={gesture}><View testID="home-object" style={s.stage} onLayout={event => setSize(event.nativeEvent.layout)}
    accessible accessibilityRole="adjustable" accessibilityLabel="빛 오브젝트"
    accessibilityHint="두 번 탭하면 반응해요. 위아래로 쓸어 크기를 바꿀 수 있어요."
    accessibilityActions={[{ name: 'activate', label: '오브젝트 반응' }, { name: 'increment', label: '확대' }, { name: 'decrement', label: '축소' }, { name: 'reset', label: '원래 크기로' }]}
    onAccessibilityTap={react}
    onAccessibilityAction={event => {
      const name = event.nativeEvent.actionName;
      if (name === 'activate') react();
      else if (name === 'reset') reset();
      else if (name === 'increment' || name === 'decrement') scale.set(withTiming(fitPose({ x: 0, y: 0, scale: scale.get() + (name === 'increment' ? .15 : -.15) }, bounds).scale, { duration: 150 }));
    }}>
    <Canvas pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}><Rect rect={paintBounds}><Shader source={material} uniforms={uniforms} /></Rect></Canvas>
  </View></GestureDetector>;
});
const s = StyleSheet.create({ stage: { flex: 1, minHeight: 160, overflow: 'hidden' } });
