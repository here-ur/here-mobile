import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { Alert, Linking, Text } from 'react-native';
import Animated, { FadeInDown, ReduceMotion, useReducedMotion } from 'react-native-reanimated';
import type { ChatMessage } from './client';
import { citationFooter, displayedReply, replyParts, replySchedule } from './reply-parts';

const enter = FadeInDown.duration(190).withInitialValues({transform: [{translateY: 6}]}).reduceMotion(ReduceMotion.System);
type Props = {
  message: ChatMessage;
  question?: string;
  arrivedAt?: number;
  bubbleStyle: ComponentProps<typeof Animated.View>['style'];
  textStyle: ComponentProps<typeof Text>['style'];
};

export function MessageBubble({message, question, arrivedAt, bubbleStyle, textStyle}: Props) {
  const reduced = useReducedMotion();
  const assistant = message.role === 'assistant';
  const parts = useMemo(() => assistant ? replyParts(displayedReply(message.content, question)) : [message.content], [assistant, message.content, question]);
  const schedule = useMemo(() => replySchedule(parts), [parts]);
  const [now, setNow] = useState(() => performance.now());
  const elapsed = reduced || arrivedAt === undefined ? Infinity : Math.max(0, now - arrivedAt);
  const next = schedule.find(start => start > elapsed);

  useEffect(() => {
    if (next === undefined || arrivedAt === undefined) return;
    const timer = setTimeout(() => setNow(performance.now()), Math.max(1, arrivedAt + next - performance.now()));
    return () => clearTimeout(timer);
  }, [next, arrivedAt, now]);

  return <>{parts.map((part, i) => {
    if (elapsed < schedule[i]) return null;
    const footer = assistant ? citationFooter(part) : undefined;
    return <Animated.View key={i} entering={elapsed - schedule[i] < 190 ? enter : undefined}
      style={[bubbleStyle, i > 0 && {marginTop: 6}]}>
      {(!footer || footer.body) && <Text selectable accessibilityLabel={footer?.body ?? part} style={textStyle}>{footer?.body ?? part}</Text>}
      {footer?.links.map(link => <Text key={link.url} accessibilityRole="link" accessibilityLabel={link.title}
        style={[textStyle, {marginTop: 6, textDecorationLine: 'underline'}]}
        onPress={() => void Linking.openURL(link.url).catch(() => Alert.alert('링크를 열지 못했어요.'))}>{link.title}</Text>)}
    </Animated.View>;
  })}</>;
}
