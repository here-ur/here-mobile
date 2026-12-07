import { useEffect, useState } from 'react';
import { useURL } from 'expo-linking';
import { router } from 'expo-router';
import { ActivityIndicator, Text, View } from 'react-native';
import { completeSocialSignIn } from '../../services/social-auth';
import { theme } from '../../ui/theme';

export default function AuthCallback() {
  const url = useURL(); const [error, setError] = useState('');
  useEffect(() => {
    if (!url) return;
    void completeSocialSignIn(url).then(() => router.replace('/')).catch(() => setError('로그인을 완료하지 못했어요. 돌아가서 다시 시도해 주세요.'));
  }, [url]);
  return <View style={{flex: 1, backgroundColor: theme.background, alignItems: 'center', justifyContent: 'center', gap: 24, padding: 28}}>
    {error ? <><Text style={{color: theme.secondary}}>{error}</Text><Text accessibilityRole="button" onPress={() => router.replace('/')} style={{color: theme.text, padding: 16}}>돌아가기</Text></> : <ActivityIndicator color={theme.text} />}
  </View>;
}
