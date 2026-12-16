import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import {theme as t} from '../../ui/theme';

type Choice = {id:string; label:string; detailPrompt?:string};
type Question = {id:string; title:string; max:number; choices:Choice[]};
export type Answers = Record<string,string[]>;
export type QuestionnaireData = {version:number; questions:Question[]; answers:Answers|null; details?:Record<string,string>};
type Props = {data:QuestionnaireData; onSave(answers:Answers,details:Record<string,string>):Promise<void>; onClose?():void};
export function Questionnaire({data,onSave,onClose}:Props) {
  const [index,setIndex] = useState(0);
  const [answers,setAnswers] = useState<Answers>(()=>data.answers ?? Object.fromEntries(data.questions.map(q=>[q.id,[]])));
  const [details,setDetails] = useState<Record<string,string>>(data.details ?? {});
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const q = data.questions[index];
  const current = answers[q.id];
  const choices = q.choices;
  const last = index === data.questions.length-1;
  function update(values:string[]) {
    setError('');
    const next = {...answers,[q.id]:values};
    if (q.id === 'interests') setDetails(prev=>Object.fromEntries(Object.entries(prev).filter(([id])=>values.includes(id))));
    setAnswers(next);
    return next;
  }
  async function advance(skip=false) {
    if (saving) return;
    const next = skip ? update([]) : answers;
    if (!last) { setError(''); setIndex(index+1); return; }
    setSaving(true);
    try { await onSave(next,Object.fromEntries(Object.entries(details).filter(([id,value])=>next.interests.includes(id) && value.trim()).map(([id,value])=>[id,value.trim()]))); }
    catch (e) { setError(e instanceof Error ? e.message : '저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { setSaving(false); }
  }
  function choose(id:string) {
    if (q.max === 1 || id === 'none') { update([id]); return; }
    if (current.includes(id)) { update(current.filter(v=>v!==id)); return; }
    const values = current.filter(v=>v!=='none');
    if (values.length < q.max) update([...values,id]);
  }
  const nameValid = q.id !== 'name' || /^[\p{L}\p{M}\p{N} .·_-]{1,24}$/u.test((current[0]??'').trim());
  const canAdvance = !saving && current.length > 0 && nameValid;
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={s.nav}>
      {index > 0 || onClose ? <Pressable accessibilityRole="button" disabled={saving} onPress={()=>index ? (setError(''),setIndex(index-1)) : onClose?.()} style={s.action}><Text style={s.secondary}>{index ? '이전' : '닫기'}</Text></Pressable> : <View style={s.action} />}
      <Text accessibilityLabel={`총 ${data.questions.length}개 질문 중 ${index+1}번째`} style={s.count}>{index+1} / {data.questions.length}</Text>
      <Pressable accessibilityRole="button" disabled={saving} onPress={()=>void advance(true)} style={s.action}><Text style={s.secondary}>건너뛰기</Text></Pressable>
    </View>
    <ScrollView key={q.id} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      <Animated.View entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)}>
        <Text accessibilityRole="header" style={s.title}>{q.title}</Text>
        {q.max>1 && <Text style={s.hint}>최대 {q.max}개까지 고를 수 있어요</Text>}
        <View style={s.options}>{q.id === 'name'
          ? <TextInput accessibilityLabel="이름이나 별명" value={current[0]??''} onChangeText={v=>update(v ? [v] : [])} placeholder="이름이나 별명" maxLength={24} placeholderTextColor={t.muted} style={s.input}/>
          : choices.map(c=>{
            const selected=current.includes(c.id);
            const disabled=saving || (!selected && c.id!=='none' && q.max>1 && current.length>=q.max);
            return <Pressable key={c.id} accessibilityRole={q.max>1?'checkbox':'radio'} accessibilityState={{checked:selected,disabled}} disabled={disabled} onPress={()=>choose(c.id)} style={[s.choice,selected && s.selected,disabled && s.disabled]}>
              <Text style={[s.label,selected && s.dark]}>{c.label}</Text>
            </Pressable>;
          })}</View>
        {q.id === 'interests' && choices.filter(c=>current.includes(c.id) && c.detailPrompt).map(c=>
          <View key={c.id} style={s.detail}>
            <Text style={s.hint}>{c.detailPrompt} · 선택</Text>
            <TextInput accessibilityLabel={c.detailPrompt} placeholder="짧게 적어도 좋아요" placeholderTextColor={t.muted}
              maxLength={60} value={details[c.id] ?? ''} onChangeText={v=>setDetails(prev=>({...prev,[c.id]:v}))} style={s.input}/>
          </View>)}

      </Animated.View>
    </ScrollView>
    {!!error && <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text>}
    <Pressable accessibilityRole="button" disabled={!canAdvance} onPress={()=>void advance()} style={[s.next,!canAdvance&&s.disabled]}><Text style={[s.label,s.dark]}>{saving?'저장 중…':last?(data.answers?'저장하기':'시작하기'):'다음'}</Text></Pressable>
  </KeyboardAvoidingView>;
}
const s=StyleSheet.create({
  screen:{flex:1,backgroundColor:t.surface,paddingTop:16,paddingBottom:30},nav:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:16},
  action:{minHeight:44,minWidth:70,justifyContent:'center',alignItems:'center'},secondary:{color:t.secondary,fontSize:15},count:{color:t.secondary,fontVariant:['tabular-nums']},
  content:{paddingHorizontal:24,paddingVertical:34},title:{color:t.text,fontSize:29,fontWeight:'600',lineHeight:39},hint:{color:t.secondary,fontSize:15,marginTop:10},
  detail:{marginTop:12,gap:8},options:{marginTop:32,gap:10},choice:{minHeight:52,borderRadius:18,paddingVertical:14,paddingHorizontal:18,backgroundColor:t.raised,borderWidth:1,borderColor:t.border,justifyContent:'center'},
  selected:{backgroundColor:t.text,borderColor:t.text},label:{fontSize:16,color:t.text,lineHeight:23},dark:{color:t.ink},disabled:{opacity:0.4},
  input:{backgroundColor:t.raised,color:t.text,borderRadius:16,padding:18,fontSize:18},next:{marginHorizontal:24,marginTop:12,minHeight:52,borderRadius:26,alignItems:'center',justifyContent:'center',backgroundColor:t.text},error:{color:t.danger,marginHorizontal:24}
});

