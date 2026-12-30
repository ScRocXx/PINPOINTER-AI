import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Duration, Ease, GUTTER, Layout, Radius, Space, Spring } from '../../theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { IconName } from './iconPaths';

export interface ToastOptions {
  icon?: IconName;
  /** How long it stays, in ms. Default 2600. */
  duration?: number;
}

export interface ToastApi {
  /** Show a short confirmation ("Text copied"). TalkBack reads it aloud. */
  show: (message: string, options?: ToastOptions) => void;
}

/** Without a provider, toasts are still read aloud. */
const FALLBACK: ToastApi = {
  show: message => AccessibilityInfo.announceForAccessibility(message),
};

const ToastCtx = createContext<ToastApi>(FALLBACK);

interface ToastState {
  id: number;
  message: string;
  icon: IconName;
  duration: number;
}

/**
 * Hosts one toast at a time, just above the tab bar. A new toast replaces
 * the old one. Wrap the app once, inside SafeAreaProvider.
 */
export const ToastProvider: React.FC<{ children: React.ReactNode; bottomOffset?: number }> = ({
  children,
  bottomOffset = Layout.tabBarHeight,
}) => {
  const [toast, setToast] = useState<ToastState | null>(null);
  const counter = useRef(0);

  const show = useCallback((message: string, options?: ToastOptions) => {
    counter.current += 1;
    setToast({ id: counter.current, message, icon: options?.icon ?? 'check', duration: options?.duration ?? 2600 });
    AccessibilityInfo.announceForAccessibility(message);
  }, []);

  const api = useMemo(() => ({ show }), [show]);
  const onDone = useCallback((id: number) => setToast(cur => (cur?.id === id ? null : cur)), []);

  return (
    <ToastCtx.Provider value={api}>
      {children}
      {toast ? <ToastView key={toast.id} toast={toast} bottomOffset={bottomOffset} onDone={onDone} /> : null}
    </ToastCtx.Provider>
  );
};

const ToastView: React.FC<{ toast: ToastState; bottomOffset: number; onDone: (id: number) => void }> = ({
  toast,
  bottomOffset,
  onDone,
}) => {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;

  useEffect(() => {
    const d = reduceMotion ? 0 : 1;
    const anim = Animated.sequence([
      reduceMotion
        ? Animated.timing(progress, { toValue: 1, duration: 0, useNativeDriver: true })
        : Animated.spring(progress, { toValue: 1, ...Spring.drop, useNativeDriver: true }),
      Animated.delay(toast.duration),
      Animated.timing(progress, { toValue: 0, duration: Duration.quick * d, easing: Ease.exit, useNativeDriver: true }),
    ]);
    anim.start(({ finished }) => {
      if (finished) {
        onDone(toast.id);
      }
    });
    return () => anim.stop();
  }, [onDone, progress, reduceMotion, toast]);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [70, 0] });
  const opacity = progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' });
  return (
    <View pointerEvents="none" style={[styles.host, { bottom: bottomOffset + insets.bottom + Space.md }]}>
      <Animated.View
        style={[styles.toast, { opacity, transform: [{ translateY }] }]}
        accessibilityLiveRegion="polite"
        testID="toast"
      >
        <View style={styles.icon}>
          <Icon name={toast.icon} size={20} strokeWidth={2.6} />
        </View>
        <AppText variant="bodyStrong" color="onNight" style={styles.text}>
          {toast.message}
        </AppText>
      </Animated.View>
    </View>
  );
};

export const useToast = (): ToastApi => useContext(ToastCtx);

const styles = StyleSheet.create({
  host: { position: 'absolute', left: GUTTER, right: GUTTER, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space.md,
    backgroundColor: Colors.primary,
    borderRadius: Radius.md,
    paddingVertical: Space.sm + 2,
    paddingLeft: Space.sm + 2,
    paddingRight: Space.xl,
    maxWidth: 520,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: Radius.xs + 2,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flexShrink: 1 },
});
