/**
 * useKeepWorkingCard: Home's "Your phone stopped Pinpointer" card, checked on
 * mount, on return to the app, and when a run cut short is closed.
 */
import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useKeepWorkingCard } from '../useKeepWorkingCard';
import { answerKeepWorking, checkKeepWorking } from '../../services/PhoneStops';

jest.mock('../../services/PhoneStops', () => ({
  checkKeepWorking: jest.fn(async () => false),
  answerKeepWorking: jest.fn(async () => {}),
}));

let mockRunClosed: (() => void) | null = null;
const mockStopListening = jest.fn();
jest.mock('../../services/RunLog', () => ({
  onRunClosed: jest.fn((listener: () => void) => {
    mockRunClosed = listener;
    return mockStopListening;
  }),
}));

const check = checkKeepWorking as jest.Mock;
const answer = answerKeepWorking as jest.Mock;

let appStateHandler: ((s: string) => void) | null = null;
const remove = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockRunClosed = null;
  appStateHandler = null;
  check.mockResolvedValue(false);
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
    appStateHandler = fn;
    return { remove };
  }) as unknown as typeof AppState.addEventListener);
});

afterEach(() => jest.restoreAllMocks());

test('shows the card when the phone kept stopping Pinpointer', async () => {
  check.mockResolvedValue(true);
  const { result } = await renderHook(() => useKeepWorkingCard());
  await act(async () => {});
  expect(result.current.show).toBe(true);
  expect(check).toHaveBeenCalledTimes(1);
});

test('looks again on return to the app, and when the start after a stop closes the run it cut short', async () => {
  const { result } = await renderHook(() => useKeepWorkingCard());
  await act(async () => {});
  expect(result.current.show).toBe(false);

  check.mockResolvedValue(true);
  await act(async () => {
    mockRunClosed?.();
  });
  expect(result.current.show).toBe(true);

  check.mockResolvedValue(false);
  await act(async () => {
    appStateHandler?.('background');
  });
  expect(check).toHaveBeenCalledTimes(2);
  await act(async () => {
    appStateHandler?.('active');
  });
  expect(check).toHaveBeenCalledTimes(3);
  expect(result.current.show).toBe(false);
});

test('an answer hides it for good, saved once however often it is tapped', async () => {
  check.mockResolvedValue(true);
  const { result } = await renderHook(() => useKeepWorkingCard());
  await act(async () => {});

  await act(async () => {
    result.current.answer();
    result.current.answer();
  });
  expect(result.current.show).toBe(false);
  expect(answer).toHaveBeenCalledTimes(1);

  // A check that was on its way, or a later one, doesn't bring it back.
  await act(async () => {
    appStateHandler?.('active');
  });
  expect(result.current.show).toBe(false);
});

test('stops listening when Home goes', async () => {
  const { unmount } = await renderHook(() => useKeepWorkingCard());
  await act(async () => {});
  await unmount();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(mockStopListening).toHaveBeenCalledTimes(1);
});
