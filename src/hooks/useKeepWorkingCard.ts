import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { answerKeepWorking, checkKeepWorking } from '../services/PhoneStops';
import { onRunClosed } from '../services/RunLog';

export interface KeepWorkingCardApi {
  /** Home shows the card: the phone kept stopping Pinpointer while it worked (PhoneStops). */
  show: boolean;
  /** Fix it or Not now: the card goes and stays away (PhoneStops.answerKeepWorking). */
  answer: () => void;
}

/**
 * Whether Home shows the "Your phone stopped Pinpointer" card, checked on
 * mount, every time the app comes back to the front, and when the start
 * after a stop has closed the run that stop cut short (RunLog.onRunClosed:
 * that happens just after the app opens, before indexing's first job).
 */
export const useKeepWorkingCard = (): KeepWorkingCardApi => {
  const [show, setShow] = useState(false);
  const alive = useRef(true);
  const answered = useRef(false);

  const refresh = useCallback(async () => {
    const offer = await checkKeepWorking();
    if (alive.current && !answered.current) {
      setShow(offer);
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
    const stopListening = onRunClosed(() => {
      refresh();
    });
    return () => {
      alive.current = false;
      sub.remove();
      stopListening();
    };
  }, [refresh]);

  const answer = useCallback(() => {
    // Once: a second tap must not count as answering it again after an update.
    if (answered.current) {
      return;
    }
    answered.current = true;
    setShow(false);
    answerKeepWorking();
  }, []);

  return { show, answer };
};
