import { Fragment, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../../ui/theme';

// Positions and diameters on the original 313 × 169 topic canvas.
const positions = [
  { x: 86, y: 0, diameter: 133, layer: 4, font: 20, badgeX: 176, badgeY: 0, turn: 15 },
  { x: 0, y: 43, diameter: 88, layer: 3, font: 16, badgeX: 0, badgeY: 44, turn: -15 },
  { x: 195, y: 94, diameter: 75, layer: 1, font: 16, badgeX: 253, badgeY: 112, turn: 15 },
  { x: 253, y: 59, diameter: 56, layer: 2, font: 14, badgeX: 250, badgeY: 52, turn: 15 },
];

export function TopicBubbles({ words, emptyAction }: { words: [string, number][]; emptyAction?: ReactNode }) {
  const empty = words.length === 0;
  return (
    <View style={s.stage}>
      {positions.map((p, i) => {
        const topic = words[i];
        if (!empty && !topic) return null;
        return (
          <Fragment key={i}>
            <View
              accessible={!!topic}
              accessibilityLabel={topic && `${topic[0]} ${topic[1]}번`}
              style={[s.bubble, i === 0 && s.primary, empty && s.empty, {
                left: `${100 * p.x / 313}%`, top: `${100 * p.y / 169}%`,
                width: `${100 * p.diameter / 313}%`, zIndex: p.layer,
              }]}
            >
              {topic && <Text numberOfLines={1} adjustsFontSizeToFit style={[s.word, {fontSize: p.font}]}>{topic[0]}</Text>}
            </View>
            {topic && <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={[s.badge, {
                left: `${100 * p.badgeX / 313}%`, top: `${100 * p.badgeY / 169}%`,
                transform: [{rotate: `${p.turn}deg`}],
              }]}>
              <Text style={s.count}>{topic[1]}</Text>
            </View>}
          </Fragment>
        );
      })}
      {empty && emptyAction && <View style={s.action}>{emptyAction}</View>}
    </View>
  );
}

const s = StyleSheet.create({
  stage: {alignSelf: 'center', width: '100%', maxWidth: 313, aspectRatio: 313 / 169, marginVertical: 8},
  bubble: {position: 'absolute', aspectRatio: 1, borderRadius: 100, backgroundColor: '#353535',
    borderWidth: StyleSheet.hairlineWidth, borderColor: '#535353', paddingHorizontal: 5,
    alignItems: 'center', justifyContent: 'center'},
  primary: {backgroundColor: '#473427', borderColor: '#80573A'},
  empty: {opacity: .32},
  word: {fontWeight: '600', color: theme.text, textAlign: 'center'},
  badge: {position: 'absolute', zIndex: 5, minWidth: 21, borderRadius: 12, alignItems: 'center',
    paddingHorizontal: 5, paddingVertical: 2, backgroundColor: theme.ink, borderWidth: 1, borderColor: '#645447'},
  count: {fontSize: 12, color: theme.text, fontVariant: ['tabular-nums']},
  action: {...StyleSheet.absoluteFill, zIndex: 6, justifyContent: 'center'},
});
