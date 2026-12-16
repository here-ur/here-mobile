import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { memo, useState, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

// Overlapping diffuse pools of orange. The canvas only updates on resize.
const material = Skia.RuntimeEffect.Make(`
uniform float2 size;
float bloom(float2 uv, float2 center, float2 spread) {
  float2 distance = (uv - center) / spread;
  return exp(-dot(distance, distance));
}
half4 main(float2 pixel) {
  float2 uv = pixel / max(size, float2(1));
  float2 field = uv + float2(.12 * sin(4.2 * uv.y), .07 * sin(4.6 * uv.x));
  float apricot = bloom(field, float2(1.08, .28), float2(.77, .35));
  float tangerine = bloom(field, float2(-.12, .70), float2(.68, .36));
  float3 tint = mix(float3(.56,.22,.04), float3(.86,.55,.26), apricot);
  tint = mix(tint, float3(.84,.39,.10), tangerine);
  float edges = smoothstep(.0,.23,uv.y) * (1. - smoothstep(.73,1.,uv.y));
  return half4(tint * edges, edges);
}`)!;

export const ConversationBackdrop = memo(function ConversationBackdrop({style}: Pick<ComponentProps<typeof Animated.View>, 'style'>) {
  const [size, setSize] = useState({width: 0, height: 0});
  return <Animated.View style={[StyleSheet.absoluteFill, style]} pointerEvents="none" onLayout={event => setSize(event.nativeEvent.layout)}>
    <Canvas style={StyleSheet.absoluteFill} accessible={false}>
      <Fill><Shader source={material} uniforms={{size: [size.width, size.height]}} /></Fill>
    </Canvas>
  </Animated.View>;
});
