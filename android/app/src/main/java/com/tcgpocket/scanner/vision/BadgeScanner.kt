package com.tcgpocket.scanner.vision

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

enum class ScanLayout(val wireName: String) {
    NONE("none"),
    BINDER("binder"),
    PACK("pack"),
    WONDER_RESULT("wonder_result"),
    WONDER_FEED("wonder_feed"),
}

data class DetectedBadge(
    val x1: Int,
    val y1: Int,
    val x2: Int,
    val y2: Int,
    val area: Int,
)

data class CardCandidate(
    val x1: Int,
    val y1: Int,
    val x2: Int,
    val y2: Int,
    val badge: DetectedBadge,
    val layout: ScanLayout,
    val occludedSortBtn: Boolean,
    val topMatches: List<CardMatch>,
    val croppedArgb: IntArray,
    val cropW: Int,
    val cropH: Int,
)

data class FrameScanResult(
    val layout: ScanLayout,
    val cardWidth: Int,
    val badgeCount: Int,
    val candidates: List<CardCandidate>,
    val elapsedMs: Long,
)

data class PreparedOcrImage(
    val argb: IntArray,
    val width: Int,
    val height: Int,
)

/**
 * Pure-Kotlin port of `android-scanner-poc/scanner.py` (`mode="auto"`).
 *
 * Works across all 4 TCG Pocket screens automatically without YOLO:
 * - Binder 3-col (~318px wide at 1080w)
 * - Pack Opening Results (~292px wide)
 * - Wonder Pick Results (~278px wide)
 * - Wonder Pick Feed (~262px wide)
 */
object BadgeScanner {
    private const val SLATE_R = 74
    private const val SLATE_G = 91
    private const val SLATE_B = 113
    private const val SLATE_TOL = 16
    private const val CARD_ASPECT = 512.0 / 367.0 // 1.3951

    private const val REF_W = 1080.0
    private const val REF_H = 2400.0
    private const val BADGE_H_REF = 46.0
    private const val SAFE_TOP_REF = 290.0
    private const val SAFE_BOT_REF = 2255.0

    // Floating circular sort button in bottom-right of My Cards (1080x2400)
    private const val SORT_BX1 = 850.0
    private const val SORT_BY1 = 2050.0
    private const val SORT_BX2 = 1055.0
    private const val SORT_BY2 = 2245.0

    fun scanFrame(
        argb: IntArray,
        width: Int,
        height: Int,
        catalog: CardCatalog,
        expansionFilter: String? = null,
    ): FrameScanResult {
        val t0 = System.nanoTime()
        val sy = height / REF_H
        val sx = width / REF_W
        val safeTop = (SAFE_TOP_REF * sy).roundToInt().coerceIn(0, height)
        val safeBot = (SAFE_BOT_REF * sy).roundToInt().coerceIn(safeTop, height)

        val badges = detectBadges(argb, width, height, safeTop, safeBot)
        if (badges.isEmpty()) {
            return FrameScanResult(ScanLayout.NONE, 0, 0, emptyList(), (System.nanoTime() - t0) / 1_000_000L)
        }

        val (cardW, layout) = estimateFrameCardWidth(argb, width, height, badges)
        val cardH = (cardW * CARD_ASPECT).roundToInt()

        val minTopAllowed = safeTop - (25.0 * sy).roundToInt()
        val minW = (220.0 * sx).roundToInt()
        val minH = (300.0 * sy).roundToInt()

        val candidates = ArrayList<CardCandidate>(badges.size)
        for (b in badges) {
            if (b.y2 - cardH < minTopAllowed) continue // skip partially cut top row
            val x1 = max(0, b.x1 - (1.0 * sx).roundToInt())
            val y2 = min(height, b.y2)
            val x2 = min(width, x1 + cardW)
            val y1 = max(0, y2 - cardH)
            val cw = x2 - x1
            val ch = y2 - y1
            if (cw < minW || ch < minH) continue

            val crop = extractCrop(argb, width, x1, y1, cw, ch)
            val masked = maskBadgeRegion(
                crop,
                cw,
                ch,
                b.x1 - x1,
                b.y1 - y1,
                b.x2 - x1,
                b.y2 - y1,
            )
            val qHash = CardHasher.computeHash(masked, cw, ch)
            val topMatches = catalog.match(qHash, expansion = expansionFilter, topK = 2)
            if (topMatches.isEmpty()) continue

            val occluded = (layout == ScanLayout.BINDER) && isOccludedBySortButton(x1, y1, x2, y2, width, height)
            candidates.add(
                CardCandidate(
                    x1 = x1,
                    y1 = y1,
                    x2 = x2,
                    y2 = y2,
                    badge = b,
                    layout = layout,
                    occludedSortBtn = occluded,
                    topMatches = topMatches,
                    croppedArgb = crop,
                    cropW = cw,
                    cropH = ch,
                ),
            )
        }

        val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
        return FrameScanResult(layout, cardW, badges.size, candidates, elapsedMs)
    }

