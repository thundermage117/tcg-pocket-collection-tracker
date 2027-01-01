package com.tcgpocket.scanner.vision

import java.util.Base64
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

data class DigitResult(
    val count: Int?,
    val minScore: Float,
    val minMargin: Float,
    val rawDebug: String,
)

/**
 * Pure-Kotlin 16x24 normalized cross-correlation digit template matcher (0–9).
 *
 * Replaces ML Kit (~60 MB) with exact templates from `android-scanner-poc/build_digit_templates.py`:
 * - 71/71 digits exact across Binder, Pack, Wonder Pick Results/Feed, and 2-digit counts (26–37)
 * - Worst score: 0.9315, worst #1-#2 margin: +0.2594
 * - Zero Bitmap allocations, <0.1 ms per badge, 3.8 KB embedded data.
 */
class DigitRecognizer {
    fun recognizeCount(argb: IntArray, width: Int, height: Int, badge: DetectedBadge): Pair<Int?, String> {
        val res = recognize(argb, width, height, badge)
        return res.count to res.rawDebug
    }

    fun recognize(argb: IntArray, width: Int, height: Int, badge: DetectedBadge): DigitResult {
        val padX = 4
        val padTop = 3
        val x1 = (badge.x1 + padX).coerceIn(0, width - 1)
        val y1 = (badge.y1 + padTop).coerceIn(0, height - 1)
        val x2 = (badge.x2 - padX).coerceIn(x1 + 1, width)
        val y2 = (badge.y2 - 1).coerceIn(y1 + 1, height)
        val cw = x2 - x1
        val ch = y2 - y1
        if (cw <= 0 || ch <= 0) return DigitResult(null, 0f, 0f, "empty_crop")

        // Keep only columns where top 6px are mostly flat slate (drops tapered right border / sparkle glare).
        val topRows = min(6, ch)
        var validStart = -1
        var validEnd = -1
        for (x in 0 until cw) {
            var slateTop = 0
            for (y in 0 until topRows) {
                val px = argb[(y1 + y) * width + (x1 + x)]
                if (abs(((px ushr 16) and 0xFF) - SLATE_R) <= 20 &&
                    abs(((px ushr 8) and 0xFF) - SLATE_G) <= 20 &&
                    abs((px and 0xFF) - SLATE_B) <= 20
                ) {
                    slateTop++
                }
            }
            if (slateTop.toFloat() / topRows.toFloat() > 0.35f) {
                if (validStart == -1) validStart = x
                validEnd = x + 1
            }
        }
        val vx0 = if (validEnd - validStart >= 20) validStart else 0
        val vx1 = if (validEnd - validStart >= 20) validEnd else cw
        val vw = vx1 - vx0

        val lum = IntArray(vw * ch)
        val mask = BooleanArray(vw * ch)
        for (y in 0 until ch) {
            val srcOff = (y1 + y) * width + x1 + vx0
            val dstOff = y * vw
            for (x in 0 until vw) {
                val px = argb[srcOff + x]
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                val l = (r * 77 + g * 150 + b * 29) ushr 8
                val sat = max(r, max(g, b)) - min(r, min(g, b))
                lum[dstOff + x] = l
                if (l > 165 && sat < 55) {
                    mask[dstOff + x] = true
                }
            }
        }

        val bh = max(1, badge.y2 - badge.y1)
        val minGlyphH = max(10, (bh * 0.26).roundToInt())
        val minGlyphArea = max(25, (bh * 0.75).roundToInt())

        val visited = BooleanArray(vw * ch)
        val q = IntArray(vw * ch)
        data class GlyphBox(val x: Int, val y: Int, val w: Int, val h: Int)
        val comps = ArrayList<GlyphBox>(4)

        for (i in mask.indices) {
            if (!mask[i] || visited[i]) continue
            var head = 0
            var tail = 0
            q[tail++] = i
            visited[i] = true
            var minX = i % vw
            var maxX = minX
            var minY = i / vw
            var maxY = minY
            var area = 0
            while (head < tail) {
                val cur = q[head++]
                area++
                val cx = cur % vw
                val cy = cur / vw
                if (cx < minX) minX = cx
                if (cx > maxX) maxX = cx
                if (cy < minY) minY = cy
                if (cy > maxY) maxY = cy
                if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q[tail++] = cur - 1 }
                if (cx + 1 < vw && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q[tail++] = cur + 1 }
                if (cy > 0 && mask[cur - vw] && !visited[cur - vw]) { visited[cur - vw] = true; q[tail++] = cur - vw }
                if (cy + 1 < ch && mask[cur + vw] && !visited[cur + vw]) { visited[cur + vw] = true; q[tail++] = cur + vw }
            }
            val gw = maxX - minX + 1
            val gh = maxY - minY + 1
            val aspect = gw.toFloat() / max(1, gh).toFloat()
            if (gh >= minGlyphH && area >= minGlyphArea && aspect in 0.14f..0.95f) {
                comps.add(GlyphBox(minX, minY, gw, gh))
            }
        }

