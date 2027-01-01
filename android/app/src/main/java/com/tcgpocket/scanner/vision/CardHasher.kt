package com.tcgpocket.scanner.vision

import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Pure-Kotlin port of `frontend/src/lib/hash.ts` and `android-scanner-poc/hasher.py`.
 *
 * Uses separable 8x8 2D DCT-II per RGB channel on a 96x96 area-downsampled crop
 * (matching `sharp.kernel.cubic` / `cv2.INTER_AREA`).
 *
 * Bit order: `u` is X (column) frequency, `v` is Y (row) frequency, flattened as
 * `u * FREQ_SIZE + v`, skipping DC (0), packed little-endian into 6 ints (189 bits).
 */
object CardHasher {
    const val HASH_SIZE = 96
    const val FREQ_SIZE = 8
    const val BITS_PER_CHANNEL = FREQ_SIZE * FREQ_SIZE - 1 // 63
    const val TOTAL_BITS = 3 * BITS_PER_CHANNEL // 189
    const val HASH_INTS = 6

    private val cosMat = Array(FREQ_SIZE) { u ->
        DoubleArray(HASH_SIZE) { x ->
            cos(((2 * x + 1) * u * PI) / (2.0 * HASH_SIZE))
        }
    }

    private val scaleMat = Array(FREQ_SIZE) { u ->
        val cu = if (u == 0) 1.0 / sqrt(2.0) else 1.0
        DoubleArray(FREQ_SIZE) { v ->
            val cv = if (v == 0) 1.0 / sqrt(2.0) else 1.0
            (2.0 * cu * cv) / HASH_SIZE
        }
    }

    /** Compute the 6xInt (189-bit) perceptual hash from an ARGB pixel buffer of [width]x[height]. */
    fun computeHash(argb: IntArray, width: Int, height: Int): IntArray {
        val r96 = DoubleArray(HASH_SIZE * HASH_SIZE)
        val g96 = DoubleArray(HASH_SIZE * HASH_SIZE)
        val b96 = DoubleArray(HASH_SIZE * HASH_SIZE)
        resizeArea96(argb, width, height, r96, g96, b96)

        val out = IntArray(HASH_INTS)
        var bitIdx = 0
        bitIdx = fillChannelBits(r96, out, bitIdx)
        bitIdx = fillChannelBits(g96, out, bitIdx)
        fillChannelBits(b96, out, bitIdx)
        return out
    }

    /** Fast similarity in [0, 1] using hardware popcount. */
    fun similarity(h1: IntArray, h2: IntArray): Float {
        var dist = 0
        val len = min(h1.size, h2.size)
        for (i in 0 until len) {
            dist += Integer.bitCount(h1[i] xor h2[i])
        }
        return 1f - dist.toFloat() / TOTAL_BITS.toFloat()
    }

    /**
     * Exact fractional box (area) resampling to 96x96 RGB doubles in [0, 255].
     * Closely matches `cv2.INTER_AREA` and `sharp` antialiased downsampling.
     */
    private fun resizeArea96(
        argb: IntArray,
        srcW: Int,
        srcH: Int,
        outR: DoubleArray,
        outG: DoubleArray,
        outB: DoubleArray,
    ) {
        val scaleX = srcW.toDouble() / HASH_SIZE.toDouble()
        val scaleY = srcH.toDouble() / HASH_SIZE.toDouble()

        for (dy in 0 until HASH_SIZE) {
            val sy0 = dy * scaleY
            val sy1 = (dy + 1) * scaleY
            val yStart = floor(sy0).toInt().coerceIn(0, srcH - 1)
            val yEnd = ceil(sy1).toInt().coerceIn(yStart + 1, srcH)

            for (dx in 0 until HASH_SIZE) {
                val sx0 = dx * scaleX
                val sx1 = (dx + 1) * scaleX
                val xStart = floor(sx0).toInt().coerceIn(0, srcW - 1)
                val xEnd = ceil(sx1).toInt().coerceIn(xStart + 1, srcW)

                var sumR = 0.0
                var sumG = 0.0
                var sumB = 0.0
                var sumW = 0.0

                for (sy in yStart until yEnd) {
                    val wy = (min(sy + 1.0, sy1) - maxOf(sy.toDouble(), sy0)).coerceAtLeast(0.0)
                    if (wy == 0.0) continue
                    val rowOffset = sy * srcW
                    for (sx in xStart until xEnd) {
                        val wx = (min(sx + 1.0, sx1) - maxOf(sx.toDouble(), sx0)).coerceAtLeast(0.0)
                        if (wx == 0.0) continue
                        val w = wx * wy
                        val px = argb[rowOffset + sx]
                        sumR += ((px ushr 16) and 0xFF) * w
                        sumG += ((px ushr 8) and 0xFF) * w
                        sumB += (px and 0xFF) * w
                        sumW += w
                    }
                }

                val invW = if (sumW > 0.0) 1.0 / sumW else 0.0
                val idx = dy * HASH_SIZE + dx
                outR[idx] = sumR * invW
                outG[idx] = sumG * invW
                outB[idx] = sumB * invW
            }
        }
    }

    private fun fillChannelBits(pixels: DoubleArray, out: IntArray, startBit: Int): Int {
        // Separable 2D DCT: tmp[y * FREQ_SIZE + u] = sum_x pixels[y * HASH_SIZE + x] * cosMat[u][x]
        val tmp = DoubleArray(HASH_SIZE * FREQ_SIZE)
        for (y in 0 until HASH_SIZE) {
            val rowOff = y * HASH_SIZE
            val tmpOff = y * FREQ_SIZE
            for (u in 0 until FREQ_SIZE) {
                val cosU = cosMat[u]
                var sum = 0.0
                for (x in 0 until HASH_SIZE) {
                    sum += pixels[rowOff + x] * cosU[x]
                }
                tmp[tmpOff + u] = sum
            }
        }

        // dct[u * FREQ_SIZE + v] = scaleMat[u][v] * sum_y tmp[y * FREQ_SIZE + u] * cosMat[v][y]
        val dct = DoubleArray(FREQ_SIZE * FREQ_SIZE)
        for (u in 0 until FREQ_SIZE) {
            val scaleU = scaleMat[u]
            val dctOff = u * FREQ_SIZE
            for (v in 0 until FREQ_SIZE) {
                val cosV = cosMat[v]
                var sum = 0.0
                for (y in 0 until HASH_SIZE) {
                    sum += tmp[y * FREQ_SIZE + u] * cosV[y]
                }
                dct[dctOff + v] = scaleU[v] * sum
            }
        }

        var avg = 0.0
        for (i in 1 until dct.size) {
            avg += dct[i]
        }
        avg /= (dct.size - 1)

        var j = startBit
        for (i in 1 until dct.size) {
            if (dct[i] > avg + 1e-15) {
                out[j ushr 5] = out[j ushr 5] or (1 shl (j and 31))
            }
            j++
        }
        return j
    }
}
