import React, { useState } from 'react';
import { KeepWorkingSheet } from '../components/KeepWorkingSheet';
import { ModelDownloadSheet } from '../components/ModelDownloadSheet';
import { useDocumentAccess, usePhotoAccess } from '../hooks/useStorageAccess';
import { useNotificationAccess } from '../hooks/useNotificationAccess';
import { useModelService } from '../services/ModelService';
import { allFilesAccessApplies } from '../utils/StoragePermissions';
import { SettingsView } from './SettingsView';

export { SettingsView } from './SettingsView';
export type { SettingsViewProps } from './SettingsView';

/**
 * Settings: language, what Pinpointer can see (photos, PDFs), voice and
 * photo search (the helper sheet), the notification while it works with the
 * app closed and the steps for a phone that stops it (the keep-working
 * sheet), what Pinpointer does with your photos, and the version.
 */
export const SettingsScreen: React.FC = () => {
  const photos = usePhotoAccess();
  const docs = useDocumentAccess();
  const notify = useNotificationAccess();
  const { voice } = useModelService();
  const [helpersOpen, setHelpersOpen] = useState(false);
  const [keepWorkingOpen, setKeepWorkingOpen] = useState(false);

  return (
    <SettingsView
      photoAccess={photos.access}
      docAccess={docs.access}
      voice={voice}
      notifications={notify.access}
      // All photos: only Settings can change it. Otherwise Android's own
      // dialog, unless Android won't show it any more.
      onChangePhotos={() =>
        photos.access === 'full' || photos.access === 'blocked' ? photos.openSettings() : photos.request()
      }
      // Android 11+: the All files switch (also to turn it off), or a folder
      // when this build can't ask. Older phones: the file permission, or
      // Settings once it is already on.
      onChangePapers={() =>
        !allFilesAccessApplies()
          ? docs.access === 'all'
            ? photos.openSettings()
            : docs.allowAll()
          : docs.canAskAll || docs.access === 'all'
            ? docs.allowAll()
            : docs.chooseFolder()
      }
      // On: Android's settings, to turn it off. Off: Android's question, or its settings once it won't ask.
      onChangeNotifications={() => (notify.access === 'on' ? notify.openSettings() : notify.allow())}
      onOpenHelpers={() => setHelpersOpen(true)}
      onOpenKeepWorking={() => setKeepWorkingOpen(true)}
      sheet={
        <>
          <ModelDownloadSheet visible={helpersOpen} onClose={() => setHelpersOpen(false)} />
          <KeepWorkingSheet visible={keepWorkingOpen} onClose={() => setKeepWorkingOpen(false)} />
        </>
      }
    />
  );
};
