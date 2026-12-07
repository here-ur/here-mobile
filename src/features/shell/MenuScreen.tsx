import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useApp } from './AppProvider';
import { BackHeader, Scene, ui, type IconName } from './components';
import { theme as t } from '../../ui/theme';
export default function MenuScreen() {
  const app = useApp();
  const rows: {title: string; detail: string; icon: IconName; action(): void}[] = [
    {title: '대화 기록', detail: '지난 이야기를 보고 이어서 대화해요', icon: {ios: 'bubble.left.and.bubble.right', android: 'forum'}, action: () => void app.openChat()},
    {title: '음성 대화', detail: app.live ? '진행 중인 대화로 돌아가요' : '편하게 말로 들려주세요', icon: {ios: 'waveform', android: 'graphic_eq'}, action: () => void app.begin()},
    {title: '내 계정', detail: app.session ? '로그인 정보와 계정 관리' : '기존 Here 계정으로 로그인', icon: {ios: 'person.crop.circle', android: 'account_circle'}, action: app.openAccount},
  ];
  return <Scene glow={false}><BackHeader title="메뉴" /><ScrollView contentContainerStyle={s.content}><Text style={s.brand}>here</Text><Text style={s.intro}>우리의 이야기가 이어지는 곳.</Text>
    {rows.map(row => <Pressable key={row.title} onPress={row.action} accessibilityRole="button" style={({pressed}) => [ui.row, pressed && ui.pressed]}><SymbolView name={row.icon} size={24} tintColor={t.secondary} /><View style={ui.rowText}><Text style={ui.title}>{row.title}</Text><Text style={ui.secondary}>{row.detail}</Text></View><SymbolView name={{ios: 'chevron.right', android: 'chevron_right'}} size={14} tintColor={t.muted} /></Pressable>)}
    {!!app.error && <Text style={ui.notice}>{app.error}</Text>}
  </ScrollView></Scene>;
}
export function ActionsScreen() {
  const app = useApp();
  return <Scene glow={false}><BackHeader title="어떻게 이야기할까요?" /><View style={s.content}>
    <Pressable accessibilityRole="button" onPress={() => {router.back(); void app.openChat();}} style={({pressed}) => [ui.row, pressed && ui.pressed]}><SymbolView name={{ios: 'bubble', android: 'chat_bubble_outline'}} size={28} tintColor={t.text} /><View style={ui.rowText}><Text style={ui.title}>글로 이야기하기</Text><Text style={ui.secondary}>생각나는 말을 천천히 적어보세요.</Text></View></Pressable>
    <Pressable accessibilityRole="button" onPress={() => {router.back(); void app.begin();}} style={({pressed}) => [ui.row, pressed && ui.pressed]}><SymbolView name={{ios: 'mic', android: 'mic'}} size={28} tintColor={t.text} /><View style={ui.rowText}><Text style={ui.title}>말로 이야기하기</Text><Text style={ui.secondary}>마이크를 켜고 편하게 들려주세요.</Text></View></Pressable>
  </View></Scene>;
}
const s = StyleSheet.create({content: {padding: 28}, brand: {color: t.text, fontSize: 44, letterSpacing: -2, fontWeight: '600', marginTop: 22}, intro: {color: t.secondary, fontSize: 15, marginTop: 14, marginBottom: 48}});
