import { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { GestureDetector, GestureStateManager, useManualGesture, type GestureTouchEvent } from 'react-native-gesture-handler';
import { cancelAnimation, useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { clamp, fitPose, grip, moveGrip, type Grip, type Pose } from './interaction';
import { advanceBody, contactFalloff, elasticPull, hitsBody, restingBody } from './elasticity';
import { objectShader } from './shader';

const material = (() => {
  const effect = Skia.RuntimeEffect.Make(objectShader);
  if (!effect) throw new Error('Home object shader could not compile');
  return effect;
})();
const spring = { stiffness: 100, damping: 7.8, mass: 1 };
type Touch = { grip: Grip; pose: Pose; moved: boolean; pinched: boolean; at: number; lastAt: number; vx: number; vy: number };
function points(event: GestureTouchEvent) {
  'worklet';
  return event.allTouches.map(p => ({ identifier: p.id, pageX: p.absoluteX, pageY: p.absoluteY }));
}

export function HomeObject() {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [size, setSize] = useState({ width: 1, height: 1 });
  const reduced = useReducedMotion();
  // Measured from the user's mirrored Tolan home: body diameter / screen width = .324.
  const radius = Math.max(1, Math.min(size.width * .162, size.height * .28));
  const bounds = { ...size, radius };
  const x = useSharedValue(0), y = useSharedValue(0), scale = useSharedValue(1);
  const body = useSharedValue(restingBody);
  const contact = useSharedValue({ x: 0, y: 0 });
  const returning = useSharedValue(false);
  const held = useSharedValue(0), pulse = useSharedValue(0), time = useSharedValue(0);
  const vx = useSharedValue(0), vy = useSharedValue(0), previous = useSharedValue({ x: 0, y: 0 });
  const blur = useSharedValue({ x: 0, y: 0 });
  const touch = useSharedValue<Touch | null>(null);
  const idleWeight = useSharedValue(1);
  const idle = useDerivedValue(() => reduced ? { x: 0, y: 0 } : {
    x: Math.sin(time.get() * .83) * 3.5 * idleWeight.get(),
    y: Math.sin(time.get() * 1.13) * 6 * idleWeight.get(),
  });
  const reset = useCallback(() => {
    touch.set(null);
    returning.set(false);
    cancelAnimation(idleWeight); idleWeight.set(1);
    for (const value of [x, y, held, pulse, vx, vy]) { cancelAnimation(value); value.set(0); }
    body.set(restingBody);
    cancelAnimation(scale); scale.set(1);
    previous.set({ x: 0, y: 0 }); blur.set({ x: 0, y: 0 });
  }, [blur, body, held, idleWeight, previous, pulse, returning, scale, touch, vx, vy, x, y]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => { if (!focused || !foreground) reset(); }, [focused, foreground, reset]);
  useEffect(() => reset(), [size.width, size.height, reset]);

  function returnHome(speedX: number, speedY: number) {
    'worklet';
    held.set(withTiming(0, { duration: 110 }));
    idleWeight.set(withTiming(1, { duration: 900 }));
    x.set(reduced ? 0 : withSpring(0, { ...spring, velocity: speedX }));
    y.set(reduced ? 0 : withSpring(0, { ...spring, velocity: speedY }));
  }
  // Touch samples, inertia, deformation and shutter blur all stay on the UI runtime.
  // No React renders, JS responders or restarted timing animations during dragging.
  const frame = useFrameCallback(info => {
    const current = touch.get();
    if (current?.moved && !returning.get() && Date.now() - current.lastAt >= 850) {
      returning.set(true);
      returnHome(0, 0);
    }
    if (reduced) return;
    const dt = clamp((info.timeSincePreviousFrame ?? 16) / 1000, .004, .032);
    const factor = 1 - Math.exp(-dt / .035);
    const last = previous.get();
    const dx = x.get() - last.x, dy = y.get() - last.y;
    vx.set(vx.get() + (clamp(dx / dt, -2600, 2600) - vx.get()) * factor);
    vy.set(vy.get() + (clamp(dy / dt, -2600, 2600) - vy.get()) * factor);
    blur.set({ x: clamp(vx.get() * .024, -42, 42), y: clamp(vy.get() * .024, -42, 42) });
    body.set(advanceBody(body.get(), x.get(), y.get(), held.get(), dt));
    previous.set({ x: x.get(), y: y.get() });
    time.set(time.get() + dt);
  }, false);
  useEffect(() => {
    frame.setActive(focused && foreground);
    return () => frame.setActive(false);
  }, [focused, foreground, frame]);
  const uniforms = useDerivedValue(() => {
    const pose = fitPose({ x: x.get() + idle.get().x, y: y.get() + idle.get().y, scale: scale.get() }, bounds);
    const pull = reduced ? { x: 0, y: 0 } : elasticPull(x.get(), y.get(), body.get(), radius * pose.scale);
    return { size: [size.width, size.height], offset: [pose.x, pose.y], radius, scale: pose.scale,
      pull: [pull.x, pull.y], contactFalloff, contact: [contact.get().x, contact.get().y], time: time.get(),
      held: held.get(), pulse: pulse.get(), reduced: reduced ? 1 : 0,
      blur: reduced ? [0, 0] : [blur.get().x, blur.get().y] };
  });
  function react() {
    'worklet';
    pulse.set(1);
    pulse.set(withTiming(0, { duration: reduced ? 180 : 650 }));
  }
  function move(event: GestureTouchEvent) {
    'worklet';
    const current = touch.get();
    if (!current || !event.allTouches.length) return;
    if (returning.get()) {
      cancelAnimation(x); cancelAnimation(y);
      const pose = fitPose({ x: x.get() + idle.get().x, y: y.get() + idle.get().y, scale: scale.get() }, bounds);
      x.set(pose.x); y.set(pose.y); idleWeight.set(0); held.set(1);
      returning.set(false);
      touch.set({ ...current, pose, grip: grip(points(event), pose), lastAt: Date.now(), vx: 0, vy: 0 });
      return;
    }
    const next = moveGrip(current.grip, points(event), current.pose, bounds);
    const now = Date.now(), dt = Math.max(4, now - current.lastAt);
    const dx = next.pose.x - current.pose.x, dy = next.pose.y - current.pose.y;
    touch.set({ ...current, grip: next.grip, pose: next.pose, lastAt: now,
      moved: current.moved || Math.hypot(next.pose.x - current.grip.pose.x, next.pose.y - current.grip.pose.y) > 5,
      pinched: current.pinched || event.numberOfTouches > 1,
      vx: clamp(dx / dt * 1000, -1800, 1800), vy: clamp(dy / dt * 1000, -1800, 1800) });
    x.set(next.pose.x); y.set(next.pose.y); scale.set(next.pose.scale);
  }
  function finish(cancelled: boolean) {
    'worklet';
    const current = touch.get();
    if (!current) return;
    touch.set(null);
    if (returning.get()) { returning.set(false); return; }
    const fresh = Date.now() - current.lastAt < 80 && !cancelled;
    returnHome(fresh ? current.vx * .78 : 0, fresh ? current.vy * .78 : 0);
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
      const pose = fitPose({ x: x.get() + idle.get().x, y: y.get() + idle.get().y, scale: scale.get() }, bounds);
      const visibleRadius = radius * pose.scale;
      const pull = reduced ? { x: 0, y: 0 } : elasticPull(x.get(), y.get(), body.get(), visibleRadius);
      if (!p || !hitsBody((p.x - size.width / 2 - pose.x) / visibleRadius, (p.y - size.height / 2 - pose.y) / visibleRadius, pull, contact.get())) {
        GestureStateManager.fail(event.handlerTag); return;
      }
      contact.set({ x: clamp((p.x - size.width / 2 - pose.x) / visibleRadius, -1, 1), y: clamp((p.y - size.height / 2 - pose.y) / visibleRadius, -1, 1) });
      for (const value of [x, y, scale]) cancelAnimation(value);
      // Capture the visible floating position before suspending idle motion.
      // The first drag sample starts exactly where the user touched the circle.
      cancelAnimation(idleWeight); idleWeight.set(0);
      x.set(pose.x); y.set(pose.y);
      const now = Date.now();
      touch.set({ grip: grip(points(event), pose), pose, moved: false, pinched: event.numberOfTouches > 1, at: now, lastAt: now, vx: 0, vy: 0 });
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
    <Canvas pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}><Fill><Shader source={material} uniforms={uniforms} /></Fill></Canvas>
  </View></GestureDetector>;
}
const s = StyleSheet.create({ stage: { flex: 1, minHeight: 160, overflow: 'hidden' } });
