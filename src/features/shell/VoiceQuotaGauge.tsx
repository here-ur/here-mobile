import { StyleSheet, Text, View } from 'react-native';
import { Canvas, Circle, Path } from '@shopify/react-native-skia';
import { SymbolView } from 'expo-symbols';
import { theme } from '../../ui/theme';

import { percentLeft, secondsLeft, type Period } from '../voice/core/quota';

const ring = 'M 18 2 A 16 16 0 0 1 18 34 A 16 16 0 0 1 18 2 Z';

export function VoiceQuotaGauge({period, weekly = false}: {period: Period; weekly?: boolean}) {
  const seconds = secondsLeft(period);
  const fraction = period.limit_seconds > 0 ? seconds / period.limit_seconds : 0;
  const label = weekly ? '이번 주' : '오늘';
  const percent = percentLeft(period);
  return <View accessible accessibilityLabel={label + ' 남은 음성 대화 ' + percent} style={s.item}>
    <View style={s.ring}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Circle cx={18} cy={18} r={16} style="stroke" strokeWidth={2.5} color="#484848" />
        {fraction > 0 && <Path path={ring} end={fraction} style="stroke" strokeWidth={2.5} strokeCap="round" color="#FFAD68" />}
      </Canvas>
      <SymbolView name={weekly ? {ios: 'calendar', android: 'calendar_month'} : {ios: 'sun.max', android: 'light_mode'}} tintColor={theme.secondary} size={14} />
    </View>
    <View style={s.labels}><Text style={s.period}>{label}</Text><Text style={s.time}>{percent}</Text></View>
  </View>;
}

const s = StyleSheet.create({
  item: {flexDirection:'row', alignItems:'center', flexGrow:1, flexBasis:112, gap:9},
  ring: {width:36, height:36, alignItems:'center', justifyContent:'center'},
  labels: {flexShrink:1, gap:2},
  period: {fontSize:12, color:theme.secondary},
  time: {fontSize:14, fontWeight:'500', fontVariant:['tabular-nums'], color:theme.text},
});
