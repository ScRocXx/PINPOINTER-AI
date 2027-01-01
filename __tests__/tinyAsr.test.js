/* eslint-env jest, node */
/**
 * English voice search (TinyASR) is a prebuilt library: android/tinyasr is its
 * source, `bash android/tinyasr/build.sh` makes
 * android/app/src/main/jniLibs/<cpu>/libpinpointer_tinyasr.so. Nothing checks
 * those files when the app is built, and a wrong one shows only on a phone, as
 * voice search that doesn't start.
 */
const fs = require('fs');
const path = require('path');
const { sha256Of } = require('../download-models');

const ANDROID = path.join(__dirname, '..', 'android');
const MAIN = path.join(ANDROID, 'app', 'src', 'main');
const LIBS = path.join(MAIN, 'jniLibs');
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

const gradle = read(ANDROID, 'app', 'build.gradle');
const kotlin = read(MAIN, 'java', 'com', 'pinpointer', 'app', 'TinyAsr.kt');
const LIBRARY = `lib${/System\.loadLibrary\("([^"]+)"\)/.exec(kotlin)[1]}.so`;

/** The CPU types the app is built for: phones and emulators. */
const CPUS = ['phoneAbis', 'emulatorAbis'].flatMap((list) =>
  [...new RegExp(`def ${list} = \\[([^\\]]*)\\]`).exec(gradle)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));

const ELF_MACHINE = { 'arm64-v8a': 183, 'armeabi-v7a': 40, x86_64: 62, x86: 3 };

/** CPU type and the alignment of each loaded part of an ELF library. */
const readElf = (file) => {
  const elf = fs.readFileSync(file);
  expect(elf.toString('latin1', 0, 4)).toBe('\x7fELF');
  const is64 = elf[4] === 2;
  const headers = is64 ? Number(elf.readBigUInt64LE(32)) : elf.readUInt32LE(28);
  const size = elf.readUInt16LE(is64 ? 54 : 42);
  const count = elf.readUInt16LE(is64 ? 56 : 44);
  const alignments = [];
  for (let i = 0; i < count; i++) {
    const at = headers + i * size;
    const PT_LOAD = 1;
    if (elf.readUInt32LE(at) === PT_LOAD) {
      alignments.push(is64 ? Number(elf.readBigUInt64LE(at + 48)) : elf.readUInt32LE(at + 28));
    }
  }
  return { machine: elf.readUInt16LE(18), alignments, bytes: elf };
};

describe('the TinyASR library', () => {
  it('is there for every CPU type the app is built for, and no other', () => {
    expect(CPUS).toEqual(expect.arrayContaining(['arm64-v8a', 'armeabi-v7a', 'x86_64']));
    expect(fs.readdirSync(LIBS).sort()).toEqual([...CPUS].sort());
  });

  test.each(CPUS)('%s: the right CPU, pages of 16 KB, and the functions TinyAsr.kt calls', (cpu) => {
    const { machine, alignments, bytes } = readElf(path.join(LIBS, cpu, LIBRARY));
    expect(machine).toBe(ELF_MACHINE[cpu]);
    expect(alignments.length).toBeGreaterThan(0);
    alignments.forEach((alignment) => expect(alignment).toBeGreaterThanOrEqual(16384));
    const calls = [...kotlin.matchAll(/private external fun (\w+)\(/g)].map((m) => m[1]);
    expect(calls).toHaveLength(3);
    calls.forEach((name) => expect(bytes.includes(`Java_com_pinpointer_app_TinyAsr_${name}\0`)).toBe(true));
  });

  it('is the one build.sh made last (its sums are written there)', () => {
    const sums = read(ANDROID, 'tinyasr', 'SHA256SUMS').trim().split(/\r?\n/).map((line) => line.split(/\s+/));
    expect(sums.map(([, file]) => file).sort()).toEqual(CPUS.map((cpu) => `${cpu}/${LIBRARY}`).sort());
    sums.forEach(([sum, file]) => expect([file, sha256Of(path.join(LIBS, file))]).toEqual([file, sum]));
  });

  it('comes from one pinned commit of TinyASR', () => {
    const rev = /tinyasr = \{[^}]*rev = "([0-9a-f]{40})"/.exec(read(ANDROID, 'tinyasr', 'Cargo.toml'));
    expect(rev).not.toBeNull();
    expect(read(ANDROID, 'tinyasr', 'Cargo.lock')).toContain(`#${rev[1]}"`);
  });
});

describe('the TinyASR model in the APK', () => {
  it('is stored uncompressed: the library reads it from its place in the APK', () => {
    const lists = [...gradle.matchAll(/noCompress\b[^\n]*/g)].map((m) => m[0]);
    expect(lists).toHaveLength(2);
    lists.forEach((list) => {
      expect(list).toMatch(/"tzf"/);
      expect(list).toMatch(/"onnx"/); // the speech detector
    });
  });

  it('ships with the licences it and its speech detector ask for', () => {
    const tinyAsr = read(MAIN, 'assets', 'licenses', 'TinyASR-LICENSE.txt');
    expect(tinyAsr).toMatch(/Apache License\s+Version 2\.0/);
    expect(tinyAsr).toMatch(/YODAS[\s\S]*CC BY 3\.0/);
    const silero = read(MAIN, 'assets', 'licenses', 'Silero-VAD-LICENSE.txt');
    expect(silero).toMatch(/MIT License/);
    expect(silero).toMatch(/Copyright \(c\) 2020-present Silero Team/);
  });
});
