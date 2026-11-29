/**
 * Where the PDF crawl looks (FINDINGS 3: PDFs received on WhatsApp were never found).
 */
import { Platform } from 'react-native';
import RNFS from 'react-native-fs';

jest.mock('../PdfImport', () => ({ prepareImportedPdfs: jest.fn(async () => []) }));

import { WHATSAPP_DIRS, scanForPDFs } from '../DocumentSync';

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
