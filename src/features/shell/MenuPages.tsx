import { type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useIsFocused } from 'expo-router';
import { theme } from '../../ui/theme';
import { useApp } from './AppProvider';
import { BackHeader, ui } from './components';
import { objectSizes, useObjectSize } from './object/useObjectSize';

function Page({title, children}: {title: string; children: ReactNode}) {
  const focused = useIsFocused();
  return <SafeAreaView style={s.page} accessibilityElementsHidden={!focused} importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}><BackHeader title={title} backLabel="뒤로" />
    <ScrollView contentContainerStyle={s.content}>{children}</ScrollView></SafeAreaView>;
}

function Row({label, action, selected}: {label: string; action(): void; selected?: boolean}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected}}
    style={({pressed}) => [s.row, pressed && ui.pressed]} onPress={action}>
    <Text style={ui.title}>{label}</Text>{selected && <Text style={ui.title}>✓</Text>}
  </Pressable>;
}

export function SettingsPage() {
  const app = useApp();
  return <Page title="설정"><Row label="내 계정" action={app.openAccount} />
    <Row label="온보딩 다시 설정" action={app.restartOnboarding} />
    <Row label="오브젝트 꾸미기" action={() => router.push('/appearance')} /></Page>;
}

export function AppearancePage() {
  const {size, choose, error} = useObjectSize();
  return <Page title="오브젝트 꾸미기"><Text style={ui.secondary}>홈의 원 크기</Text>
    {(Object.keys(objectSizes) as (keyof typeof objectSizes)[]).map(value =>
      <Row key={value} label={value} selected={value === size} action={() => choose(value)} />)}
    {!!error && <Text style={ui.notice}>{error}</Text>}</Page>;
}

const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: theme.surface}, content: {paddingHorizontal: 24, paddingVertical: 16},
  row: {minHeight: 56, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.border},
});
