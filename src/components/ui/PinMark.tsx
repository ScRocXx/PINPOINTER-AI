import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { Colors } from '../../theme';
import { PIN_BODY, PIN_EYE, PIN_SHADE } from './Pin';

export interface PinMarkProps {
  /** Height in dp. */
  size?: number;
  accessibilityLabel?: string;
}

/**
 * The Pinpointer mark: the red pin with its eye looking a little to the
 * side. A still picture, for the name plate, Settings and small sizes; use
 * `Pin` where it should be alive.
 */
export const PinMark: React.FC<PinMarkProps> = ({ size = 32, accessibilityLabel }) => (
  <Svg
    width={(size * 64) / 84}
    height={size}
    viewBox="0 0 64 84"
    testID="pin-mark"
    accessible={!!accessibilityLabel}
    accessibilityLabel={accessibilityLabel}
    importantForAccessibility={accessibilityLabel ? 'yes' : 'no-hide-descendants'}
  >
    <Path d={PIN_BODY} fill={Colors.find} />
    <Path d={PIN_SHADE} fill={Colors.findDeep} />
    <Circle cx={PIN_EYE.x} cy={PIN_EYE.y} r={PIN_EYE.r} fill={Colors.surface} />
    <Circle cx={PIN_EYE.x + 4} cy={PIN_EYE.y + 3} r={9} fill={Colors.text} />
    <Circle cx={PIN_EYE.x + 7.5} cy={PIN_EYE.y - 0.5} r={2.6} fill={Colors.surface} />
  </Svg>
);
