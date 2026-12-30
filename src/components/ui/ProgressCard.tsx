import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Colors, Space } from '../../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Card } from './Card';
import { Icon } from './Icon';
import { ProgressBar } from './Progress';

export type ProgressCardState = 'running' | 'paused' | 'done';

export interface ProgressCardProps {
  /** "Getting your photos ready" / "All 3,400 photos ready". */
  title: string;
  /** "1,240 of 3,400 · you can search now" / "Checked 2 min ago". */
  detail?: string;
  /** 0 to 1 while running; undefined while the total is unknown. */
  value?: number;
  state: ProgressCardState;
  /** The one action: Pause / Resume / Check again. */
  actionLabel?: string;
  onAction?: () => void;
  /** A quiet line under the bar ("Keeps going while charging"). */
  note?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Indexing progress in plain words. While it runs, the pin walks along the
 * line, reading. Done is only a tick and a line of text, so finished never
 * looks busy.
 */
export const ProgressCard: React.FC<ProgressCardProps> = ({
  title,
  detail,
  value,
  state,
  actionLabel,
  onAction,
  note,
  style,
  testID = 'progress-card',
}) => {
  const words = (
    <View style={styles.text}>
      <AppText variant="bodyStrong" accessibilityRole="header">
        {title}
      </AppText>
      {detail ? (
        <AppText variant="small" color="textSecondary">
          {detail}
        </AppText>
      ) : null}
    </View>
  );

  if (state === 'done') {
    return (
      <View style={[styles.done, style]} testID={testID}>
        <Icon name="check" size={26} color={Colors.success} strokeWidth={3} />
        {words}
        {actionLabel && onAction ? (
          <Button label={actionLabel} onPress={onAction} variant="ghost" size="compact" testID={`${testID}-action`} />
        ) : null}
      </View>
    );
  }

  return (
    <Card style={style} testID={testID}>
      {words}
      <ProgressBar
        value={value}
        rider={state === 'running' ? 'thinking' : 'still'}
        accessibilityLabel={title}
        style={styles.bar}
        testID={`${testID}-bar`}
      />
      {note || (actionLabel && onAction) ? (
        <View style={styles.bottom}>
          <AppText variant="small" color="textMuted" style={styles.note}>
            {note ?? ''}
          </AppText>
          {actionLabel && onAction ? (
            <Button
              label={actionLabel}
              onPress={onAction}
              variant="secondary"
              size="compact"
              icon={state === 'running' ? 'pause' : 'play'}
              testID={`${testID}-action`}
            />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
};

const styles = StyleSheet.create({
  done: { flexDirection: 'row', alignItems: 'center', gap: Space.md },
  text: { flex: 1, gap: Space.xxs },
  bar: { marginTop: Space.xs },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: Space.md, marginTop: Space.md },
  note: { flex: 1 },
});