        if (comps.isEmpty()) return DigitResult(null, 0f, 0f, "no_glyph")
        comps.sortBy { it.x }

        // Require vertical alignment with the tallest component (filters stray glare / dots).
        val tallest = comps.maxBy { it.h }
        val tTop = tallest.y
        val tBot = tallest.y + tallest.h
        val aligned = comps.filter { abs(it.y - tTop) <= 6 && abs((it.y + it.h) - tBot) <= 6 }
        if (aligned.isEmpty() || aligned.size > 3) return DigitResult(null, 0f, 0f, "bad_count:${aligned.size}")

        val digitsStr = StringBuilder(aligned.size)
        val debugParts = ArrayList<String>(aligned.size)
        var minScore = 1f
        var minMargin = 1f

        for (box in aligned) {
            val patch = FloatArray(box.w * box.h)
            for (y in 0 until box.h) {
                val srcOff = (box.y + y) * vw + box.x
                val dstOff = y * box.w
                for (x in 0 until box.w) {
                    patch[dstOff + x] = ((lum[srcOff + x] - 95f) / 150f).coerceIn(0f, 1f)
                }
            }
            val resized = areaResize(patch, box.w, box.h, TPL_W, TPL_H)
            val aspect = box.w.toFloat() / box.h.toFloat()

            var bestD = -1
            var bestScore = -1e9f
            var secondScore = -1e9f
            for (d in 0 until 10) {
                val aspPen = 0.25f * abs(aspect - ASPECT_MEANS[d])
                val s = ncc(resized, TEMPLATES[d]) - aspPen
                if (s > bestScore) {
                    secondScore = bestScore
                    bestScore = s
                    bestD = d
                } else if (s > secondScore) {
                    secondScore = s
                }
            }
            val margin = bestScore - secondScore
            if (bestScore < minScore) minScore = bestScore
            if (margin < minMargin) minMargin = margin
            debugParts.add("$bestD(${"%.2f".format(bestScore)}/+${"%.2f".format(margin)})")
            if (bestD < 0 || bestScore < MIN_SCORE || margin < MIN_MARGIN) {
                return DigitResult(null, bestScore, margin, "low_conf:${debugParts.joinToString(",")}")
            }
            digitsStr.append(bestD)
        }

