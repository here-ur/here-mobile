import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { SymbolView } from 'expo-symbols';
import { useApp } from '../shell/AppProvider';
import { IconButton, ui } from '../shell/components';
import { theme } from '../../ui/theme';

type Focus = {day: string; text: string; done: boolean};
const suggestions = ['잠깐 산책하기', '미룬 일 하나 시작하기', '내 마음 들여다보기'];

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
  const [focus, setFocus] = useState<Focus | null>(null);
  const [mode, setMode] = useState<'closed' | 'edit' | 'read'>('closed');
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
      setDraft(focus?.text ?? '');
      setMode(focus ? 'read' : 'edit');
    } else setMode('closed');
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
  function saveDraft() {
    if (disabled) return;
    const text = draft.trim();
    void save({day, text, done: focus?.text === text && focus.done});
  }
  return <>
    <View pointerEvents="box-none" style={ui.header}>
      <IconButton name={{ios: 'line.3.horizontal', android: 'menu'}} symbolStyle={s.menuSymbol} label="메뉴 열기" onPress={() => router.push('/menu')} />
      <Text pointerEvents="none" style={s.brand}>here</Text>
      <IconButton name={{ios: 'checkmark.square', android: 'check_box'}} label={mode === 'closed' ? '오늘의 초점 열기' : '오늘의 초점 닫기'} onPress={toggle} disabled={busy || app.restoring} size={25} />
    </View>
    {mode === 'closed' && focus && <Pressable accessibilityRole="button" accessibilityLabel={'오늘의 초점: ' + focus.text + (focus.done ? ', 완료' : '')} style={s.chip} onPress={toggle}>
      <SymbolView name={{ios: focus.done ? 'checkmark.circle.fill' : 'circle', android: focus.done ? 'check_circle' : 'radio_button_unchecked'}} size={16} tintColor={theme.text} />
      <Text numberOfLines={1} style={s.chipText}>{focus.text}</Text>
    </Pressable>}
    {mode !== 'closed' && <View style={s.card}>
      <View style={s.cardHead}><Text style={s.label}>오늘의 초점</Text>
        {focus && <Pressable accessibilityRole="button" disabled={busy} style={s.smallAction} onPress={() => {
          if (mode === 'edit') void save(null);
          else {setDraft(focus.text); setMode('edit');}
        }}><Text style={s.link}>{mode === 'edit' ? '지우기' : '수정'}</Text></Pressable>}
      </View>
      {!ready ? <Pressable accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}><Text style={s.link}>{error ? '다시 불러오기' : '불러오는 중…'}</Text></Pressable>
        : mode === 'edit' ? <>
          <Text style={s.title}>오늘 뭐 하나 챙겨볼까?</Text>
          <TextInput accessibilityLabel="오늘의 초점 입력" value={draft} onChangeText={setDraft} placeholder="한 줄로 적어보세요" placeholderTextColor="#756658"
            maxLength={80} style={s.input} returnKeyType="done" onSubmitEditing={saveDraft} />
          <View style={s.choices}>{suggestions.map(text => <Pressable key={text} accessibilityRole="button" accessibilityState={{selected: draft === text}} onPress={() => setDraft(text)}
            style={[s.choice, draft === text && s.selected]}><Text style={s.choiceText}>{text}</Text></Pressable>)}</View>
          <Pressable accessibilityRole="button" disabled={disabled} style={[s.primary, disabled && s.disabled]} onPress={saveDraft}><Text style={s.primaryText}>오늘의 초점 정하기</Text></Pressable>
        </> : focus && <>
          <Text style={s.title}>{focus.text}</Text>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={focus.done ? '완료했어요' : '완료로 표시'} accessibilityState={{checked: focus.done}} disabled={busy} style={s.check} onPress={() => void save({...focus, done: !focus.done})}>
            <SymbolView name={{ios: focus.done ? 'checkmark.circle.fill' : 'circle', android: focus.done ? 'check_circle' : 'radio_button_unchecked'}} size={18} tintColor={s.link.color} />
            <Text style={s.link}>{focus.done ? '완료했어요' : '완료로 표시'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy || app.busy} style={s.primary} onPress={() => void app.openChat('오늘의 초점은 “' + focus.text + '”이야. 이걸로 이야기하고 싶어.')}><Text style={s.primaryText}>이걸로 이야기하기</Text></Pressable>
        </>}
      {!!error && <Text accessibilityLiveRegion="polite" style={s.link}>{error}</Text>}
    </View>}
  </>;
}

const s = StyleSheet.create({
  menuSymbol: {transform: [{scaleX: .88}, {scaleY: 1.28}]},
  brand: {fontSize: 25, color: theme.text, fontWeight: '600', letterSpacing: -1.2},
  chip: {alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '85%', minHeight: 44, paddingHorizontal: 17, borderRadius: 22, backgroundColor: '#542C1A'},
  chipText: {flexShrink: 1, color: theme.text, fontSize: 15},
  card: {alignSelf: 'center', width: '90%', maxWidth: 420, padding: 20, borderRadius: 24, backgroundColor: '#FFF4E6', gap: 10},
  cardHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  label: {color: '#815133', fontWeight: '600', fontSize: 13},
  title: {color: '#352116', fontSize: 23, fontWeight: '600', letterSpacing: -.6},
  input: {minHeight: 44, color: '#352116', fontSize: 16, borderBottomWidth: 1, borderColor: '#BFA48C', paddingHorizontal: 0},
  choices: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  choice: {paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#F5E3D1', borderRadius: 16}, selected: {backgroundColor: '#EDC49F'},
  choiceText: {color: '#533824', fontSize: 13},
  smallAction: {minHeight: 36, justifyContent: 'center', paddingHorizontal: 6}, link: {color: '#65412C', fontSize: 14},
  check: {flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44},
  primary: {minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23, backgroundColor: '#412719'},
  primaryText: {color: '#FFF8F0', fontSize: 15, fontWeight: '600'}, disabled: {opacity: .42},
});
