/**
 * Where the PDF crawl looks (FINDINGS 3: PDFs received on WhatsApp were never found),
 * and that the PDF loop waits for the memory like the photo loops do.
 */
import { Platform } from 'react-native';
import RNFS from 'react-native-fs';

jest.mock('../PdfImport', () => ({ prepareImportedPdfs: jest.fn(async () => []) }));
jest.mock('../DocumentPipeline', () => ({ processPDF: jest.fn() }));

import { WHATSAPP_DIRS, performDocumentSync, scanForPDFs } from '../DocumentSync';
import { processPDF } from '../DocumentPipeline';
import { clearIndex, getFileState, indexDocument, readIndexingJson, readIndexingState, setupDatabase } from '../../database';
import { __resetModelMemory, holdForSpeech } from '../../services/ModelMemory';

const readDir = RNFS.readDir as jest.Mock;

const pdf = (dir: string, name: string) => ({
  name, path: `${dir}/${name}`, size: 1, mtime: new Date(0), ctime: new Date(0),
  isFile: () => true, isDirectory: () => false,
});

beforeEach(() => {
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  readDir.mockReset();
});

test('looks in WhatsApp Documents next to Download and Documents', async () => {
  const whatsapp = `${RNFS.ExternalStorageDirectoryPath}/${WHATSAPP_DIRS[0]}`;
  readDir.mockImplementation(async (dir: string) => (dir === whatsapp ? [pdf(dir, 'bill.pdf')] : []));
  const found = await scanForPDFs();
  expect(found?.map(f => f.path)).toEqual([`${whatsapp}/bill.pdf`]);
  const looked = readDir.mock.calls.map(c => c[0]);
  expect(looked).toEqual(expect.arrayContaining([RNFS.DownloadDirectoryPath, `${RNFS.ExternalStorageDirectoryPath}/Documents`, whatsapp]));
});

describe('performDocumentSync waits for the memory', () => {
  const readPdf = processPDF as jest.Mock;

  beforeAll(() => setupDatabase());
  beforeEach(() => {
    jest.useFakeTimers();
    clearIndex();
    __resetModelMemory();
    readPdf.mockReset().mockImplementation(async (uri: string) => {
      indexDocument('Bill', 'electricity bill', uri, 'DOCUMENT', 'TEXT');
    });
    const dl = RNFS.DownloadDirectoryPath;
    readDir.mockImplementation(async (dir: string) => (dir === dl ? [pdf(dl, 'bill.pdf')] : []));
  });
  afterEach(() => {
    __resetModelMemory();
    jest.useRealTimers();
  });

  test('a PDF waits while the voice model is in memory, then is read', async () => {
    await holdForSpeech(true);
    const run = performDocumentSync(undefined, jest.fn());

    await jest.advanceTimersByTimeAsync(5_000);
    expect(readPdf).not.toHaveBeenCalled();

    await holdForSpeech(false);
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(run).resolves.toMatchObject({ status: 'done', processed: 1, wasCancelled: false });
    expect(readPdf).toHaveBeenCalledWith(`file://${RNFS.DownloadDirectoryPath}/bill.pdf`);
  });

  test('stopping it while it waits reads nothing', async () => {
    await holdForSpeech(true);
    const cancel = { current: false };
    const run = performDocumentSync(undefined, jest.fn(), cancel);

    await jest.advanceTimersByTimeAsync(2_000);
    cancel.current = true;
    await jest.advanceTimersByTimeAsync(1_000);

    await expect(run).resolves.toMatchObject({ status: 'done', processed: 0, wasCancelled: true });
    expect(readPdf).not.toHaveBeenCalled();
  });
});

describe('a PDF that takes the app down can be traced', () => {
  const readPdf = processPDF as jest.Mock;
  const uri = `file://${RNFS.DownloadDirectoryPath}/bill.pdf`;

  beforeAll(() => setupDatabase());
  beforeEach(() => {
    clearIndex();
    __resetModelMemory();
    const dl = RNFS.DownloadDirectoryPath;
    readDir.mockImplementation(async (dir: string) => (dir === dl ? [pdf(dl, 'bill.pdf')] : []));
  });

  test('the PDF is noted while its pages are read, and the note is cleared after', async () => {
    let note: unknown = null;
    readPdf.mockReset().mockImplementation(async (u: string) => {
      note = readIndexingJson('working_on');
      indexDocument('Bill', 'electricity bill', u, 'DOCUMENT', 'TEXT');
    });

    await performDocumentSync(undefined, jest.fn());

    expect(note).toEqual(expect.objectContaining({ uri, kind: 'DOCUMENT', stage: 'ocr' }));
    expect(readIndexingState('working_on')).toBeNull();
  });

  test('a PDF that fails is noted as failed and the note is cleared too', async () => {
    readPdf.mockReset().mockRejectedValue(new Error('broken PDF'));

    await performDocumentSync(undefined, jest.fn());

    expect(getFileState(uri)).toMatchObject({ ocr_status: 'failed', attempts: 1 });
    expect(readIndexingState('working_on')).toBeNull();
  });
});
