import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useApp } from '../shell/AppProvider';
import { IconButton, ui } from '../shell/components';
import { theme as t } from '../../ui/theme';
import { voice, type VoiceState } from './native';

const labels: Record<VoiceState['phase'], string> = {
  idle: '음성 대화', preparing: '연결 중', listening: '듣고 있어요', thinking: '생각 중',
  speaking: '말하는 중', ending: '종료 중', ended: '대화 종료', error: '연결을 확인해 주세요',
};
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export default function VoiceScreen() {
  const { state, live, busy, restoring, error, begin, endVoice, openChat } = useApp();
  const ending = state.phase === 'ending';
  const connecting = state.phase === 'preparing';
  const status = state.muted && live && !connecting && !ending ? '마이크 꺼짐' : labels[state.phase];
  const home = () => router.dismissTo('/');
  function end() {
    // stop() disconnects local media before reconciling the call with the server.
    endVoice();
    home();
  }
  return <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(120)} style={s.screen} pointerEvents="box-none">
    <View style={s.header}>
      <IconButton name={{ios: 'chevron.down', android: 'keyboard_arrow_down'}} label={live ? '통화 유지하고 홈으로' : '홈으로'} onPress={home} />
      <Text accessibilityLiveRegion="polite" style={s.status}>{status}</Text>
      <Text style={s.time}>{live ? clock(state.elapsed) : ''}</Text>
    </View>
    <View style={s.space} pointerEvents="none" />
    {!!state.caption && <View style={s.caption}><Text numberOfLines={4} style={s.words}>{state.caption}</Text></View>}
    {!!(error || state.message || state.storageWarning) && <Text style={ui.notice}>{error || state.message || state.storageWarning}</Text>}
    <View style={s.dock}>
      <IconButton name={{ios: 'bubble', android: 'chat_bubble_outline'}} label="글로 전환하기" onPress={() => void openChat()} disabled={ending} />
      <View style={s.pill}>
        <Pressable accessibilityRole="button" accessibilityLabel="대화 종료" onPress={end} style={({pressed}) => [ui.icon, pressed && ui.pressed]}>
          <SymbolView name={{ios: 'phone.down.fill', android: 'call_end'}} tintColor={t.danger} size={24} />
        </Pressable>
        <IconButton name={{ios: state.muted ? 'mic.slash' : 'mic', android: state.muted ? 'mic_off' : 'mic'}}
          label={live ? state.muted ? '마이크 켜기' : '마이크 끄기' : '음성 대화 시작'}
          disabled={connecting || ending || busy || restoring} onPress={() => live ? void voice.setMuted(!state.muted) : void begin()} />
      </View>
    </View>
  </Animated.View>;
}

const s = StyleSheet.create({
  screen: {flex: 1}, header: {height: 68, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  space: {flex: 1}, status: {fontSize: 14, color: t.text}, time: {width: 48, textAlign: 'right', color: t.secondary, fontSize: 12, fontVariant: ['tabular-nums']},
  caption: {alignSelf: 'center', marginHorizontal: 24, marginBottom: 8, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 16, backgroundColor: t.surface},
  words: {fontSize: 16, lineHeight: 23, textAlign: 'center', color: t.text},
  dock: {height: 100, paddingHorizontal: 24, paddingBottom: 4, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 16},
  pill: {flexDirection: 'row', borderRadius: 26, padding: 2, backgroundColor: t.raised},
});
