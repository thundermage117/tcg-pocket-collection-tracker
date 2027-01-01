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
 * Uses a fast 2-pass separable Float area-box downsample to 96x96 followed by separable
 * 8x8 2D DCT-II per RGB channel (matching `sharp.kernel.cubic` / `cv2.INTER_AREA`).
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
        FloatArray(HASH_SIZE) { x ->
            cos(((2 * x + 1) * u * PI) / (2.0 * HASH_SIZE)).toFloat()
        }
    }

    private val scaleMat = Array(FREQ_SIZE) { u ->
        val cu = if (u == 0) 1.0 / sqrt(2.0) else 1.0
        FloatArray(FREQ_SIZE) { v ->
            val cv = if (v == 0) 1.0 / sqrt(2.0) else 1.0
            ((2.0 * cu * cv) / HASH_SIZE).toFloat()
        }
    }

    /** Compute the 6xInt (189-bit) perceptual hash from an ARGB pixel buffer of [width]x[height]. */
    fun computeHash(argb: IntArray, width: Int, height: Int): IntArray {
        val r96 = FloatArray(HASH_SIZE * HASH_SIZE)
        val g96 = FloatArray(HASH_SIZE * HASH_SIZE)
        val b96 = FloatArray(HASH_SIZE * HASH_SIZE)
        resizeArea96Separable(argb, width, height, r96, g96, b96)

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
     * Exact 2-pass separable box (area) resampling to 96x96 RGB floats in [0, 255].
     * Mathematically equivalent to the 2D box filter, while eliminating nested floor/ceil/min/max
     * overhead for ~3-4x faster hashing on JVM and ART.
     */
    private fun resizeArea96Separable(
        argb: IntArray,
        srcW: Int,
        srcH: Int,
        outR: FloatArray,
        outG: FloatArray,
        outB: FloatArray,
    ) {
        val scaleX = srcW.toDouble() / HASH_SIZE.toDouble()
        val scaleY = srcH.toDouble() / HASH_SIZE.toDouble()

        val xStarts = IntArray(HASH_SIZE)
        val xEnds = IntArray(HASH_SIZE)
        val xFirstW = FloatArray(HASH_SIZE)
        val xLastW = FloatArray(HASH_SIZE)
        val xInvW = FloatArray(HASH_SIZE)
        for (dx in 0 until HASH_SIZE) {
            val sx0 = dx * scaleX
            val sx1 = (dx + 1) * scaleX
            val xs = floor(sx0).toInt().coerceIn(0, srcW - 1)
            val xe = ceil(sx1).toInt().coerceIn(xs + 1, srcW)
            xStarts[dx] = xs
            xEnds[dx] = xe
            xFirstW[dx] = (min(xs + 1.0, sx1) - maxOf(xs.toDouble(), sx0)).toFloat().coerceAtLeast(0f)
            xLastW[dx] = (min(xe.toDouble(), sx1) - maxOf((xe - 1).toDouble(), sx0)).toFloat().coerceAtLeast(0f)
            xInvW[dx] = (1.0 / (sx1 - sx0)).toFloat()
        }

        // Pass 1: Horizontal downsample (srcH x srcW -> srcH x 96)
        val tmpR = FloatArray(srcH * HASH_SIZE)
        val tmpG = FloatArray(srcH * HASH_SIZE)
        val tmpB = FloatArray(srcH * HASH_SIZE)
        for (sy in 0 until srcH) {
            val srcRow = sy * srcW
            val dstRow = sy * HASH_SIZE
            for (dx in 0 until HASH_SIZE) {
                val xs = xStarts[dx]
                val xe = xEnds[dx]
                val lastIdx = xe - 1
                var sumR = 0f
                var sumG = 0f
                var sumB = 0f
                if (xs == lastIdx) {
                    val px = argb[srcRow + xs]
                    val w = xFirstW[dx]
                    sumR = ((px ushr 16) and 0xFF) * w
                    sumG = ((px ushr 8) and 0xFF) * w
                    sumB = (px and 0xFF) * w
                } else {
                    val pFirst = argb[srcRow + xs]
                    val wf = xFirstW[dx]
                    sumR = ((pFirst ushr 16) and 0xFF) * wf
                    sumG = ((pFirst ushr 8) and 0xFF) * wf
                    sumB = (pFirst and 0xFF) * wf
                    for (sx in xs + 1 until lastIdx) {
                        val px = argb[srcRow + sx]
                        sumR += (px ushr 16) and 0xFF
                        sumG += (px ushr 8) and 0xFF
                        sumB += px and 0xFF
                    }
                    val pLast = argb[srcRow + lastIdx]
                    val wl = xLastW[dx]
                    sumR += ((pLast ushr 16) and 0xFF) * wl
                    sumG += ((pLast ushr 8) and 0xFF) * wl
                    sumB += (pLast and 0xFF) * wl
                }
                val inv = xInvW[dx]
                tmpR[dstRow + dx] = sumR * inv
                tmpG[dstRow + dx] = sumG * inv
                tmpB[dstRow + dx] = sumB * inv
            }
        }

        // Pass 2: Vertical downsample (srcH x 96 -> 96 x 96)
        for (dy in 0 until HASH_SIZE) {
            val sy0 = dy * scaleY
            val sy1 = (dy + 1) * scaleY
            val ys = floor(sy0).toInt().coerceIn(0, srcH - 1)
            val ye = ceil(sy1).toInt().coerceIn(ys + 1, srcH)
            val lastY = ye - 1
            val wf = (min(ys + 1.0, sy1) - maxOf(ys.toDouble(), sy0)).toFloat().coerceAtLeast(0f)
            val wl = (min(ye.toDouble(), sy1) - maxOf(lastY.toDouble(), sy0)).toFloat().coerceAtLeast(0f)
            val inv = (1.0 / (sy1 - sy0)).toFloat()
            val dstRow = dy * HASH_SIZE

            if (ys == lastY) {
                val srcRow = ys * HASH_SIZE
                val wInv = wf * inv
                for (dx in 0 until HASH_SIZE) {
                    outR[dstRow + dx] = tmpR[srcRow + dx] * wInv
                    outG[dstRow + dx] = tmpG[srcRow + dx] * wInv
                    outB[dstRow + dx] = tmpB[srcRow + dx] * wInv
                }
            } else {
                val firstRow = ys * HASH_SIZE
                val lastRow = lastY * HASH_SIZE
                for (dx in 0 until HASH_SIZE) {
                    var sumR = tmpR[firstRow + dx] * wf + tmpR[lastRow + dx] * wl
                    var sumG = tmpG[firstRow + dx] * wf + tmpG[lastRow + dx] * wl
                    var sumB = tmpB[firstRow + dx] * wf + tmpB[lastRow + dx] * wl
                    for (sy in ys + 1 until lastY) {
                        val rOff = sy * HASH_SIZE + dx
                        sumR += tmpR[rOff]
                        sumG += tmpG[rOff]
                        sumB += tmpB[rOff]
                    }
                    outR[dstRow + dx] = sumR * inv
                    outG[dstRow + dx] = sumG * inv
                    outB[dstRow + dx] = sumB * inv
                }
            }
        }
    }

    private fun fillChannelBits(pixels: FloatArray, out: IntArray, startBit: Int): Int {
        // Separable 2D DCT: tmp[y * FREQ_SIZE + u] = sum_x pixels[y * HASH_SIZE + x] * cosMat[u][x]
        val tmp = FloatArray(HASH_SIZE * FREQ_SIZE)
        for (y in 0 until HASH_SIZE) {
            val rowOff = y * HASH_SIZE
            val tmpOff = y * FREQ_SIZE
            for (u in 0 until FREQ_SIZE) {
                val cosU = cosMat[u]
                var sum = 0f
                for (x in 0 until HASH_SIZE) {
                    sum += pixels[rowOff + x] * cosU[x]
                }
                tmp[tmpOff + u] = sum
            }
        }

        // dct[u * FREQ_SIZE + v] = scaleMat[u][v] * sum_y tmp[y * FREQ_SIZE + u] * cosMat[v][y]
        val dct = FloatArray(FREQ_SIZE * FREQ_SIZE)
        for (u in 0 until FREQ_SIZE) {
            val scaleU = scaleMat[u]
            val dctOff = u * FREQ_SIZE
            for (v in 0 until FREQ_SIZE) {
                val cosV = cosMat[v]
                var sum = 0f
                for (y in 0 until HASH_SIZE) {
                    sum += tmp[y * FREQ_SIZE + u] * cosV[y]
                }
                dct[dctOff + v] = scaleU[v] * sum
            }
        }

        var avg = 0f
        for (i in 1 until dct.size) {
            avg += dct[i]
        }
        avg /= (dct.size - 1)

        var j = startBit
        for (i in 1 until dct.size) {
            if (dct[i] > avg + 1e-6f) {
                out[j ushr 5] = out[j ushr 5] or (1 shl (j and 31))
            }
            j++
        }
        return j
    }
}
