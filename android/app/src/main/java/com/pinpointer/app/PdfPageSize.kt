package com.pinpointer.app

import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The size NativePdfModule draws a PDF page at before reading its words.
 *
 * Pages used to be drawn at 2x their size in points, or 1x when that was over
 * 4 million pixels: a scanned page with a huge page size still came out at
 * 35 MB or more, on a phone with 2 GB. PhotoReader reads at most 1,600 px on
 * the longer side anyway (PhotoReaderModule.DEFAULT_MAX_SIDE), so a page is
 * drawn at up to 2x and at most MAX_SIDE px: an A4 page (595 x 842 pt) comes
 * out 1,130 x 1,600, about what it was before; nothing is drawn bigger.
 * Plain Kotlin, so it is tested on the JVM (PdfPageSizeTest).
 */
object PdfPageSize {
    /** The longer side, in pixels, at most. */
    const val MAX_SIDE = 1600
    /** Small pages are drawn at most this much bigger than their size in points. */
    const val MAX_SCALE = 2f

    /** Width and height in pixels for a page of `width` x `height` points (each at least 1). */
    fun forPage(width: Int, height: Int): Pair<Int, Int> {
        val w = width.coerceAtLeast(1)
        val h = height.coerceAtLeast(1)
        val scale = minOf(MAX_SCALE, MAX_SIDE.toFloat() / max(w, h))
        return Pair(
            (w * scale).roundToInt().coerceIn(1, MAX_SIDE),
            (h * scale).roundToInt().coerceIn(1, MAX_SIDE),
        )
    }
}
