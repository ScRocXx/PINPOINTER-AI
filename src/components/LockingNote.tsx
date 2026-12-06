import React from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from './ui';
import { useStrings } from '../i18n';
import { Colors, GUTTER, Space } from '../theme';

/**
 * The app's first frame while the old database is being encrypted: once,
 * on the first start after the update that brought encryption. The move
 * takes a few seconds on a big gallery and nothing else can be drawn
 * meanwhile, so the person sees why instead of a blank screen.
 */
export const LockingNote: React.FC = () => {
  const { t } = useStrings();
  return (
    <View style={styles.wrap} testID="database-locking">
      <AppText variant="heading" align="center" accessibilityRole="header">
        {t('progress.lockingTitle')}
      </AppText>
      <AppText color="textSecondary" align="center" style={styles.body}>
        {t('progress.lockingBody')}
      </AppText>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: Colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: GUTTER,
  },
  body: { marginTop: Space.sm, maxWidth: 420 },
});
