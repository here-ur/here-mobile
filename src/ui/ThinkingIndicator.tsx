import { useEffect, useMemo } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Canvas, Fill, LinearGradient, Mask, Paragraph, Skia } from '@shopify/react-native-skia';
import {
  cancelAnimation, Easing, useDerivedValue, useReducedMotion, useSharedValue,
  withRepeat, withTiming,
} from 'react-native-reanimated';
import { theme as t } from './theme';

export const thinkingLabel = '생각 중';
const dim = 'rgba(255,255,255,0.55)';
type LabelStyle = {fontSize: number; lineHeight?: number};

function Shimmer({fontSize, lineHeight}: LabelStyle) {
  const {fontScale} = useWindowDimensions();
  const {paragraph, width, height, y} = useMemo(() => {
    const paragraph = Skia.ParagraphBuilder.Make()
      .pushStyle({fontSize: fontSize * fontScale, color: Skia.Color('white')})
      .addText(thinkingLabel).build();
    paragraph.layout(fontSize * fontScale * thinkingLabel.length);
    const width = Math.ceil(paragraph.getMaxIntrinsicWidth()) + 2;
    const height = Math.ceil(lineHeight ? lineHeight * fontScale : paragraph.getHeight());
    return {paragraph, width, height, y: (height - paragraph.getHeight()) / 2};
  }, [fontScale, fontSize, lineHeight]);

  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withRepeat(withTiming(1, {duration: 1550, easing: Easing.linear}), -1);
    return () => cancelAnimation(progress);
  }, [progress]);

  // Both ends clear the entire label before the gradient loops.
  const start = useDerivedValue(() => ({x: width * (progress.value * 2.1 - 1), y: 0}));
  const end = useDerivedValue(() => ({x: start.value.x + width * 0.85, y: 0}));
  return (
    <Canvas style={{width, height}}>
      <Mask mask={<Paragraph paragraph={paragraph} x={0} y={y} width={width} />}>
        <Fill>
          <LinearGradient start={start} end={end} colors={[dim, '#FFFFFFAA', '#FFFFFF', '#FFFFFFAA', dim]} />
        </Fill>
      </Mask>
    </Canvas>
  );
}

export function ThinkingIndicator({textStyle}: {textStyle: LabelStyle}) {
  const reduced = useReducedMotion();
  return (
    <View accessible accessibilityLabel={thinkingLabel} accessibilityLiveRegion="polite">
      {reduced ? <Text style={[textStyle, {color: t.secondary}]}>{thinkingLabel}</Text> :
        <Shimmer fontSize={textStyle.fontSize} lineHeight={textStyle.lineHeight} />}
    </View>
  );
}
