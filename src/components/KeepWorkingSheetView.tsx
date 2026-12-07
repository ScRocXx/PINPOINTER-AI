import React from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { AppText, Button, Icon, Sheet } from './ui';
import { NumberedSteps } from '../screens/firstRun/Points';
import { useStrings } from '../i18n';
import { Colors, Space } from '../theme';
import { keepWorkingSteps, type PhoneMaker } from '../utils/KeepWorkingGuide';

export interface KeepWorkingSheetViewProps {
  visible: boolean;
  /** Whose settings the steps are for. */
  maker: PhoneMaker;
  /** Whether Android's battery saving leaves Pinpointer alone; null while unknown. */
  batteryFree: boolean | null;
  /** Pinpointer's app info page, where the steps start. */
  onOpenSettings: () => void;
  /** Android's battery list ("Don't optimize"). */
  onOpenBatteryList: () => void;
  onClose: () => void;
}

/**
 * "Let Pinpointer keep working": the steps in this phone's own settings, with
 * no data of its own (see KeepWorkingSheet). The battery list's step shows
 * until Android says battery saving is off for Pinpointer.
 */
export const KeepWorkingSheetView: React.FC<KeepWorkingSheetViewProps> = ({
  visible,
  maker,
  batteryFree,
  onOpenSettings,
  onOpenBatteryList,
  onClose,
}) => {
  const { t } = useStrings();
  // Four steps and two buttons can be taller than a small phone: the sheet scrolls.
  const { height } = useWindowDimensions();
  const steps = keepWorkingSteps(maker).map(key => t(key));
  return (
    <Sheet visible={visible} onClose={onClose} title={t('keep.title')} testID="keep-working-sheet">
      <ScrollView
        style={{ maxHeight: Math.round(height * 0.72) }}
        contentContainerStyle={styles.content}
        testID="keep-working-scroll"
      >
        <AppText variant="small" color="textSecondary">
          {t('keep.intro')}
        </AppText>
        <NumberedSteps steps={steps} testID="keep-working-steps" />
        <Button label={t('keep.openSettings')} icon="open" onPress={onOpenSettings} block testID="keep-working-open" />
        {batteryFree !== null ? (
          <View style={styles.status} testID="keep-working-battery">
            <Icon
              name={batteryFree ? 'check' : 'info'}
              size={20}
              color={batteryFree ? Colors.success : Colors.textSecondary}
              strokeWidth={2.25}
            />
            <AppText variant="labelStrong" color={batteryFree ? 'success' : 'textSecondary'} style={styles.flex}>
              {batteryFree ? t('keep.batteryOff') : t('keep.batteryOn')}
            </AppText>
          </View>
        ) : null}
        {batteryFree !== true ? (
          <View style={styles.battery}>
            <AppText variant="small" color="textSecondary">
              {t('keep.batteryStep')}
            </AppText>
            <Button
              label={t('keep.batteryList')}
              icon="settings"
              variant="secondary"
              onPress={onOpenBatteryList}
              block
              testID="keep-working-battery-list"
            />
          </View>
        ) : null}
        <Button label={t('common.done')} variant="ghost" onPress={onClose} block testID="keep-working-done" />
      </ScrollView>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  content: { gap: Space.lg, paddingBottom: Space.xs },
  status: { flexDirection: 'row', alignItems: 'center', gap: Space.sm },
  battery: { gap: Space.sm },
  flex: { flex: 1 },
});
