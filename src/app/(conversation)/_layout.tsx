import { Slot, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HomeObject } from '../../features/shell/object/HomeObject';
import { Scene } from '../../features/shell/components';

export const unstable_settings = { initialRouteName: 'index' };

export default function ConversationLayout() {
  const reading = usePathname() === '/chat';
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const progress = useSharedValue(reading ? 1 : 0);
  const keyboardHeight = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(reading ? 1 : 0, { duration: reduced ? 0 : 300, easing: Easing.out(Easing.cubic) }));
  }, [reading, progress, reduced]);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const frame = Keyboard.addListener('keyboardWillChangeFrame', event => {
      keyboardHeight.set(withTiming(Math.max(0, height - event.endCoordinates.screenY), {duration: reduced ? 0 : event.duration}));
    });
    const hide = Keyboard.addListener('keyboardWillHide', event => {
      keyboardHeight.set(withTiming(0, {duration: reduced ? 0 : event.duration}));
    });
    return () => { frame.remove(); hide.remove(); };
  }, [height, keyboardHeight, reduced]);
  const pose = useAnimatedStyle(() => ({
    opacity: 1 - progress.value * .46,
    transform: [
      { translateX: -width * .39 * progress.value },
      { translateY: -keyboardHeight.value * .45 * progress.value },
      { scale: 1 - .36 * progress.value },
    ],
  }));
  return <Scene>
    <View style={s.screen} pointerEvents="box-none">
      <Animated.View style={[s.stage, pose]} pointerEvents={reading ? 'none' : 'auto'}
        accessibilityElementsHidden={reading} importantForAccessibility={reading ? 'no-hide-descendants' : 'auto'}>
        <HomeObject />
      </Animated.View>
      <KeyboardAvoidingView pointerEvents="box-none" style={s.screen} enabled={reading && Platform.OS === 'ios'}
        behavior="padding" keyboardVerticalOffset={insets.top}>
        <Slot />
      </KeyboardAvoidingView>
    </View>
  </Scene>;
}
const s = StyleSheet.create({screen: {flex: 1}, stage: {position: 'absolute', top: 68, bottom: 100, left: 0, right: 0}});
