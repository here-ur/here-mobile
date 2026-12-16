import { randomUUID } from 'expo-crypto';
import { accountFirstRun, type FirstRun } from '../onboarding/first-run';
import { Questionnaire, type QuestionnaireData, type Answers } from '../onboarding/Questionnaire';
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import type { Session } from '@supabase/supabase-js';
import { auth, api } from '../../services/auth';
import { signInWithKakao } from '../../services/social-auth';
import { appConfig } from '../../config';
import { diagnostics } from '../voice/diagnostics';
import { initialVoice, voice, type VoiceState } from '../voice/native';
import { conversationConsent } from '../auth/conversation-consent';
import { MEMORY_CONSENT_DETAILS, MEMORY_CONSENT_VERSION, MEMORY_CONSENT_NOTE } from '../auth/consent-copy';
import { theme as t } from '../../ui/theme';
import { styles as s } from '../voice/styles';
import { createChat } from '../chat/service';
import { emptyChat, type ChatClient, type ChatState } from '../chat/client';

type ConversationTarget = '/voice' | '/chat';
type AppContextValue = { checkingFirstRun:boolean; firstRunScreen: ReactNode; consent: ReturnType<typeof conversationConsent> | null; requestConsent(): void; menuSheet: ReactNode; session: Session | null; restoring: boolean; state: VoiceState; live: boolean; busy: boolean; error: string; notice: string; chat: ChatClient | null; chatState: ChatState; restartOnboarding():void; openAccount(): void; endVoice(): void; begin(): void; openChat(firstMessage?: string): void; presentConversation(target: ConversationTarget): Promise<void> | void; cancelEntry(target: ConversationTarget): void; ensureReady(): Promise<Session | null> };
const AppContext = createContext<AppContextValue | null>(null);
const emptySnapshot = () => emptyChat;
const emptySubscribe = () => () => {};
export function useApp() { const value = useContext(AppContext); if (!value) throw new Error('AppProvider missing'); return value; }
export function AppProvider({children}: {children: ReactNode}) {
  const [state, setState] = useState(initialVoice);
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(Boolean(auth));
  const [sheet, setSheet] = useState<'account' | 'questions' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [consents, setConsents] = useState([false, false]);
  const [expanded, setExpanded] = useState<number | null>(null);

  const epoch = useRef(0);
  const path = usePathname();
  const live = ['preparing', 'listening', 'thinking', 'speaking'].includes(state.phase);

  const voiceReserved = live || state.phase === 'ending';
  const userId = session?.user.id;
  const chat = useMemo(() => userId ? createChat(userId) : null, [userId]);
  const chatState = useSyncExternalStore(chat?.subscribe ?? emptySubscribe, chat?.snapshot ?? emptySnapshot);
  const token = session?.access_token;
  const consent = useMemo(() => token ? conversationConsent(async () =>
    (await api('/api/memory-consent', token)).required) : null, [token]);
  const [gate,setGate] = useState<FirstRun|null>(null);
  const [retry,setRetry] = useState(0);
  const [form,setForm] = useState<QuestionnaireData|null>(null);
  const [restartId,setRestartId] = useState<string>();
  const currentUser = useRef(userId);
  useEffect(()=>{ currentUser.current = userId; },[userId]);
  const ready = Boolean(userId && gate?.userId === userId && gate.phase === 'ready');
  useEffect(() => {
    if (!ready || !chat) return;
    void chat.load();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') void chat.flush();
    });
    return () => subscription.remove();
  }, [chat, ready]);
  useEffect(() => () => chat?.dispose(), [chat]);
  const readFirstRun = useEffectEvent(async (id:string): Promise<FirstRun> => {
    if (!consent || !token) throw Error('로그인 상태를 다시 확인해 주세요.');
    return accountFirstRun(id, consent.check, () => api('/api/onboarding?form=3',token));
  });
  useEffect(()=>{
    if (!userId) return;
    let active = true;
    void readFirstRun(userId).then(result=>{
      if (!active) return;
      if (result.phase === 'consent') { setConsents([false,false]); setExpanded(null); }
      setGate(result);
    }).catch(e=>{
      if (active) setGate({userId,phase:'error',message:e instanceof Error ? e.message : '계정 정보를 확인하지 못했어요.'});
    });
    return ()=>{active=false;};
  },[userId,retry]);
  const requestConsent = useCallback(() => {
    if (!userId) return;
    setConsents([false,false]); setExpanded(null); setSheet(null); setGate({userId,phase:'consent'});
  },[userId]);
  async function editQuestions(restart = false) {
    const next = await currentSession();
    const data = await api('/api/onboarding?form=3', next.access_token);
    if (currentUser.current !== next.user.id) return;
    if (data.enabled === false) throw Error('현재 온보딩 답변을 수정할 수 없어요.');
    setRestartId(restart ? randomUUID() : undefined);
    setForm(restart ? {...data, answers:null, details:{}} : data); setSheet('questions');
  }
  async function ensureReady() {
    if (!ready || restoring || busy) return null;
    if (!session || !consent) { setSheet('account'); return null; }
    const version = epoch.current;
    const next = await currentSession();
    if (version !== epoch.current || next.user.id !== userId) return null;
    const approved = next.access_token === token ? await consent.check()
      : (await api('/api/memory-consent', next.access_token)).required === false;
    if (version !== epoch.current) return null;
    if (!approved) { requestConsent(); return null; }
    return next;
  }
  function showConversation(target: '/voice' | '/chat') {
    if (path === target) return;
    if (path === '/chat' || path === '/voice') router.replace(target);
    else router.navigate(target);
  }
  const entry = useRef<{target: ConversationTarget; firstMessage?: string} | null>(null);
  function openChat(firstMessage?: string) {
    function enter() {
      if (path !== '/chat') chat?.beginVisit();
      entry.current = {target: '/chat', firstMessage};
      showConversation('/chat');
    }
    if (live) {
      Alert.alert('음성 대화를 마칠까요?', '음성 대화를 마친 뒤 글로 이어서 이야기할 수 있어요.', [
        {text: '취소', style: 'cancel'}, {text: '마치고 채팅', onPress: () => { endVoice(); enter(); }},
      ]);
    } else enter();
  }
  const pendingTarget = useRef<ConversationTarget|null>(null);
  const chatEntered = useRef(false);
  const cancelEntry = useCallback((target: ConversationTarget) => {
    if (target === '/chat') chatEntered.current = false;
    if (pendingTarget.current === target) pendingTarget.current = null;
    if (entry.current?.target === target) entry.current = null;
  }, []);
  async function presentConversation(target: ConversationTarget) {
    const directChat = target === '/chat' && !chatEntered.current && !sheet;
    const pending = entry.current ?? (directChat ? {target, firstMessage:undefined} : null);
    if (pending?.target !== target || restoring || busy) return;
    if (target === '/chat') chatEntered.current = true;
    entry.current = null;
    // Voice checks fresh consent and quota in parallel with ICE before opening the microphone.
    if (target === '/voice') {
      pendingTarget.current = null;
      if (ready && !live) await startVoice();
      return;
    }
    pendingTarget.current = target;
    const version = epoch.current;
    try {
      const next = await ensureReady();
      if (!next || pendingTarget.current !== target || version !== epoch.current || currentUser.current !== next.user.id) return;
      pendingTarget.current = null;
      if (pending.firstMessage) { await sendFocus(pending.firstMessage); return; }
      await chat?.openGreeting();
    } catch (e) { setError(e instanceof Error ? e.message : '대화를 열지 못했어요.'); }
  }
  async function finishQuestions(answers:Answers,details:Record<string,string>) {
    const next = await currentSession();
    if (next.user.id !== userId) throw Error('계정을 다시 확인해 주세요.');
    const cleaned = {...answers,name:answers.name.map(v=>v.trim())};
    await api('/api/onboarding',next.access_token,{version:2,answers:cleaned,details,restartId:sheet === 'questions' ? restartId : undefined});
    if (currentUser.current !== next.user.id) return;
    if (sheet === 'questions' && restartId) router.dismissTo('/');
    setRestartId(undefined); setForm(null); setSheet(null); setGate({userId:next.user.id,phase:'ready'});
  }
  async function sendFocus(text: string) {
    try {
      if (!await ensureReady() || !chat) return;
      const phase = (await voice.snapshot()).phase;
      if (['preparing', 'listening', 'thinking', 'speaking'].includes(phase)) {
        setError('음성 대화를 마친 뒤 초점으로 이야기할 수 있어요.'); return;
      }
      if (!await chat.send(text)) setError('채팅에서 이전 대화 상태를 먼저 확인해 주세요.');
    } catch (e) { setError(e instanceof Error ? e.message : '메시지를 보내지 못했어요.'); }
  }
  useEffect(() => {
    const sub = voice.addListener('onState', setState);
    void voice.snapshot().then(setState);
    const app = AppState.addEventListener('change', next => { if (next === 'active') void voice.snapshot().then(setState); });
    if (!auth) { return () => { sub.remove(); app.remove(); }; }
    void auth.auth.getSession().then(({data, error: e}) => {
      if (e) setError('로그인을 복원하지 못했어요. 잠금 해제 후 다시 열어 주세요.');
      setSession(data.session); setRestoring(false);
      if (data.session) void voice.recover(appConfig.apiBaseUrl, data.session.access_token, data.session.user.id);
    }).catch(() => { setError('인증 저장소를 열지 못했어요. 앱을 다시 열어 주세요.'); setRestoring(false); });
    const {data} = auth.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (next && event === 'TOKEN_REFRESHED') void voice.refreshCredentials(appConfig.apiBaseUrl, next.access_token, next.user.id, next.expires_at ?? 0);
      if (event === 'SIGNED_OUT') { setGate(null); setConsents([false,false]); setForm(null); setSheet(null); entry.current = null; epoch.current += 1; void voice.stop(); }
    });
    return () => { sub.remove(); app.remove(); data.subscription.unsubscribe(); };
  }, []);

  async function currentSession() {
    if (!auth) throw new Error('로그인 연결 설정이 필요해요.');
    let {data, error: e} = await auth.auth.getSession();
    if (e) throw e;
    if (!data.session) { setSheet('account'); throw new Error('로그인하면 대화를 시작할 수 있어요.'); }
    if ((data.session.expires_at ?? 0) - Date.now() / 1000 < 600) {
      const next = await auth.auth.refreshSession(); if (next.error) throw next.error; data = next.data;
    }
    if (!data.session) throw new Error('로그인을 다시 확인해 주세요.');
    return data.session;
  }
  function begin() {
    if (!live) {
      if (!busy) diagnostics.begin();
      // Let start claim the local offer before navigating away from Home.
      entry.current = {target: '/voice'};
      void presentConversation('/voice');
    }
    showConversation('/voice');
  }
  async function startVoice() {
    if (busy || restoring || state.phase === 'ending') return;
    if (chat?.snapshot().sending) { setError('글 답변이 끝난 뒤 음성으로 전환할 수 있어요.'); return; }
    if (live) return;
    setError(''); setNotice('');
    if (!session) { setSheet('account'); return; }
    setBusy(true); const version = epoch.current;
    try {
      const next = (session.expires_at ?? 0) > Date.now() / 1000 + 600 ? session : await currentSession();
      if (version !== epoch.current || next.user.id !== userId) return;
      if (chat?.snapshot().sending) { setError('글 답변이 끝난 뒤 음성으로 전환할 수 있어요.'); return; }
      void voice.start(appConfig.apiBaseUrl, next.access_token, next.user.id, next.expires_at ?? 0, () => {
        if (version === epoch.current) requestConsent();
      }).catch(e => { if (version === epoch.current) setError(e instanceof Error ? e.message : '연결을 다시 확인해 주세요.'); });
    } catch (e) { if (version === epoch.current) setError(e instanceof Error ? e.message : '연결을 다시 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  function endVoice() {
    cancelEntry('/voice');
    epoch.current += 1;
    void voice.stop().catch(() => setError('음성 대화 종료를 확인해 주세요.'));
  }
  async function login() {
    if (!auth || busy || voiceReserved) return;
    setBusy(true); setError('');
    try {
      const email = identity.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Here에 가입한 이메일 주소를 입력해 주세요.');
      const {data, error: e} = await auth.auth.signInWithPassword({email, password});
      if (e) throw new Error(e.code === 'invalid_credentials' ? '이메일과 비밀번호를 확인해 주세요.' : e.code === 'email_not_confirmed' ? '가입 메일에서 이메일 인증을 먼저 완료해 주세요.' : '로그인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'); if (!data.session) throw new Error('로그인을 확인하지 못했어요.');
      setPassword(''); setSheet(null); setNotice('');
      await voice.recover(appConfig.apiBaseUrl, data.session.access_token, data.session.user.id);
    } catch (e) { setError(e instanceof Error ? e.message : '로그인을 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  async function kakaoLogin() {
    if (busy || voiceReserved) return;
    setBusy(true); setError('');
    try {
      if (await signInWithKakao()) {
        const next = await currentSession();
        setSheet(null); setNotice('');
        await voice.recover(appConfig.apiBaseUrl, next.access_token, next.user.id);
      }
    } catch (e) { setError(e instanceof Error ? e.message : '카카오 로그인을 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  async function agree() {
    if (!consents.every(Boolean) || busy) return;
    setBusy(true); setError('');
    try {
      const next = await currentSession();
      await api('/api/memory-consent', next.access_token, {version: MEMORY_CONSENT_VERSION, privacy: true, sensitive: true});
      if (next.access_token === token) consent?.accepted();
      if (currentUser.current !== next.user.id) return;
      setGate(null); setRetry(n=>n+1);
    } catch (e) { setError(e instanceof Error ? e.message : '동의를 저장하지 못했어요.'); }
    finally { setBusy(false); }
  }
  function logout() {
    if (voiceReserved || chat?.snapshot().sending) return;
    Alert.alert('로그아웃할까요?', '저장 대기 중인 음성 기록은 기기에 암호화해 보관하고, 같은 계정으로 돌아왔을 때만 전송해요.', [
      {text: '취소', style: 'cancel'}, {text: '로그아웃', onPress: () => { void (async () => {
        epoch.current += 1; await voice.reset(); await auth?.auth.signOut({scope: 'local'});
        setSession(null); setState(initialVoice); setSheet(null); setNotice(''); setError('');
      })().catch(() => setError('로그아웃을 완료하지 못했어요. 다시 시도해 주세요.')); }},
    ]);
  }

  function closeSheet() {
    setForm(null); setSheet(null);
  }
  const firstConsent = !!userId && gate?.userId === userId && gate.phase === 'consent';
  const accountContent = <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {ready && <View style={s.handle} />}<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.sheetContent}>
          <View style={s.sheetTop}><Text style={s.sheetTitle}>{firstConsent ? '이야기를 시작하기 전에' : session ? '내 계정' : 'Here에 오신 걸 환영해요'}</Text>{ready && <Pressable accessibilityRole="button" accessibilityLabel="닫기" disabled={busy} style={s.iconButton} onPress={closeSheet}><SymbolView name={{ios: 'xmark', android: 'close'}} tintColor={t.secondary} size={19} /></Pressable>}</View>
          {firstConsent ? <>
            <Text style={s.sheetDescription}>대화를 이어가고 기억하기 위해{ '\n' }아래 내용을 확인해 주세요.</Text>
            {['개인정보 수집·이용 동의', '민감정보 처리 동의'].map((label, i) => <View key={label} style={s.consentGroup}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{checked: consents[i]}} onPress={() => setConsents(prev => prev.map((v,j) => i === j ? !v : v))} style={s.consentRow}><SymbolView name={{ios: consents[i] ? 'checkmark.circle.fill' : 'circle', android: consents[i] ? 'check_circle' : 'radio_button_unchecked'}} tintColor={consents[i] ? t.text : t.muted} size={24} /><Text style={s.consentLabel}>{label} (필수)</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => setExpanded(expanded === i ? null : i)} style={s.detailButton}><Text style={s.link}>{expanded === i ? '내용 접기' : '내용 보기'}</Text></Pressable>
              {expanded === i && MEMORY_CONSENT_DETAILS[i].map(([title, text]) => <View key={title} style={s.detail}><Text style={s.detailTitle}>{title}</Text><Text style={s.detailText}>{text}</Text></View>)}
            </View>)}
            <Text style={s.detailText}>{MEMORY_CONSENT_NOTE}</Text><Action title="동의하고 계속" disabled={!consents.every(Boolean) || busy} busy={busy} onPress={() => void agree()} /><Action title="다른 계정으로 로그인" disabled={busy} onPress={logout}/>
          </> : session ? <>
            <Text style={s.sheetDescription}>{session.user.email || session.user.phone || '로그인한 계정'}</Text>
            <View style={s.infoCard}><Text style={s.detailTitle}>이어서 이야기해요</Text><Text style={s.detailText}>글과 음성으로 나눈 이야기는 같은 계정의 대화 기록으로 이어져요.</Text></View>
            <Action title="내 온보딩 답변" disabled={busy || voiceReserved} onPress={()=>{ void editQuestions().catch(e=>setError(e instanceof Error ? e.message : '답변을 불러오지 못했어요.')); }} />
            <Action title={voiceReserved || chatState.sending ? '대화를 마친 뒤 로그아웃할 수 있어요' : '로그아웃'} disabled={voiceReserved || chatState.sending} onPress={logout} />
          </> : <>
            <Action title="카카오로 계속하기" disabled={voiceReserved || busy || !auth} busy={busy} onPress={() => void kakaoLogin()} />
            <Text style={s.label}>이메일</Text><TextInput testID="login-identity" accessibilityLabel="이메일" value={identity} onChangeText={setIdentity} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" placeholder="hello@example.com" placeholderTextColor={t.muted} style={s.input} />
            <Text style={s.label}>비밀번호</Text><TextInput testID="login-password" accessibilityLabel="비밀번호" value={password} onChangeText={setPassword} autoCapitalize="none" secureTextEntry textContentType="password" placeholder="비밀번호 입력" placeholderTextColor={t.muted} style={s.input} onSubmitEditing={() => void login()} />
            <Action title={live ? '이전 대화를 마무리하고 있어요' : '로그인'} disabled={voiceReserved || !identity.trim() || !password || busy || !auth} busy={busy} onPress={() => void login()} />
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(appConfig.apiBaseUrl)} style={s.webLink}><Text style={s.link}>계정 만들기 · 비밀번호 찾기</Text><SymbolView name={{ios: 'arrow.up.right', android: 'north_east'}} tintColor={t.secondary} size={12} /></Pressable>
            {!auth && <Text style={s.error}>개발 빌드의 로그인 연결 설정이 필요해요.</Text>}
          </>}
          {!!error && <Text accessibilityLiveRegion="polite" style={[s.notice, s.error]}>{error}</Text>}
        </ScrollView>
      </KeyboardAvoidingView>;
  const accountSheet = (
    <Modal visible={ready && sheet !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => {if (!busy) closeSheet();}}>
      {sheet === 'questions' && form ? <Questionnaire key={userId} data={form} onSave={finishQuestions} onClose={closeSheet}/> : accountContent}
    </Modal>
  );
  let firstRunScreen: ReactNode = null;
  if (!ready || restoring) {
    let content: ReactNode = <View style={{flex:1,justifyContent:'center'}}><ActivityIndicator accessibilityLabel="계정 확인 중" color={t.text}/></View>;
    if (!restoring && (!session || firstConsent)) content = accountContent;
    else if (gate && gate.userId === userId && gate.phase === 'questions') {
      content = <Questionnaire key={userId} data={gate.data} onSave={finishQuestions}/>;
    } else if (gate && gate.userId === userId && gate.phase === 'error') {
      content = <View style={s.sheetContent}><Text style={s.error}>{gate.message}</Text>
        <Action title="다시 확인" onPress={()=>{setGate(null); setRetry(n=>n+1);}}/>
        <Action title="다른 계정으로 로그인" onPress={logout}/></View>;
    }
    firstRunScreen = <SafeAreaView style={s.sheet}>{content}</SafeAreaView>;
  }
  return <AppContext.Provider value={{checkingFirstRun:restoring || Boolean(userId && gate?.userId !== userId), firstRunScreen, consent, requestConsent, menuSheet: path === '/menu' ? accountSheet : null, session, restoring, state, live, busy, error, notice, chat, chatState, restartOnboarding:()=>{void editQuestions(true).catch(e=>Alert.alert('온보딩을 열지 못했어요',e.message));}, openAccount: () => {setError(''); setSheet('account');}, begin, endVoice, openChat, presentConversation, cancelEntry, ensureReady}}>
    {children}
    {ready && path !== '/menu' && accountSheet}
  </AppContext.Provider>;
}
function Action({title, disabled, busy, onPress}: {title: string; disabled?: boolean; busy?: boolean; onPress(): void}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({pressed}) => [s.action, disabled && s.disabled, pressed && s.pressed]}>{busy ? <ActivityIndicator color={t.ink} /> : <Text style={s.actionLabel}>{title}</Text>}</Pressable>;
}
