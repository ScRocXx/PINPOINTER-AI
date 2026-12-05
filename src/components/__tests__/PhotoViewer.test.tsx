/**
 * PhotoViewer: the shared photo viewer (Photos tab, search results), photo
 * first. The bar says why the photo is here and holds the paper's key facts;
 * the words wait under it until All text (or a swipe up) opens them.
 *
 * The database lookup is mocked so each test decides what Pinpointer has
 * "read" in the photo, and the photo reader is mocked for copying a hidden
 * number. Starring goes through the real PinnedItems store on the in-memory
 * AsyncStorage mock. Gestures come from the gesture-handler mock: a test
 * finds one on the photo and calls its handlers.
 */
import React from 'react';
import { Dimensions, Linking, NativeModules, Platform, Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PhotoViewer, ViewerItem } from '../PhotoViewer';
import { getDocumentByPath } from '../../database';
import { analyzeImage } from '../../utils/VisionPipeline';
import { getPinnedItems, resetPinnedCacheForTests } from '../../utils/PinnedItems';
import type { DocumentRecord } from '../../database';

jest.mock('../../database', () => ({ getDocumentByPath: jest.fn() }));
jest.mock('../../utils/VisionPipeline', () => ({ analyzeImage: jest.fn() }));

const lookup = getDocumentByPath as jest.Mock;
const readPhoto = analyzeImage as jest.Mock;
const setString = Clipboard.setString as jest.Mock;

const NOW = Date.now();
const ITEMS: ViewerItem[] = [
  { uri: 'content://media/1', takenAt: NOW - 60_000 },
  { uri: 'content://media/2', takenAt: NOW - 2 * 86_400_000 },
];

/** A photo of a PAN card as the phone read it: the number was hidden before it was stored. */
const PAN_CARD =
  'INCOME TAX DEPARTMENT Permanent Account Number Card ABCPV****K HIE IName ASHA VERMA frr 5THTE ' +
  "Father's Name RAMESH VERMA r t rrs |Date of Birth 15/08/1985 Signature";

const record = (overrides: Partial<DocumentRecord> = {}): DocumentRecord => ({
  id: 1,
  title: 'Electricity bill',
  content: 'Electricity bill amount due 1240',
  filePath: 'content://media/1',
  type: 'IMAGE',
  detection_type: 'TEXT',
  timestamp: NOW,
  ...overrides,
});

const show = (props: Partial<React.ComponentProps<typeof PhotoViewer>> = {}) =>
  render(<PhotoViewer items={ITEMS} index={0} onClose={jest.fn()} {...props} />);

// ─── Gestures, through the gesture-handler mock ──────────────────────────────

interface MockGesture {
  type: string;
  config: Record<string, unknown>;
  handlers: Record<string, (...args: unknown[]) => void>;
  gestures?: MockGesture[];
}

const flatGestures = (g: MockGesture): MockGesture[] => (g.gestures ? g.gestures.flatMap(flatGestures) : [g]);

/** A gesture on the photo now on screen. */
const onPhoto = (pick: (g: MockGesture) => boolean): MockGesture => {
  const pages = screen.getAllByTestId('photo-viewer-photo');
  const found = flatGestures(pages[0].props.gesture as MockGesture).find(pick);
  if (!found) throw new Error('No such gesture on the photo');
  return found;
};

const isTap = (g: MockGesture) => g.type === 'Tap' && g.config.numberOfTaps === undefined;
const isDoubleTap = (g: MockGesture) => g.type === 'Tap' && g.config.numberOfTaps === 2;
const isUpDown = (g: MockGesture) => g.type === 'Pan' && g.config.activeOffsetY !== undefined;
const isDrag = (g: MockGesture) => g.type === 'Pan' && g.config.activeOffsetY === undefined;

const tapPhoto = () => act(async () => onPhoto(isTap).handlers.onEnd({ x: 100, y: 100 }, true));
const doubleTapPhoto = () => act(async () => onPhoto(isDoubleTap).handlers.onEnd({ x: 100, y: 100 }, true));

/** A swipe up (negative) or down on the photo. */
const swipePhoto = (dy: number) =>
  act(async () => {
    const pan = onPhoto(isUpDown);
    pan.handlers.onStart({});
    pan.handlers.onUpdate({ translationY: dy });
    pan.handlers.onEnd({ translationY: dy, velocityY: Math.sign(dy) * 1000 }, true);
  });

