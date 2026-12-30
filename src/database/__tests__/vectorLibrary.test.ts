/**
 * The app ships its own build of op-sqlite's vector library (libsqlite_vec.so),
 * because op-sqlite's copy breaks Play's 16 KB page rule. See
 * scripts/build_sqlite_vec.py. These tests fail if a checked-in file is not laid
 * out for 16 KB, or if an op-sqlite upgrade brings another sqlite-vec version
 * that our older copy would quietly replace.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const OURS = path.join(ROOT, 'android/app/src/main/jniLibs');
const OP_SQLITE = path.join(ROOT, 'node_modules/@op-engineering/op-sqlite/android/src/main');
const PAGE = 16 * 1024;
const PT_LOAD = 1;

/** The parts of a 64-bit library that Android maps into memory. */
const loadSegments = (file: string) => {
  const elf = fs.readFileSync(file);
  const start = Number(elf.readBigUInt64LE(32));
  const size = elf.readUInt16LE(54);
  const count = elf.readUInt16LE(56);
  return Array.from({ length: count }, (_, i) => start + i * size)
    .filter(at => elf.readUInt32LE(at) === PT_LOAD)
    .map(at => ({
      offset: Number(elf.readBigUInt64LE(at + 8)),
      address: Number(elf.readBigUInt64LE(at + 16)),
      align: Number(elf.readBigUInt64LE(at + 48)),
    }));
};

const vecVersion = (file: string) => fs.readFileSync(file).toString('latin1').match(/v\d+\.\d+\.\d+(-[a-z]+\.\d+)?/)?.[0];

describe.each(['arm64-v8a', 'x86_64'])('libsqlite_vec.so for %s', abi => {
  const ours = path.join(OURS, abi, 'libsqlite_vec.so');

  it('is laid out for 16 KB memory pages', () => {
    const segments = loadSegments(ours);
    expect(segments.length).toBeGreaterThan(0);
    for (const { offset, address, align } of segments) {
      expect(align).toBeGreaterThanOrEqual(PAGE);
      expect(offset % PAGE).toBe(address % PAGE);
    }
  });

  it('is the version op-sqlite ships', () => {
    // op-sqlite 14.1 moved its copy from jniLibs to libsqlitevec.
    const theirs = ['jniLibs', 'libsqlitevec']
      .map(folder => path.join(OP_SQLITE, folder, abi, 'libsqlite_vec.so'))
      .find(file => fs.existsSync(file));
    expect(theirs).toBeDefined();
    expect(vecVersion(ours)).toMatch(/^v\d/);
    expect(vecVersion(ours)).toBe(vecVersion(theirs!));
  });
});
