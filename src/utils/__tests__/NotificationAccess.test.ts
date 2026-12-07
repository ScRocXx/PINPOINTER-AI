/**
 * NotificationAccess: whether the indexing notification shows, and the one
 * button that turns it on (Android's question where it can still ask, else
 * Pinpointer's notification settings).
 */
import { Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import {
  __forgetNotificationRefusal,
  allowNotifications,
  getNotificationAccess,
  notificationsNeedAsking,
  openNotificationSettings,
} from '../NotificationAccess';

jest.mock('../AppLogger', () => ({
  AppLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const fg = NativeModules.IndexingForeground as { notificationsShown: jest.Mock; openNotificationSettings: jest.Mock };
const R = PermissionsAndroid.RESULTS;

const setPlatform = (os: string, version = 34) => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true, writable: true });
  Object.defineProperty(Platform, 'Version', { value: version, configurable: true, writable: true });
};

let granted = false;
let answer: string = R.DENIED;

beforeEach(() => {
  jest.clearAllMocks();
  __forgetNotificationRefusal();
  setPlatform('android', 34);
  granted = false;
  answer = R.DENIED;
  fg.notificationsShown.mockImplementation(async () => granted);
  fg.openNotificationSettings.mockResolvedValue(true);
  jest.spyOn(PermissionsAndroid, 'check').mockImplementation(async () => granted);
  jest.spyOn(PermissionsAndroid, 'request').mockImplementation(async () => {
    if (answer === R.GRANTED) granted = true;
    return answer as never;
  });
  jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
});

afterAll(() => setPlatform('ios'));

describe('getNotificationAccess', () => {
  it('is on when Android shows them', async () => {
    granted = true;
    await expect(getNotificationAccess()).resolves.toBe('on');
  });

  it('Android 13+: off until allowed; allowed but turned off in settings needs settings', async () => {
    await expect(getNotificationAccess()).resolves.toBe('off');
    fg.notificationsShown.mockResolvedValue(false); // the channel or the app switch is off
    jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
    await expect(getNotificationAccess()).resolves.toBe('blocked');
  });

  it('Android 12 and older: only settings can turn them back on', async () => {
    setPlatform('android', 31);
    expect(notificationsNeedAsking()).toBe(false);
    fg.notificationsShown.mockResolvedValue(false);
    await expect(getNotificationAccess()).resolves.toBe('blocked');
  });

  it('without a native answer: the permission on Android 13+, on before it', async () => {
    fg.notificationsShown.mockRejectedValue(new Error('old build'));
    await expect(getNotificationAccess()).resolves.toBe('off');
    setPlatform('android', 30);
    await expect(getNotificationAccess()).resolves.toBe('on');
  });

  it('is on off Android (nothing to ask)', async () => {
    setPlatform('ios');
    await expect(getNotificationAccess()).resolves.toBe('on');
  });
});

describe('allowNotifications', () => {
  it("asks Android's question on Android 13+", async () => {
    answer = R.GRANTED;
    await expect(allowNotifications()).resolves.toBe('on');
    expect(PermissionsAndroid.request).toHaveBeenCalledWith('android.permission.POST_NOTIFICATIONS');
    expect(fg.openNotificationSettings).not.toHaveBeenCalled();
  });

  it('a no stays a no: no settings page pushed at the person', async () => {
    await expect(allowNotifications()).resolves.toBe('off');
    expect(fg.openNotificationSettings).not.toHaveBeenCalled();
  });

  it("once Android won't ask any more, the button opens the settings, and keeps doing so", async () => {
    answer = R.NEVER_ASK_AGAIN;
    await expect(allowNotifications()).resolves.toBe('blocked');
    expect(fg.openNotificationSettings).toHaveBeenCalledTimes(1);
    await expect(getNotificationAccess()).resolves.toBe('blocked');

    await allowNotifications();
    expect(PermissionsAndroid.request).toHaveBeenCalledTimes(1);
    expect(fg.openNotificationSettings).toHaveBeenCalledTimes(2);
  });

  it('Android 12 and older, or allowed but turned off: straight to the settings', async () => {
    setPlatform('android', 29);
    await allowNotifications();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(fg.openNotificationSettings).toHaveBeenCalledTimes(1);

    setPlatform('android', 34);
    jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
    fg.notificationsShown.mockResolvedValue(false);
    await allowNotifications();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();
    expect(fg.openNotificationSettings).toHaveBeenCalledTimes(2);
  });
});

describe('openNotificationSettings', () => {
  it("falls back to the app's settings page", async () => {
    fg.openNotificationSettings.mockRejectedValue(new Error('no activity'));
    await openNotificationSettings();
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });
});
