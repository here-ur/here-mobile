import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useApp } from '../shell/AppProvider';
import Animated, { FadeInDown, FadeOutDown, useAnimatedRef, useAnimatedStyle, useScrollOffset, useSharedValue } from 'react-native-reanimated';
import { IconButton, ui } from '../shell/components';
import { theme as t } from '../../ui/theme';
import { voice } from '../voice/voice';


export default function ChatScreen() {
  const {session} = useApp();
  return <AccountChatScreen key={session?.user.id ?? 'guest'} />;
}
function AccountChatScreen() {
  const app = useApp(); const {chat, chatState: state} = app;
  const [draft, updateDraft] = useState(() => chat?.getDraft() ?? '');
  function setDraft(value: string) { chat?.setDraft(value); updateDraft(value); }
  const [sending, setSending] = useState(false); const [error, setError] = useState('');
  const list = useAnimatedRef<ComponentRef<typeof ScrollView>>();
  const offset = useScrollOffset(list);
  const viewportHeight = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const bottomFadeStyle = useAnimatedStyle(() => {
    const remaining = contentHeight.value - viewportHeight.value - offset.value;
    return {opacity: Math.min(1, Math.max(0, remaining / 48))};
  });
  const topFadeStyle = useAnimatedStyle(() => ({opacity: Math.min(1, Math.max(0, offset.value / 48))}));
  const bottom = useRef(true), paging = useRef(false);
  useFocusEffect(useCallback(() => { void chat?.refresh(); }, [chat]));
  const footerHasNotice = Boolean(state.error || error || app.error || (state.pending && !state.sending) || state.warning || app.live || !app.session);
  const listBottomPadding = 18 + (footerHasNotice ? 0 : footerHeight);
  const locked = sending || state.sending || state.loading || !state.ready || !!state.pending || app.live;
  async function send() {
    if (locked || !draft.trim()) return;
    setSending(true); setError(''); const text = draft;
    try {
      if (!await app.ensureReady()) return;
      if (['preparing', 'listening', 'thinking', 'speaking'].includes((await voice.snapshot()).phase)) { setError('음성 대화를 마친 뒤 보내주세요.'); return; }
      bottom.current = true; setDraft('');
      if (!await chat?.send(text)) setDraft(text);
    }
    catch (e) { setError(e instanceof Error ? e.message : '대화를 확인해 주세요.'); }
    finally { setSending(false); }
  }
  function releasePending() {
    Alert.alert('다음 이야기를 보낼까요?', '이전 요청이 서버에서 처리됐을 수 있어요. 먼저 기록을 새로고침해 확인해 주세요. 계속하면 이전 메시지를 자동으로 재전송하지 않고 새 메시지를 보낼 수 있어요.', [{text: '취소', style: 'cancel'}, {text: '계속하기', onPress: () => void chat?.releasePending()}]);
  }
  function close() {
    Keyboard.dismiss();
    router.dismissTo('/');
  }
  return <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(140)} style={s.flex}>
    <View style={s.flex}>
      <Animated.ScrollView ref={list} style={s.flex} contentContainerStyle={[s.messages, {paddingBottom: listBottomPadding}]} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" maintainVisibleContentPosition={{minIndexForVisible: 0}}
        onLayout={e => {viewportHeight.value = e.nativeEvent.layout.height; if (bottom.current && !paging.current) list.current?.scrollToEnd({animated: false});}}
        onScroll={e => { const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent; bottom.current = contentSize.height-contentOffset.y-layoutMeasurement.height < 100; }} scrollEventThrottle={16}
        onContentSizeChange={(_, height) => {contentHeight.value = height; if (bottom.current && !paging.current) list.current?.scrollToEnd({animated: false});}}>
        {state.cursor && <Pressable disabled={state.loading} style={s.load} onPress={() => {paging.current = true; void chat?.refresh(true).finally(() => {paging.current = false;});}}><Text style={ui.secondary}>이전 대화 더 보기</Text></Pressable>}
        {state.loading && <ActivityIndicator color={t.secondary} style={s.load} />}
        {!state.messages.length && !state.loading && <View style={s.empty}><Text style={s.emptyTitle}>어떤 이야기든 좋아요.</Text><Text style={ui.secondary}>지금 떠오르는 말부터 적어보세요.</Text></View>}
        {state.messages.map((message, i) => {
          const previous = state.messages[i-1]; const divider = !previous || new Date(previous.at).toDateString() !== new Date(message.at).toDateString();
          return <View key={message.id}>{divider && <Text style={s.date}>{new Date(message.at).toLocaleDateString('ko-KR', {month: 'long', day: 'numeric'})}</Text>}<View style={[s.bubble, message.role === 'user' ? s.user : s.assistant]}><Text selectable style={[s.message, message.role === 'user' && s.userText]}>{message.content}</Text></View></View>;
        })}
        {state.sending && <View style={s.typing}><ActivityIndicator color={t.secondary} size="small" /><Text style={ui.secondary}>이야기를 생각하고 있어요</Text></View>}
      </Animated.ScrollView>
      <Animated.View pointerEvents="none" accessible={false} style={[s.edgeFade, s.topFade, topFadeStyle]} />
      <Animated.View pointerEvents="none" accessible={false} style={[s.edgeFade, s.bottomFade, bottomFadeStyle]} />
    </View>
    <View pointerEvents="box-none" style={footerHasNotice ? undefined : s.footer} onLayout={e => setFooterHeight(e.nativeEvent.layout.height)}>
      {!!(state.error || error || app.error) && <View style={s.feedback}><Text style={s.error}>{state.error || error || app.error}</Text><Pressable accessibilityRole="button" onPress={() => state.ready ? void chat?.refresh() : void chat?.load()} style={s.retry}><Text style={s.retryText}>기록 새로고침</Text></Pressable></View>}
      {state.pending && !state.sending && <Pressable onPress={releasePending} style={s.retry}><Text style={s.retryText}>확인 후 다음 이야기 보내기</Text></Pressable>}
      {!!state.warning && <Pressable onPress={() => void chat?.flush()} style={s.feedback}><Text style={s.error}>{state.warning}</Text><Text style={s.retryText}>저장 다시 시도</Text></Pressable>}
      {app.live && <Text style={ui.notice}>음성 대화를 마치면 글로 보낼 수 있어요.</Text>}
      {!app.session && <Pressable onPress={app.openAccount} style={s.retry}><Text style={s.retryText}>로그인하고 대화하기</Text></Pressable>}
      <View style={s.composer}><IconButton name={{ios: 'plus', android: 'add'}} label="대화 방식 선택" onPress={() => router.push('/actions')} size={24} />
        <View style={s.inputWrap}><TextInput autoFocus testID="chat-input" accessibilityLabel="메시지" value={draft} onChangeText={setDraft} placeholder="여기에 이야기해 주세요" placeholderTextColor={t.muted} multiline maxLength={8000} editable={!state.sending && !sending} style={s.input} /><IconButton name={{ios: 'xmark', android: 'close'}} label="채팅 닫기" onPress={close} size={17} /></View>
        {!!draft.trim() && <IconButton name={{ios: 'arrow.up', android: 'arrow_upward'}} label="메시지 보내기" onPress={() => void send()} disabled={locked} filled size={21} />}
        {!draft.trim() && <IconButton name={{ios: 'mic', android: 'mic'}} label="음성으로 전환하기" onPress={() => void app.begin()} disabled={state.sending || sending || app.state.phase === 'ending'} />}
      </View>
    </View>
  </Animated.View>;
}
const s = StyleSheet.create({
  flex: {flex: 1},
  edgeFade: {position: 'absolute', left: 0, right: 0, height: '36%', maxHeight: 144,
    backgroundImage: `linear-gradient(180deg, ${t.background} 0%, ${t.background}ef 12%, ${t.background}c7 28%, ${t.background}84 48%, ${t.background}43 68%, ${t.background}14 86%, ${t.background}00 100%)`},
  topFade: {top: 0},
  bottomFade: {bottom: 0, transform: [{rotate: '180deg'}]},
  footer: {position: 'absolute', bottom: 0, left: 0, right: 0},
  messages: {paddingTop: 8, paddingHorizontal: 18, flexGrow: 1}, empty: {flex: 1, justifyContent: 'center', gap: 14, paddingBottom: 40}, emptyTitle: {fontSize: 26, color: t.text, letterSpacing: -.8}, date: {fontSize: 11, color: t.muted, textAlign: 'center', marginTop: 24, marginBottom: 24},
  bubble: {maxWidth: '88%', paddingHorizontal: 17, paddingVertical: 13, marginBottom: 12, borderRadius: 22}, user: {backgroundColor: t.text, alignSelf: 'flex-end', borderBottomRightRadius: 6}, assistant: {backgroundColor: t.raised, alignSelf: 'flex-start', borderBottomLeftRadius: 6}, message: {fontSize: 16, lineHeight: 25, color: t.text}, userText: {color: t.ink}, typing: {flexDirection: 'row', gap: 10, paddingVertical: 18, alignItems: 'center'}, load: {padding: 16, alignItems: 'center'},
  composer: {paddingHorizontal: 12, paddingTop: 6, paddingBottom: 8, flexDirection: 'row', alignItems: 'flex-end', gap: 4}, inputWrap: {flex: 1, flexDirection: 'row', alignItems: 'flex-end', backgroundColor: t.raised, padding: 4, borderRadius: 28}, input: {flex: 1, minHeight: 44, maxHeight: 140, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12, fontSize: 16, lineHeight: 22, color: t.text},
  feedback: {paddingHorizontal: 24, paddingVertical: 8, gap: 4}, error: {color: t.danger, fontSize: 12, lineHeight: 18}, retry: {minHeight: 44, justifyContent: 'center', alignItems: 'center'}, retryText: {color: t.text, fontSize: 13, paddingVertical: 8},
});
