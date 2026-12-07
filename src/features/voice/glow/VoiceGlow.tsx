import { useEffect, useState } from 'react';
import { View, type ViewProps } from 'react-native';
import { Canvas, Rect, Shader, Skia } from '@shopify/react-native-skia';
import { useDerivedValue, useFrameCallback, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { voice } from '../voice';
import { glowShader } from './shader';

const source = (() => { const shader = Skia.RuntimeEffect.Make(glowShader); if (!shader) throw new Error('Voice glow shader could not compile'); return shader; })();
export function VoiceGlow({active, style, ...props}: ViewProps & {active: boolean}) {
  const [size, setSize] = useState({width: 1, height: 1});
  const raw = useSharedValue(0), envelope = useSharedValue(0), time = useSharedValue(0), flow = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => voice.onLevel(level => { raw.value = level; }), [raw]);
  const frame = useFrameCallback(info => {
    const dt = Math.min((info.timeSincePreviousFrame ?? 16)/1000, .1);
    const normalized = Math.max(0, (raw.value-.015)/.985);
    const target = (1-Math.exp(-3*normalized))/(1-Math.exp(-3));
    envelope.value += (target-envelope.value)*(1-Math.exp(-dt/(target>envelope.value ? .325 : .86)));
    if (!reduced) {
      time.value += dt;
      const breath=.5+.5*Math.sin(time.value*2*Math.PI/5.2);
      const effective=envelope.value+(1-envelope.value)*.18*breath;
      flow.value=(flow.value+60*effective*dt)%(252*1.35);
    }
  }, false);
  useEffect(() => { frame.setActive(active); return () => frame.setActive(false); }, [active, frame]);
  const uniforms = useDerivedValue(() => ({size: [size.width,size.height], level: envelope.value, time: time.value, flow: flow.value, reduced: reduced ? 1 : 0}));
  const paintBounds = useDerivedValue(() => {
    // Upper bound for the bloom mask at the current level, with room for the outer ridge.
    const energy = .18 + .82 * envelope.value;
    const height = Math.min(size.height, Math.ceil(156 * (.5 + 3 * energy) * 1.25 + 70 * energy + 40));
    return {x: 0, y: size.height - height, width: size.width, height};
  });
  return <View {...props} style={style} onLayout={event => setSize(event.nativeEvent.layout)} accessible={false}>
    <Canvas style={{flex: 1}}><Rect rect={paintBounds}><Shader source={source} uniforms={uniforms} /></Rect></Canvas>
  </View>;
}
