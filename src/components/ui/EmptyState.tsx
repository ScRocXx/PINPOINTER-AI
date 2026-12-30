import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Paints, Radius, Space } from '../../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon } from './Icon';
import { IconName } from './iconPaths';
import { Pin, PinMood } from './Pin';

export interface EmptyStateProps {
  /** What is missing: shown on the card the pin stands by. */
  icon: IconName;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** The pin reads along while something is still being looked for. */
  searching?: boolean;
  /** How the pin feels about it. Default `puzzled` (`thinking` while searching). */
  mood?: PinMood;
  /** The card's paint. Default yellow. */
  paint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * What a screen shows when there's nothing yet: the pin beside an empty
 * card, a plain title, one line on what to do, one button.
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  body,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  searching = false,
  mood,
  paint = Paints.haldi.bg,
  style,
  testID = 'empty-state',
}) => (
  <View style={[styles.wrap, style]} testID={testID}>
    <View style={styles.art}>
      <View style={[styles.card, { backgroundColor: paint }]}>
        <Icon name={icon} size={44} strokeWidth={2} />
      </View>
      <Pin size={100} mood={mood ?? (searching ? 'thinking' : 'puzzled')} shadow playful style={styles.pin} />
    </View>
    <AppText variant="heading" align="center" accessibilityRole="header">
      {title}
    </AppText>
    {body ? (
      <AppText variant="body" color="textSecondary" align="center">
        {body}
      </AppText>
    ) : null}
    {actionLabel && onAction ? (
      <Button label={actionLabel} onPress={onAction} style={styles.action} testID={`${testID}-action`} />
    ) : null}
    {secondaryLabel && onSecondary ? (
      <Button label={secondaryLabel} onPress={onSecondary} variant="ghost" style={styles.secondary} testID={`${testID}-secondary`} />
    ) : null}
  </View>
);

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingHorizontal: Space.xxl, paddingVertical: Space.xxxl, gap: Space.sm },
  art: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: Space.lg },
  card: {
    width: 92,
    height: 92,
    borderRadius: Radius.xs,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-5deg' }],
  },
  pin: { marginLeft: -Space.lg, marginBottom: -Space.sm },
  action: { alignSelf: 'center', marginTop: Space.lg },
  secondary: { alignSelf: 'center' },
});
