import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { theme } from '../ui/theme';
import { AppProvider, useApp } from '../features/shell/AppProvider';
import { useReducedMotion } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

export const unstable_settings = { initialRouteName: '(conversation)' };

function AppStack() {
  const reduced = useReducedMotion();
  const {checkingFirstRun,firstRunScreen} = useApp();
  if (checkingFirstRun) return firstRunScreen;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background }, animation: reduced ? 'none' : 'default' }}>
    <Stack.Protected guard={firstRunScreen !== null}>
      <Stack.Screen name="first-run" options={{gestureEnabled:false}} />
    </Stack.Protected>
    <Stack.Protected guard={firstRunScreen === null}>
      <Stack.Screen name="(conversation)" />
      <Stack.Screen name="menu" options={{presentation: 'transparentModal', contentStyle: {backgroundColor: 'transparent'}, animation: reduced ? 'none' : 'fade', animationDuration: 180}} />
      <Stack.Screen name="report" options={{presentation: 'fullScreenModal', statusBarStyle: 'light', contentStyle: {backgroundColor: theme.surface}}} />
      <Stack.Screen name="actions" options={{presentation: 'formSheet', sheetAllowedDetents: [.4], sheetGrabberVisible: true}} />
      <Stack.Screen name="settings" />
      <Stack.Screen name="appearance" />
    </Stack.Protected>
    <Stack.Screen name="auth/callback" />
  </Stack>;
}

export default function RootLayout() {
  return <GestureHandlerRootView style={{flex: 1}}>
    <StatusBar style="light" />
    <AppProvider><AppStack /></AppProvider>
  </GestureHandlerRootView>;
}
