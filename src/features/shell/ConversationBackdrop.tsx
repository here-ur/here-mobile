import { Canvas, Fill, Shader, Skia } from '@shopify/react-native-skia';
import { useState, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

// Broad, asymmetric folds of color. The canvas only updates on resize.
const material = Skia.RuntimeEffect.Make(`
uniform float2 size;
half4 main(float2 pixel) {
  float2 uv = pixel / max(size, float2(1));
  float fold = uv.y - .48 + .22 * sin(3.9 * uv.x + .25) - .36 * uv.x;
  float light = exp(-fold * fold * 24.) * (.34 + .66 * uv.x);
  float lip = exp(-abs(fold + .065) * 14.) * smoothstep(.10, .95, uv.x);
  float ember = exp(-7. * dot(uv - float2(-.08, .71), uv - float2(-.08, .71)));
  float3 tint = mix(float3(.39,.135,.063), float3(.82,.335,.13), light);
  tint += float3(.16,.105,.065) * lip + float3(.20,.061,.012) * ember;
  float edges = smoothstep(.07,.26,uv.y) * (1. - smoothstep(.75,.98,uv.y));
  return half4(tint * edges, edges);
}`)!;

export function ConversationBackdrop({style}: Pick<ComponentProps<typeof Animated.View>, 'style'>) {
  const [size, setSize] = useState({width: 0, height: 0});
  return <Animated.View style={[StyleSheet.absoluteFill, style]} pointerEvents="none" onLayout={event => setSize(event.nativeEvent.layout)}>
    <Canvas style={StyleSheet.absoluteFill} accessible={false}>
      <Fill><Shader source={material} uniforms={{size: [size.width, size.height]}} /></Fill>
    </Canvas>
  </Animated.View>;
}