const pressBack = () => act(async () => (screen.getByTestId('photo-viewer').props.onRequestClose as () => void)());

const realOS = Platform.OS;

beforeEach(() => {
  lookup.mockReset();
  lookup.mockReturnValue(null);
  readPhoto.mockReset();
  setString.mockClear();
  resetPinnedCacheForTests();
  (AsyncStorage as unknown as { __reset: () => void }).__reset();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  (Platform as unknown as { OS: string }).OS = realOS;
  jest.restoreAllMocks();
});

describe('PhotoViewer', () => {
  it('stays closed while index is null', async () => {
    await render(<PhotoViewer items={ITEMS} index={null} onClose={jest.fn()} />);
    expect(screen.queryByTestId('photo-viewer-bar')).toBeNull();
  });

  it('shows the date and position, and closes', async () => {
    const onClose = jest.fn();
    await show({ onClose });
    expect(screen.getByRole('header', { name: 'Photo' })).toBeTruthy();
    expect(screen.getByText('1 min ago')).toBeTruthy();
    expect(screen.getByTestId('photo-viewer-position')).toHaveTextContent('1 of 2');
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('opens photo first: the bar says why, the words wait below it', async () => {
    lookup.mockReturnValue(record());
    await show({ query: 'bill', highlightTerms: ['bill'] });
    expect(lookup).toHaveBeenCalledWith('content://media/1');
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('Matched “bill”');
    expect(screen.getByTestId('photo-viewer-kind')).toHaveTextContent('Bill');
    expect(screen.getByRole('button', { name: 'Amount, ₹1,240' })).toBeTruthy();
    // The full text is not on screen yet.
    expect(screen.queryByText('Electricity bill amount due 1240')).toBeNull();
    expect(screen.queryByTestId('photo-viewer-text')).toBeNull();
  });

  it('opens all the text, marks the searched words, copies it, and hides it again', async () => {
    lookup.mockReturnValue(record());
    await show({ query: 'bill', highlightTerms: ['bill'] });
    await fireEvent.press(screen.getByRole('button', { name: 'All text' }));
    expect(screen.getByTestId('photo-viewer-text')).toHaveTextContent('Electricity bill amount due 1240');
    expect(screen.getAllByTestId('highlight-match').length).toBeGreaterThan(0);
    expect(screen.getByTestId('photo-viewer-words')).toHaveTextContent('5 words');
    await fireEvent.press(screen.getByRole('button', { name: 'Copy text' }));
    expect(setString).toHaveBeenCalledWith('Electricity bill amount due 1240');
    expect(screen.getByText('Text copied')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Hide text' }));
    expect(screen.queryByTestId('photo-viewer-text')).toBeNull();
  });

  it('copies all the words from the bar too', async () => {
    lookup.mockReturnValue(record());
    await show();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy' }));
    expect(setString).toHaveBeenCalledWith('Electricity bill amount due 1240');
  });

  it('shows a PAN card’s name, number and date of birth, and copies one with a tap', async () => {
    lookup.mockReturnValue(record({ content: PAN_CARD, title: 'PAN card' }));
    await show({ query: 'pan card', highlightTerms: ['PAN'] });
    expect(screen.getByTestId('photo-viewer-kind')).toHaveTextContent('PAN card');
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('Matched “pan card”');
    expect(screen.getByRole('button', { name: 'Name, ASHA VERMA' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Date of birth, 15/08/1985' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Name, ASHA VERMA' }));
    expect(setString).toHaveBeenCalledWith('ASHA VERMA');
    expect(screen.getByText('Name copied')).toBeTruthy();
    expect(readPhoto).not.toHaveBeenCalled();
  });

  it('keeps a hidden number hidden on screen, and copies the real one by reading the photo again', async () => {
    lookup.mockReturnValue(record({ content: PAN_CARD }));
    readPhoto.mockResolvedValue({ detection_type: 'TEXT', raw_text: 'Permanent Account Number Card ABCPV1204K Name ASHA VERMA' });
    await show();
    const pan = screen.getByRole('button', { name: 'PAN, ABCPV••••K' });
    expect(pan.props.accessibilityHint).toBe('Hidden for safety. Copy reads it from the photo.');
    await act(async () => {
      await fireEvent.press(pan);
    });
    await waitFor(() => expect(setString).toHaveBeenCalledWith('ABCPV1204K'));
    expect(readPhoto).toHaveBeenCalledWith('content://media/1', { embed: false });
    expect(screen.getByText('PAN copied')).toBeTruthy();
    // The screen still shows it hidden.
    expect(screen.getByRole('button', { name: 'PAN, ABCPV••••K' })).toBeTruthy();
  });

  it('says so when the hidden number can’t be read again, and copies nothing', async () => {
    lookup.mockReturnValue(record({ content: PAN_CARD }));
    readPhoto.mockResolvedValue({ detection_type: 'TEXT', raw_text: 'INCOME TAX DEPARTMENT' });
    await show();
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'PAN, ABCPV••••K' }));
    });
    await waitFor(() =>
      expect(screen.getByText('Could not read the number. Zoom in to see it on the photo.')).toBeTruthy(),
    );
    expect(setString).not.toHaveBeenCalled();
  });

  it('says numbers are hidden when the text was masked', async () => {
    lookup.mockReturnValue(record({ content: 'Aadhaar ****-****-4821 Government of India' }));
    await show();
    expect(screen.getByTestId('photo-viewer-kind')).toHaveTextContent('Aadhaar card');
    await fireEvent.press(screen.getByRole('button', { name: 'All text' }));
    expect(screen.getByText('Personal numbers are hidden for safety')).toBeTruthy();
  });

  it('says so for a hidden account number too', async () => {
    lookup.mockReturnValue(record({ content: 'SBI A/c No. *******6789 Branch Saket' }));
    await show();
    await fireEvent.press(screen.getByRole('button', { name: 'All text' }));
    expect(screen.getByText('Personal numbers are hidden for safety')).toBeTruthy();
  });

  it('says nothing about hidden numbers for bullets and footnote stars', async () => {
    lookup.mockReturnValue(record({ content: '• Energy charges • Fixed charges *T&C apply' }));
    await show();
    await fireEvent.press(screen.getByRole('button', { name: 'All text' }));
    expect(screen.queryByText('Personal numbers are hidden for safety')).toBeNull();
  });

  it('offers Read text for a photo not read yet', async () => {
    const onReadText = jest.fn();
    await show({ onReadText });
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('Not read yet');
    expect(screen.queryByRole('button', { name: 'All text' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Read text' }));
    expect(onReadText).toHaveBeenCalledWith('content://media/1');
  });

  it('says no words were found when the photo has none', async () => {
    lookup.mockReturnValue(record({ detection_type: 'OBJECT', content: 'Paper, Document' }));
    await show();
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('No words found in this photo.');
    expect(screen.queryByText('Paper, Document')).toBeNull();
    expect(screen.queryByRole('button', { name: 'All text' })).toBeNull();
  });

  it('says a photo found by how it looks looks like the search', async () => {
    await render(
      <PhotoViewer items={[{ uri: 'content://media/9', text: '' }]} index={0} onClose={jest.fn()} query="dog" />,
    );
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('Looks like “dog”');
  });

  it('a tap on the photo hides the header and the bar, and another brings them back', async () => {
    lookup.mockReturnValue(record());
    await show();
    await tapPhoto();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    await tapPhoto();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
  });

  it('a swipe up opens the text; Back closes it, then the viewer', async () => {
    const onClose = jest.fn();
    lookup.mockReturnValue(record());
    await show({ onClose });
    await swipePhoto(-2000);
    expect(screen.getByTestId('photo-viewer-text')).toBeTruthy();
    await pressBack();
    expect(screen.queryByTestId('photo-viewer-text')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await pressBack();
    expect(onClose).toHaveBeenCalled();
  });

  it('a swipe down hides the bar; a photo without words never opens a text', async () => {
    lookup.mockReturnValue(record({ detection_type: 'OBJECT', content: 'Dog' }));
    await show();
    await swipePhoto(-2000);
    expect(screen.queryByTestId('photo-viewer-text')).toBeNull();
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
    await swipePhoto(2000);
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('double tap zooms in and holds the pager still; again lets it swipe', async () => {
    await show();
    const pager = () => screen.getByTestId('photo-viewer-pager');
    expect(pager().props.scrollEnabled).toBe(true);
    await doubleTapPhoto();
    expect(pager().props.scrollEnabled).toBe(false);
    await doubleTapPhoto();
    await waitFor(() => expect(pager().props.scrollEnabled).toBe(true));
  });

  it('a zoomed photo pulled past its side edge moves on to the next one', async () => {
    const onIndexChange = jest.fn();
    await show({ onIndexChange });
    await doubleTapPhoto();
    await act(async () => {
      const drag = onPhoto(isDrag);
      drag.handlers.onStart({});
      drag.handlers.onUpdate({ translationX: -2000, translationY: 0 });
      drag.handlers.onEnd({ translationX: -2000, velocityX: -1000, velocityY: 0 }, true);
    });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    expect(screen.getByTestId('photo-viewer-position')).toHaveTextContent('2 of 2');
    expect(screen.getByTestId('photo-viewer-pager').props.scrollEnabled).toBe(true);
  });

  it('swiping to the next photo shows its words and tells the screen', async () => {
    const onIndexChange = jest.fn();
    const items: ViewerItem[] = [
      { uri: 'content://media/1', text: 'Amount due 1240' },
      { uri: 'content://media/2', text: 'Happy birthday Asha' },
    ];
    await render(<PhotoViewer items={items} index={0} onClose={jest.fn()} onIndexChange={onIndexChange} />);
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('3 words in this photo');
    await fireEvent(screen.getByTestId('photo-viewer-pager'), 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { x: Dimensions.get('window').width, y: 0 } },
    });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    expect(screen.getByTestId('photo-viewer-position')).toHaveTextContent('2 of 2');
    expect(screen.queryByTestId('photo-viewer-kind')).toBeNull();
  });

  it('stars the photo as Important and back', async () => {
    lookup.mockReturnValue(record());
    await show();
    const star = screen.getByRole('button', { name: 'Important' });
    expect(star.props.accessibilityState).toMatchObject({ selected: false });
    await act(async () => {
      await fireEvent.press(star);
    });
    await waitFor(async () => expect(await getPinnedItems()).toHaveLength(1));
    const [pinned] = await getPinnedItems();
    expect(pinned).toMatchObject({ uri: 'content://media/1', kind: 'IMAGE', title: 'Electricity bill' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Important' }).props.accessibilityState).toMatchObject({ selected: true }),
    );
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Important' }));
    });
    await waitFor(async () => expect(await getPinnedItems()).toHaveLength(0));
  });

  it('shares through the native module on Android', async () => {
    (Platform as unknown as { OS: string }).OS = 'android';
    const shareImage = NativeModules.StorageModule.shareImage as jest.Mock;
    shareImage.mockClear();
    await show();
    await fireEvent.press(screen.getByRole('button', { name: 'Share' }));
    expect(shareImage).toHaveBeenCalledWith('content://media/1');
  });

  it('shares with Share.share elsewhere', async () => {
    (Platform as unknown as { OS: string }).OS = 'ios';
    const spy = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
    await show();
    await fireEvent.press(screen.getByRole('button', { name: 'Share' }));
    expect(spy).toHaveBeenCalledWith({ url: 'content://media/1' });
  });

  it('opens the photo in the gallery app', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await show();
    await fireEvent.press(screen.getByRole('button', { name: 'Gallery' }));
    expect(open).toHaveBeenCalledWith('content://media/1');
  });

  it('uses the words it was given instead of reading the index', async () => {
    await render(
      <PhotoViewer items={[{ uri: 'content://media/9', text: 'bijli bill 1240' }]} index={0} onClose={jest.fn()} />,
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('3 words in this photo');
    await fireEvent.press(screen.getByRole('button', { name: 'All text' }));
    expect(screen.getByText('bijli bill 1240')).toBeTruthy();
    // One photo: no "1 of 1".
    expect(screen.queryByText(/of 1/)).toBeNull();
  });

  it('given empty words, says none were found', async () => {
    await render(<PhotoViewer items={[{ uri: 'content://media/9', text: '' }]} index={0} onClose={jest.fn()} />);
    expect(screen.getByTestId('photo-viewer-summary')).toHaveTextContent('No words found in this photo.');
  });

  it('opens at the photo it was given', async () => {
    await render(<PhotoViewer items={ITEMS} index={1} onClose={jest.fn()} />);
    expect(screen.getByText('2 days ago')).toBeTruthy();
    expect(screen.getByTestId('photo-viewer-position')).toHaveTextContent('2 of 2');
    expect(lookup).toHaveBeenCalledWith('content://media/2');
  });
});
