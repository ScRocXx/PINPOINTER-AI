import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  NotificationAccess,
  allowNotifications,
  getNotificationAccess,
  openNotificationSettings,
} from '../utils/NotificationAccess';

export interface NotificationAccessApi {
  /** null until the first check finishes. */
  access: NotificationAccess | null;
  /** Android's question where it can still ask (Android 13+), else Pinpointer's notification settings. */
  allow: () => Promise<void>;
  /** Pinpointer's notification settings, to turn them off (or on) there. */
  openSettings: () => Promise<void>;
}

/**
 * Whether the indexing notification shows, kept current: checked on mount
 * and every time the app comes back to the front (from Android's dialog or
 * its settings). Never asks by itself.
 */
export const useNotificationAccess = (): NotificationAccessApi => {
  const [access, setAccess] = useState<NotificationAccess | null>(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    const next = await getNotificationAccess();
    if (alive.current) {
      setAccess(next);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refresh();
      }
    });
    return () => {
      alive.current = false;
      sub.remove();
    };
  }, [refresh]);

  const allow = useCallback(async () => {
    const next = await allowNotifications();
    if (alive.current) {
      setAccess(next);
    }
  }, []);

  return { access, allow, openSettings: openNotificationSettings };
};
