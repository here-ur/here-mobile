import { Slot, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../../features/shell/AppProvider';
import { armMode } from '../../features/shell/object/arms';
import { HomeObject } from '../../features/shell/object/HomeObject';
import { ConversationBackdrop } from '../../features/shell/ConversationBackdrop';
import { Scene } from '../../features/shell/components';

export const unstable_settings = { initialRouteName: 'index' };

function ConversationObject() {
  const {state, chatState} = useApp();
  const path = usePathname();
  return <HomeObject mode={armMode(path === '/', chatState.sending, state.phase)} />;
}

export default function ConversationLayout() {
  const reading = usePathname() === '/chat';
  const [viewport, setViewport] = useState({width: 0, height: 0});
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const progress = useSharedValue(reading ? 1 : 0);

  useEffect(() => {
    progress.set(withTiming(reading ? 1 : 0, { duration: reduced ? 0 : 160, easing: Easing.out(Easing.cubic) }));
  }, [reading, progress, reduced]);
  const backgroundArt = useAnimatedStyle(() => ({opacity: 1 - progress.value * .65}));
  const backdrop = useAnimatedStyle(() => ({opacity: 1 - progress.value * .46}));
  function rememberViewport(event: LayoutChangeEvent) {
    const {width, height} = event.nativeEvent.layout;
    // Android can resize the entire window for the IME. Keep the home stage
    // behind chat while the message list and composer use the available height.
    setViewport(previous => {
      if (previous.width === width && (previous.height === height || (reading && previous.height > height))) return previous;
      return {width, height};
    });
  }
  const fixedStage = Platform.OS === 'android' && reading && viewport.height > 0
    ? {height: viewport.height, bottom: undefined}
    : undefined;
  return <Scene background={<ConversationBackdrop style={backgroundArt} />} stage={
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" onLayout={Platform.OS === 'android' ? rememberViewport : undefined}>
      <Animated.View style={[StyleSheet.absoluteFill, fixedStage, backdrop]} pointerEvents={reading ? 'none' : 'auto'}
        accessibilityElementsHidden={reading} importantForAccessibility={reading ? 'no-hide-descendants' : 'auto'}>
        <ConversationObject />
      </Animated.View>
    </View>
  }>
    <KeyboardAvoidingView pointerEvents="box-none" style={s.screen} enabled={reading && Platform.OS === 'ios'}
      behavior="padding" keyboardVerticalOffset={insets.top}>
      <Slot />
    </KeyboardAvoidingView>
  </Scene>;
}
const s = StyleSheet.create({screen: {flex: 1}});
