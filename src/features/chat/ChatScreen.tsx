import { usePresentedScreen } from '../shell/usePresentedScreen';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, FlatList, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { GestureDetector, useNativeGesture, usePanGesture } from 'react-native-gesture-handler';
import { router } from 'expo-router';
import { ThinkingIndicator } from '../../ui/ThinkingIndicator';
import { MessageBubble } from './MessageBubble';
import { conversationDate, startsLocalDay } from './conversation-date';
import type { ChatMessage } from './client';
import { useApp } from '../shell/AppProvider';
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton, ui } from '../shell/components';
import { theme as t } from '../../ui/theme';
import { voice } from '../voice/voice';


export default function ChatScreen() {
  const {session, chat, consent, restoring, requestConsent, presentConversation, cancelEntry} = useApp();
  const {presented, onLayout} = usePresentedScreen();
  const enter = useEffectEvent(() => presentConversation('/chat'));
  useEffect(() => () => cancelEntry('/chat'), [cancelEntry]);
  const [access, setAccess] = useState<{reader: typeof consent; allowed: boolean; error?: string}>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!presented || restoring) return;
    if (!consent) { void enter(); return; }
    let active = true;
    void consent.check().then(async allowed => {
      if (!active) return;
      setAccess({reader: consent, allowed});
      if (!allowed) { await enter(); requestConsent(); return; }
      await enter();
      if (active) void chat?.refresh();
    }).catch(() => {
      if (active) setAccess({reader: consent, allowed: false, error: '대화 이용 동의를 확인하지 못했어요.'});
    });
    return () => { active = false; };
  }, [chat, consent, restoring, requestConsent, cancelEntry, retry, presented]);
  if (consent && !consent.previouslyApproved() && !(access?.reader === consent && access.allowed)) {
    const result = access?.reader === consent ? access : undefined;
    return <View style={s.flex} onLayout={onLayout}>
      <View style={ui.header}><IconButton name={{ios:'xmark', android:'close'}} label="채팅 닫기" onPress={() => { cancelEntry('/chat'); router.dismissTo('/'); }} /></View>
      {result ? <Pressable style={s.retry} onPress={() => setRetry(n => n+1)}><Text style={ui.secondary}>{result.error ?? '동의하고 채팅 열기'}</Text></Pressable> : <ActivityIndicator color={t.secondary} />}
    </View>;
  }
  return <View style={s.flex} onLayout={onLayout}><AccountChatScreen key={session?.user.id ?? 'guest'} presented={presented} /></View>;
}
function AccountChatScreen({presented}: {presented: boolean}) {
  const app = useApp(); const {chat, chatState: state} = app;
  const [draft, updateDraft] = useState(() => chat?.getDraft() ?? '');
  function setDraft(value: string) { chat?.setDraft(value); updateDraft(value); }
  const [openedAt] = useState(() => performance.now());
  const submitting = useRef(false);
  const [sending, setSending] = useState(false); const [error, setError] = useState('');
  const list = useRef<FlatList<ChatMessage>>(null);
  // Keep new bubbles above the composer until the reader starts browsing history.
  const followReply = useRef(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const newestFirst = useMemo(() => presented ? [...state.messages, ...state.queued].reverse() : [], [presented, state.messages, state.queued]);
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const offset = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const canLoadOlder = Boolean(state.cursor && !state.loading && !state.sending);
  function loadOlder() {
    if (chat?.snapshot().cursor) void chat.refresh(true);
  }
  const listGesture = useNativeGesture();
  const atOldestOnTouch = useRef(false);
  const pullHistory = usePanGesture({
    enabled: canLoadOlder, runOnJS: true, simultaneousWith: listGesture,
    activeOffsetY: 12, failOffsetX: [-30, 30],
    onBegin: () => {
      atOldestOnTouch.current = contentHeight.value - viewportHeight.value - offset.value <= 8;
    },
    onDeactivate: event => {
      if (!event.canceled && atOldestOnTouch.current && event.translationY >= 48) loadOlder();
    },
  });
  const onScroll = useAnimatedScrollHandler(e => { offset.value = e.contentOffset.y; });
  // The inverted list settles after the composer and its first batch have been measured.
  const historyStyle = useAnimatedStyle(() => ({
    opacity: withTiming(footerHeight > 0 && viewportHeight.value > 0 && contentHeight.value > 0 ? 1 : 0,
      {duration: reduced ? 0 : 150}),
  }));
  const topFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, (contentHeight.value - viewportHeight.value - offset.value) / 48)),
  }));
  const bottomFadeStyle = useAnimatedStyle(() => ({opacity: Math.min(1, Math.max(0, offset.value / 48))}));
  useEffect(() => {
    if (presented && chat) input.current?.focus();
  }, [presented, chat]);
  const paused = !state.sending && !state.pending && state.queued.length > 0;
  const footerHasNotice = Boolean(paused || state.error || error || app.error || (state.pending && !state.sending) || state.warning || app.live || !app.session);
  const listBottomPadding = 8 + (footerHasNotice ? 0 : footerHeight);
  const locked = sending || state.loading || !state.ready || (!!state.pending && !state.sending) || app.live;
  async function send(resume = false) {
    if (submitting.current || locked || (resume ? !paused : paused || !draft.trim())) return;
    submitting.current = true;
    const text = draft;
    setSending(true); setError(''); if (!resume) setDraft('');
    let accepted = false;
    try {
      if (!await app.ensureReady()) return;
      if (['preparing', 'listening', 'thinking', 'speaking'].includes((await voice.snapshot()).phase)) { setError('음성 대화를 마친 뒤 보내주세요.'); return; }
      followReply.current = true;
      list.current?.scrollToOffset({offset: 0, animated: false});
      if (resume) chat?.resumeQueue();
      else accepted = chat?.enqueue(text) ?? false;
    }
    catch (e) { setError(e instanceof Error ? e.message : '대화를 확인해 주세요.'); }
    finally {
      if (!accepted && !resume) {
        const newer = chat?.getDraft();
        setDraft(newer ? text + '\n' + newer : text);
      }
      submitting.current = false; setSending(false);
    }
  }
  function releasePending() {
    Alert.alert('다음 이야기를 보낼까요?', '이전 요청이 서버에서 처리됐을 수 있어요. 먼저 기록을 새로고침해 확인해 주세요. 계속하면 이전 메시지를 자동으로 재전송하지 않고 새 메시지를 보낼 수 있어요.', [{text: '취소', style: 'cancel'}, {text: '계속하기', onPress: () => void chat?.releasePending()}]);
  }
  function close() {
    app.cancelEntry('/chat');
    Keyboard.dismiss();
    router.dismissTo('/');
  }
  return <View style={s.flex}>
    <View style={s.flex}>
      {presented && <GestureDetector gesture={pullHistory}><View style={s.flex} collapsable={false}><GestureDetector gesture={listGesture}><Animated.FlatList ref={list} data={newestFirst} inverted keyExtractor={message => message.id}
        initialNumToRender={8} maxToRenderPerBatch={8} windowSize={7}
        style={[s.flex, historyStyle]} contentContainerStyle={[s.messages, {paddingTop: listBottomPadding}]}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
        maintainVisibleContentPosition={{minIndexForVisible: 0, autoscrollToTopThreshold: 80}}
        onLayout={e => {viewportHeight.value = e.nativeEvent.layout.height;}}
        onScrollBeginDrag={() => {followReply.current = false;}}
        onContentSizeChange={(_, height) => {
          contentHeight.value = height;
          if (followReply.current) requestAnimationFrame(() => {
            if (followReply.current) list.current?.scrollToOffset({offset: 0, animated: false});
          });
        }}
        onScroll={onScroll} scrollEventThrottle={16}
        ListHeaderComponent={state.sending && state.pending ? <View style={s.typing}><ThinkingIndicator textStyle={s.message} /></View> : undefined}
        ListFooterComponent={<>
          {state.cursor && <Pressable accessibilityRole="button" accessibilityLabel="이전 대화 더 보기"
            accessibilityHint="누르거나 아래로 당겨 이전 대화를 불러와요" disabled={!canLoadOlder} onPress={loadOlder}
            style={({pressed}) => [s.historyAction, pressed && ui.pressed]}>
            {state.loading ? <ActivityIndicator color={t.text} /> : <SymbolView name={{ios: 'hand.draw', android: 'swipe_down'}} tintColor={t.text} size={24} />}
            <Text style={s.historyLabel}>{state.loading ? '불러오는 중…' : '당겨서 이전 대화 보기'}</Text>
          </Pressable>}
          {state.loading && !state.cursor && <ActivityIndicator color={t.secondary} style={s.load} />}
        </>}
        ListEmptyComponent={state.loading ? undefined : <View style={s.empty}><Text style={s.emptyTitle}>어떤 이야기든 좋아요.</Text><Text style={ui.secondary}>지금 떠오르는 말부터 적어보세요.</Text></View>}
        renderItem={({item: message, index}) => {
          const previous = newestFirst[index+1];
          const stamp = startsLocalDay(message.at, previous?.at) ? conversationDate(message.at) : null;
          const arrivedAt = chat?.arrivalTime(message);
          const rowSpacing = stamp ? s.newConversation : previous?.role === message.role ? s.sameSpeaker : s.nextSpeaker;
          return <View style={previous && rowSpacing}>
            {stamp && <View style={s.dateBadge}>
              <Text style={s.dateTime}><Text style={s.dateDay}>{stamp.day}</Text> {stamp.time}</Text>
            </View>}
          <MessageBubble message={message}
            question={previous?.role === 'user' ? previous.content : undefined}
            arrivedAt={arrivedAt !== undefined && arrivedAt >= openedAt && (index === 0 || message.role === 'user') ? arrivedAt : undefined}
            bubbleStyle={[s.bubble, message.role === 'user' ? s.user : s.assistant]}
            textStyle={[s.message, message.role === 'user' && s.userText]} />
          {index < state.queued.length && (paused
            ? <Pressable accessibilityRole="button" onPress={() => void chat?.discardWaiting(message.id)} hitSlop={8} style={s.cancelWaiting}><Text style={s.waiting}>전송 취소</Text></Pressable>
            : <Text style={s.waiting}>전송 대기</Text>)}</View>;
        }} /></GestureDetector></View></GestureDetector>}
      <Animated.View pointerEvents="none" style={[s.edgeCap, {bottom: '100%', height: insets.top}, topFadeStyle]} />
      <Animated.View pointerEvents="none" accessible={false} style={[s.edgeFade, s.topFade, topFadeStyle]} />
      <Animated.View pointerEvents="none" accessible={false} style={[s.edgeFade, s.bottomFade, bottomFadeStyle]} />
      <Animated.View pointerEvents="none" style={[s.edgeCap, {top: '100%', height: insets.bottom + (footerHasNotice ? footerHeight : 0)}, bottomFadeStyle]} />
    </View>
    <View pointerEvents="box-none" style={footerHasNotice ? undefined : s.footer} onLayout={e => setFooterHeight(e.nativeEvent.layout.height)}>
      {!!(state.error || error || app.error) && <View style={s.feedback}><Text style={s.error}>{state.error || error || app.error}</Text><Pressable accessibilityRole="button" onPress={() => state.ready ? void chat?.refresh() : void chat?.load()} style={s.retry}><Text style={s.retryText}>기록 새로고침</Text></Pressable></View>}
      {state.pending && !state.sending && <Pressable onPress={releasePending} style={s.retry}><Text style={s.retryText}>확인 후 다음 이야기 보내기</Text></Pressable>}
      {paused && <Pressable disabled={locked} onPress={() => void send(true)} style={s.retry}><Text style={s.retryText}>대기 중인 메시지 보내기</Text></Pressable>}
      {!!state.warning && <Text accessibilityLiveRegion="polite" style={s.error}>{state.warning}</Text>}
      {app.live && <Text style={ui.notice}>음성 대화를 마치면 글로 보낼 수 있어요.</Text>}
      {!app.session && <Pressable onPress={app.openAccount} style={s.retry}><Text style={s.retryText}>로그인하고 대화하기</Text></Pressable>}
      <View style={s.composer}>
        <View style={s.outerAction}><IconButton name={{ios: 'plus', android: 'add'}} label="대화 방식 선택" onPress={() => router.push('/actions')} size={24} /></View>
        <View style={s.inputWrap}><View style={s.inputBox}>
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text style={[s.inputType, s.measureDraft]}>{draft + '\u200b'}</Text>
          </View>
          <TextInput ref={input} testID="chat-input" accessibilityLabel="메시지" value={draft} onChangeText={setDraft} placeholder="여기에 이야기해 주세요" placeholderTextColor={t.muted} multiline maxLength={8000} style={[StyleSheet.absoluteFill, s.inputType]} /></View><IconButton name={{ios: 'xmark', android: 'close'}} label="채팅 닫기" onPress={close} size={17} /></View>
        <View style={s.outerAction}>{draft.trim()
          ? <IconButton name={{ios: 'arrow.up', android: 'arrow_upward'}} label="메시지 보내기" onPress={() => void send()} disabled={locked || paused} filled size={21} />
          : <IconButton name={{ios: 'mic', android: 'mic'}} label="음성으로 전환하기" onPress={() => void app.begin()} disabled={state.sending || sending || app.state.phase === 'ending'} />}
        </View>
      </View>
    </View>
  </View>;
}
const composerInset = 4;
const chatGutter = 16;
const s = StyleSheet.create({
  flex: {flex: 1},
  edgeCap: {position: 'absolute', left: 0, right: 0, backgroundColor: t.background},
  edgeFade: {position: 'absolute', left: 0, right: 0, height: '36%', maxHeight: 144,
    backgroundImage: `linear-gradient(180deg, ${t.background} 0%, ${t.background}ef 12%, ${t.background}c7 28%, ${t.background}84 48%, ${t.background}43 68%, ${t.background}14 86%, ${t.background}00 100%)`},
  topFade: {top: 0},
  bottomFade: {bottom: 0, transform: [{rotate: '180deg'}]},
  footer: {position: 'absolute', bottom: 0, left: 0, right: 0},
  cancelWaiting: {alignSelf: 'flex-end', paddingVertical: 6},
  waiting: {alignSelf: 'flex-end', fontSize: 12, color: t.secondary, marginTop: 4},
  typing: {paddingVertical: 18},
  messages: {paddingBottom: 8, paddingHorizontal: chatGutter, flexGrow: 1}, empty: {flex: 1, justifyContent: 'center', gap: 14, paddingBottom: 40}, emptyTitle: {fontSize: 26, color: t.text, letterSpacing: -.8},
  historyAction: {alignSelf: 'center', alignItems: 'center', gap: 6, padding: 8, marginBottom: 8},
  historyLabel: {overflow: 'hidden', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: 'rgba(28, 24, 22, .65)', color: t.text, fontSize: 13},
  sameSpeaker: {marginTop: 6}, nextSpeaker: {marginTop: 12}, newConversation: {marginTop: 24},
  dateBadge: {alignSelf: 'center', backgroundColor: 'rgba(28, 24, 22, .65)', borderRadius: 9, maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 6, marginBottom: 12},
  dateTime: {color: t.text, fontSize: 13, lineHeight: 18, textAlign: 'center'}, dateDay: {fontWeight: '600'},
  bubble: {maxWidth: '88%', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 22}, user: {backgroundColor: t.text, alignSelf: 'flex-end', borderBottomRightRadius: 6}, assistant: {backgroundColor: t.raised, alignSelf: 'flex-start', borderBottomLeftRadius: 6}, message: {fontSize: 16, lineHeight: 25, color: t.text}, userText: {color: t.ink}, load: {padding: 16, alignItems: 'center'},
  composer: {paddingHorizontal: chatGutter, paddingTop: 8, paddingBottom: 8, flexDirection: 'row', alignItems: 'flex-end', gap: 8},
  outerAction: {paddingBottom: composerInset},
  inputWrap: {flex: 1, flexDirection: 'row', alignItems: 'flex-end', backgroundColor: t.raised, padding: composerInset, borderRadius: 28},
  inputBox: {flex: 1, alignSelf: 'center', minHeight: 44, maxHeight: 140, overflow: 'hidden'},
  measureDraft: {opacity: 0},
  inputType: {paddingHorizontal: 14, paddingTop: Platform.OS === 'ios' ? 11 : 12, paddingBottom: Platform.OS === 'ios' ? 13 : 12, fontSize: 16, lineHeight: 22, color: t.text},
  feedback: {paddingHorizontal: 24, paddingVertical: 8, gap: 4}, error: {color: t.danger, fontSize: 12, lineHeight: 18}, retry: {minHeight: 44, justifyContent: 'center', alignItems: 'center'}, retryText: {color: t.text, fontSize: 13, paddingVertical: 8},
});
