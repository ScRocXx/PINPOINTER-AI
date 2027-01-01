#!/bin/bash
# Makes libpinpointer_tinyasr.so (the TinyASR speech library and our bridge to it, src/) for every CPU type into
# ../app/src/main/jniLibs, and their sums into SHA256SUMS. Both are in git: building the app needs no Rust.
#
# Run it after changing src/, Cargo.toml or the compiler, then commit what changed:
#   bash android/tinyasr/build.sh
# Needs rustup (https://rustup.rs), network for the first run, and the NDK that android/build.gradle names, under
# ANDROID_HOME. To move to a newer TinyASR, change `rev` in Cargo.toml and TINYASR_* in download-models.js together:
# a library reads models up to its own version (models.json on Hugging Face says which each one needs).
set -euo pipefail
cd "$(dirname "$0")"

API=24 # minSdkVersion in android/build.gradle
NDK_VERSION=$(sed -n 's/.*ndkVersion = "\(.*\)".*/\1/p' ../build.gradle)
BIN=$(echo "${ANDROID_HOME:?set ANDROID_HOME to the Android SDK}/ndk/$NDK_VERSION/toolchains/llvm/prebuilt/"*/bin)
[ -x "$BIN/clang" ] || { echo "No NDK $NDK_VERSION in $ANDROID_HOME" >&2; exit 1; }
# Outside the repo: nothing in there should be found by Metro, Jest or Gradle.
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-${TMPDIR:-/tmp}/pinpointer-tinyasr}

cargo test --release --locked

# 16 KB pages: newer phones refuse a library laid out for 4 KB ones. No paths of this computer in the file.
COMMON="-C link-arg=-Wl,-z,max-page-size=16384 -C link-arg=-Wl,-z,defs -C link-arg=-Wl,--build-id=none"
COMMON="$COMMON --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo --remap-path-prefix=$PWD=tinyasr-bridge"

build() { # Android's name for the CPU type, Rust's, the NDK's, extra flags
    local upper
    upper=$(echo "$2" | tr 'a-z-' 'A-Z_')
    env "CARGO_TARGET_${upper}_LINKER=$BIN/$3$API-clang" "CARGO_TARGET_${upper}_RUSTFLAGS=$COMMON ${4:-}" \
        cargo build --release --locked --target "$2"
    install -D -m 644 "$CARGO_TARGET_DIR/$2/release/libpinpointer_tinyasr.so" "../app/src/main/jniLibs/$1/libpinpointer_tinyasr.so"
}
build arm64-v8a aarch64-linux-android aarch64-linux-android
# NEON isn't on by default for 32-bit ARM in Rust, and TinyASR needs it. Every phone sold with Android 5 or later has it.
build armeabi-v7a armv7-linux-androideabi armv7a-linux-androideabi "-C target-feature=+neon"
# Emulators only: release builds leave these two out (abiFilters in app/build.gradle).
build x86_64 x86_64-linux-android x86_64-linux-android
build x86 i686-linux-android i686-linux-android

(cd ../app/src/main/jniLibs && sha256sum */libpinpointer_tinyasr.so) | tee SHA256SUMS
