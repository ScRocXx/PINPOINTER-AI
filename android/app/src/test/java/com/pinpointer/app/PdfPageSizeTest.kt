package com.pinpointer.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** PDF pages are drawn small enough for a 2 GB phone and big enough to read. */
class PdfPageSizeTest {
    @Test
    fun anA4PageComesOutAtTheSizeThePhotoReaderReadsAt() {
        assertEquals(Pair(1131, 1600), PdfPageSize.forPage(595, 842))
    }

    @Test
    fun aSmallPageIsDrawnAtMostTwiceItsSize() {
        assertEquals(Pair(400, 600), PdfPageSize.forPage(200, 300))
    }

    @Test
    fun aHugeScannedPageNoLongerMakesAHugeBitmap() {
        // 2,480 x 3,508 points: a 300 dpi scan saved at 72 dpi. It was drawn at 1x: 8.7 MP, 35 MB.
        val (w, h) = PdfPageSize.forPage(2480, 3508)
        assertEquals(1600, h)
        assertEquals(1131, w)
        assertTrue(w.toLong() * h * 4 < 8L * 1024 * 1024) // under 8 MB as ARGB_8888
    }

    @Test
    fun landscapeAndOddSizesStayInBounds() {
        assertEquals(Pair(1600, 1131), PdfPageSize.forPage(842, 595))
        assertEquals(Pair(1600, 1), PdfPageSize.forPage(100_000, 1))
        assertEquals(Pair(2, 2), PdfPageSize.forPage(0, -5))
    }
}
