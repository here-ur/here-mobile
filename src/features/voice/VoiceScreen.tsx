import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import type { Session } from '@supabase/supabase-js';
import { auth, api } from '../../services/auth';
import { signInWithKakao } from '../../services/social-auth';
import { appConfig } from '../../config';
import { initialVoice, voice, VoiceGlow, type VoiceState } from './native';
import { MEMORY_CONSENT_DETAILS, MEMORY_CONSENT_VERSION, MEMORY_CONSENT_NOTE } from '../auth/consent-copy';
import { theme as t } from '../../ui/theme';
import { styles as s } from './styles';

const labels: Record<VoiceState['phase'], string> = {
  idle: '무슨 이야기를\n나눠볼까요.', preparing: '잠시만요.\n연결하고 있어요.', listening: '듣고 있어요.',
  thinking: '이야기를\n생각하고 있어요.', speaking: '이야기하고 있어요.', ending: '대화를\n마무리하고 있어요.',
  ended: '다음 이야기도\n기다릴게요.', error: '다시\n이야기해 볼까요.',
};
const clock = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

export default function VoiceScreen() {
  const [state, setState] = useState(initialVoice);
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(Boolean(auth));
  const [sheet, setSheet] = useState<'account' | 'consent' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [consents, setConsents] = useState([false, false]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [visible, setVisible] = useState(true);
  const epoch = useRef(0);
  const live = ['preparing', 'listening', 'thinking', 'speaking', 'ending'].includes(state.phase);

  useEffect(() => {
    const sub = voice.addListener('onState', setState);
    void voice.snapshot().then(setState);
    const app = AppState.addEventListener('change', next => { setVisible(next === 'active'); if (next === 'active') void voice.snapshot().then(setState); });
    if (!auth) { return () => { sub.remove(); app.remove(); }; }
    void auth.auth.getSession().then(({data, error: e}) => {
      if (e) setError('로그인을 복원하지 못했어요. 잠금 해제 후 다시 열어 주세요.');
      setSession(data.session); setRestoring(false);
      if (data.session) void voice.recover(appConfig.apiBaseUrl, data.session.access_token, data.session.user.id);
    }).catch(() => { setError('인증 저장소를 열지 못했어요. 앱을 다시 열어 주세요.'); setRestoring(false); });
    const {data} = auth.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (next && event === 'TOKEN_REFRESHED') void voice.refreshCredentials(appConfig.apiBaseUrl, next.access_token, next.user.id, next.expires_at ?? 0);
      if (event === 'SIGNED_OUT') { epoch.current += 1; void voice.stop(); }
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
  async function begin() {
    if (busy || restoring || live) return;
    setError(''); setNotice('');
    if (!session) { setSheet('account'); return; }
    setBusy(true); const version = epoch.current;
    try {
      const next = await currentSession(); const consent = await api('/api/memory-consent', next.access_token);
      if (version !== epoch.current) return;
      if (consent.required) { setConsents([false, false]); setSheet('consent'); return; }
      await voice.start(appConfig.apiBaseUrl, next.access_token, next.user.id, next.expires_at ?? 0);
    } catch (e) { setError(e instanceof Error ? e.message : '연결을 다시 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  async function login() {
    if (!auth || busy || live) return;
    setBusy(true); setError('');
    try {
      const email = identity.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Here에 가입한 이메일 주소를 입력해 주세요.');
      const {data, error: e} = await auth.auth.signInWithPassword({email, password});
      if (e) throw new Error(e.code === 'invalid_credentials' ? '이메일과 비밀번호를 확인해 주세요.' : e.code === 'email_not_confirmed' ? '가입 메일에서 이메일 인증을 먼저 완료해 주세요.' : '로그인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'); if (!data.session) throw new Error('로그인을 확인하지 못했어요.');
      await api('/api/memory-consent', data.session.access_token);
      setPassword(''); setSheet(null); setNotice('로그인했어요. 마이크를 눌러 시작해 주세요.');
      await voice.recover(appConfig.apiBaseUrl, data.session.access_token, data.session.user.id);
    } catch (e) { setError(e instanceof Error ? e.message : '로그인을 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  async function kakaoLogin() {
    if (busy || live) return;
    setBusy(true); setError('');
    try {
      if (await signInWithKakao()) {
        const next = await currentSession();
        setSheet(null); setNotice('로그인했어요. 마이크를 눌러 시작해 주세요.');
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
      setSheet(null); setNotice('준비됐어요. 마이크를 눌러 시작해 주세요.');
    } catch (e) { setError(e instanceof Error ? e.message : '동의를 저장하지 못했어요.'); }
    finally { setBusy(false); }
  }
  function logout() {
    if (live) return;
    Alert.alert('로그아웃할까요?', '저장 대기 중인 음성 기록은 기기에 암호화해 보관하고, 같은 계정으로 돌아왔을 때만 전송해요.', [
      {text: '취소', style: 'cancel'}, {text: '로그아웃', onPress: () => { void (async () => {
        epoch.current += 1; await voice.reset(); await auth?.auth.signOut({scope: 'local'});
        setSession(null); setState(initialVoice); setSheet(null); setNotice(''); setError('');
      })().catch(() => setError('로그아웃을 완료하지 못했어요. 다시 시도해 주세요.')); }},
    ]);
  }

  return <View style={s.screen}>
    <VoiceGlow style={StyleSheet.absoluteFill} active={visible} pointerEvents="none" />
    <SafeAreaView style={s.safe}>
      <View style={s.header}><Text style={s.wordmark}>here</Text><Pressable accessibilityRole="button" accessibilityLabel="계정" onPress={() => {setError(''); setSheet('account');}} style={({pressed}) => [s.iconButton, pressed && s.pressed]}><SymbolView name={{ios: 'person.crop.circle', android: 'account_circle'}} size={25} tintColor={t.secondary} /></Pressable></View>
      <View style={s.space} />
      <View style={s.conversation}>
        <View style={s.eyebrowRow}><View style={[s.dot, live && s.liveDot]} /><Text style={s.eyebrow}>{live ? `VOICE · ${clock(state.elapsed)}` : 'A MOMENT FOR YOU'}</Text></View>
        <Text style={s.heading} accessibilityLiveRegion="polite">{state.muted && state.phase === 'listening' ? '마이크가\n꺼져 있어요.' : labels[state.phase]}</Text>
        {state.caption ? <View style={s.captionBox}><Text style={s.captionLabel}>{state.captionRole === 'user' ? '나' : 'here'}</Text><Text numberOfLines={4} style={s.caption}>{state.caption}</Text></View> : <Text style={s.description}>하고 싶은 말이 있다면,{ '\n' }편하게 들려주세요.</Text>}
        {!!(error || state.message || notice) && <Text style={[s.notice, error ? s.error : null]} accessibilityLiveRegion="polite">{error || state.message || notice}</Text>}
        {!!state.storageWarning && <Text style={s.notice}>{state.storageWarning}</Text>}
      </View>
      <View style={s.controls}>
        <View style={s.controlSide}><Pressable accessibilityRole="button" accessibilityLabel="내 계정" onPress={() => setSheet('account')} style={({pressed}) => [s.accountPill, pressed && s.pressed]}><Text style={s.pillText}>{session ? '내 계정' : '로그인'}</Text><SymbolView name={{ios: 'chevron.down', android: 'keyboard_arrow_down'}} size={10} tintColor={t.secondary} /></Pressable></View>
        <Pressable accessibilityRole="button" accessibilityLabel={live ? state.muted ? '마이크 켜기' : '마이크 끄기' : '음성 대화 시작'} disabled={busy || restoring || state.phase === 'preparing' || state.phase === 'ending'} onPress={() => {if (live) void voice.setMuted(!state.muted); else void begin();}} style={({pressed}) => [s.mic, state.muted && s.micMuted, pressed && s.pressed, (busy || restoring) && s.disabled]}>
          {busy || restoring || state.phase === 'preparing' || state.phase === 'ending' ? <ActivityIndicator color="#121212" /> : <SymbolView name={{ios: state.muted ? 'mic.slash.fill' : 'mic.fill', android: state.muted ? 'mic_off' : 'mic'}} tintColor={state.muted ? t.text : '#121212'} size={25} />}
        </Pressable>
        <View style={[s.controlSide, s.controlSideEnd]}><Pressable accessibilityRole="button" accessibilityLabel="대화 종료" disabled={!live || state.phase === 'ending'} onPress={() => void voice.stop()} style={({pressed}) => [s.end, !live && s.disabled, pressed && s.pressed]}><SymbolView name={{ios: 'xmark', android: 'close'}} size={23} tintColor={t.text} /></Pressable></View>
      </View>
      <Text style={s.footer}>{live ? state.phase === 'ending' ? '서버의 종료를 확인하고 있어요' : state.muted ? '마이크를 누르면 다시 들을 수 있어요' : '언제든 말을 이어가도 괜찮아요' : '마이크를 눌러 대화 시작'}</Text>
    </SafeAreaView>
    <Modal visible={sheet !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => {if (!busy) setSheet(null);}}>
      <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.handle} /><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.sheetContent}>
          <View style={s.sheetTop}><Text style={s.sheetTitle}>{sheet === 'consent' ? '이야기를 시작하기 전에' : session ? '내 계정' : '다시 만나서 반가워요.'}</Text><Pressable accessibilityRole="button" accessibilityLabel="닫기" disabled={busy} style={s.iconButton} onPress={() => setSheet(null)}><SymbolView name={{ios: 'xmark', android: 'close'}} tintColor={t.secondary} size={19} /></Pressable></View>
          {sheet === 'consent' ? <>
            <Text style={s.sheetDescription}>대화를 이어가고 기억하기 위해{ '\n' }아래 내용을 확인해 주세요.</Text>
            {['개인정보 수집·이용 동의', '민감정보 처리 동의'].map((label, i) => <View key={label} style={s.consentGroup}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{checked: consents[i]}} onPress={() => setConsents(prev => prev.map((v,j) => i === j ? !v : v))} style={s.consentRow}><SymbolView name={{ios: consents[i] ? 'checkmark.circle.fill' : 'circle', android: consents[i] ? 'check_circle' : 'radio_button_unchecked'}} tintColor={consents[i] ? t.text : t.muted} size={24} /><Text style={s.consentLabel}>{label} (필수)</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => setExpanded(expanded === i ? null : i)} style={s.detailButton}><Text style={s.link}>{expanded === i ? '내용 접기' : '내용 보기'}</Text></Pressable>
              {expanded === i && MEMORY_CONSENT_DETAILS[i].map(([title, text]) => <View key={title} style={s.detail}><Text style={s.detailTitle}>{title}</Text><Text style={s.detailText}>{text}</Text></View>)}
            </View>)}
            <Text style={s.detailText}>{MEMORY_CONSENT_NOTE}</Text><Action title="동의하고 계속" disabled={!consents.every(Boolean) || busy} busy={busy} onPress={() => void agree()} />
          </> : session ? <>
            <Text style={s.sheetDescription}>{session.user.email || session.user.phone || '로그인한 계정'}</Text>
            <View style={s.infoCard}><Text style={s.detailTitle}>음성 테스트</Text><Text style={s.detailText}>개발 서버에 연결돼 있어요. 기존 Here 계정의 대화 동의와 음성 이용량이 적용돼요.</Text><Text style={s.detailText}>iPhone의 앱 전환·화면 잠금 동작은 실기기 검증 중이에요.</Text></View>
            <Action title={live ? '대화를 마친 뒤 로그아웃할 수 있어요' : '로그아웃'} disabled={live} onPress={logout} />
          </> : <>
            <Text style={s.sheetDescription}>기존 Here 계정으로 로그인하고{ '\n' }음성으로 이야기해 보세요.</Text>
            <Action title="카카오로 계속하기" disabled={live || busy || !auth} busy={busy} onPress={() => void kakaoLogin()} />
            <Text style={s.label}>이메일</Text><TextInput testID="login-identity" accessibilityLabel="이메일" value={identity} onChangeText={setIdentity} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="username" placeholder="hello@example.com" placeholderTextColor={t.muted} style={s.input} />
            <Text style={s.label}>비밀번호</Text><TextInput testID="login-password" accessibilityLabel="비밀번호" value={password} onChangeText={setPassword} autoCapitalize="none" secureTextEntry textContentType="password" placeholder="비밀번호 입력" placeholderTextColor={t.muted} style={s.input} onSubmitEditing={() => void login()} />
            <Action title={live ? '이전 대화를 마무리하고 있어요' : '로그인'} disabled={live || !identity.trim() || !password || busy || !auth} busy={busy} onPress={() => void login()} />
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(appConfig.apiBaseUrl)} style={s.webLink}><Text style={s.link}>계정 만들기 · 비밀번호 찾기</Text><SymbolView name={{ios: 'arrow.up.right', android: 'north_east'}} tintColor={t.secondary} size={12} /></Pressable>
            {!auth && <Text style={s.error}>개발 빌드의 로그인 연결 설정이 필요해요.</Text>}
          </>}
          {!!error && <Text accessibilityLiveRegion="polite" style={[s.notice, s.error]}>{error}</Text>}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  </View>;
}

function Action({title, disabled, busy, onPress}: {title: string; disabled?: boolean; busy?: boolean; onPress(): void}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({pressed}) => [s.action, disabled && s.disabled, pressed && s.pressed]}>{busy ? <ActivityIndicator color={t.background} /> : <Text style={s.actionLabel}>{title}</Text>}</Pressable>;
}
