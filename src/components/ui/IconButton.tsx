import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Colors, HIT_SLOP, Radius, Stroke, Touch } from '../../theme';
import { Icon } from './Icon';
import { IconName } from './iconPaths';
import { PressableScale } from './PressableScale';

export type IconButtonVariant = 'plain' | 'tonal' | 'paper' | 'onNight' | 'find' | 'primary';

export interface IconButtonProps {
  icon: IconName;
  /** Required: a button with no words must still say what it does. */
  label: string;
  onPress?: () => void;
  /**
   * - plain: icon only, on any light surface or paint
   * - tonal: quiet paper-grey circle
   * - paper: white circle with an ink outline, on an awning
   * - onNight: for the dark photo viewer
   * - find: red, the mic only
   * - primary: ink circle
   */
  variant?: IconButtonVariant;
  /** Visual diameter. The touch area never drops below 48dp. Default 48. */
  size?: number;
  iconSize?: number;
  /** For toggles like the star: says "on" to TalkBack. */
  selected?: boolean;
  /** Fill the icon (a filled star when marked Important). */
  filled?: boolean;
  iconColor?: string;
  fillColor?: string;
  disabled?: boolean;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const ICON_COLOR: Record<IconButtonVariant, string> = {
  plain: Colors.text,
  tonal: Colors.text,
  paper: Colors.text,
  onNight: Colors.onNight,
  find: Colors.onFind,
  primary: Colors.onPrimary,
};

/** A round icon-only button with a required spoken label. */
export const IconButton: React.FC<IconButtonProps> = ({
  icon,
  label,
  onPress,
  variant = 'plain',
  size = Touch.min,
  iconSize,
  selected,
  filled,
  iconColor,
  fillColor,
  disabled,
  accessibilityHint,
  style,
  testID,
}) => {
  const visual = Math.max(size, 32);
  const extra = Math.max(0, (Touch.min - visual) / 2);
  const hitSlop = extra > 0 ? { top: extra, bottom: extra, left: extra, right: extra } : HIT_SLOP;

  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      pressedScale={0.88}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={selected === undefined ? undefined : { selected }}
      testID={testID}
      style={[
        styles.base,
        { width: visual, height: visual, borderRadius: Radius.pill },
        variantStyles[variant],
        disabled ? styles.disabled : null,
        style,
      ]}
    >
      <View pointerEvents="none">
        <Icon
          name={icon}
          size={iconSize ?? Math.round(visual * 0.52)}
          color={iconColor ?? ICON_COLOR[variant]}
          strokeWidth={2.3}
          filled={filled}
          fillColor={fillColor}
        />
      </View>
    </PressableScale>
  );
};

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
});

const variantStyles = StyleSheet.create({
  plain: { backgroundColor: 'transparent' },
  tonal: { backgroundColor: Colors.sunken },
  paper: { backgroundColor: Colors.surface, borderWidth: Stroke.ink, borderColor: Colors.outline },
  onNight: { backgroundColor: 'rgba(255,255,255,0.16)' },
  find: { backgroundColor: Colors.find },
  primary: { backgroundColor: Colors.primary },
});
