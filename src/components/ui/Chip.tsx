import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Colors, Radius, Space, Stroke, Tints, TintName, Touch } from '../../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { IconName } from './iconPaths';
import { PressableScale } from './PressableScale';

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: IconName;
  /** Show a small × after the label (for removing a recent search). */
  removable?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * A filter or suggestion. 48dp tall. A selected chip turns ink and gets a
 * tick, so the state doesn't depend on colour alone.
 */
export const Chip: React.FC<ChipProps> = ({
  label,
  selected = false,
  onPress,
  icon,
  removable,
  accessibilityLabel,
  style,
  testID,
}) => {
  const fg = selected ? Colors.onPrimary : Colors.text;
  const lead: IconName | undefined = selected ? 'check' : icon;
  return (
    <PressableScale
      onPress={onPress}
      pressedScale={0.94}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      testID={testID}
      style={[styles.chip, selected ? styles.selected : styles.idle, style]}
    >
      {lead ? <Icon name={lead} size={18} color={fg} strokeWidth={2.6} /> : null}
      <AppText variant="labelStrong" color={fg} numberOfLines={1}>
        {label}
      </AppText>
      {removable ? <Icon name="close" size={16} color={Colors.textSecondary} strokeWidth={2.6} /> : null}
    </PressableScale>
  );
};

export interface TagProps {
  label: string;
  /** A kind of paper, `found` for matches, `important`, or plain. */
  tone?: TintName | 'found' | 'important' | 'neutral';
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const toneColor = (tone: NonNullable<TagProps['tone']>): string => {
  switch (tone) {
    case 'found':
      return Colors.marker;
    case 'important':
      return Colors.star;
    case 'neutral':
      return Colors.sunken;
    default:
      return Tints[tone].bg;
  }
};

/** A small painted label that can't be tapped ("Bill", "Looks similar"). Ink on paint. */
export const Tag: React.FC<TagProps> = ({ label, tone = 'neutral', icon, style, testID }) => (
  <View style={[styles.tag, { backgroundColor: toneColor(tone) }, style]} testID={testID}>
    {icon ? <Icon name={icon} size={16} color={Colors.text} strokeWidth={2.4} /> : null}
    <AppText variant="label" numberOfLines={1}>
      {label}
    </AppText>
  </View>
);

const styles = StyleSheet.create({
  chip: {
    minHeight: Touch.min,
    borderRadius: Radius.pill,
    paddingHorizontal: Space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.xs + 2,
    borderWidth: Stroke.chip,
  },
  idle: { backgroundColor: Colors.surface, borderColor: Colors.lineStrong },
  selected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  tag: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.xs + 1,
    borderRadius: Radius.xs,
    paddingHorizontal: Space.sm + 1,
    paddingVertical: Space.xxs,
  },
});
