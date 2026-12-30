import React from 'react';
import { ActivityIndicator, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Colors, Radius, Space, Stroke, Touch } from '../../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { IconName } from './iconPaths';
import { PressableScale } from './PressableScale';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'find';
export type ButtonSize = 'regular' | 'compact';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  /**
   * - primary: the one main action on a screen (ink)
   * - secondary: white with an ink outline
   * - ghost: underlined words, for "Not now" and links
   * - danger: removing something
   * - find: red, only for finding things (Take a photo, Start searching)
   */
  variant?: ButtonVariant;
  /** regular is 60dp tall; compact is 48dp, for inside cards. */
  size?: ButtonSize;
  icon?: IconName;
  /** Put the icon after the label (for "See all ›"). */
  iconAfter?: boolean;
  loading?: boolean;
  disabled?: boolean;
  /** Stretch to the parent's width. */
  block?: boolean;
  /** Spoken label when it should say more than `label`. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const FG: Record<ButtonVariant, string> = {
  primary: Colors.onPrimary,
  secondary: Colors.text,
  ghost: Colors.text,
  danger: Colors.onPrimary,
  find: Colors.onFind,
};

/** The app's text button. Always 48dp or taller, label always visible. */
export const Button: React.FC<ButtonProps> = ({
  label,
  onPress,
  variant = 'primary',
  size = 'regular',
  icon,
  iconAfter = false,
  loading = false,
  disabled = false,
  block = false,
  accessibilityLabel,
  accessibilityHint,
  style,
  testID,
}) => {
  const fg = FG[variant];
  const inactive = disabled || loading;
  const compact = size === 'compact';
  const iconNode = icon ? <Icon name={icon} size={compact ? 20 : 24} color={fg} strokeWidth={2.4} /> : null;

  return (
    <PressableScale
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ busy: loading }}
      testID={testID}
      style={[
        styles.base,
        compact ? styles.compact : styles.regular,
        variantStyles[variant],
        block ? styles.block : styles.inline,
        inactive && !loading ? styles.disabled : null,
        style,
      ]}
    >
      <View style={styles.row}>
        {loading ? <ActivityIndicator size="small" color={fg} testID={testID ? `${testID}-loading` : 'button-loading'} /> : null}
        {!loading && !iconAfter ? iconNode : null}
        <AppText
          variant={compact ? 'labelStrong' : 'button'}
          color={fg}
          numberOfLines={2}
          align="center"
          style={[styles.label, variant === 'ghost' ? styles.underline : null]}
        >
          {label}
        </AppText>
        {!loading && iconAfter ? iconNode : null}
      </View>
    </PressableScale>
  );
};

const styles = StyleSheet.create({
  base: {
    borderRadius: Radius.md,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Space.xl,
  },
  regular: { minHeight: Touch.comfortable },
  compact: { minHeight: Touch.min, paddingHorizontal: Space.lg, borderRadius: Radius.sm },
  block: { alignSelf: 'stretch' },
  inline: { alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space.sm + 2, paddingVertical: Space.sm },
  label: { flexShrink: 1 },
  underline: { textDecorationLine: 'underline' },
  disabled: { opacity: 0.4 },
});

const variantStyles = StyleSheet.create({
  primary: { backgroundColor: Colors.primary },
  secondary: { backgroundColor: Colors.surface, borderWidth: Stroke.ink, borderColor: Colors.outline },
  ghost: { backgroundColor: 'transparent', paddingHorizontal: Space.sm },
  danger: { backgroundColor: Colors.danger },
  find: { backgroundColor: Colors.find },
});
