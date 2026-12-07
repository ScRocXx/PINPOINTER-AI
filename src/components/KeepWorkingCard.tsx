import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AppText, Button, Card, Icon, Reveal } from './ui';
import { useStrings } from '../i18n';
import { Colors, Radius, Space } from '../theme';

export interface KeepWorkingCardProps {
  /** Open the steps for this phone (the card is answered). */
  onFix: () => void;
  /** Hide the card (answered too). */
  onNotNow: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Home's card when the phone keeps stopping Pinpointer while it gets photos
 * ready (PhoneStops): "Your phone stopped Pinpointer", Fix it, Not now.
 */
export const KeepWorkingCard: React.FC<KeepWorkingCardProps> = ({ onFix, onNotNow, style, testID = 'keep-working-card' }) => {
  const { t } = useStrings();
  return (
    <Reveal style={style} testID={testID}>
      <Card style={styles.card}>
        <View style={styles.row}>
          <View style={styles.badge}>
            <Icon name="info" size={22} color={Colors.onPrimarySoft} strokeWidth={2} />
          </View>
          <View style={styles.text} accessible accessibilityRole="alert">
            <AppText variant="bodyStrong">{t('keep.cardTitle')}</AppText>
            <AppText variant="small" color="textSecondary">
              {t('keep.cardBody')}
            </AppText>
          </View>
        </View>
        <View style={styles.actions}>
          <Button label={t('keep.fix')} icon="settings" onPress={onFix} size="compact" testID={`${testID}-fix`} />
          <Button label={t('common.notNow')} variant="ghost" onPress={onNotNow} size="compact" testID={`${testID}-not-now`} />
        </View>
      </Card>
    </Reveal>
  );
};

const styles = StyleSheet.create({
  card: { gap: Space.md, padding: Space.lg },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.md },
  badge: {
    width: 40,
    height: 40,
    borderRadius: Radius.xs + 2,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: Space.xxs },
  // Large fonts: "Not now" goes under "Fix it" instead of squeezing it.
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space.sm, marginLeft: 40 + Space.md },
});
