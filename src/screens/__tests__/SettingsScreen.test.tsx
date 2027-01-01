import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SettingsScreen } from '../SettingsScreen';
import { LanguageProvider, LANGUAGE_STORAGE_KEY, en, hi } from '../../i18n';
import { version } from '../../../package.json';
import { DocumentAccessApi, PhotoAccessApi } from '../../hooks/useStorageAccess';
import type { NotificationAccessApi } from '../../hooks/useNotificationAccess';

// `voice` is what the screens read; the two flags describe the model behind it.
const mockModels = {
  isSTTLoaded: true,
  isSTTLoading: false,
  downloadAndLoadSTT: jest.fn(async () => {}),
  get voice(): 'ready' | 'loading' | 'off' {
    return this.isSTTLoaded ? 'ready' : this.isSTTLoading ? 'loading' : 'off';
  },
};
jest.mock('../../services/ModelService', () => ({ useModelService: () => mockModels }));

const mockPhotos: PhotoAccessApi = {
  access: 'full',
  refresh: jest.fn(async () => 'full' as const),
  request: jest.fn(async () => 'full' as const),
  openSettings: jest.fn(async () => 'full' as const),
};
const mockDocs: DocumentAccessApi = {
  access: 'all',
  canAskAll: true,
  refresh: jest.fn(async () => 'all' as const),
  allowAll: jest.fn(async () => 'all' as const),
  chooseFolder: jest.fn(async () => true),
  pickFiles: jest.fn(async () => 1),
};
let mockAllFiles = true;
jest.mock('../../utils/StoragePermissions', () => ({ allFilesAccessApplies: () => mockAllFiles }));
jest.mock('../../hooks/useStorageAccess', () => ({
  usePhotoAccess: () => mockPhotos,
  useDocumentAccess: () => mockDocs,
}));
const mockNotify: NotificationAccessApi = {
  access: 'on',
  allow: jest.fn(async () => {}),
  openSettings: jest.fn(async () => {}),
};
jest.mock('../../hooks/useNotificationAccess', () => ({ useNotificationAccess: () => mockNotify }));

const renderSettings = () =>
  render(
    <LanguageProvider initialLanguage="en">
      <SettingsScreen />
    </LanguageProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockPhotos.access = 'full';
  mockDocs.access = 'all';
  mockDocs.canAskAll = true;
  mockAllFiles = true;
  mockModels.isSTTLoaded = true;
  mockModels.isSTTLoading = false;
  mockNotify.access = 'on';
});

describe('SettingsScreen', () => {
  it('credits the speech models, the photo model and the font', async () => {
    await renderSettings();
    expect(screen.getByText(en['settings.credits'])).toBeTruthy();
    expect(screen.getByText(en['settings.creditsBody'])).toBeTruthy();
    expect(en['settings.creditsBody']).toMatch(/indic-lekhan.*CC BY 4\.0/);
    expect(en['settings.creditsBody']).toMatch(/TinyASR \(Telegram, Apache 2\.0\), trained on YODAS \(CC BY 3\.0\), with Silero VAD \(MIT\)/);
    expect(en['settings.creditsBody']).toMatch(/Perception Encoder \(Meta, Apache 2\.0\)/);
  });

  it('shows privacy and the version in plain words', async () => {
    await renderSettings();
    expect(screen.getByRole('header', { name: en['settings.title'] })).toBeTruthy();
    expect(screen.getByText(en['settings.privacyBody'])).toBeTruthy();
    expect(screen.getByText(`Version ${version}`)).toBeTruthy();
  });

  it('switches the whole app to Hindi and remembers it', async () => {
    await renderSettings();
    await fireEvent.press(screen.getByRole('radio', { name: 'Hindi, हिन्दी' }));
    expect(screen.getByRole('header', { name: hi['settings.title'] })).toBeTruthy();
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(LANGUAGE_STORAGE_KEY, 'hi');
    expect(screen.getByRole('radio', { name: 'Hindi, हिन्दी' }).props.accessibilityState).toMatchObject({ selected: true });
  });
});

