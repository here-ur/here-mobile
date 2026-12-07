import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useApp } from './AppProvider';
import { IconButton, Scene, ui } from './components';
import { theme as t } from '../../ui/theme';
import { HomeObject } from './object/HomeObject';
export default function HomeScreen() {
  const app = useApp();
  return <Scene><View style={ui.header}>
    <IconButton name={{ios: 'line.3.horizontal', android: 'menu'}} label="메뉴 열기" onPress={() => router.push('/menu')} /><Text style={s.brand}>here</Text><IconButton name={{ios: 'person.crop.circle', android: 'account_circle'}} label="내 계정" onPress={app.openAccount} />
    </View><View style={s.center}><HomeObject /><View pointerEvents="box-none" style={s.caption}><Text style={s.title}>여기, 너와 함께.</Text><Text style={s.description}>살짝 건드리거나 자유롭게 움직여 봐요.</Text>
    {app.live && <Pressable onPress={() => router.navigate('/voice')} accessibilityRole="button" style={({pressed}) => [s.live, pressed && ui.pressed]}><View style={s.dot} /><Text style={s.liveText}>진행 중인 음성 대화로 돌아가기</Text></Pressable>}
    </View></View>{!!(app.error || app.notice) && <Text style={ui.notice}>{app.error || app.notice}</Text>}
    <View style={s.bottom}><IconButton name={{ios: 'plus', android: 'add'}} label="대화 방식 선택" onPress={() => router.push('/actions')} size={30} /><View style={s.right}>
      <IconButton name={{ios: 'bubble', android: 'chat_bubble_outline'}} label="글로 대화하기" onPress={() => void app.openChat()} disabled={app.restoring || app.busy} size={29} /><IconButton name={{ios: 'mic', android: 'mic'}} label={app.live ? '음성 대화로 돌아가기' : '음성 대화 시작'} onPress={() => void app.begin()} disabled={app.restoring || app.busy} size={29} />
    </View></View></Scene>;
}
const s = StyleSheet.create({brand: {fontSize: 25, color: t.text, fontWeight: '600', letterSpacing: -1.2}, center: {flex: 1}, caption: {alignItems: 'center', paddingHorizontal: 24, paddingTop: 12, paddingBottom: 34}, title: {fontSize: 20, lineHeight: 28, letterSpacing: -.5, color: t.text, fontWeight: '400'}, description: {fontSize: 12, color: t.muted, marginTop: 10, lineHeight: 20}, bottom: {paddingHorizontal: 24, paddingTop: 24, paddingBottom: 28, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}, right: {flexDirection: 'row', gap: 32}, live: {alignSelf: 'center', marginTop: 20, padding: 14, borderRadius: 24, backgroundColor: t.raised, gap: 9, alignItems: 'center', flexDirection: 'row'}, dot: {width: 5, height: 5, borderRadius: 3, backgroundColor: t.text}, liveText: {fontSize: 12, color: t.text}});
