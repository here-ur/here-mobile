import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useApp } from '../AppProvider';

export const objectSizes = {작게: .8, 기본: 1, 크게: 1.2};
type Size = keyof typeof objectSizes;

export function useObjectSize() {
  const {session} = useApp();
  const key = 'here.object-size.' + (session?.user.id ?? 'guest');
  const [size, setSize] = useState<Size>('기본');
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    try {
      const stored = SecureStore.getItem(key);
      setSize(stored === '작게' || stored === '크게' ? stored : '기본');
      setError('');
    } catch {
      setSize('기본');
      setError('원 크기를 불러오지 못했어요.');
    }
  }, [key]));
  function choose(next: Size) {
    try {
      SecureStore.setItem(key, next);
      setSize(next);
      setError('');
    } catch { setError('원 크기를 저장하지 못했어요. 다시 시도해 주세요.'); }
  }
  return {size, choose, error};
}
