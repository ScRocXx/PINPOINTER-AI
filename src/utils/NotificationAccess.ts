/**
 * NotificationAccess — whether the indexing notification shows
 * (ForegroundIndexing: "Getting your photos ready · 1,240 of 7,800").
 *
 * Android 13+ asks before an app may show notifications, and on every
 * version the person can turn them off in Android's settings, for the whole
 * app or for its "Getting photos and papers ready" channel. Indexing goes on
 * either way: without notifications it only hides (Android still lists it in
 * the drawer's running apps). So nothing here ever asks by itself; only a
 * button the person presses does (first run's Ready step, Settings).
 */
import { Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { AppLogger } from './AppLogger';

/**
 * 'on': it shows. 'off': Pinpointer can ask (Android 13+). 'blocked': only
 * Android's settings can turn it on (Android 12 and older, refused for good,
 * or the channel turned off).
 */
export type NotificationAccess = 'on' | 'off' | 'blocked';

const POST_NOTIFICATIONS = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;

/** Android 13+ needs the person's yes before an app shows notifications. */
export const notificationsNeedAsking = (): boolean => Platform.OS === 'android' && Number(Platform.Version) >= 33;

/**
 * Android only says "won't ask again" when asked; a plain check reads the
 * same as "not yet". Remembered for the session once a request says so.
 */
let refusedForGood = false;

/** Native's answer (the app's switch and the channel), or null without one. */
const shownNatively = async (): Promise<boolean | null> => {
  try {
    const shown = await NativeModules.IndexingForeground?.notificationsShown?.();
    return typeof shown === 'boolean' ? shown : null;
  } catch (e) {
    AppLogger.warn('NotificationAccess', 'Could not check notifications', e);
    return null;
  }
};

const permissionGranted = async (): Promise<boolean> => {
  try {
    return await PermissionsAndroid.check(POST_NOTIFICATIONS);
  } catch {
    return false;
  }
};

/** Whether the indexing notification shows now. Never asks. */
export const getNotificationAccess = async (): Promise<NotificationAccess> => {
  if (Platform.OS !== 'android') return 'on';
  const shown = await shownNatively();
  // Without a native answer: the permission on Android 13+, else on (Android's default).
  const on = shown ?? (notificationsNeedAsking() ? await permissionGranted() : true);
  if (on) {
    refusedForGood = false;
    return 'on';
  }
  if (!notificationsNeedAsking() || refusedForGood) return 'blocked';
  // Allowed, yet not shown: turned off in Android's settings (the app or its channel).
  return (await permissionGranted()) ? 'blocked' : 'off';
};

/** Pinpointer's page in Android's notification settings (app info if that won't open). */
export const openNotificationSettings = async (): Promise<void> => {
  try {
    const opened = await NativeModules.IndexingForeground?.openNotificationSettings?.();
    if (opened) return;
  } catch (e) {
    AppLogger.warn('NotificationAccess', 'Could not open notification settings', e);
  }
  try {
    await Linking.openSettings();
  } catch (e) {
    AppLogger.warn('NotificationAccess', 'Could not open app settings', e);
  }
};

/**
 * For a button that turns the notification on: Android's question where it
 * can still ask (Android 13+), otherwise Pinpointer's notification settings.
 * Resolves with the access right after; screens re-check when the person
 * comes back from Settings.
 */
export const allowNotifications = async (): Promise<NotificationAccess> => {
  if (Platform.OS !== 'android') return 'on';
  if (notificationsNeedAsking() && !refusedForGood && !(await permissionGranted())) {
    let result: string;
    try {
      result = await PermissionsAndroid.request(POST_NOTIFICATIONS);
    } catch (e) {
      AppLogger.warn('NotificationAccess', 'Could not ask for notifications', e);
      result = PermissionsAndroid.RESULTS.DENIED;
    }
    if (result === PermissionsAndroid.RESULTS.GRANTED) return getNotificationAccess();
    if (result !== PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'off';
    // Android won't ask any more: the button goes to its settings instead.
    refusedForGood = true;
  }
  await openNotificationSettings();
  return getNotificationAccess();
};

/** @internal Test helper. */
export const __forgetNotificationRefusal = (): void => {
  refusedForGood = false;
};
