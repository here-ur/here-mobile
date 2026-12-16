import type { ComponentProps, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { router, useIsFocused } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VoiceGlow } from '../voice/glow/VoiceGlow';
import { theme as t } from '../../ui/theme';

export type IconName = ComponentProps<typeof SymbolView>['name'];
export function IconButton({name, label, onPress, disabled, filled, size = 26, symbolStyle}: {name: IconName; label: string; onPress(): void; disabled?: boolean; filled?: boolean; size?: number; symbolStyle?: ComponentProps<typeof SymbolView>['style']}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({pressed}) => [ui.icon, filled && ui.filled, pressed && ui.pressed, disabled && {opacity: .35}]}><SymbolView name={name} size={size} style={symbolStyle} tintColor={filled ? t.ink : t.text} /></Pressable>;
}
export function Scene({children, background, stage, glow = true}: {children: ReactNode; background?: ReactNode; stage?: ReactNode; glow?: boolean}) {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => { const sub = AppState.addEventListener('change', state => setActive(state === 'active')); return () => sub.remove(); }, []);
  return <View style={ui.screen}>{background}{glow && <VoiceGlow active={focused && active} pointerEvents="none" style={StyleSheet.absoluteFill} />}{stage}<SafeAreaView style={ui.safe} pointerEvents="box-none">{children}</SafeAreaView></View>;
}
export function BackHeader({title, children, backLabel = '홈으로'}: {title: string; backLabel?: string; children?: ReactNode}) {
  return <View style={ui.header}><IconButton name={{ios: 'chevron.left', android: 'arrow_back'}} label={backLabel} onPress={() => router.canGoBack() ? router.back() : router.replace('/')} /><Text style={ui.headerTitle}>{title}</Text><View style={ui.headerTrailing}>{children}</View></View>;
}
export const ui = StyleSheet.create({
  screen: {flex: 1, backgroundColor: t.background}, safe: {flex: 1},
  header: {height: 68, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  headerTitle: {fontSize: 15, fontWeight: '500', color: t.text}, headerTrailing: {minWidth: 48, alignItems: 'flex-end'},
  icon: {width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center'}, filled: {backgroundColor: t.text}, pressed: {opacity: .7, transform: [{scale: .97}]},
  row: {minHeight: 76, flexDirection: 'row', alignItems: 'center', paddingVertical: 16, gap: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.border},
  rowText: {flex: 1, gap: 6}, title: {fontSize: 18, color: t.text}, secondary: {fontSize: 13, lineHeight: 20, color: t.secondary}, notice: {fontSize: 13, lineHeight: 20, color: t.secondary, textAlign: 'center', paddingHorizontal: 28},
});
