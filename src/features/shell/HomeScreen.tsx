import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useApp } from './AppProvider';
import { IconButton, ui } from './components';
import { theme as t } from '../../ui/theme';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
export default function HomeScreen() {
  const app = useApp();
  return <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(100)} pointerEvents="box-none" style={s.screen}><View pointerEvents="box-none" style={ui.header}>
    <IconButton name={{ios: 'line.3.horizontal', android: 'menu'}} symbolStyle={s.menuSymbol} label="메뉴 열기" onPress={() => router.push('/menu')} /><Text pointerEvents="none" style={s.brand}>here</Text><IconButton name={{ios: 'person.crop.circle', android: 'account_circle'}} label="내 계정" onPress={app.openAccount} />
    </View><View pointerEvents="box-none" style={s.center}><View pointerEvents="box-none" style={s.caption}>
    {app.live && <Pressable onPress={() => router.navigate('/voice')} accessibilityRole="button" style={({pressed}) => [s.live, pressed && ui.pressed]}><View style={s.dot} /><Text style={s.liveText}>진행 중인 음성 대화로 돌아가기</Text></Pressable>}
    </View></View>{!!(app.error || app.notice) && <Text style={ui.notice}>{app.error || app.notice}</Text>}
    <View pointerEvents="box-none" style={s.bottom}><IconButton name={{ios: 'plus', android: 'add'}} label="대화 방식 선택" onPress={() => router.push('/actions')} size={30} /><View pointerEvents="box-none" style={s.right}>
      <IconButton name={{ios: 'bubble', android: 'chat_bubble_outline'}} label="글로 대화하기" onPress={() => void app.openChat()} disabled={app.restoring || app.busy} size={29} /><IconButton name={{ios: 'mic', android: 'mic'}} label={app.live ? '음성 대화로 돌아가기' : '음성 대화 시작'} onPress={() => void app.begin()} disabled={app.restoring || app.busy || app.state.phase === 'ending'} size={29} />
    </View></View></Animated.View>;
}
const s = StyleSheet.create({menuSymbol: {transform: [{scaleX: .88}, {scaleY: 1.28}]}, screen: {flex: 1}, brand: {fontSize: 25, color: t.text, fontWeight: '600', letterSpacing: -1.2}, center: {flex: 1}, caption: {position: 'absolute', bottom: 24, left: 24, right: 24, alignItems: 'center'}, bottom: {paddingHorizontal: 24, paddingTop: 24, paddingBottom: 28, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'}, right: {flexDirection: 'row', gap: 32}, live: {alignSelf: 'center', marginTop: 20, padding: 14, borderRadius: 24, backgroundColor: t.raised, gap: 9, alignItems: 'center', flexDirection: 'row'}, dot: {width: 5, height: 5, borderRadius: 3, backgroundColor: t.text}, liveText: {fontSize: 12, color: t.text}});
