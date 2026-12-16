import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { SymbolView } from 'expo-symbols';
import { useApp } from '../shell/AppProvider';
import { IconButton, ui } from '../shell/components';
import { theme } from '../../ui/theme';

type Focus = {day: string; text: string; done: boolean};
const suggestionGroups = [
  ['잠깐 산책하기', '미룬 일 하나 시작하기', '내 마음 들여다보기'],
  ['창가에서 기지개 켜기', '책상 한쪽 정리하기', '반가운 사람에게 안부 묻기'],
  ['노래 한 곡 끝까지 듣기', '하고 싶은 일 한 줄 적기', '오늘 좋았던 순간 남기기'],
];

function localDay() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-');
}

export function DailyFocusHeader() {
  const {session} = useApp();
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      setDay(localDay());
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(update, Math.max(1, midnight.getTime() - Date.now()));
    }
    update();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { clearTimeout(timer); listener.remove(); };
  }, []);
  const storageKey = 'here.daily-focus.' + (session?.user.id ?? 'guest');
  return <FocusHeader key={storageKey + day} storageKey={storageKey} day={day} />;
}

function FocusHeader({storageKey, day}: {storageKey: string; day: string}) {
  const app = useApp();
  const insets = useSafeAreaInsets();
  const [focus, setFocus] = useState<Focus | null>(null);
  const [mode, setMode] = useState<'closed' | 'choose' | 'write' | 'read'>('closed');
  const [group, setGroup] = useState(0);
  const [draft, setDraft] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(storageKey).then(raw => {
      if (!active) return;
      const value = raw ? JSON.parse(raw) : null;
      if (value?.day === day && typeof value.text === 'string' && value.text.trim()) {
        setFocus({day, text: value.text, done: value.done === true});
      }
      setReady(true);
      setError('');
    }).catch(() => { if (active) setError('초점을 불러오지 못했어요.'); });
    return () => { active = false; };
  }, [storageKey, day, attempt]);

  function toggle() {
    Keyboard.dismiss();
    if (mode === 'closed') {
      if (focus) setMode('read');
      else edit();
    } else setMode('closed');
  }
  function edit() {
    setGroup(0);
    setDraft(focus?.text ?? '');
    setError('');
    setMode('choose');
  }
  function backToChoices() {
    if (saving.current) return;
    Keyboard.dismiss();
    setError('');
    setMode('choose');
  }
  function dismissEditor() {
    if (saving.current) return;
    Keyboard.dismiss();
    setError('');
    setMode(focus ? 'read' : 'closed');
  }
  async function save(next: Focus | null) {
    if (!ready || saving.current || day !== localDay()) return;
    saving.current = true;
    setBusy(true);
    try {
      if (next) await SecureStore.setItemAsync(storageKey, JSON.stringify(next), {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
      else await SecureStore.deleteItemAsync(storageKey);
      Keyboard.dismiss();
      setFocus(next);
      setMode('closed');
      setError('');
    } catch { setError('저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { saving.current = false; setBusy(false); }
  }
  const disabled = busy || !ready || !draft.trim();
  function choose(value: string) {
    const text = value.trim();
    if (text) void save({day, text, done: focus?.text === text && focus.done});
  }
  return <>
    <View pointerEvents="box-none" style={ui.header}>
      <IconButton name={{ios: 'line.3.horizontal', android: 'menu'}} symbolStyle={s.menuSymbol} label="메뉴 열기" onPress={() => router.push('/menu')} />
      <Text pointerEvents="none" style={s.brand}>here</Text>
      <IconButton name={{ios: 'checkmark.square', android: 'check_box'}} label={mode === 'closed' ? '오늘의 초점 열기' : '오늘의 초점 닫기'} onPress={toggle} disabled={busy || app.restoring || !ready} size={25} />
    </View>
    {mode === 'closed' && focus && <Pressable accessibilityRole="button" accessibilityLabel={'오늘의 초점: ' + focus.text + (focus.done ? ', 완료' : '')} style={s.chip} onPress={toggle}>
      <SymbolView name={{ios: focus.done ? 'checkmark.circle.fill' : 'circle', android: focus.done ? 'check_circle' : 'radio_button_unchecked'}} size={16} tintColor={theme.text} />
      <Text numberOfLines={1} style={s.chipText}>{focus.text}</Text>
    </Pressable>}
    {ready && !focus && <View style={[s.card, s.prompt]}>
      <Text style={s.question}>오늘 뭐 하나 챙겨볼까?</Text>
      <Pressable accessibilityRole="button" onPress={edit} style={({pressed}) => [s.choose, pressed && ui.pressed]}>
        <Text style={s.primaryText}>초점 고르기</Text>
      </Pressable>
    </View>}
    {!ready && !!error && <Pressable accessibilityRole="button" onPress={() => setAttempt(n => n + 1)} style={s.chip}>
      <Text style={s.chipText}>{error} 다시 불러오기</Text>
    </Pressable>}
    {mode === 'read' && focus && <>
      <Pressable accessibilityRole="button" accessibilityLabel="오늘의 초점 카드 닫기"
        style={s.cardBackdrop} onPress={() => setMode('closed')} />
      <View style={[s.card, s.openCard]} onAccessibilityEscape={() => setMode('closed')}>
      <View style={s.cardHead}><Text style={s.label}>오늘의 초점</Text>
        <Pressable accessibilityRole="button" disabled={busy} style={s.smallAction} onPress={edit}><Text style={s.link}>수정</Text></Pressable>
      </View>
          <Text style={s.title}>{focus.text}</Text>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={focus.done ? '완료했어요' : '완료로 표시'} accessibilityState={{checked: focus.done}} disabled={busy} style={s.check} onPress={() => void save({...focus, done: !focus.done})}>
            <SymbolView name={{ios: focus.done ? 'checkmark.circle.fill' : 'circle', android: focus.done ? 'check_circle' : 'radio_button_unchecked'}} size={18} tintColor={s.link.color} />
            <Text style={s.link}>{focus.done ? '완료했어요' : '완료로 표시'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy || app.busy} style={s.primary} onPress={() => void app.openChat('오늘의 초점은 “' + focus.text + '”이야. 이걸로 이야기하고 싶어.')}><Text style={s.primaryText}>이걸로 이야기하기</Text></Pressable>
      {!!error && <Text accessibilityLiveRegion="polite" style={s.link}>{error}</Text>}
      </View>
    </>}
    <Modal visible={mode === 'choose' || mode === 'write'} transparent animationType="fade" onRequestClose={mode === 'write' ? backToChoices : dismissEditor}>
      <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={dismissEditor} />
        <View style={[s.sheet, {paddingBottom: Math.max(insets.bottom, 16)}]} accessibilityViewIsModal>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={s.sheetContent}>
            <View style={s.cardHead}>
              <Text accessibilityRole="header" style={s.title}>{mode === 'write' ? '직접 쓰기' : '오늘은 뭘 해볼까?'}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="초점 선택 닫기" disabled={busy} style={s.smallAction} onPress={dismissEditor}><Text style={s.link}>닫기</Text></Pressable>
            </View>
            {mode === 'write' ? <>
              <TextInput autoFocus accessibilityLabel="오늘의 초점 입력" value={draft} onChangeText={setDraft}
                editable={!busy} placeholder="오늘 해보고 싶은 일" placeholderTextColor="#756658"
                maxLength={80} style={s.input} returnKeyType="done" onSubmitEditing={() => choose(draft)} />
              <Pressable accessibilityRole="button" disabled={disabled} style={[s.primary, disabled && s.disabled]} onPress={() => choose(draft)}>
                <Text style={s.primaryText}>오늘의 초점 정하기</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy} style={s.secondaryAction} onPress={backToChoices}><Text style={s.link}>추천으로 돌아가기</Text></Pressable>
            </> : <>
              <View style={s.choices}>{suggestionGroups[group].map(text =>
                <Pressable key={text} accessibilityRole="button" accessibilityLabel={text} accessibilityHint="오늘의 초점으로 정해요" accessibilityState={{selected: focus?.text === text}}
                  disabled={busy} onPress={() => choose(text)} style={({pressed}) => [s.choice, pressed && ui.pressed]}>
                  <Text style={s.choiceText}>{text}</Text>
                  <SymbolView name={focus?.text === text ? {ios: 'checkmark', android: 'check'} : {ios: 'arrow.up.right', android: 'north_east'}} size={16} tintColor="#815133" />
                </Pressable>)}</View>
              <View style={s.actions}>
                <Pressable accessibilityRole="button" disabled={busy} style={s.smallAction} onPress={() => setGroup(n => (n + 1) % suggestionGroups.length)}><Text style={s.link}>다른 추천 보기</Text></Pressable>
                <Pressable accessibilityRole="button" disabled={busy} style={s.smallAction} onPress={() => setMode('write')}><Text style={s.link}>직접 쓰기</Text></Pressable>
              </View>
              {focus && <Pressable accessibilityRole="button" disabled={busy} style={s.secondaryAction} onPress={() => void save(null)}><Text style={s.link}>지우기</Text></Pressable>}
            </>}
            {!!error && <Text accessibilityLiveRegion="polite" style={s.link}>{error}</Text>}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </>;
}

const s = StyleSheet.create({
  menuSymbol: {transform: [{scaleX: .88}, {scaleY: 1.28}]},
  brand: {fontSize: 25, color: theme.text, fontWeight: '600', letterSpacing: -1.2},
  chip: {alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '85%', minHeight: 44, paddingHorizontal: 17, borderRadius: 22, backgroundColor: '#542C1A'},
  chipText: {flexShrink: 1, color: theme.text, fontSize: 15},
  cardBackdrop: {...StyleSheet.absoluteFill, zIndex: 1},
  openCard: {zIndex: 2},
  card: {alignSelf: 'center', width: '90%', maxWidth: 420, padding: 20, borderRadius: 24, backgroundColor: '#FFF4E6', gap: 10},
  prompt: {alignItems: 'center', paddingVertical: 20, gap: 14},
  question: {color: '#352116', fontSize: 21, fontWeight: '600', letterSpacing: -.5, textAlign: 'center'},
  choose: {minHeight: 44, paddingHorizontal: 24, justifyContent: 'center', borderRadius: 22, backgroundColor: '#412719'},
  overlay: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(28,15,8,.38)'},
  sheet: {backgroundColor: '#FFF4E6', maxHeight: '90%', borderTopLeftRadius: 28, borderTopRightRadius: 28},
  sheetContent: {paddingHorizontal: 24, paddingTop: 18, gap: 16},
  secondaryAction: {alignItems: 'center', justifyContent: 'center', minHeight: 44},
  cardHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  label: {color: '#815133', fontWeight: '600', fontSize: 13},
  title: {color: '#352116', fontSize: 23, fontWeight: '600', letterSpacing: -.6},
  input: {minHeight: 44, color: '#352116', fontSize: 16, borderBottomWidth: 1, borderColor: '#BFA48C', paddingHorizontal: 0},
  choices: {gap: 8},
  choice: {minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 18, paddingVertical: 12, backgroundColor: '#F5E3D1', borderRadius: 16},
  choiceText: {flexShrink: 1, color: '#352116', fontSize: 17},
  actions: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  smallAction: {minHeight: 44, justifyContent: 'center', paddingHorizontal: 6}, link: {color: '#65412C', fontSize: 14},
  check: {flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44},
  primary: {minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: '#412719'},
  primaryText: {color: '#FFF8F0', fontSize: 15, fontWeight: '600'}, disabled: {opacity: .42},
});
