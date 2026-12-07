import React, { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { KeepWorkingSheetView } from './KeepWorkingSheetView';
import { batteryUnrestricted, openAppInfo, openBatteryList, phoneMaker } from '../utils/KeepWorkingGuide';

export { KeepWorkingSheetView } from './KeepWorkingSheetView';
export type { KeepWorkingSheetViewProps } from './KeepWorkingSheetView';

export interface KeepWorkingSheetProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * "Let Pinpointer keep working" for this phone: its maker's steps, and
 * whether battery saving is off for Pinpointer, checked when the sheet opens
 * and each time the person comes back from Android's settings.
 */
export const KeepWorkingSheet: React.FC<KeepWorkingSheetProps> = ({ visible, onClose }) => {
  const maker = useMemo(phoneMaker, []);
  const [batteryFree, setBatteryFree] = useState<boolean | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    let alive = true;
    const check = () => {
      batteryUnrestricted().then(free => {
        if (alive) {
          setBatteryFree(free);
        }
      });
    };
    check();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        check();
      }
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [visible]);

  return (
    <KeepWorkingSheetView
      visible={visible}
      maker={maker}
      batteryFree={batteryFree}
      onOpenSettings={openAppInfo}
      onOpenBatteryList={openBatteryList}
      onClose={onClose}
    />
  );
};
