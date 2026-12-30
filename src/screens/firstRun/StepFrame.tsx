import React, { useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import { useStrings } from '../../i18n';
import { Awning } from '../../components/ui';
import { Colors, Duration, Ease, GUTTER, Layout, PlaceName, Radius, Space, Stroke } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';

/** Width of the active step dot; idle dots are round. */
const DOT = 10;
const DOT_ACTIVE = 30;

export interface StepDotsProps {
  /** The step on show, from 0. */
  index: number;
  count: number;
  /** The step we came from, so the pill slides from there. */
  from?: number;
}

/**
 * "Step 2 of 4" as dots. The active one is an ink pill that stretches
 * across from the previous step. TalkBack reads the step in words.
 */
export const StepDots: React.FC<StepDotsProps> = ({ index, count, from = index }) => {
  const { t } = useStrings();
  const reduceMotion = useReducedMotion();
  const widths = useRef(
    Array.from({ length: count }, (_, i) => new Animated.Value(i === from ? DOT_ACTIVE : DOT)),
  ).current;

  useEffect(() => {
    const anims = widths.map((w, i) => {
      const to = i === index ? DOT_ACTIVE : DOT;
      if (reduceMotion) {
        w.setValue(to);
        return null;
      }
      // Width is a layout prop, so no native driver; it's four small views.
      return Animated.timing(w, { toValue: to, duration: Duration.base, easing: Ease.standard, useNativeDriver: false });
    });
    const running = anims.filter((a): a is Animated.CompositeAnimation => a !== null);
    running.forEach(a => a.start());
    return () => running.forEach(a => a.stop());
  }, [index, reduceMotion, widths]);

  return (
    <View
      style={styles.dots}
      accessible
      accessibilityLabel={t('onboarding.step', { i: index + 1, n: count })}
      testID="step-dots"
    >
      {widths.map((width, i) => (
        <Animated.View
          key={i}
          style={[styles.dot, { width, backgroundColor: i === index ? Colors.primary : Colors.line }]}
        />
      ))}
    </View>
  );
};

export interface StepFrameProps {
  /** The step's paint: the same one its tab has in the app. */
  place: PlaceName;
  /** The row at the top of the awning: a back arrow or the language switch. */
  top?: React.ReactNode;
  /** The scene painted on the awning. Left out when the words matter more. */
  art?: React.ReactNode;
  /** Scrolls when the phone's text is large or the screen is short. */
  children: React.ReactNode;
  dots: StepDotsProps;
  /** The buttons at the bottom, main action first. */
  actions: React.ReactNode;
  /** -1 when going back, so the step slides in from the left. */
  direction?: 1 | -1;
  testID?: string;
}

/**
 * The frame every first-run step shares: its awning drops in with a scene on
 * it, the words slide in from the side they come from, and the dots and
 * buttons stay pinned to the bottom. With Reduce Motion it just appears.
 */
export const StepFrame: React.FC<StepFrameProps> = ({ place, top, art, children, dots, actions, direction = 1, testID }) => {
  const reduceMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: Duration.slow,
      easing: Ease.standard,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [progress, reduceMotion]);

  const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [46 * direction, 0] });

  // A line above the buttons when there's more to read under them.
  const [viewport, setViewport] = useState(0);
  const [height, setHeight] = useState(0);
  const more = viewport > 0 && height > viewport + 4;

  return (
    <View style={styles.root} testID={testID}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.page}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onLayout={e => setViewport(e.nativeEvent.layout.height)}
        onContentSizeChange={(_, h) => setHeight(h)}
      >
        <Awning place={place}>
          <View style={styles.top}>{top}</View>
          {art ? <View style={styles.art}>{art}</View> : null}
        </Awning>
        <Animated.View style={[styles.content, { opacity: progress, transform: [{ translateX }] }]}>{children}</Animated.View>
      </ScrollView>
      <View style={[styles.footer, more ? styles.footerLine : null]}>
        <StepDots {...dots} />
        <View style={styles.actions}>{actions}</View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: {
    minHeight: 68,
    paddingHorizontal: GUTTER,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scroll: { flex: 1 },
  art: { marginTop: -Space.md, paddingBottom: Space.md },
  page: { flexGrow: 1 },
  content: {
    paddingHorizontal: GUTTER,
    paddingTop: Layout.scallop + Space.lg,
    paddingBottom: Space.lg,
    gap: Space.lg,
  },
  footer: { paddingHorizontal: GUTTER, paddingTop: Space.sm, paddingBottom: Space.lg, gap: Space.lg },
  footerLine: { borderTopWidth: Stroke.chip, borderTopColor: Colors.line },
  actions: { gap: Space.sm },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: Space.sm, paddingVertical: Space.xs },
  dot: { height: DOT, borderRadius: Radius.pill },
});
