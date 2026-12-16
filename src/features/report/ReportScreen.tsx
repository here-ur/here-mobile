import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackHeader } from '../shell/components';
import { TopicBubbles } from './TopicBubbles';
import { theme as t } from '../../ui/theme';
import { SymbolView } from 'expo-symbols';
import { api } from '../../services/auth';
import { useApp } from '../shell/AppProvider';
import {
  emptyDay,
  moods,
  readDays,
  seoulToday,
  shift,
  shortDate,
  sunday,
  topics,
  weekdays,
  type Day,
  type Mood,
} from './week';

const accent = '#FFAD68';

async function persistMood(token: string, date: string, value: Mood | null) {
  return readDays(
    await api('/api/activity', token, {
      days: [],
      practices: [],
      choices: [{ kind: 'mine', day: date, value, at: Date.now() }],
    }),
  );
}

function Action({ label, onPress, disabled }: { label: string; onPress(): void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.action, (pressed || disabled) && s.dim]}
    >
      <Text style={s.actionText}>{label}</Text>
    </Pressable>
  );
}

export default function ReportScreen() {
  const { session } = useApp();
  return <Report key={session?.user.id ?? 'guest'} token={session?.access_token} />;
}
function Report({ token }: { token?: string }) {
  const app = useApp();
  const [days, setDays] = useState<Map<string, Day> | null>(null);
  const [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const [offset, setOffset] = useState(0);
  const [date, setDate] = useState<string | null>(null);
  const [picked, setPicked] = useState<Mood>();
  const [saving, setSaving] = useState(false),
    writing = useRef(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    let active = true;
    if (token)
      api('/api/activity', token)
        .then((data) => {
          if (active) {
            setDays(readDays(data));
            setError('');
          }
        })
        .catch((e) => {
          if (active) setError(e instanceof Error ? e.message : '리포트를 불러오지 못했어요.');
        });
    return () => {
      active = false;
    };
  }, [token, attempt]);
  const [today] = useState(seoulToday);
  const thisWeek = sunday(today);
  // Matches the account activity API’s inclusive retention window in Seoul.
  const first = shift(today, -365);
  const oldest = Math.min(0, Math.round((Date.parse(sunday(first)) - Date.parse(thisWeek)) / 604800000));
  const current = Math.max(oldest, offset),
    start = shift(thisWeek, current * 7),
    end = shift(start, 6);
  const dates = weekdays.map((_, i) => shift(start, i));
  const words = days
    ? topics(days, current === 0 ? shift(today, -6) : start, current === 0 ? today : end)
    : [];
  const swipes = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_, g) => {
          if (Math.abs(g.dx) > 45 || Math.abs(g.vx) > 0.5)
            setOffset((n) => Math.max(oldest, Math.min(0, n + (g.dx > 0 ? -1 : 1))));
        },
      }),
    [oldest],
  );
  const day = date && days ? days.get(date) ?? emptyDay(date) : undefined;
  function openDay(d: Day) {
    setDate(d.date);
    setPicked(d.mine ?? d.ai);
    setSaveError('');
  }
  function closeDay() {
    if (!writing.current) setDate(null);
  }
  async function saveMood(value: Mood | null) {
    if (!day || day.crisis || !token || writing.current) return;
    writing.current = true;
    setSaving(true);
    setSaveError('');
    try {
      setDays(await persistMood(token, day.date, value));
      setDate(null);
    } catch {
      setSaveError('표정을 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  const goChat = () => {
    void app.openChat();
  };
  return (
    <SafeAreaView style={s.page} edges={['top', 'left', 'right']}>
      <BackHeader title="리포트" backLabel="뒤로" />
      <ScrollView contentContainerStyle={s.content} {...swipes.panHandlers}>
        {!token || error || !days ? (
          <View style={s.card}>
            {!token ? (
              <Action label="로그인하고 리포트 보기" onPress={app.openAccount} />
            ) : error ? (
              <>
                <Text style={s.body}>{error}</Text>
                <Action
                  label="다시 불러오기"
                  onPress={() => {
                    setError('');
                    setAttempt((n) => n + 1);
                  }}
                />
              </>
            ) : (
              <ActivityIndicator accessibilityLabel="리포트 불러오는 중" color={t.text} />
            )}
          </View>
        ) : (
          <>
            <View style={s.weekPanel}>
              <View style={s.range}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="지난주"
                  disabled={current === oldest}
                  style={[s.arrow, current === oldest && s.dim]}
                  onPress={() => setOffset(current - 1)}
                >
                  <SymbolView
                    name={{ ios: 'chevron.left', android: 'chevron_left' }}
                    tintColor={t.secondary}
                    size={15}
                  />
                </Pressable>
                <Text style={s.rangeText}>
                  {shortDate(start)} – {shortDate(end)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="다음 주"
                  disabled={current === 0}
                  style={[s.arrow, current === 0 && s.dim]}
                  onPress={() => setOffset(current + 1)}
                >
                  <SymbolView
                    name={{ ios: 'chevron.right', android: 'chevron_right' }}
                    tintColor={t.secondary}
                    size={15}
                  />
                </Pressable>
              </View>
              <Text style={s.headline}>
                {current === 0 ? '이번 주, 어떤 기분이었나요?' : '그 주의 기분을 돌아봐요'}
              </Text>
              <View style={s.strip}>
                {dates.map((d, i) => {
                  const record = days.get(d),
                    mood = record?.mine ?? record?.ai;
                  const selectable = d >= first && d <= today;
                  const name = shortDate(d) + ' ' + weekdays[i] + '요일';
                  return (
                    <Pressable
                      key={d}
                      accessibilityRole="button"
                      disabled={!selectable}
                      accessibilityLabel={
                        name +
                        ', ' +
                        (record?.crisis
                          ? '도움 안내'
                          : mood
                            ? moods[mood][0]
                            : selectable
                              ? '표정 고르기'
                              : '선택할 수 없는 날짜')
                      }
                      style={s.cell}
                      onPress={() => openDay(record ?? emptyDay(d))}
                    >
                      <View style={[s.mark, selectable && s.activeMark]}>
                        <Text style={s.markText}>
                          {record?.crisis ? '♡' : mood ? moods[mood][1] : selectable ? '+' : ''}
                        </Text>
                      </View>
                      <Text style={[s.small, d === today && s.highlight]}>{weekdays[i]}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={s.caption}>
                날짜를 눌러 그날의 표정을 기록해요.
              </Text>
            </View>
            <View style={s.topicsCard}>
              <Text accessibilityRole="header" style={s.title}>
                요즘 내 머릿속
              </Text>
              <Text style={s.body}>
                {words.length
                  ? current === 0
                    ? '최근 7일 동안 자주 이야기한 말이에요.'
                    : '이 주에 자주 이야기한 말이에요.'
                  : '이 기간에 두 번 이상 나온 말이 아직 없어요.'}
              </Text>
              <TopicBubbles words={words} emptyAction={<Action label="이야기하러 가기" onPress={goChat} />} />
            </View>
            <View style={s.card}>
              <View style={s.letterHeader}>
                <SymbolView name={{ios:'envelope', android:'mail_outline'}} size={20} tintColor={t.secondary} />
                <Text accessibilityRole="header" style={s.title}>Here가 남긴 편지</Text>
              </View>
              <Text style={s.small}>예시 · 준비 중</Text>
              <View style={s.quote}><Text style={s.letterText}>
                이번 주엔 회의 얘기가 많더라. 기획안이 밀린 날에도 끝까지 얘기해 줘서 고마워. 주말엔 산책이나 한 번 다녀와.
              </Text></View>
            </View>
          </>
        )}
      </ScrollView>
      <Modal visible={!!day} transparent animationType="fade" onRequestClose={closeDay}>
        <View style={s.overlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={closeDay} />
          {day && (
            <View style={s.dialog} accessibilityViewIsModal>
              <View style={s.dialogHeader}>
                <Text style={s.title}>{shortDate(day.date)}의 표정</Text>
                <Pressable accessibilityRole="button" style={s.arrow} onPress={closeDay} disabled={saving}>
                  <Text style={s.body}>닫기</Text>
                </Pressable>
              </View>
              {day.crisis ? (
                <>
                  <Text style={s.body}>이날은 힘든 이야기가 있어서 표정을 고르지 않았어요.</Text>
                  <Action label="자살예방상담전화 109" onPress={() => {
                    void Linking.openURL('tel:+82109?oai_link_source=model_response_hotline')
                      .catch(() => Alert.alert('이 기기에서 전화를 열 수 없어요.'));
                  }} />
                </>
              ) : (
                <>
                  <Text style={s.body}>
                    {day.mine
                      ? '내가 고른 표정이에요.'
                      : day.ai
                        ? 'AI가 대화를 보고 고른 표정이에요. 직접 바꿀 수 있어요.'
                        : '이날의 기분과 가까운 표정을 골라보세요.'}
                  </Text>
                  <View style={s.grid}>
                    {(Object.keys(moods) as Mood[]).map((id) => (
                      <Pressable
                        key={id}
                        accessibilityRole="radio"
                        accessibilityLabel={moods[id][0]}
                        accessibilityState={{ checked: picked === id }}
                        disabled={saving}
                        style={[s.tile, picked === id && s.selected]}
                        onPress={() => setPicked(id)}
                      >
                        <Text style={s.face}>{moods[id][1]}</Text>
                        <Text style={[s.small, picked === id && s.highlight]}>{moods[id][0]}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Action
                    label="이 표정으로 정하기"
                    disabled={saving || !picked || picked === (day.mine ?? day.ai)}
                    onPress={() => {
                      if (picked) void saveMood(picked);
                    }}
                  />
                  {day.mine && (
                    <Pressable
                      accessibilityRole="button"
                      style={s.undo}
                      disabled={saving}
                      onPress={() => void saveMood(null)}
                    >
                      <Text style={s.body}>
                        {day.ai ? 'AI가 고른 표정으로 되돌리기' : '고른 표정 지우기'}
                      </Text>
                    </Pressable>
                  )}
                  {!!saveError && (
                    <Text accessibilityLiveRegion="polite" style={s.body}>
                      {saveError}
                    </Text>
                  )}
                </>
              )}
            </View>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: t.surface},
  content: {paddingHorizontal: 20, paddingBottom: 44, gap: 24},
  arrow: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent:'center'},
  range: {flexDirection: 'row', alignItems:'center', justifyContent:'center', gap: 6},
  rangeText: {color: t.secondary, fontSize: 15, fontWeight:'500', fontVariant:['tabular-nums']},
  weekPanel: {gap: 14},
  headline: {fontSize: 24, fontWeight: '600', letterSpacing: -.7, color:t.text},
  strip: {flexDirection:'row', paddingVertical: 14, paddingHorizontal: 4, borderRadius: 20, backgroundColor:t.raised},
  cell: {flex:1, alignItems:'center', gap:7, minHeight:48},
  mark: {width:32,height:32,alignItems:'center',justifyContent:'center',borderRadius:16,borderWidth:1,borderColor:t.border},
  activeMark: {backgroundColor:'#3B2D24', borderColor:'#6A4933'},
  markText: {fontSize:19,color:accent},
  caption: {fontSize:13,color:t.secondary},
  small: {fontSize:13,color:t.secondary},
  highlight: {color:accent,fontWeight:'600'},
  card: {gap:8,paddingTop:22,borderTopWidth:StyleSheet.hairlineWidth,borderColor:t.border},
  title: {fontSize:19,letterSpacing:-.4,color:t.text,fontWeight:'600'},
  body: {color:t.secondary,fontSize:15,lineHeight:22},
  topicsCard: {gap: 8, padding: 20, borderRadius: 20, backgroundColor: t.raised},
  letterHeader: {flexDirection:'row',alignItems:'center',gap:9},
  quote: {marginTop:4,padding:16,borderRadius:18,backgroundColor:t.raised},
  letterText: {fontSize:16,lineHeight:24,color:t.text},
  action: {alignSelf:'center',backgroundColor:t.text,paddingHorizontal:19,minHeight:44,borderRadius:22,justifyContent:'center',marginVertical:5},
  actionText: {color:t.ink,fontWeight:'600'},
  dim: {opacity:.32},
  overlay: {flex:1,backgroundColor:'rgba(0,0,0,.65)',alignItems:'center',justifyContent:'center',padding:20},
  dialog: {width:'100%',maxWidth:390,padding:20,borderRadius:24,backgroundColor:t.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:t.border,gap:12},
  dialogHeader: {flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  grid: {flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',rowGap:8},
  tile: {width:'31%',alignItems:'center',paddingVertical:8,borderRadius:16,gap:4,backgroundColor:t.raised,borderWidth:1,borderColor:t.raised},
  selected: {borderColor:accent},
  face: {fontSize:26},
  undo: {minHeight:44,justifyContent:'center',alignItems:'center'},
});
