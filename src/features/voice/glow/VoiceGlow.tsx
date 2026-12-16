import { memo, useEffect, useState } from 'react';
import { View, type ViewProps } from 'react-native';
import { Canvas, Rect, Shader, Skia } from '@shopify/react-native-skia';
import { useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { voice } from '../voice';
import { glowShader } from './shader';

const source = (() => { const shader = Skia.RuntimeEffect.Make(glowShader); if (!shader) throw new Error('Voice glow shader could not compile'); return shader; })();
export const VoiceGlow = memo(function VoiceGlow({active, style, ...props}: ViewProps & {active: boolean}) {
  const [size, setSize] = useState({width: 1, height: 1});
  const raw = useSharedValue(0), envelope = useSharedValue(0), phase = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => voice.onLevel(level => { raw.value = level; }), [raw]);
  const frame = useFrameCallback(info => {
    const dt = Math.min((info.timeSincePreviousFrame ?? 16)/1000, .1);
    const normalized = Math.max(0, (raw.value-.015)/.985);
    const target = (1-Math.exp(-3*normalized))/(1-Math.exp(-3));
    envelope.value += (target-envelope.value)*(1-Math.exp(-dt/(target>envelope.value ? .085 : .38)));
    if (!reduced) phase.value += dt * envelope.value * 2.8;
  }, false);
  useEffect(() => { frame.setActive(active); return () => frame.setActive(false); }, [active, frame]);
  const uniforms = useDerivedValue(() => ({size: [size.width,size.height], level: envelope.value, phase: phase.value}));
  const height = Math.min(size.height, 112);
  const paintBounds = {x:0, y:size.height-height, width:size.width, height};
  return <View {...props} style={style} onLayout={event => setSize(event.nativeEvent.layout)} accessible={false}>
    <Canvas style={{flex: 1}}><Rect rect={paintBounds}><Shader source={source} uniforms={uniforms} /></Rect></Canvas>
  </View>;
});
