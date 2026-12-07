import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useApp } from './AppProvider';
import { IconButton, Scene, ui } from './components';
import { theme as t } from '../../ui/theme';
export default function HomeScreen() {
  const app = useApp();
  return <Scene><View style={ui.header}>
    <IconButton name={{ios: 'line.3.horizontal', android: 'menu'}} label="메뉴 열기" onPress={() => router.push('/menu')} /><Text style={s.brand}>here</Text><IconButton name={{ios: 'person.crop.circle', android: 'account_circle'}} label="내 계정" onPress={app.openAccount} />
    </View><View style={s.center}><Text style={s.eyebrow}>A MOMENT FOR YOU</Text><Text style={s.title}>오늘은 어떤{ '\n' }하루였어요?</Text><Text style={s.description}>글로 적어도, 말로 들려줘도 좋아요.</Text>
    {app.live && <Pressable onPress={() => router.navigate('/voice')} accessibilityRole="button" style={({pressed}) => [s.live, pressed && ui.pressed]}><View style={s.dot} /><Text style={s.liveText}>진행 중인 음성 대화로 돌아가기</Text></Pressable>}
    </View>{!!(app.error || app.notice) && <Text style={ui.notice}>{app.error || app.notice}</Text>}
    <View style={s.bottom}><IconButton name={{ios: 'plus', android: 'add'}} label="대화 방식 선택" onPress={() => router.push('/actions')} size={30} /><View style={s.right}>
      <IconButton name={{ios: 'bubble', android: 'chat_bubble_outline'}} label="글로 대화하기" onPress={() => void app.openChat()} disabled={app.restoring || app.busy} size={29} /><IconButton name={{ios: 'mic', android: 'mic'}} label={app.live ? '음성 대화로 돌아가기' : '음성 대화 시작'} onPress={() => void app.begin()} disabled={app.restoring || app.busy} size={29} />
    </View></View></Scene>;
}
const s = StyleSheet.create({brand: {fontSize: 25, color: t.text, fontWeight: '600', letterSpacing: -1.2}, center: {flex: 1, justifyContent: 'center', paddingHorizontal: 36, paddingBottom: 30}, eyebrow: {fontSize: 10, letterSpacing: 2, color: t.muted, marginBottom: 24}, title: {fontSize: 38, lineHeight: 50, letterSpacing: -1.5, color: t.text, fontWeight: '400'}, description: {fontSize: 15, color: t.secondary, marginTop: 22, lineHeight: 24}, bottom: {paddingHorizontal: 24, paddingTop: 24, paddingBottom: 28, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}, right: {flexDirection: 'row', gap: 32}, live: {alignSelf: 'flex-start', marginTop: 28, padding: 14, borderRadius: 24, backgroundColor: t.raised, gap: 9, alignItems: 'center', flexDirection: 'row'}, dot: {width: 5, height: 5, borderRadius: 3, backgroundColor: t.text}, liveText: {fontSize: 12, color: t.text}});
