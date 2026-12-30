import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Colors, Elevation, Radius, Space, Stroke, Touch } from '../../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { IconName } from './iconPaths';
import { PressableScale } from './PressableScale';

export interface CardProps {
  children: React.ReactNode;
  onPress?: () => void;
  /** Spoken label when the whole card is one button. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** No padding, for cards that start with a photo. */
  flush?: boolean;
  /** raised for cards that float over the page; none (default) lies on it. */
  elevation?: 'none' | 'raised';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * A slip of plain paper: warm grey, no border, no shadow. Raised cards are
 * white with an ink outline. Tappable when given `onPress`.
 */
export const Card: React.FC<CardProps> = ({
  children,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  flush,
  elevation = 'none',
  style,
  testID,
}) => {
  const cardStyle = [styles.card, elevation === 'raised' ? styles.raised : null, flush ? null : styles.padded, style];
  if (!onPress) {
    return (
      <View style={cardStyle} testID={testID}>
        {children}
      </View>
    );
  }
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={cardStyle}
      testID={testID}
    >
      {children}
    </PressableScale>
  );
};

export interface ListRowProps {
  title: string;
  subtitle?: string;
  /** An icon on a square of paint on the left. */
  icon?: IconName;
  /** The paint behind the icon. Default white. */
  iconPaint?: string;
  /** Anything on the left instead of the icon (a thumbnail). */
  leading?: React.ReactNode;
  /** Anything on the right instead of the chevron (a switch, a tag). */
  trailing?: React.ReactNode;
  /** Show a › when the row opens something. Default: true when tappable. */
  chevron?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Leave out the divider under the last row of a group. */
  last?: boolean;
  danger?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** One line in a list or a settings group. At least 68dp tall. */
export const ListRow: React.FC<ListRowProps> = ({
  title,
  subtitle,
  icon,
  iconPaint = Colors.surface,
  leading,
  trailing,
  chevron,
  onPress,
  accessibilityLabel,
  last,
  danger,
  style,
  testID,
}) => {
  const showChevron = chevron ?? (!!onPress && !trailing);
  const body = (
    <>
      {leading ??
        (icon ? (
          <View style={[styles.iconTile, { backgroundColor: iconPaint }]}>
            <Icon name={icon} size={26} color={danger ? Colors.danger : Colors.text} />
          </View>
        ) : null)}
      <View style={styles.text}>
        <AppText variant="bodyStrong" color={danger ? 'danger' : 'text'} numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small" color="textSecondary" numberOfLines={3}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {trailing}
      {showChevron ? <Icon name="chevronRight" size={24} /> : null}
    </>
  );
  const rowStyle = [styles.row, last ? null : styles.divider, style];

  if (!onPress) {
    return (
      <View style={rowStyle} testID={testID} accessible accessibilityLabel={accessibilityLabel}>
        {body}
      </View>
    );
  }
  return (
    <PressableScale
      onPress={onPress}
      pressedScale={0.985}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
      style={rowStyle}
      testID={testID}
    >
      {body}
    </PressableScale>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.sunken,
    borderRadius: Radius.md,
    overflow: 'hidden',
  },
  raised: {
    backgroundColor: Colors.surface,
    borderWidth: Stroke.ink,
    borderColor: Colors.outline,
    ...Elevation.raised,
  },
  padded: { padding: Space.lg },
  row: {
    minHeight: Touch.comfortable + Space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.md,
    paddingVertical: Space.md,
    paddingHorizontal: Space.lg,
  },
  divider: { borderBottomWidth: Stroke.chip, borderBottomColor: Colors.line },
  iconTile: {
    width: 48,
    height: 48,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: Space.xxs },
});
