import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { AppText, Icon, Pin, PressableScale } from '../../components/ui';
import { useStrings } from '../../i18n';
import { Colors, GUTTER, Paints, Radius, Space, Spring, Stroke } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { subscribeMicLevel } from '../../utils/MicLevel';

export interface ListeningPanelProps {
  /** Recording: the rings follow the voice and a tap stops. */
  listening: boolean;
  /** Recording ended; Whisper is turning it into words. */
  understanding: boolean;
  onStop: () => void;
  testID?: string;
}

const STAGE = 268;
const DISC = 168;
/** Paint rings round the pin, outermost first, and how far each grows at full voice. */
const RINGS = [
  { size: 232, color: Paints.gulabi.bg, reach: 0.42 },
  { size: 200, color: Paints.santra.bg, reach: 0.26 },
  { size: DISC, color: Paints.haldi.bg, reach: 0.1 },
];

/**
 * The real microphone level, as an Animated value (0..1) that never touches
 * React state: each reading eases the value on the native driver.
 */
const useMicLevel = (active: boolean, reduceMotion: boolean): Animated.Value => {
  const level = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    // Reduce Motion: the rings stay still.
    if (!active || reduceMotion) {
      level.setValue(0);
      return;
    }
    const stop = subscribeMicLevel(v => {
      Animated.timing(level, { toValue: v, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    });
    return () => {
      stop();
      level.stopAnimation();
      level.setValue(0);
    };
  }, [active, level, reduceMotion]);
  return level;
};

/**
 * Voice search, clearly: the pin leans in to listen, its pupil and the paint
 * rings growing with the person's voice (the real level from the
 * microphone). One tap anywhere on it, or the big Stop, ends it; it also
 * stops by itself. Then the pin reads while the words are worked out.
 */
export const ListeningPanel: React.FC<ListeningPanelProps> = ({ listening, understanding, onStop, testID = 'listening-panel' }) => {
  const { t } = useStrings();
  const reduceMotion = useReducedMotion();
  const level = useMicLevel(listening, reduceMotion);

  // The rings burst open when the mic turns on, and fold away after.
  const open = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      open.setValue(listening ? 1 : 0);
      return;
    }
    const anim = Animated.spring(open, { toValue: listening ? 1 : 0, ...Spring.pop, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [listening, open, reduceMotion]);

  useEffect(() => {
    if (listening) AccessibilityInfo.announceForAccessibility(t('search.listening'));
    else if (understanding) AccessibilityInfo.announceForAccessibility(t('search.understanding'));
  }, [listening, understanding, t]);

  const title = listening ? t('search.listening') : t('search.understanding');
  const hint = listening ? t('search.listeningHint') : t('search.understandingHint');

  return (
    <View style={styles.wrap} testID={testID}>
      <PressableScale
        onPress={listening ? onStop : undefined}
        disabled={!listening}
        pressedScale={0.94}
        accessibilityRole="button"
        accessibilityLabel={listening ? t('search.stopVoice') : title}
        accessibilityHint={listening ? t('search.stopsByItself') : undefined}
        style={styles.stage}
        testID={`${testID}-stop`}
      >
        {RINGS.map((ring, i) => {
          const last = i === RINGS.length - 1;
          return (
            <Animated.View
              key={ring.size}
              pointerEvents="none"
              testID={`${testID}-ring`}
              style={[
                styles.ring,
                { width: ring.size, height: ring.size, borderRadius: ring.size / 2, backgroundColor: ring.color },
                {
                  transform: [
                    // Folded, they hide behind the yellow disc.
                    { scale: open.interpolate({ inputRange: [0, 1], outputRange: [last ? 1 : (DISC - 8) / ring.size, 1] }) },
                    { scale: level.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + ring.reach] }) },
                  ],
                },
              ]}
            />
          );
        })}
        <Pin size={132} mood={listening ? 'listening' : 'thinking'} level={listening ? level : undefined} />
        {listening ? (
          <View style={styles.stop} pointerEvents="none">
            <Icon name="stop" size={30} color={Colors.onFind} filled strokeWidth={2} />
          </View>
        ) : null}
      </PressableScale>

      <AppText variant="title" align="center" accessibilityLiveRegion="polite" testID={`${testID}-title`}>
        {title}
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        {hint}
      </AppText>
      {listening ? (
        <AppText variant="small" color="textMuted" align="center">
          {t('search.stopsByItself')}
        </AppText>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: GUTTER + Space.sm,
    paddingBottom: Space.huge * 2,
    gap: Space.sm,
  },
  stage: {
    width: STAGE,
    height: STAGE,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Space.xl,
  },
  ring: { position: 'absolute' },
  stop: {
    position: 'absolute',
    bottom: Space.sm,
    width: 64,
    height: 64,
    borderRadius: Radius.pill,
    backgroundColor: Colors.primary,
    borderWidth: Stroke.ink + 1.5,
    borderColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
