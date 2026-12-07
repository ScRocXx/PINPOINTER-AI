/**
 * The keep-working card (Home) and sheet (Home's Fix it, Settings): this
 * phone maker's steps, battery saving, and the ways into Android's settings.
 */
import React from 'react';
import { AppState, Linking, NativeModules, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { KeepWorkingCard } from '../KeepWorkingCard';
import { KeepWorkingSheet, KeepWorkingSheetView } from '../KeepWorkingSheet';
import { LanguageProvider, en, hi } from '../../i18n';
import type { PhoneMaker } from '../../utils/KeepWorkingGuide';

const native = NativeModules.IndexingForeground as { batteryUnrestricted: jest.Mock; openBatteryList: jest.Mock };

const inLanguage = (node: React.ReactElement, lang: 'en' | 'hi' = 'en') => (
  <LanguageProvider initialLanguage={lang}>{node}</LanguageProvider>
);

let appStateHandler: ((s: string) => void) | null = null;
const remove = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  appStateHandler = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
    appStateHandler = fn;
    return { remove };
  }) as unknown as typeof AppState.addEventListener);
  jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true, writable: true });
  Object.defineProperty(Platform, 'constants', {
    value: { Brand: 'Redmi', Manufacturer: 'Xiaomi' },
    configurable: true,
    writable: true,
  });
});

afterEach(() => jest.restoreAllMocks());

describe('KeepWorkingCard', () => {
  it('says the phone stopped Pinpointer, with Fix it and Not now', async () => {
    const onFix = jest.fn();
    const onNotNow = jest.fn();
    await render(inLanguage(<KeepWorkingCard onFix={onFix} onNotNow={onNotNow} />));
    expect(screen.getByText(en['keep.cardTitle'])).toBeTruthy();
    expect(screen.getByText(en['keep.cardBody'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('keep-working-card-fix'));
    expect(onFix).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('keep-working-card-not-now'));
    expect(onNotNow).toHaveBeenCalledTimes(1);
  });

  it('speaks Hindi', async () => {
    await render(inLanguage(<KeepWorkingCard onFix={jest.fn()} onNotNow={jest.fn()} />, 'hi'));
    expect(screen.getByText(hi['keep.cardTitle'])).toBeTruthy();
    expect(screen.getByText(hi['keep.fix'])).toBeTruthy();
    expect(screen.getByText(hi['common.notNow'])).toBeTruthy();
  });
});

describe('KeepWorkingSheetView', () => {
  const view = (over: Partial<React.ComponentProps<typeof KeepWorkingSheetView>> = {}) => ({
    visible: true,
    maker: 'xiaomi' as PhoneMaker,
    batteryFree: false as boolean | null,
    onOpenSettings: jest.fn(),
    onOpenBatteryList: jest.fn(),
    onClose: jest.fn(),
    ...over,
  });

  it("numbers this phone maker's steps, starting on Pinpointer's own page", async () => {
    await render(inLanguage(<KeepWorkingSheetView {...view()} />));
    expect(screen.getByRole('header', { name: en['keep.title'] })).toBeTruthy();
    expect(screen.getByText(en['keep.intro'])).toBeTruthy();
    ['keep.step1', 'keep.xiaomi1', 'keep.xiaomi2', 'keep.xiaomi3'].forEach((key, i) => {
      expect(screen.getByText(en[key as keyof typeof en])).toBeTruthy();
      expect(screen.getByText(String(i + 1))).toBeTruthy();
    });
    expect(screen.queryByText(en['keep.samsung1'])).toBeNull();
  });

  it('another maker gets its own steps', async () => {
    await render(inLanguage(<KeepWorkingSheetView {...view({ maker: 'samsung' })} />));
    expect(screen.getByText(en['keep.samsung1'])).toBeTruthy();
    expect(screen.getByText(en['keep.samsung2'])).toBeTruthy();
    expect(screen.queryByText(en['keep.xiaomi1'])).toBeNull();
  });

  it('with battery saving on: says so, and offers the battery list', async () => {
    const props = view();
    await render(inLanguage(<KeepWorkingSheetView {...props} />));
    expect(screen.getByTestId('keep-working-battery')).toHaveTextContent(en['keep.batteryOn']);
    expect(screen.getByText(en['keep.batteryStep'])).toBeTruthy();
    await fireEvent.press(screen.getByTestId('keep-working-battery-list'));
    expect(props.onOpenBatteryList).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('keep-working-open'));
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('keep-working-done'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('with battery saving off: a tick, and no battery step', async () => {
    await render(inLanguage(<KeepWorkingSheetView {...view({ batteryFree: true })} />));
    expect(screen.getByTestId('keep-working-battery')).toHaveTextContent(en['keep.batteryOff']);
    expect(screen.queryByTestId('keep-working-battery-list')).toBeNull();
    expect(screen.queryByText(en['keep.batteryStep'])).toBeNull();
  });

  it('while unknown: no status, the battery step still there', async () => {
    await render(inLanguage(<KeepWorkingSheetView {...view({ batteryFree: null })} />));
    expect(screen.queryByTestId('keep-working-battery')).toBeNull();
    expect(screen.getByTestId('keep-working-battery-list')).toBeTruthy();
  });

  it('speaks Hindi', async () => {
    await render(inLanguage(<KeepWorkingSheetView {...view()} />, 'hi'));
    expect(screen.getByRole('header', { name: hi['keep.title'] })).toBeTruthy();
    expect(screen.getByText(hi['keep.xiaomi3'])).toBeTruthy();
    expect(screen.getByText(hi['keep.openSettings'])).toBeTruthy();
  });
});

describe('KeepWorkingSheet', () => {
  it("shows this phone's steps and checks battery saving when it opens, and again on return from Settings", async () => {
    native.batteryUnrestricted.mockResolvedValueOnce(false);
    await render(inLanguage(<KeepWorkingSheet visible onClose={jest.fn()} />));
    await act(async () => {});
    expect(screen.getByText(en['keep.xiaomi1'])).toBeTruthy();
    expect(screen.getByTestId('keep-working-battery')).toHaveTextContent(en['keep.batteryOn']);

    await fireEvent.press(screen.getByTestId('keep-working-open'));
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('keep-working-battery-list'));
    expect(native.openBatteryList).toHaveBeenCalledTimes(1);

    // Back from Android's battery list, set to "Don't optimize".
    native.batteryUnrestricted.mockResolvedValueOnce(true);
    await act(async () => {
      appStateHandler?.('active');
    });
    expect(screen.getByTestId('keep-working-battery')).toHaveTextContent(en['keep.batteryOff']);
    expect(screen.queryByTestId('keep-working-battery-list')).toBeNull();
  });

  it('asks Android nothing while closed', async () => {
    await render(inLanguage(<KeepWorkingSheet visible={false} onClose={jest.fn()} />));
    await act(async () => {});
    expect(native.batteryUnrestricted).not.toHaveBeenCalled();
    expect(appStateHandler).toBeNull();
    expect(screen.queryByTestId('keep-working-sheet')).toBeNull();
  });
});
