import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useApp } from '../shell/AppProvider';
import { BackHeader, IconButton, Scene } from '../shell/components';
import { voice, type VoiceState } from './native';
import { styles as s } from './styles';
import { theme as t } from '../../ui/theme';
const labels: Record<VoiceState['phase'], string> = {
  idle: '무슨 이야기를\n나눠볼까요.', preparing: '잠시만요.\n연결하고 있어요.', listening: '듣고 있어요.',
  thinking: '이야기를\n생각하고 있어요.', speaking: '이야기하고 있어요.', ending: '대화를\n마무리하고 있어요.',
  ended: '다음 이야기도\n기다릴게요.', error: '다시\n이야기해 볼까요.',
};
const clock = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

export default function VoiceScreen() {
  const {state, live, busy, restoring, error, notice, begin, openChat} = useApp();
  return <Scene><BackHeader title="음성 대화"><IconButton name={{ios: 'line.3.horizontal', android: 'menu'}} label="메뉴 열기" onPress={() => router.push('/menu')} /></BackHeader>
      <View style={s.space} />
      <View style={s.conversation}>
        <View style={s.eyebrowRow}><View style={[s.dot, live && s.liveDot]} /><Text style={s.eyebrow}>{live ? `VOICE · ${clock(state.elapsed)}` : 'A MOMENT FOR YOU'}</Text></View>
        <Text style={s.heading} accessibilityLiveRegion="polite">{state.muted && state.phase === 'listening' ? '마이크가\n꺼져 있어요.' : labels[state.phase]}</Text>
        {state.caption ? <View style={s.captionBox}><Text style={s.captionLabel}>{state.captionRole === 'user' ? '나' : 'here'}</Text><Text numberOfLines={4} style={s.caption}>{state.caption}</Text></View> : <Text style={s.description}>하고 싶은 말이 있다면,{ '\n' }편하게 들려주세요.</Text>}
        {!!(error || state.message || notice) && <Text style={[s.notice, error ? s.error : null]} accessibilityLiveRegion="polite">{error || state.message || notice}</Text>}
        {!!state.storageWarning && <Text style={s.notice}>{state.storageWarning}</Text>}
      </View>
      <View style={s.controls}>
        <View style={s.controlSide}><IconButton name={{ios: 'bubble', android: 'chat_bubble_outline'}} label="글로 전환하기" onPress={() => void openChat()} /></View>
        <Pressable accessibilityRole="button" accessibilityLabel={live ? state.muted ? '마이크 켜기' : '마이크 끄기' : '음성 대화 시작'} disabled={busy || restoring || state.phase === 'preparing' || state.phase === 'ending'} onPress={() => {if (live) void voice.setMuted(!state.muted); else void begin();}} style={({pressed}) => [s.mic, state.muted && s.micMuted, pressed && s.pressed, (busy || restoring) && s.disabled]}>
          {busy || restoring || state.phase === 'preparing' || state.phase === 'ending' ? <ActivityIndicator color="#121212" /> : <SymbolView name={{ios: state.muted ? 'mic.slash.fill' : 'mic.fill', android: state.muted ? 'mic_off' : 'mic'}} tintColor={state.muted ? t.text : '#121212'} size={25} />}
        </Pressable>
        <View style={[s.controlSide, s.controlSideEnd]}><Pressable accessibilityRole="button" accessibilityLabel="대화 종료" disabled={!live || state.phase === 'ending'} onPress={() => void voice.stop()} style={({pressed}) => [s.end, !live && s.disabled, pressed && s.pressed]}><SymbolView name={{ios: 'xmark', android: 'close'}} size={23} tintColor={t.text} /></Pressable></View>
      </View>
      <Text style={s.footer}>{live ? state.phase === 'ending' ? '서버의 종료를 확인하고 있어요' : state.muted ? '마이크를 누르면 다시 들을 수 있어요' : '언제든 말을 이어가도 괜찮아요' : '마이크를 눌러 대화 시작'}</Text>

</Scene>;
}
