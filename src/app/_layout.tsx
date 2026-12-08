import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { theme } from '../ui/theme';
import { AppProvider } from '../features/shell/AppProvider';
import { useReducedMotion } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

export const unstable_settings = { initialRouteName: '(conversation)' };

export default function RootLayout() {
  const reduced = useReducedMotion();
  return (
    <GestureHandlerRootView style={{flex: 1}}>
      <StatusBar style="light" />
      <AppProvider><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background }, animation: reduced ? 'none' : 'fade', animationDuration: 220 }}>
        <Stack.Screen name="menu" options={{presentation: 'transparentModal', contentStyle: {backgroundColor: 'transparent'}, animation: reduced ? 'none' : 'fade'}} />
        <Stack.Screen name="actions" options={{presentation: 'formSheet', sheetAllowedDetents: [.4], sheetGrabberVisible: true}} />
      </Stack></AppProvider>
    </GestureHandlerRootView>
  );
}