    /** Fast downscaled luma frame-to-frame motion score (MAD in [0, 255]). */
    fun computeMotionThumbnail(argb: IntArray, width: Int, height: Int, cols: Int = 90, rows: Int = 156): ByteArray {
        val yLo = (320.0 * height / REF_H).roundToInt().coerceIn(0, height - 1)
        val yHi = (2200.0 * height / REF_H).roundToInt().coerceIn(yLo + 1, height)
        val spanY = yHi - yLo
        val out = ByteArray(cols * rows)
        for (ry in 0 until rows) {
            val sy = yLo + (ry * spanY) / rows
            val rowOff = sy * width
            for (rx in 0 until cols) {
                val sx = (rx * width) / cols
                val px = argb[rowOff + sx]
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                out[ry * cols + rx] = ((r * 77 + g * 150 + b * 29) ushr 8).toByte()
            }
        }
        return out
    }

    fun motionMad(prev: ByteArray?, cur: ByteArray): Float {
        if (prev == null || prev.size != cur.size) return 0f
        var sum = 0L
        for (i in cur.indices) {
            sum += abs((cur[i].toInt() and 0xFF) - (prev[i].toInt() and 0xFF))
        }
        return sum.toFloat() / cur.size.toFloat()
    }

    fun detectBadges(
        argb: IntArray,
        width: Int,
        height: Int,
        safeTop: Int,
        safeBot: Int,
    ): List<DetectedBadge> {
        val roiH = safeBot - safeTop
        if (roiH <= 0) return emptyList()
        val scale = width / REF_W

        val rawMask = BooleanArray(width * roiH)
        for (y in 0 until roiH) {
            val srcOff = (y + safeTop) * width
            val dstOff = y * width
            for (x in 0 until width) {
                val px = argb[srcOff + x]
                val dr = abs(((px ushr 16) and 0xFF) - SLATE_R)
                val dg = abs(((px ushr 8) and 0xFF) - SLATE_G)
                val db = abs((px and 0xFF) - SLATE_B)
                if (dr <= SLATE_TOL && dg <= SLATE_TOL && db <= SLATE_TOL) {
                    rawMask[dstOff + x] = true
                }
            }
        }

        // Separable morphological close (dilate then erode) across white digit glyphs inside badges.
        val rx = max(4, ((17.0 * scale).roundToInt() / 2))
        val ry = max(1, ((7.0 * scale).roundToInt() / 2))
        val closed = morphCloseRect(rawMask, width, roiH, rx, ry)

        // Connected components via BFS using primitive IntArray queue (zero boxing).
        val visited = BooleanArray(width * roiH)
        val queue = IntArray(width * roiH / 4 + 1024)
        val minW = (95.0 * scale).roundToInt()
        val maxW = (175.0 * scale).roundToInt()
        val minH = (34.0 * scale).roundToInt()
        val maxH = (65.0 * scale).roundToInt()
        val minArea = (3200.0 * scale * scale).roundToInt()
        val badgeH = (BADGE_H_REF * scale).roundToInt()

        val badges = ArrayList<DetectedBadge>()
        val totalPx = width * roiH
        for (start in 0 until totalPx) {
            if (!closed[start] || visited[start]) continue
            var head = 0
            var tail = 0
            queue[tail++] = start
            visited[start] = true

            var minX = start % width
            var maxX = minX
            var minY = start / width
            var maxY = minY
            var area = 0

            while (head < tail) {
                val cur = queue[head++]
                val cx = cur % width
                val cy = cur / width
                area++
                if (cx < minX) minX = cx
                if (cx > maxX) maxX = cx
                if (cy < minY) minY = cy
                if (cy > maxY) maxY = cy

                if (cx > 0) {
                    val ni = cur - 1
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
                if (cx + 1 < width) {
                    val ni = cur + 1
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
                if (cy > 0) {
                    val ni = cur - width
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
                if (cy + 1 < roiH) {
                    val ni = cur + width
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
            }

            val bw = maxX - minX + 1
            val bh = maxY - minY + 1
            if (bw in minW..maxW && bh in minH..maxH && area >= minArea) {
                var slateCount = 0
                val boxArea = bw * bh
                for (yy in minY..maxY) {
                    val off = yy * width
                    for (xx in minX..maxX) {
                        if (rawMask[off + xx]) slateCount++
                    }
                }
                if (slateCount.toFloat() / boxArea.toFloat() >= 0.55f) {
                    val y2 = maxY + 1 + safeTop
                    val y1 = max(safeTop, y2 - badgeH)
                    badges.add(DetectedBadge(minX, y1, maxX + 1, y2, area))
                }
            }
        }

        val rowBucket = max(1, (80.0 * scale).roundToInt())
        badges.sortWith(compareBy({ it.y2 / rowBucket }, { it.x1 }))
        return badges
    }

    private fun estimateFrameCardWidth(
        argb: IntArray,
        width: Int,
        height: Int,
        badges: List<DetectedBadge>,
    ): Pair<Int, ScanLayout> {
        val scale = width / REF_W
        val measured = ArrayList<Int>(badges.size)
        for (b in badges) {
            val w = snapCardWidth(argb, width, height, max(0, b.x1 - (1.0 * scale).roundToInt()), b.y2)
            if (w != null) measured.add(w)
        }
        if (measured.isEmpty()) {
            return (318.0 * scale).roundToInt() to ScanLayout.BINDER
        }
        measured.sort()
        val medW = measured[measured.size / 2]
        val normW = medW / scale
        return when {
            normW >= 305.0 -> (318.0 * scale).roundToInt() to ScanLayout.BINDER
            normW >= 283.0 -> (292.0 * scale).roundToInt() to ScanLayout.PACK
            normW >= 269.0 -> (278.0 * scale).roundToInt() to ScanLayout.WONDER_RESULT
            else -> (262.0 * scale).roundToInt() to ScanLayout.WONDER_FEED
        }
    }

    private fun snapCardWidth(argb: IntArray, width: Int, height: Int, x1: Int, y2: Int): Int? {
        val scale = width / REF_W
        val xsStart = min(width - 2, x1 + (245.0 * scale).roundToInt())
        val xsEnd = min(width - 1, x1 + (340.0 * scale).roundToInt())
        val yLo = max(0, y2 - (220.0 * scale).roundToInt())
        val yHi = max(yLo + 1, y2 - (60.0 * scale).roundToInt())
        val step = max(1, (4.0 * scale).roundToInt())
        if (xsStart >= xsEnd) return null

        val rowCount = (yHi - yLo + step - 1) / step
        if (rowCount <= 0) return null

        val runNeeded = max(4, (6.0 * scale).roundToInt())
        var run = 0
        for (x in xsStart until xsEnd) {
            var sumR = 0.0
            var sumG = 0.0
            var sumB = 0.0
            var sumR2 = 0.0
            var sumG2 = 0.0
            var sumB2 = 0.0
            var cnt = 0
            var y = yLo
            while (y < yHi) {
                val px = argb[y * width + x]
                val r = ((px ushr 16) and 0xFF).toDouble()
                val g = ((px ushr 8) and 0xFF).toDouble()
                val b = (px and 0xFF).toDouble()
                sumR += r
                sumG += g
                sumB += b
                sumR2 += r * r
                sumG2 += g * g
                sumB2 += b * b
                cnt++
                y += step
            }
            val inv = 1.0 / cnt
            val mr = sumR * inv
            val mg = sumG * inv
            val mb = sumB * inv
            val lum = (mr + mg + mb) / 3.0
            val bMinusR = mb - mr
            val stdR = kotlin.math.sqrt(max(0.0, sumR2 * inv - mr * mr))
            val stdG = kotlin.math.sqrt(max(0.0, sumG2 * inv - mg * mg))
            val stdB = kotlin.math.sqrt(max(0.0, sumB2 * inv - mb * mb))
            val stdMean = (stdR + stdG + stdB) / 3.0

            val bgLike = lum >= 188.0 && bMinusR >= 6.0 && stdMean <= 14.0
            if (bgLike) {
                run++
                if (run >= runNeeded) {
                    return (x - run + 1) - x1
                }
            } else {
                run = 0
            }
        }
        return null
    }

    private fun extractCrop(argb: IntArray, srcW: Int, x1: Int, y1: Int, cw: Int, ch: Int): IntArray {
        val out = IntArray(cw * ch)
        for (y in 0 until ch) {
            System.arraycopy(argb, (y1 + y) * srcW + x1, out, y * cw, cw)
        }
        return out
    }

    /** Replace the bottom-left slate badge with median nearby card pixels before hashing (+0.05 sim). */
    private fun maskBadgeRegion(
        crop: IntArray,
        cw: Int,
        ch: Int,
        bx1: Int,
        by1: Int,
        bx2: Int,
        by2: Int,
    ): IntArray {
        val out = crop.copyOf()
        val x1 = bx1.coerceIn(0, cw)
        val y1 = by1.coerceIn(0, ch)
        val x2 = bx2.coerceIn(x1, cw)
        val y2 = by2.coerceIn(y1, ch)

        val sx1 = min(cw - 1, x2 + 4)
        val sx2 = min(cw, x2 + 64)
        val sampleCount = (y2 - y1) * (sx2 - sx1)
        if (sampleCount <= 0) return out

        val rs = IntArray(sampleCount)
        val gs = IntArray(sampleCount)
        val bs = IntArray(sampleCount)
        var n = 0
        for (y in y1 until y2) {
            val off = y * cw
            for (x in sx1 until sx2) {
                val px = out[off + x]
                rs[n] = (px ushr 16) and 0xFF
                gs[n] = (px ushr 8) and 0xFF
                bs[n] = px and 0xFF
                n++
            }
        }
        rs.sort()
        gs.sort()
        bs.sort()
        val fill = (0xFF shl 24) or (rs[n / 2] shl 16) or (gs[n / 2] shl 8) or bs[n / 2]
        for (y in y1 until y2) {
            val off = y * cw
            for (x in x1 until x2) {
                out[off + x] = fill
            }
        }
        return out
    }

    private fun isOccludedBySortButton(x1: Int, y1: Int, x2: Int, y2: Int, imgW: Int, imgH: Int): Boolean {
        val sx = imgW / REF_W
        val sy = imgH / REF_H
        val ix1 = max(x1.toDouble(), SORT_BX1 * sx)
        val iy1 = max(y1.toDouble(), SORT_BY1 * sy)
        val ix2 = min(x2.toDouble(), SORT_BX2 * sx)
        val iy2 = min(y2.toDouble(), SORT_BY2 * sy)
        if (ix2 <= ix1 || iy2 <= iy1) return false
        return (ix2 - ix1) * (iy2 - iy1) > 500.0 * sx * sy
    }

    /**
     * Prepare a crisp black-on-white padded ARGB image of the badge digits for ML Kit OCR.
     * Filters out non-white elements like the small yellow indicator dot on Wonder Pick badges.
     */
    fun prepareBadgeOcrImage(argb: IntArray, width: Int, height: Int, badge: DetectedBadge): PreparedOcrImage {
        val padX = 4
        val padY = 3
        val x1 = (badge.x1 + padX).coerceIn(0, width - 1)
        val y1 = (badge.y1 + padY).coerceIn(0, height - 1)
        val x2 = (badge.x2 - padX).coerceIn(x1 + 1, width)
        val y2 = (badge.y2 - padY).coerceIn(y1 + 1, height)
        val cw = x2 - x1
        val ch = y2 - y1

        // Keep only columns where top 6px are mostly flat slate (drops tapered right border / foil glare).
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

        // Threshold white digit pixels (lum > 165 AND low saturation so yellow dots are rejected).
        val glyphMask = BooleanArray(vw * ch)
        for (y in 0 until ch) {
            val srcOff = (y1 + y) * width + x1 + vx0
            val dstOff = y * vw
            for (x in 0 until vw) {
                val px = argb[srcOff + x]
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                val lum = (r * 77 + g * 150 + b * 29) ushr 8
                val sat = max(r, max(g, b)) - min(r, min(g, b))
                if (lum > 165 && sat < 55) {
                    glyphMask[dstOff + x] = true
                }
            }
        }

        // Remove tiny noise specks and locate tight bounding box of digit glyphs.
        val bh = max(1, badge.y2 - badge.y1)
        val minGlyphH = max(10, (bh * 0.26).roundToInt())
        val minGlyphArea = max(25, (bh * 0.75).roundToInt())
        val keep = BooleanArray(vw * ch)
        val visited = BooleanArray(vw * ch)
        val q = IntArray(vw * ch)
        val comp = IntArray(vw * ch)

        var gMinX = vw
        var gMaxX = -1
        var gMinY = ch
        var gMaxY = -1

        for (i in glyphMask.indices) {
            if (!glyphMask[i] || visited[i]) continue
            var head = 0
            var tail = 0
            var cLen = 0
            q[tail++] = i
            visited[i] = true
            var minX = i % vw
            var maxX = minX
            var minY = i / vw
            var maxY = minY
            while (head < tail) {
                val cur = q[head++]
                comp[cLen++] = cur
                val cx = cur % vw
                val cy = cur / vw
                if (cx < minX) minX = cx
                if (cx > maxX) maxX = cx
                if (cy < minY) minY = cy
                if (cy > maxY) maxY = cy
                if (cx > 0 && glyphMask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q[tail++] = cur - 1 }
                if (cx + 1 < vw && glyphMask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q[tail++] = cur + 1 }
                if (cy > 0 && glyphMask[cur - vw] && !visited[cur - vw]) { visited[cur - vw] = true; q[tail++] = cur - vw }
                if (cy + 1 < ch && glyphMask[cur + vw] && !visited[cur + vw]) { visited[cur + vw] = true; q[tail++] = cur + vw }
            }
            val cwComp = maxX - minX + 1
            val chComp = maxY - minY + 1
            if (chComp >= minGlyphH && cLen >= minGlyphArea && cwComp <= (vw * 0.8).toInt()) {
                for (ci in 0 until cLen) keep[comp[ci]] = true
                if (minX < gMinX) gMinX = minX
                if (maxX > gMaxX) gMaxX = maxX
                if (minY < gMinY) gMinY = minY
                if (maxY > gMaxY) gMaxY = maxY
            }
        }

        if (gMaxX < gMinX) {
            return PreparedOcrImage(IntArray(64 * 64) { 0xFFFFFFFF.toInt() }, 64, 64)
        }

        val tightW = gMaxX - gMinX + 1
        val tightH = gMaxY - gMinY + 1
        // 2× nearest-ish crisp scale + generous white margin for ML Kit single-digit reliability.
        val scaleOut = 2
        val padOutX = 28
        val padOutY = 24
        val outW = tightW * scaleOut + padOutX * 2
        val outH = tightH * scaleOut + padOutY * 2
        val outArgb = IntArray(outW * outH) { 0xFFFFFFFF.toInt() }

        for (y in 0 until tightH) {
            val srcRow = (gMinY + y) * vw + gMinX
            for (x in 0 until tightW) {
                if (keep[srcRow + x]) {
                    val ox0 = padOutX + x * scaleOut
                    val oy0 = padOutY + y * scaleOut
                    for (sy in 0 until scaleOut) {
                        val dstOff = (oy0 + sy) * outW + ox0
                        for (sx in 0 until scaleOut) {
                            outArgb[dstOff + sx] = 0xFF000000.toInt()
                        }
                    }
                }
            }
        }
        return PreparedOcrImage(outArgb, outW, outH)
    }

    /** Separable 1D dilate + erode for fast morphological closing on a boolean mask. */
    private fun morphCloseRect(src: BooleanArray, w: Int, h: Int, rx: Int, ry: Int): BooleanArray {
        val d1 = BooleanArray(w * h)
        for (y in 0 until h) {
            val off = y * w
            for (x in 0 until w) {
                if (!src[off + x]) continue
                val x0 = max(0, x - rx)
                val x1 = min(w - 1, x + rx)
                for (xx in x0..x1) d1[off + xx] = true
            }
        }
        val d2 = BooleanArray(w * h)
        for (y in 0 until h) {
            val y0 = max(0, y - ry)
            val y1 = min(h - 1, y + ry)
            val off = y * w
            for (x in 0 until w) {
                var any = false
                for (yy in y0..y1) {
                    if (d1[yy * w + x]) {
                        any = true
                        break
                    }
                }
                d2[off + x] = any
            }
        }
        // Erode horizontally then vertically
        val e1 = BooleanArray(w * h)
        for (y in 0 until h) {
            val off = y * w
            for (x in 0 until w) {
                var all = true
                val x0 = max(0, x - rx)
                val x1 = min(w - 1, x + rx)
                for (xx in x0..x1) {
                    if (!d2[off + xx]) {
                        all = false
                        break
                    }
                }
                e1[off + x] = all
            }
        }
        val e2 = BooleanArray(w * h)
        for (y in 0 until h) {
            val y0 = max(0, y - ry)
            val y1 = min(h - 1, y + ry)
            val off = y * w
            for (x in 0 until w) {
                var all = true
                for (yy in y0..y1) {
                    if (!e1[yy * w + x]) {
                        all = false
                        break
                    }
                }
                e2[off + x] = all
            }
        }
        return e2
    }
}