describe('when you leave the app', () => {
  it('says notifications are on, the battery rule, and opens Android’s settings to change them', async () => {
    await renderSettings();
    expect(screen.getByText(en['settings.whenClosed'])).toBeTruthy();
    expect(screen.getByText(en['settings.notifyOn'])).toBeTruthy();
    expect(screen.getByText(en['settings.whenClosedBody'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-notifications'));
    expect(mockNotify.openSettings).toHaveBeenCalledTimes(1);
    expect(mockNotify.allow).not.toHaveBeenCalled();
  });

  it('turns them on from the row when they are off', async () => {
    mockNotify.access = 'off';
    await renderSettings();
    expect(screen.getByText(en['settings.notifyOff'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-notifications'));
    expect(mockNotify.allow).toHaveBeenCalledTimes(1);
  });

  it('opens the steps for a phone that stops Pinpointer, any time', async () => {
    await renderSettings();
    expect(screen.getByText(en['settings.keepWorking'])).toBeTruthy();
    expect(screen.getByText(en['settings.keepWorkingBody'])).toBeTruthy();
    expect(screen.queryByTestId('keep-working-sheet')).toBeNull();

    await fireEvent.press(screen.getByTestId('settings-keep-working'));
    await act(async () => {});
    expect(screen.getByRole('header', { name: en['keep.title'] })).toBeTruthy();
    expect(screen.getByText(en['keep.step1'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('keep-working-done'));
    // The sheet slides away (Duration.quick), then leaves.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 400));
    });
    expect(screen.queryByTestId('keep-working-steps')).toBeNull();
  });
});

describe('what Pinpointer can see', () => {
  it('says all photos and all PDFs, and sends a change to Settings', async () => {
    await renderSettings();
    expect(screen.getByText(en['settings.photosAll'])).toBeTruthy();
    expect(screen.getByText(en['settings.papersAll'])).toBeTruthy();

    await fireEvent.press(screen.getByTestId('settings-photos'));
    expect(mockPhotos.openSettings).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('settings-papers'));
    expect(mockDocs.allowAll).toHaveBeenCalledTimes(1);
  });

  it('offers all photos when only some are allowed, through Android’s own dialog', async () => {
    mockPhotos.access = 'limited';
    await renderSettings();
    expect(screen.getByText(en['settings.photosSome'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-photos'));
    expect(mockPhotos.request).toHaveBeenCalledTimes(1);
    expect(mockPhotos.openSettings).not.toHaveBeenCalled();
  });

  it('goes to Settings when Android won’t ask again', async () => {
    mockPhotos.access = 'blocked';
    await renderSettings();
    expect(screen.getByText(en['settings.photosOff'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-photos'));
    expect(mockPhotos.openSettings).toHaveBeenCalledTimes(1);
  });

  it('offers a folder when this build can’t ask for all files', async () => {
    mockDocs.access = 'folders';
    mockDocs.canAskAll = false;
    await renderSettings();
    expect(screen.getByText(en['settings.papersFolders'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settings-papers'));
    expect(mockDocs.chooseFolder).toHaveBeenCalledTimes(1);
    expect(mockDocs.allowAll).not.toHaveBeenCalled();
  });

  it('below Android 11 asks for the file permission, or opens Settings once it is on', async () => {
    mockAllFiles = false;
    mockDocs.canAskAll = false;
    mockDocs.access = 'none';
    const { rerender } = await renderSettings();
    await fireEvent.press(screen.getByTestId('settings-papers'));
    expect(mockDocs.allowAll).toHaveBeenCalledTimes(1);
    expect(mockDocs.chooseFolder).not.toHaveBeenCalled();

    mockDocs.access = 'all';
    await rerender(
      <LanguageProvider initialLanguage="en">
        <SettingsScreen />
      </LanguageProvider>,
    );
    await fireEvent.press(screen.getByTestId('settings-papers'));
    expect(mockPhotos.openSettings).toHaveBeenCalledTimes(1);
    expect(mockDocs.allowAll).toHaveBeenCalledTimes(1);
  });

  it('shows nothing under a row while still checking', async () => {
    mockPhotos.access = null;
    mockDocs.access = null;
    await renderSettings();
    expect(screen.queryByText(en['settings.photosOff'])).toBeNull();
    expect(screen.queryByText(en['settings.papersOff'])).toBeNull();
  });
});

describe('voice and photo search', () => {
  it('opens the helper sheet, which never opened before', async () => {
    await renderSettings();
    expect(screen.getByText(en['settings.helpersReady'])).toBeTruthy();
    expect(screen.queryByTestId('model-sheet')).toBeNull();

    await fireEvent.press(screen.getByTestId('settings-helpers'));
    await act(async () => {});
    expect(screen.getByTestId('model-sheet')).toBeTruthy();
    expect(screen.getByRole('header', { name: en['models.title'] })).toBeTruthy();
    expect(screen.getByText(en['models.voiceBody'])).toBeTruthy();
  });

  it('says when voice search is loading or broken', async () => {
    mockModels.isSTTLoaded = false;
    mockModels.isSTTLoading = true;
    const { rerender } = await renderSettings();
    expect(screen.getByText(en['settings.helpersLoading'])).toBeTruthy();

    mockModels.isSTTLoading = false;
    await rerender(
      <LanguageProvider initialLanguage="en">
        <SettingsScreen />
      </LanguageProvider>,
    );
    expect(screen.getByText(en['settings.helpersOff'])).toBeTruthy();
  });
});
