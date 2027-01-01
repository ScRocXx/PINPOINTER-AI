package com.pinpointer.app

import android.content.res.AssetManager

/**
 * English speech to text with TinyASR (github.com/dkaraush/tinyasr, Apache
 * 2.0). Its native library, with the bridge to this class, is built from
 * android/tinyasr and kept in src/main/jniLibs. An error or a bug in it comes
 * out of these methods as an exception, not as a crash of the app.
 *
 * Not thread safe: SherpaOnnxModule makes every call under its model lock.
 */
class TinyAsr {
    private companion object {
        /** As download-models.js puts them in the APK. The model also knows Russian and Ukrainian: it isn't published without them. */
        const val MODEL = "models/tinyasr/en-ru-uk.tzf"
        /** Tells speech from silence and noise, so a cough or a fan doesn't become words. */
        const val SPEECH_DETECTOR = "models/tinyasr/silero_vad.onnx"
        const val LANGUAGE = "en"
    }

    /** The loaded model (0: none). */
    private var handle = 0L

    val isLoaded: Boolean get() = handle != 0L

    /**
     * Loads the model, about 53 MB of memory. It is read where it lies in the
     * APK, so its files must be stored uncompressed there (`noCompress` in
     * build.gradle): `openFd` throws on a compressed or missing one.
     */
    fun load(assets: AssetManager) {
        if (isLoaded) return
        System.loadLibrary("pinpointer_tinyasr")
        assets.openFd(MODEL).use { model ->
            assets.openFd(SPEECH_DETECTOR).use { detector ->
                handle = nativeLoad(
                    model.parcelFileDescriptor.fd, model.startOffset, model.length,
                    detector.parcelFileDescriptor.fd, detector.startOffset, detector.length,
                )
            }
        }
    }

    /** The words of a 16 kHz recording (samples from -1 to 1), with punctuation. Empty when nobody spoke. */
    fun transcribe(samples: FloatArray): String = nativeTranscribe(handle, LANGUAGE, samples)

    /** Frees the model. Nothing happens when none is loaded. */
    fun release() {
        if (!isLoaded) return
        nativeFree(handle)
        handle = 0L
    }

    private external fun nativeLoad(
        modelFd: Int, modelOffset: Long, modelLength: Long,
        detectorFd: Int, detectorOffset: Long, detectorLength: Long,
    ): Long

    private external fun nativeTranscribe(handle: Long, language: String, samples: FloatArray): String

    private external fun nativeFree(handle: Long)
}
