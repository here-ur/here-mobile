import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppProvider } from '../features/shell/AppProvider';
import { useReducedMotion } from 'react-native-reanimated';

export default function RootLayout() {
  const reduced = useReducedMotion();
  return (
    <>
      <StatusBar style="light" />
      <AppProvider><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#121212' }, animation: reduced ? 'none' : 'fade', animationDuration: 220 }}>
        <Stack.Screen name="menu" options={{animation: reduced ? 'none' : 'slide_from_left'}} />
        <Stack.Screen name="actions" options={{presentation: 'formSheet', sheetAllowedDetents: [.4], sheetGrabberVisible: true}} />
      </Stack></AppProvider>
    </>
  );
}
