import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { GUTTER, Layout, PlaceName, Space } from '../../theme';
import { useStrings } from '../../i18n';
import { AppText } from './AppText';
import { Awning } from './Awning';
import { Button } from './Button';
import { IconButton } from './IconButton';

export interface ScreenHeaderProps {
  title: string;
  /** A line under the title ("3,400 photos ready to search"). */
  subtitle?: string;
  /**
   * Hang the title on this place's awning. The awning pads for the status
   * bar itself, so its screen is `<Screen padTop={false}>`.
   */
  place?: PlaceName;
  /** Show a back arrow. */
  onBack?: () => void;
  backLabel?: string;
  /** Buttons on the right (IconButtons, `paper` on an awning). */
  actions?: React.ReactNode;
  /** `large` for tab roots; `compact` for pushed screens. */
  size?: 'large' | 'compact';
  /** More on the awning, under the title (filters, a search field). */
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The top of a screen: its name on a painted awning. The title is a TalkBack heading. */
export const ScreenHeader: React.FC<ScreenHeaderProps> = ({
  title,
  subtitle,
  place,
  onBack,
  backLabel,
  actions,
  size = 'large',
  children,
  style,
  testID = 'screen-header',
}) => {
  const { t } = useStrings();
  const row = (
    <View style={[styles.header, style]} testID={testID}>
      {onBack ? (
        <IconButton
          icon="back"
          label={backLabel ?? t('common.back')}
          onPress={onBack}
          variant={place ? 'paper' : 'plain'}
          testID={`${testID}-back`}
        />
      ) : null}
      <View style={styles.titles}>
        <AppText variant={size === 'large' ? 'display' : 'heading'} numberOfLines={2} accessibilityRole="header">
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="label" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
  if (!place) {
    return (
      <>
        {row}
        {children}
      </>
    );
  }
  return (
    <Awning place={place}>
      {row}
      {children}
    </Awning>
  );
};

export interface SectionHeaderProps {
  title: string;
  /** "See all" on the right. */
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The heading of a group on a screen ("Find quickly", "Important"). */
export const SectionHeader: React.FC<SectionHeaderProps> = ({ title, actionLabel, onAction, style, testID }) => (
  <View style={[styles.section, style]} testID={testID}>
    <AppText variant="heading" accessibilityRole="header" style={styles.sectionTitle}>
      {title}
    </AppText>
    {actionLabel && onAction ? (
      <Button
        label={actionLabel}
        onPress={onAction}
        variant="ghost"
        size="compact"
        accessibilityLabel={`${actionLabel}: ${title}`}
      />
    ) : null}
  </View>
);

const styles = StyleSheet.create({
  header: {
    minHeight: Layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: GUTTER,
    paddingTop: Space.sm,
    paddingBottom: Space.sm,
    gap: Space.md,
  },
  titles: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Space.sm },
  section: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: GUTTER,
    marginTop: Space.xxl,
    marginBottom: Space.xs,
    minHeight: 48,
  },
  sectionTitle: { flex: 1 },
});
