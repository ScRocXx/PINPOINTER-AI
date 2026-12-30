import React, { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, StyleSheet, View } from 'react-native';
import { Colors, Layout, PlaceName, Places, Radius, Space, Spring, Stroke, Touch } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { IconName } from './iconPaths';
import { PressableScale } from './PressableScale';

export interface TabBarItem {
  key: string;
  label: string;
  icon: IconName;
  /** Whose paint this tab wears when it's open. Default yellow (home). */
  place?: PlaceName;
}

export interface TabBarProps {
  /** Four tabs: two go left of the Scan button, two go right. */
  items: ReadonlyArray<TabBarItem>;
  activeKey: string;
  onSelect: (key: string) => void;
  /** The raised orange button in the middle. */
  scanLabel: string;
  scanAccessibilityLabel?: string;
  onScan: () => void;
  /** Bottom safe-area inset (the gesture bar). */
  bottomInset?: number;
  /** Hide while the keyboard is open, so it never sits on top of it. */
  hideOnKeyboard?: boolean;
  testID?: string;
}

/** How far the open tab's block stands above the counter. */
const RISE = 9;

/** The painted block under the open tab. It springs up from behind the counter. */
const TabBlock: React.FC<{ active: boolean; color: string; inset: number; testID?: string }> = ({ active, color, inset, testID }) => {
  const reduceMotion = useReducedMotion();
  const up = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) {
      up.setValue(active ? 1 : 0);
      return;
    }
    const anim = Animated.spring(up, { toValue: active ? 1 : 0, ...(active ? Spring.drop : Spring.gentle), useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [active, reduceMotion, up]);
  const travel = Layout.tabBarHeight + RISE + inset + 12;
  return (
    <Animated.View
      pointerEvents="none"
      testID={testID}
      style={[
        styles.block,
        { backgroundColor: color, bottom: -inset - 20 },
        { transform: [{ translateY: up.interpolate({ inputRange: [0, 1], outputRange: [travel, 0] }) }] },
      ]}
    />
  );
};

/**
 * The bottom bar is the shop's counter: an ink line with everything on it.
 * The open tab is a block in its place's paint, so home is always yellow and
 * papers are always blue. Labels always show (icons alone confuse first-time
 * users).
 */
export const TabBar: React.FC<TabBarProps> = ({
  items,
  activeKey,
  onSelect,
  scanLabel,
  scanAccessibilityLabel,
  onScan,
  bottomInset = 0,
  hideOnKeyboard = true,
  testID = 'tab-bar',
}) => {
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const half = Math.ceil(items.length / 2);

  useEffect(() => {
    if (!hideOnKeyboard) {
      return;
    }
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [hideOnKeyboard]);

  if (keyboardOpen) {
    return null;
  }

  const renderTab = (item: TabBarItem) => {
    const active = item.key === activeKey;
    return (
      <View key={item.key} style={styles.slot}>
        <TabBlock
          active={active}
          color={Places[item.place ?? 'home'].bg}
          inset={bottomInset}
          testID={active ? `${testID}-indicator` : undefined}
        />
        <PressableScale
          onPress={() => onSelect(item.key)}
          pressedScale={0.9}
          accessibilityRole="tab"
          accessibilityLabel={item.label}
          accessibilityState={{ selected: active }}
          style={styles.tab}
          testID={`${testID}-${item.key}`}
        >
          <Icon name={item.icon} size={28} strokeWidth={2.2} filled={active} fillColor={Colors.surface} />
          <AppText variant={active ? 'labelStrong' : 'label'} numberOfLines={1} maxFontSizeMultiplier={1.25}>
            {item.label}
          </AppText>
        </PressableScale>
      </View>
    );
  };

  return (
    <View style={[styles.bar, { paddingBottom: bottomInset }]} accessibilityRole="tablist" testID={testID}>
      <View style={styles.row}>
        {items.slice(0, half).map(renderTab)}
        <View style={styles.slot}>
          <View style={styles.tab}>
            <PressableScale
              onPress={onScan}
              pressedScale={0.9}
              accessibilityRole="button"
              accessibilityLabel={scanAccessibilityLabel ?? scanLabel}
              style={styles.fab}
              testID={`${testID}-scan`}
            >
              <Icon name="scan" size={32} strokeWidth={2.4} />
            </PressableScale>
            <AppText variant="label" numberOfLines={1} maxFontSizeMultiplier={1.25}>
              {scanLabel}
            </AppText>
          </View>
        </View>
        {items.slice(half).map(renderTab)}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: { backgroundColor: Colors.surface, borderTopWidth: Stroke.ink, borderTopColor: Colors.outline },
  row: { flexDirection: 'row', minHeight: Layout.tabBarHeight, alignItems: 'stretch', paddingHorizontal: Space.xs },
  slot: { flex: 1 },
  tab: {
    flex: 1,
    minHeight: Touch.comfortable,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: Space.xxs,
    paddingBottom: Space.sm + 1,
  },
  block: {
    position: 'absolute',
    top: -RISE,
    left: Space.xxs,
    right: Space.xxs,
    borderTopLeftRadius: Radius.sm,
    borderTopRightRadius: Radius.sm,
  },
  fab: {
    width: Touch.fab,
    height: Touch.fab,
    borderRadius: Touch.fab / 2,
    marginTop: -Space.xxl,
    backgroundColor: Places.scan.bg,
    borderWidth: Stroke.ink,
    borderColor: Colors.outline,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
