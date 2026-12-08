import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { SlideInLeft, useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useApp } from './AppProvider';
import { BackHeader, IconButton, Scene, ui, type IconName } from './components';
import { theme as t } from '../../ui/theme';
export default function MenuScreen() {
  const app = useApp();
  const reduced = useReducedMotion();
  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }
  const rows: {title: string; detail: string; icon: IconName; footer?: boolean; action(): void}[] = [
    {title: '대화 기록', detail: '지난 이야기를 보고 이어서 대화해요', icon: {ios: 'bubble.left.and.bubble.right', android: 'forum'}, action: () => void app.openChat()},
    {title: '음성 대화', detail: app.live ? '진행 중인 대화로 돌아가요' : '편하게 말로 들려주세요', icon: {ios: 'waveform', android: 'graphic_eq'}, action: () => void app.begin()},
    {title: '내 계정', detail: app.session ? '로그인 정보와 계정 관리' : '기존 Here 계정으로 로그인', icon: {ios: 'person.crop.circle', android: 'account_circle'}, action: app.openAccount, footer: true},
  ];
  return <View style={s.overlay} accessibilityViewIsModal>
    <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
    <Animated.View style={s.panel} entering={reduced ? undefined : SlideInLeft.duration(220)}>
      <SafeAreaView style={s.safe} edges={['top', 'bottom', 'left']}>
        <View style={s.heading}><Text accessibilityRole="header" style={ui.title}>메뉴</Text>
          <IconButton name={{ios: 'xmark', android: 'close'}} label="메뉴 닫기" onPress={close} size={19} />
        </View>
        <ScrollView contentContainerStyle={s.rows}>
          {rows.map(row => <Pressable key={row.title} onPress={row.action} accessibilityRole="button" accessibilityLabel={row.title}
            style={({pressed}) => [ui.row, row.footer && s.account, pressed && ui.pressed]}>
            <SymbolView name={row.icon} size={24} tintColor={t.secondary} />
            <View style={ui.rowText}><Text style={ui.title}>{row.title}</Text><Text style={ui.secondary}>{row.detail}</Text></View>
            <SymbolView name={{ios: 'chevron.right', android: 'chevron_right'}} size={14} tintColor={t.muted} />
          </Pressable>)}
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
  account: {marginTop: 'auto', borderBottomWidth: 0, borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.border},
  content: {padding: 28},
});
