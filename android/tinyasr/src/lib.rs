//! The bridge between TinyAsr.kt and the TinyASR speech library: load a model from the APK, turn a recording into
//! text, free the model. No network, no files of its own, and nothing it hears is ever logged.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::ptr::null_mut;
use std::sync::{Mutex, MutexGuard, Once};

use jni_sys::{JNIEnv, jfloat, jfloatArray, jint, jlong, jobject, jstring};
use tinyasr::{DEFAULT_BEAM, Files, Models, Transcription, Word};

mod cores;
mod mapped;

/// Loads a recognizer and the speech detector from where they lie in the APK (an open file, an offset and a length
/// each) and returns a handle for the other calls.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_pinpointer_app_TinyAsr_nativeLoad(
    env: *mut JNIEnv,
    _this: jobject,
    asr_fd: jint,
    asr_offset: jlong,
    asr_length: jlong,
    vad_fd: jint,
    vad_offset: jlong,
    vad_length: jlong,
) -> jlong {
    guarded(env, 0, || {
        let asr = mapped::Mapped::new(asr_fd, asr_offset, asr_length).map_err(|e| format!("speech model: {e}"))?;
        let vad = mapped::Mapped::new(vad_fd, vad_offset, vad_length).map_err(|e| format!("speech detector: {e}"))?;
        // what the library keeps is its own copy: the mappings go when this returns
        let models = Models::load(Files { asr: asr.bytes(), vad: vad.bytes() })?;
        Ok(Box::into_raw(Box::new(models)) as usize as jlong)
    })
}

/// The words of a recording (16 kHz mono, -1..1) in `language`, one of the model's. Empty when nobody spoke.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_pinpointer_app_TinyAsr_nativeTranscribe(
    env: *mut JNIEnv,
    _this: jobject,
    handle: jlong,
    language: jstring,
    samples: jfloatArray,
) -> jstring {
    guarded(env, null_mut(), || {
        // SAFETY: TinyAsr.kt passes a handle from nativeLoad that it hasn't freed, and makes one call at a time.
        let models = unsafe { (handle as usize as *mut Models).as_mut() }.ok_or("not loaded")?;
        // SAFETY: a live string and a live array of the call this is in.
        let (language, samples) = unsafe { (java_text(env, language), java_floats(env, samples)) };
        let text: Vec<u16> = transcribe(models, &language, &samples)?.encode_utf16().collect();
        // SAFETY: text.len() UTF-16 units at text.as_ptr().
        Ok(unsafe { ((**env).NewString.unwrap())(env, text.as_ptr(), text.len() as jint) })
    })
}

/// Frees what nativeLoad returned.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_pinpointer_app_TinyAsr_nativeFree(env: *mut JNIEnv, _this: jobject, handle: jlong) {
    guarded(env, (), || {
        if handle != 0 {
            // SAFETY: TinyAsr.kt frees a handle once, with no other call running.
            drop(unsafe { Box::from_raw(handle as usize as *mut Models) });
        }
        Ok(())
    });
}

fn transcribe(models: &mut Models, language: &str, samples: &[f32]) -> Result<String, String> {
    let fast = cores::fast();
    let _pinned = cores::Pinned::to(&fast);
    // The library's threads start from this one and stay on its cores. They end with the search, not with the model,
    // so none is left waiting, and the next search starts on whichever cores it may use then.
    models.set_threads(cores::threads(&fast));
    let text = Transcription::new(models, language, DEFAULT_BEAM).map(|mut recording| {
        recording.push(samples);
        recording.finish();
        sentence(recording.flatten())
    });
    models.set_threads(1);
    text
}

/// Words as text: a space before each, except where the language writes none.
fn sentence(words: impl Iterator<Item = Word>) -> String {
    words.fold(String::new(), |mut text, word| {
        if !text.is_empty() && !word.join {
            text.push(' ');
        }
        text + &word.text
    })
}

/// Where the library last failed ("src/model.rs:120"), for the error. Only the place: what a panic says may quote
/// the words it was working on.
static FAILED_AT: Mutex<Option<String>> = Mutex::new(None);

fn failed_at() -> MutexGuard<'static, Option<String>> {
    FAILED_AT.lock().unwrap_or_else(|e| e.into_inner())
}

/// Runs `body`. An error in it, or a bug that makes it panic, becomes an exception in Kotlin.
fn guarded<T>(env: *mut JNIEnv, nothing: T, body: impl FnOnce() -> Result<T, String>) -> T {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            // the first of a call: when one of the library's threads fails, the one that started it fails after it
            failed_at().get_or_insert_with(|| info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default());
        }));
    });
    failed_at().take();
    let error = match catch_unwind(AssertUnwindSafe(body)) {
        Ok(Ok(value)) => return value,
        Ok(Err(error)) => error,
        Err(_) => format!("TinyASR failed at {}", failed_at().take().unwrap_or_default()),
    };
    // a C string for ThrowNew: no zero inside, and no character that Java's own UTF-8 writes another way
    let error: Vec<u8> = error.bytes().filter(|b| (1..128).contains(b)).chain([0]).collect();
    // SAFETY: `env` belongs to the running call, and no exception is pending (nothing above leaves one).
    unsafe {
        let class = ((**env).FindClass.unwrap())(env, c"java/lang/IllegalStateException".as_ptr());
        if !class.is_null() {
            ((**env).ThrowNew.unwrap())(env, class, error.as_ptr().cast());
        }
    }
    nothing
}

/// # Safety: `env` belongs to the running call and `text` is a live string of it.
unsafe fn java_text(env: *mut JNIEnv, text: jstring) -> String {
    unsafe {
        let mut units = vec![0u16; ((**env).GetStringLength.unwrap())(env, text) as usize];
        ((**env).GetStringRegion.unwrap())(env, text, 0, units.len() as jint, units.as_mut_ptr());
        String::from_utf16_lossy(&units)
    }
}

/// # Safety: `env` belongs to the running call and `floats` is a live array of it.
unsafe fn java_floats(env: *mut JNIEnv, floats: jfloatArray) -> Vec<jfloat> {
    unsafe {
        let mut copy = vec![0.0; ((**env).GetArrayLength.unwrap())(env, floats) as usize];
        ((**env).GetFloatArrayRegion.unwrap())(env, floats, 0, copy.len() as jint, copy.as_mut_ptr());
        copy
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_become_a_sentence() {
        let word = |text: &str, join| Word { text: text.into(), start: 0.0, end: 0.0, join };
        assert_eq!(sentence([word("Electricity", false), word("bill.", false)].into_iter()), "Electricity bill.");
        assert_eq!(sentence([word("a", false), word("b", true), word("c", false)].into_iter()), "ab c");
        assert_eq!(sentence(std::iter::empty()), "");
    }
}
