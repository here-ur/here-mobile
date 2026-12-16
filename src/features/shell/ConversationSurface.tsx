import type { PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { Easing, FadeIn, useReducedMotion } from 'react-native-reanimated';

const enter = FadeIn.duration(150).easing(Easing.out(Easing.cubic));

// Keep the safe-area edges stationary and release the outgoing controls on navigation.
export function ConversationSurface({ children }: PropsWithChildren) {
  const reduced = useReducedMotion();
  return <Animated.View collapsable={false} pointerEvents="box-none" style={styles.screen}
    entering={reduced ? undefined : enter}>
    {children}
  </Animated.View>;
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
