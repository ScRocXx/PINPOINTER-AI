#!/usr/bin/env python3
"""
build_sqlite_vec.py — rebuild op-sqlite's vector library with 16 KB pages.

Google Play turns away apps whose 64-bit libraries are laid out for 4 KB memory
pages. op-sqlite 11 ships sqlite-vec's official Android build, which is laid out
that way (as are sqlite-vec's newer stable builds, up to 0.1.9). This builds the
same sqlite-vec version from its official source, with the official flags, and
changes only the page size.

The results are checked in, so nobody needs to run this for a normal build:
  android/app/src/main/jniLibs/{arm64-v8a,x86_64}/libsqlite_vec.so
Gradle uses the app's own copy instead of the one inside op-sqlite. The rule is
for 64-bit only, so 32-bit phones keep op-sqlite's copy.

When op-sqlite is upgraded, check its own libsqlite_vec.so: if it is laid out
for 0x4000 (15.2.14 is), delete those two files and this script. If not, change
VERSION and the checksums below to match it and run this again:
  python scripts/build_sqlite_vec.py
"""

import argparse
import glob
import hashlib
import io
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

VERSION = '0.1.6'  # must be the version op-sqlite ships (vectorLibrary.test.ts checks)
VEC_URL = f'https://github.com/asg017/sqlite-vec/releases/download/v{VERSION}/sqlite-vec-{VERSION}-amalgamation.tar.gz'
VEC_SHA256 = '99b6ec36e9d259d91bd6cb2c053c3a7660f8791eaa66126c882a6a4557e57d6a'
# Only for sqlite3.h and sqlite3ext.h: the version sqlite-vec itself builds with.
SQLITE_URL = 'https://www.sqlite.org/2024/sqlite-amalgamation-3450300.zip'
SQLITE_SHA256 = 'ea170e73e447703e8359308ca2e4366a3ae0c4304a8665896f068c736781c651'

TARGETS = {'arm64-v8a': 'aarch64-linux-android21', 'x86_64': 'x86_64-linux-android21'}
PAGE = 16384
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
JNI_LIBS = os.path.join(REPO_ROOT, 'android', 'app', 'src', 'main', 'jniLibs')


def fetch(url, sha256):
    # A plain client name: sqlite.org and GitHub refuse or vary on Python's own.
    request = urllib.request.Request(url, headers={'User-Agent': 'curl/8'})
    with urllib.request.urlopen(request, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != sha256:
        sys.exit(f'{url} is not the file this script expects (checksum differs)')
    return data


def find_ndk():
    """The NDK the app is built with (ndkVersion in android/build.gradle)."""
    with open(os.path.join(REPO_ROOT, 'android', 'build.gradle'), encoding='utf-8') as file:
        version = re.search(r'ndkVersion\s*=\s*"([^"]+)"', file.read()).group(1)
    sdk = os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT')
    if not sdk and os.environ.get('LOCALAPPDATA'):
        sdk = os.path.join(os.environ['LOCALAPPDATA'], 'Android', 'Sdk')
    if not sdk:
        sys.exit('Set ANDROID_HOME to the Android SDK folder')
    return os.path.join(sdk, 'ndk', version)


def main():
    parser = argparse.ArgumentParser(description='Build libsqlite_vec.so with 16 KB pages')
    parser.add_argument('--out', default=JNI_LIBS, help='folder for <abi>/libsqlite_vec.so')
    args = parser.parse_args()

    clangs = [path for path in glob.glob(os.path.join(
        find_ndk(), 'toolchains', 'llvm', 'prebuilt', '*', 'bin', 'clang*'))
        if os.path.basename(path) in ('clang', 'clang.exe')]
    if not clangs:
        sys.exit(f'No clang in {find_ndk()}: install that NDK in Android Studio')

    with tempfile.TemporaryDirectory() as work:
        with tarfile.open(fileobj=io.BytesIO(fetch(VEC_URL, VEC_SHA256))) as archive:
            for name in ('sqlite-vec.c', 'sqlite-vec.h'):
                with open(os.path.join(work, name), 'wb') as file:
                    file.write(archive.extractfile(name).read())
        with zipfile.ZipFile(io.BytesIO(fetch(SQLITE_URL, SQLITE_SHA256))) as archive:
            for name in ('sqlite3.h', 'sqlite3ext.h'):
                with open(os.path.join(work, name), 'wb') as file:
                    file.write(archive.read(f'sqlite-amalgamation-3450300/{name}'))

        for abi, target in TARGETS.items():
            out = os.path.join(args.out, abi, 'libsqlite_vec.so')
            os.makedirs(os.path.dirname(out), exist_ok=True)
            # sqlite-vec's Makefile: -fPIC -shared -Wall -Wextra -O3 -lm. The linker
            # flags are ours. --no-undefined: a missing library must fail here, not on a phone.
            subprocess.run([
                clangs[0], f'--target={target}', '-fPIC', '-shared', '-Wall', '-Wextra', '-I.', '-O3',
                f'-Wl,-z,max-page-size={PAGE}', f'-Wl,-z,common-page-size={PAGE}', '-Wl,--no-undefined',
                'sqlite-vec.c', '-lm', '-o', os.path.abspath(out),
            ], cwd=work, check=True)
            print(f'{out}: {os.path.getsize(out):,} bytes')


if __name__ == '__main__':
    main()