        val value = digitsStr.toString().toIntOrNull()?.takeIf { it in 0..999 }
        return DigitResult(value, minScore, minMargin, debugParts.joinToString(","))
    }

    fun close() {
        // No native resources to release.
    }

    private fun areaResize(src: FloatArray, srcW: Int, srcH: Int, dstW: Int, dstH: Int): FloatArray {
        val sx = srcW.toDouble() / dstW.toDouble()
        val sy = srcH.toDouble() / dstH.toDouble()
        val dst = FloatArray(dstW * dstH)
        for (dy in 0 until dstH) {
            val y0 = dy * sy
            val y1 = (dy + 1) * sy
            val ys = floor(y0).toInt().coerceIn(0, srcH - 1)
            val ye = ceil(y1).toInt().coerceIn(ys + 1, srcH)
            for (dx in 0 until dstW) {
                val x0 = dx * sx
                val x1 = (dx + 1) * sx
                val xs = floor(x0).toInt().coerceIn(0, srcW - 1)
                val xe = ceil(x1).toInt().coerceIn(xs + 1, srcW)
                var total = 0.0
                var wsum = 0.0
                for (yy in ys until ye) {
                    val wy = (min(yy + 1.0, y1) - max(yy.toDouble(), y0)).coerceAtLeast(0.0)
                    if (wy == 0.0) continue
                    val rowOff = yy * srcW
                    for (xx in xs until xe) {
                        val wx = (min(xx + 1.0, x1) - max(xx.toDouble(), x0)).coerceAtLeast(0.0)
                        if (wx == 0.0) continue
                        val w = wx * wy
                        total += src[rowOff + xx] * w
                        wsum += w
                    }
                }
                dst[dy * dstW + dx] = if (wsum > 0.0) (total / wsum).toFloat() else 0f
            }
        }
        return dst
    }

    private fun ncc(a: FloatArray, b: FloatArray): Float {
        var meanA = 0f
        var meanB = 0f
        val n = a.size
        for (i in 0 until n) {
            meanA += a[i]
            meanB += b[i]
        }
        meanA /= n
        meanB /= n
        var num = 0f
        var denA = 0f
        var denB = 0f
        for (i in 0 until n) {
            val da = a[i] - meanA
            val db = b[i] - meanB
            num += da * db
            denA += da * da
            denB += db * db
        }
        val denom = sqrt(denA * denB)
        return if (denom < 1e-6f) 0f else num / denom
    }

    companion object {
        private const val TPL_W = 16
        private const val TPL_H = 24
        private const val SLATE_R = 74
        private const val SLATE_G = 91
        private const val SLATE_B = 113
        private const val MIN_SCORE = 0.72f
        private const val MIN_MARGIN = 0.08f

        private val TEMPLATE_B64 = arrayOf(
            /* 0 */ "AAABEDdxm7Cvmm81DwEAAAABFVSi3/r///nXmU0TAQABDlCy8P/++/v+/+2rSQwABTaf7f7658/P6fv+6JMvAxNt2f382pFVV5bf/vvPYQ4wofX/7JkxBgg4ofL/7ZcrVMr7/NBhCwAAEGbX/fvDSHbr/vOuPQQAAAU9uPv+3GiP+P/tkB8BAAABJJ72/+mDnPr/53wQAAAAABiI7f/ukqn7/+JvCwAAAAAVfOT/86K1+//daAoAAAAAE3Te/veutfv/3WgKAAAAABNz3f73rqz7/+BvDAAAAAAVeeL/86Of+v/mexEAAAAAGors/+6Tj/j/7ZEfAQAAASKd9f/pgXXr//SxPgQAAAQ9uPv/3mVSyvz902QNAAETbdr/+8JGLaD0/+6bNQwPP6n1/+yWJhFs2P38249RWJbh/vzOXw4ENJzt//vjxMfm/P7mkioDAA1PtPD+/vv7/v7sqEcMAAABE1Gk4vj7+/jgnkoRAQAAAAEMNm6Wrq2TZS4LAQAA",
            /* 1 */ "jpK/wsvKycrLy8rKxcOWk7e89Pf8/Pz8/Pz8/Pj2wby3vPT2+/v+/v/////8+sO9hoq1uMzQ6vD9/v///PrDvicpOj5ibbTI9fv///z6w70BAQUHL0CbtvD4///8+sS+AAABAig5lrPu+P///PrEvgAAAAIoOJaz7vf///z6xL4AAAACJziWtO74///8+sS+AAAAAic4l7Tu+P///PrEvgAAAAInOJe07vj///z6xL4AAAACJziXtO74///8+sS+AAAAAic4l7Tu+P///PrEvgAAAAInOJe07vj///z6xL4AAAACJziXtO73///8+sS+AAAAAic4l7Tu9////PrEvgAAAAInOJe07vf///z6xL4AAAACJziWtO32///8+sS+AAAAAic4lrTu9////PrEvgAAAAInOJa07vj///z6xL4AAAACKDiXtO73///8+sO9AAABAyg5l7Xw+v//+/rDvgAAAQMlNZSy7/j///z6wr0AAAABIi5/lcfQ29vV1KOe",
            /* 2 */ "AAIRRIrC1dvbx6pjKAUAAAEearbm/P////7z0pNGCgARZ8z5///9+vr8//zpqj8DRrf4///y2cLH3vv//emVG4Tq/v/5u2lETona/v/51Vew+P/+4mYUAQMslvP//e+XuvDy7r0oAgEBCGLa/v/1vYSkn5t1DgAAAAZUy/7/+MYoMS4rHwMAAAAGYtj+//a2AwQEAwIAAQAAFoLz//7vkAAAAAABAAAABEq7/P/84lQAAAAAAwAAASKS8P7/9q4cAAAAAAIAABlz3P7/+s5aAQAAAAAAAApRzP3//d+DEgAAAAAAAAdEsPb//eyOKQEAAAAAAQQxoe7+/u2lPgMAAQAAAAImi+b9/u+xRwkAAAAAAAEZe9r8//KtVA8AAQAAAAMVadD6//zGVhoJBgYGBgAYUsP3///5uGtbXFlWVUoHTKzx/v///erV1NbX0dG4OJ7s/v/////+/f39/vz63Izi/fv9/vz9///+//7+/NyZv8DExcbEwsPEwcHEw8Kd",
            /* 3 */ "AAkZQGuWrba3qZdsPRECAAEgSaLH8f76+PTp0JpQGQMPUaz08Pnx3ub59vbxpzwKNpbp+/nbsJadx/H7/dmDJlbD//vvnk0yNGm9+/34vDRgut3PuloMBQUsifn3/to7P2x2cGQiAAcBGGv4+f/mRA8UFhseAwAMCSt++v702DsGAQgABQILHjBtzPj94rMkAwUFAgMEJmqjyuj27s1iFwMCAgcGD0+r4vH59uqiKQkDAgECAQpNrOPy+/XyrT0TBAQEBQULMm+bwun49uKaOwICAgICAw4fNWaj8/D74G8EBAcICQgGAwUmYNPz+O+fFxwcGBAEBQUADzqo/v7twniAinhHDwAIAQw0nvv99su+3tXRiC4EAgYgTcH08PC8xPrv9r1oLRgfSYHp+PbqoYvf8/bpvYxxcJfN9Pr6ym5Hqe7z/PPa0NDc9vrz4I4vE1ik2PD69fr7+PXrx5pDCQISQX+x09rf3tLMpWs4CgAGBwokP2N+iH5rXTUjEAMD",
            /* 4 */ "AQEBAQEBAQEcc8HPxXcbAgEBAQECAQEISr36/vSYIwMBAAEBAAAFJYjl/f3ylCQDAQAAAgEBDVO/9v7/9JUkAwEBAAMBAiuR6v7+/vOUJAMBAgECAAxhy/n+/fzzlSUDAQIBAQIuoe718Pv88pYlAwEBAQAPadP32cfz/vKXJQMAAQIDManw76mU5v/ylSUDAAEBFG7d99BucuT98pUkAwEBCD+z9vGiOmXm/fOXJQMCAh184PvSahZg5fzzliQCAApNv/bynDAKYOT88pUlBAIliuX812cNCl3k/vOVJQUPWcj59qo6CxJl4/3zmS0IMJrs/PCqYExSk+z89bdoNmPQ+v321769utT4/vvkwomW7/z+/Pj19fX5/P78+/O3oerw8fHx8fHy9/z9/PnvtWOOj42Nj42Mk7ry/fbOnmoXHx0bHBwaGyZw5f7zoUAZAgMCAwMCAQEJXOH/85UkAwEAAAECAQACDWDg+/GZJgMCAQECAgABAgU+mauiYxgD",
            /* 5 */ "AAAADYTT3Nff2trc3NnKMQAAAiuy/f////////7/7ToAAARNyf//+/Lx8vDw8eI3AAAFbtv//9unmpuWlpeLIQAACY7u//ulPCQiJCUiIAUAARWq+//vgxQBAAEBAAEAAAIvwP//5oc1IRQJAAAAAAADT9L///DDoJN4TBsFAAAACXTk///99vHu4716NQkAAA6c8/v39Pj9//743ZQ2BQAcr9+9oJKeveX9//3khBkAHIJ/PxwOFECR4fz+/NNKAAQXEAQAAAAHKort///5kgAAAAAAAAAAAARD0f7//8AAAAAAAAAAAAAAL7T6///cAAIAAAAAAAEBACqu+P//5QclEAAAAAEAAAI+yPz//9UlgFoZBQABAAIYbuX///62V87DcDseExYrY7z5///1f4zu+NqrgGpyk8nz///7zEKX7//+8+Tb3+r5///+2HsXT6/i/P/+/v7////1z38pAww7hsHi7e3y7+fUqGYeBAAABBo3YX+TmIxxUCkNAgAA",
            /* 6 */ "AAAAAAAACEOomFIbBQAAAAAAAAABBSOT9OqvUA8AAQACAAABARdr2f77z14NAQAAAQABAgtFvfj+65ozBAIBAAEBAQUtj+3+9rlMDQABAAABAQIZbdX8/NZxGAEBAQAAAAEMSLb2/vGQKgMBAAAAAAAFL5Hp/fzWYSIZDwQBAQECGHLV/v7+3J+WhFQmCAIBBki19f/+/Pbu8OTGhDkMAhmF5fz9/vj4+/v8996WMAhAvfr9/e/MucLg+f383ncbceD+/OalWzM/e8v3/Pq8PKP2/va2ThEEByaD4f3/6FzD/P7pgxwDAgMIR8D9/fZ2z/3+32MLAwEDASuv+/z7j8/9/eJoDAMBAgMtrfv++ZLB/P/ofx0EAgMLScP7/fR7pPT+97pTFAcLLork/f7jV2zT+vvrrFw2Q4TU+v32tC4nlOb6/PDLucLi+v720WcRB0ai3vf8+vz7/fvxxnwjBAEOPIfH6PX08PPeqWQkBQMBAgghT32arKSMZTQUBQEC",
            /* 7 */ "iLe9wsHAwsHAv8C+v8C9l7z2//79/f39/f3+//7+9qe7+P79/f7+/v7//////uBpj8jPzc3O0M/W6/v///epKSY8Pz89PkBAYrfy//3bYAsDCAcGBgYGD1bG+v/0oikBAAAAAAEAAh+J5f/81V0NAAAAAAACAQtIxfr/7ZkpAgAAAAAAAQQih+r/+8tXDQAAAAAAAAAMT8r8/uqTJgIAAAAAAAAEJpHy//vIUwwAAAAAAAAADVjM/f7ojCYCAAAAAAAABC6c9P/5wUsJAAAAAAAAABJl0vz+5oMdAAAAAAAAAAUzoPH/+b5GBgEAAAAAAAEXa9X8/uV+HAAAAAAAAAAIPKvw//e+QQYAAAAAAAABHHLb/P3jfhYAAAAAAAAACEGu8v/1tz4EAAAAAAAAAB542/384HkXAAAAAAAAAABFtvT/8bA7BQAAAAAAAAAAZNj+/NhyEgAAAAAAAAAAAEqm4+qpOgQAAAAAAAAAAAAMOnyXXhQAAAAAAAAAAAAA",
            /* 8 */ "AAEILWWZucbFuphkKgsBAAARS5jS8fr8/fzx0ZNHDQAEPaTr/f3y4ePw/P3snzcGH4Ln//7mq3d9rOf//+KEHE3D/v/zqEUWGUWs+P/7vzZp5P/+3WsQAQAJcuj//9ZOcev//9RRBgAAAGHi///gXGfd///eZxEAAQhv7P//11VBsvv/9KlDFhZCrPn/+7Y0FXPd/f7ptIKFtOr//NZwFQIsh93+//np7ff+/9mEKwIADlS7+f7///////i7VAwACkKZ2/7++PDz+P7725VBDDuk8P7+57GBhrDq//3unzR96///76BCFhM+pfX//99zqv3//89UCQAABVvU///1rcb///26MAAAAAA/tv3//c3O///+vjMAAAAAQLn8///Wxf///9ldDwIBEWrc///9xqH2///0rFsoLVm0+f//8ZZgyvz//u7JoKTD7///+cRWHHfY+v//+vP0+f7/+NJyGwIgbrXo+fv8/Pr55bJvIQIAAhBAe6CzxsGxoHxDEwIA",
            /* 9 */ "AAACFER7m66xooVHFgMBAAAGKnC77Pv//vfqvXgtCQEDKonZ/P/99/f9//jYjigDFnDY/v/64MG73Pr//OByE0m7+f/4x3dKP3HB9v7+xj2F7f//4HIYBAEYZdL+/vR6rP3/9q40AwEAAyqj9/7/pb////GQHAEAAAMYher//7e+///xjhoAAAADGILo//2zsf//9akuAgEAAiWe9//9oZr5//7XXw0EAA1Sxv7//X9j2P//+LdWLilZru///+hOIqD0///50qSjzvX///+yJAZQufT+//76/P////3kXwoBE0yn6/7////////5pSkCAAEIM3ihqLXk/f/+1VoKAAAAAAALFyt23Pv+5o4lAgAAAAABAQM0ovb+8rBABwAAAAAAAQEbe9n/+9FpFQAAAAAAAAAMWcf2/uWPJwQAAAAAAAAFOany//auQAUAAAAAAAAAF3ri/v3UZhQAAAAAAAAAABRs2P32iCECAAAAAAAAAAAELIDEtkICAAAAAAAA",
        )

        private val ASPECT_MEANS = floatArrayOf(
            0.6823f, 0.3295f, 0.6250f, 0.5926f, 0.7179f, 0.6346f, 0.6731f, 0.6800f, 0.6063f, 0.6795f,
        )

        private val TEMPLATES: Array<FloatArray> = Array(10) { d ->
            val bytes = Base64.getDecoder().decode(TEMPLATE_B64[d])
            FloatArray(bytes.size) { i -> (bytes[i].toInt() and 0xFF) / 255f }
        }
    }
}
