import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  AppText,
  Card,
  Icon,
  ListRow,
  Pin,
  Screen,
  ScreenHeader,
  SectionHeader,
  Segmented,
} from '../components/ui';
import { Language, useStrings } from '../i18n';
import { GUTTER, Layout, Paints, Space } from '../theme';
import type { DocumentAccess, PhotoAccess } from '../utils/StoragePermissions';
import { version as APP_VERSION } from '../../package.json';

export interface SettingsViewProps {
  /** null while still checking. */
  photoAccess: PhotoAccess | null;
  docAccess: DocumentAccess | null;
  voice: 'ready' | 'loading' | 'off';
  onChangePhotos: () => void;
  onChangePapers: () => void;
  onOpenHelpers: () => void;
  /** The voice and photo search sheet, placed by the container. */
  sheet?: React.ReactNode;
}

/** Settings as a picture of the state it's given (see SettingsScreen). */
export const SettingsView: React.FC<SettingsViewProps> = ({
  photoAccess,
  docAccess,
  voice,
  onChangePhotos,
  onChangePapers,
  onOpenHelpers,
  sheet,
}) => {
  const { t, lang, setLang } = useStrings();

  const photoStatus =
    photoAccess === 'full'
      ? t('settings.photosAll')
      : photoAccess === 'limited'
        ? t('settings.photosSome')
        : photoAccess === null
          ? undefined
          : t('settings.photosOff');
  const papersStatus =
    docAccess === 'all'
      ? t('settings.papersAll')
      : docAccess === 'folders'
        ? t('settings.papersFolders')
        : docAccess === null
          ? undefined
          : t('settings.papersOff');
  const helpersStatus =
    voice === 'ready' ? t('settings.helpersReady') : voice === 'loading' ? t('settings.helpersLoading') : t('settings.helpersOff');

  return (
    <Screen testID="settings-screen" padTop={false}>
      <ScreenHeader place="settings" title={t('settings.title')} />
      <ScrollView contentContainerStyle={styles.content}>
        <SectionHeader title={t('settings.language')} style={styles.first} />
        <View style={styles.gutter}>
          <Segmented<Language>
            accessibilityLabel={t('settings.language')}
            value={lang}
            onChange={setLang}
            options={[
              { value: 'en', label: t('lang.en'), accessibilityLabel: 'English' },
              { value: 'hi', label: t('lang.hi'), accessibilityLabel: 'Hindi, हिन्दी' },
            ]}
            testID="settings-language"
          />
        </View>

        <SectionHeader title={t('settings.access')} />
        <Card flush style={styles.gutter}>
          <ListRow
            icon="photos"
            iconPaint={Paints.gulabi.bg}
            title={t('tab.photos')}
            subtitle={photoStatus}
            onPress={onChangePhotos}
            testID="settings-photos"
          />
          <ListRow
            icon="papers"
            iconPaint={Paints.neel.bg}
            title={t('tab.papers')}
            subtitle={papersStatus}
            onPress={onChangePapers}
            last
            testID="settings-papers"
          />
        </Card>

        <SectionHeader title={t('settings.search')} />
        <Card flush style={styles.gutter}>
          <ListRow
            icon="mic"
            iconPaint={Paints.haldi.bg}
            title={t('settings.helpers')}
            subtitle={helpersStatus}
            onPress={onOpenHelpers}
            last
            testID="settings-helpers"
          />
        </Card>

        <SectionHeader title={t('settings.privacy')} />
        <Card style={styles.gutter}>
          <View style={styles.privacy}>
            <Icon name="lock" size={30} />
            <AppText variant="body" style={styles.flex}>
              {t('settings.privacyBody')}
            </AppText>
          </View>
        </Card>

        <SectionHeader title={t('settings.about')} />
        <View style={[styles.gutter, styles.about]} testID="settings-version">
          <Pin size={84} mood="idle" playful shadow />
          <View>
            <AppText variant="title">Pinpointer</AppText>
            <AppText variant="body" color="textSecondary">
              {t('settings.version', { v: APP_VERSION })}
            </AppText>
          </View>
        </View>
      </ScrollView>
      {sheet}
    </Screen>
  );
};

const styles = StyleSheet.create({
  content: { paddingTop: Layout.scallop, paddingBottom: Space.huge },
  first: { marginTop: Space.md },
  gutter: { marginHorizontal: GUTTER },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: Space.lg },
  about: { flexDirection: 'row', alignItems: 'center', gap: Space.lg, paddingTop: Space.sm },
  flex: { flex: 1 },
});
