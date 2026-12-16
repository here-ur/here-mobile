import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeInLeft, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { VoiceQuotaGauge } from './VoiceQuotaGauge';
import { isVoiceQuota, type VoiceQuota } from '../voice/core/quota';
import { useApp } from './AppProvider';
import { BackHeader, IconButton, Scene, ui, type IconName } from './components';
import { api } from '../../services/auth';
import { theme as t } from '../../ui/theme';
const drawerEnter = FadeInLeft.duration(180).easing(Easing.out(Easing.cubic))
  .withInitialValues({opacity: 1, transform: [{translateX: -32}]});

export default function MenuScreen() {
  const app = useApp();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }
  const token = app.session?.access_token;
  const [quota, setQuota] = useState<VoiceQuota | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    setQuota(null);
    if (token) api('/api/quota', token).then(({voice}) => {
      if (active && isVoiceQuota(voice)) setQuota(voice);
    }).catch(() => {});
    return () => {active = false;};
  }, [token]));
  function help() {
    Alert.alert('도움받기는 준비 중이에요', '자살예방상담전화 109로 연결할 수 있어요.', [
      {text: '닫기', style: 'cancel'},
      {text: '전화하기', onPress: () => { void Linking.openURL('tel:+82109?oai_link_source=model_response_hotline')
        .catch(() => Alert.alert('이 기기에서 전화를 열 수 없어요.')); }},
    ]);
  }
  type Item = {title: string; icon: IconName; action(): void; status?: string};
  const primary: Item[] = [
    {title: '리포트', icon: {ios: 'calendar', android: 'calendar_month'}, action: () => router.push('/report')},
    {title: '친구', icon: {ios: 'person.2', android: 'group'}, status: '준비 중', action: () => Alert.alert('친구는 준비 중이에요')},
    {title: '도움받기', icon: {ios: 'lifepreserver', android: 'support'}, status: '준비 중', action: help},
    {title: '오브젝트 꾸미기', icon: {ios: 'slider.horizontal.3', android: 'tune'}, action: () => router.push('/appearance')},
  ];
  const conversations: Item[] = [
    {title: '대화 기록', icon: {ios: 'bubble.left.and.bubble.right', android: 'forum'}, action: () => void app.openChat()},
    {title: '음성 대화', icon: {ios: 'waveform', android: 'graphic_eq'}, action: () => void app.begin()},
  ];
  const account: Item[] = [
    {title: '설정', icon: {ios: 'gearshape', android: 'settings'}, action: () => router.push('/settings')},
    {title: '내 계정', icon: {ios: 'person.crop.circle', android: 'account_circle'}, action: app.openAccount},
  ];
  function row(item: Item) {
    return <Pressable key={item.title} onPress={item.action} accessibilityRole="button"
      accessibilityLabel={item.title} accessibilityHint={item.status} style={({pressed}) => [s.row, pressed && ui.pressed]}>
      <SymbolView name={item.icon} size={22} tintColor={t.secondary} />
      <Text style={[ui.title, ui.rowText]}>{item.title}</Text>
      {item.status && <Text style={ui.secondary}>{item.status}</Text>}
    </Pressable>;
  }
  return <View style={s.overlay} accessibilityViewIsModal={focused} accessibilityElementsHidden={!focused} importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}>
    <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
    <Animated.View style={s.panel} entering={reduced ? undefined : drawerEnter}>
      <SafeAreaView style={s.safe} edges={['top', 'bottom', 'left']}>
        <View style={s.heading}><Text accessibilityRole="header" style={ui.title}>메뉴</Text>
          <IconButton name={{ios: 'xmark', android: 'close'}} label="메뉴 닫기" onPress={close} size={19} />
        </View>
        <ScrollView contentContainerStyle={s.rows}>
          {primary.map(row)}
          <View style={s.group}>{conversations.map(row)}</View>
          <View style={[s.group, s.account]}>{account.map(row)}
            {!!token && <View style={s.quota}>{quota && <>
              <Text style={ui.secondary}>남은 음성 대화</Text>
              <View style={s.gauges}><VoiceQuotaGauge period={quota.day} /><VoiceQuotaGauge period={quota.week} weekly /></View>
            </>}</View>}
          </View>
          {!!app.error && <Text style={ui.notice}>{app.error}</Text>}
        </ScrollView>
      </SafeAreaView>
    </Animated.View>
    {app.menuSheet}
  </View>;
}
export function ActionsScreen() {
  const app = useApp();
  return <Scene glow={false}><BackHeader title="어떻게 이야기할까요?" /><View style={s.content}>
    <Pressable accessibilityRole="button" onPress={() => {router.back(); void app.openChat();}} style={({pressed}) => [ui.row, pressed && ui.pressed]}><SymbolView name={{ios: 'bubble', android: 'chat_bubble_outline'}} size={28} tintColor={t.text} /><View style={ui.rowText}><Text style={ui.title}>글로 이야기하기</Text><Text style={ui.secondary}>생각나는 말을 천천히 적어보세요.</Text></View></Pressable>
    <Pressable accessibilityRole="button" onPress={() => {router.back(); void app.begin();}} style={({pressed}) => [ui.row, pressed && ui.pressed]}><SymbolView name={{ios: 'mic', android: 'mic'}} size={28} tintColor={t.text} /><View style={ui.rowText}><Text style={ui.title}>말로 이야기하기</Text><Text style={ui.secondary}>마이크를 켜고 편하게 들려주세요.</Text></View></Pressable>
  </View></Scene>;
}
const s = StyleSheet.create({
  overlay: {flex: 1, backgroundColor: 'rgba(0,0,0,.38)'},
  panel: {width: '82%', maxWidth: 360, flex: 1, backgroundColor: t.surface},
  safe: {flex: 1},
  heading: {height: 68, paddingLeft: 24, paddingRight: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  rows: {flexGrow: 1, paddingHorizontal: 24, paddingBottom: 12},
  row: {minHeight: 52, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 16},
  account: {marginTop: 'auto'}, quota: {minHeight: 87, gap: 10, paddingVertical: 10},
  gauges: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  group: {marginVertical: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.border},
  content: {padding: 28},
});
