package com.tcgpocket.scanner.vision

import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * On-device ML Kit digit recognizer for card count badges.
 * Uses the black-on-white padded crop produced by [BadgeScanner.prepareBadgeOcrImage].
 */
class DigitRecognizer {
    private val client = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)

    suspend fun recognizeCount(prepared: PreparedOcrImage): Pair<Int?, String> {
        val bitmap = Bitmap.createBitmap(prepared.argb, prepared.width, prepared.height, Bitmap.Config.ARGB_8888)
        return try {
            recognizeBitmap(bitmap)
        } finally {
            bitmap.recycle()
        }
    }

    private suspend fun recognizeBitmap(bitmap: Bitmap): Pair<Int?, String> =
        suspendCancellableCoroutine { cont ->
            val image = InputImage.fromBitmap(bitmap, 0)
            client.process(image)
                .addOnSuccessListener { result ->
                    val raw = result.text.trim()
                    // Normalize common single-glyph OCR confusions on bold sans-serif digits
                    val cleaned = raw
                        .replace("O", "0")
                        .replace("o", "0")
                        .replace("l", "1")
                        .replace("I", "1")
                        .replace("|", "1")
                        .replace("S", "5")
                        .replace("B", "8")
                        .filter { it.isDigit() }
                    val parsed = cleaned.toIntOrNull()?.takeIf { it in 0..999 }
                    if (cont.isActive) cont.resume(parsed to raw)
                }
                .addOnFailureListener { e ->
                    if (cont.isActive) cont.resume(null to "err:${e.message}")
                }
        }

    fun close() {
        client.close()
    }
}
