import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';

// Wait for the destination's native layout and give its controls a frame to paint.
export function usePresentedScreen() {
  const [laidOut, setLaidOut] = useState(false);
  const [presented, setPresented] = useState(false);
  const onLayout = useCallback(() => setLaidOut(true), []);
  useFocusEffect(useCallback(() => {
    if (!laidOut) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPresented(true));
    });
    return () => { cancelAnimationFrame(frame); setPresented(false); };
  }, [laidOut]));
  return {onLayout, presented};
}
