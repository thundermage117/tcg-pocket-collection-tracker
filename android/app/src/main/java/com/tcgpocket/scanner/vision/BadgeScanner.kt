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
    val occludedUi: Boolean = false,
    val topMatches: List<CardMatch>,
    val digitResult: DigitResult,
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
    val hasUnloadedPlaceholders: Boolean = false,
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

    private const val SILVER_BORDER_ARGB = 0xFFDEDEDE.toInt()
    private val defaultDigitRecognizer = DigitRecognizer()

    fun scanFrame(
        argb: IntArray,
        width: Int,
        height: Int,
        catalog: CardCatalog,
        expansionFilter: String? = null,
        excludeRect: IntArray? = null,
        digitRecognizer: DigitRecognizer = defaultDigitRecognizer,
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
        val maxBotAllowed = safeBot - (6.0 * sy).roundToInt()
        val minW = (220.0 * sx).roundToInt()
        val minH = (300.0 * sy).roundToInt()
        val binderHeaderBot = if (layout == ScanLayout.BINDER) detectBinderHeaderBottom(argb, width, height) else null

        val candidates = ArrayList<CardCandidate>(badges.size)
        var anyPlaceholder = false
        for (b in badges) {
            if (b.y2 - cardH < minTopAllowed) continue // skip partially cut top row
            if (b.y2 >= maxBotAllowed) continue // skip badges clipped at bottom edge (e.g. Slowbro in frame_0017)
            val x1 = max(0, b.x1 - (1.0 * sx).roundToInt())
            val y2 = min(height, b.y2)
            val x2 = min(width, x1 + cardW)
            val y1 = max(0, y2 - cardH)
            if (binderHeaderBot != null && y1 < binderHeaderBot - (45.0 * sy).roundToInt()) continue // skip headless cards hidden under sticky header
            val cw = x2 - x1
            val ch = y2 - y1
            if (cw < minW || ch < minH) continue

            // Skip cards overlapped by our own floating pill / toast so it never creates false matches.
            if (excludeRect != null && excludeRect.size == 4 && overlapsRect(x1, y1, x2, y2, excludeRect, sx, sy)) {
                continue
            }

            val crop = extractCrop(argb, width, x1, y1, cw, ch)
            if (isBlankPlaceholder(crop, cw, ch)) {
                anyPlaceholder = true
                continue
            }

            val digitRes = digitRecognizer.recognize(argb, width, height, b)
            val preMasked = if (digitRes.count != null && digitRes.count >= 10) {
                neutralizeGoldBorder(crop, cw, ch)
            } else {
                crop
            }
            val masked = maskBadgeRegion(
                preMasked,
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
            val occludedUi = (layout == ScanLayout.BINDER) && (
                (binderHeaderBot != null && y1 < binderHeaderBot - (12.0 * sy).roundToInt()) ||
                    isOccludedByScrollbarThumb(argb, width, height, x1, y1, x2, y2) ||
                    isClippedByTopHeader(argb, width, height, x1, y1, x2)
                )
            candidates.add(
                CardCandidate(
                    x1 = x1,
                    y1 = y1,
                    x2 = x2,
                    y2 = y2,
                    badge = b,
                    layout = layout,
                    occludedSortBtn = occluded,
                    occludedUi = occludedUi,
                    topMatches = topMatches,
                    digitResult = digitRes,
                    croppedArgb = crop,
                    cropW = cw,
                    cropH = ch,
                ),
            )
        }

        val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
        return FrameScanResult(layout, cardW, badges.size, candidates, elapsedMs, anyPlaceholder)
    }

    /**
     * Fast downscaled luma frame-to-frame motion score (MAD in [0, 255]).
     * Starts below the default top pill+toast bar and masks out `excludeRect` so
     * overlay redraws can never trigger false scroll events.
     */
    fun computeMotionThumbnail(
        argb: IntArray,
        width: Int,
        height: Int,
        excludeRect: IntArray? = null,
        cols: Int = 90,
        rows: Int = 156,
    ): ByteArray {
        val yLo = (420.0 * height / REF_H).roundToInt().coerceIn(0, height - 1)
        val yHi = (2200.0 * height / REF_H).roundToInt().coerceIn(yLo + 1, height)
        val spanY = yHi - yLo
        val out = ByteArray(cols * rows)
        val hasEx = excludeRect != null && excludeRect.size == 4
        val ex1 = if (hasEx) excludeRect!![0] else 0
        val ey1 = if (hasEx) excludeRect!![1] else 0
        val ex2 = if (hasEx) excludeRect!![2] else 0
        val ey2 = if (hasEx) excludeRect!![3] else 0
        for (ry in 0 until rows) {
            val sy = yLo + (ry * spanY) / rows
            val rowOff = sy * width
            val inEy = hasEx && sy in ey1..ey2
            for (rx in 0 until cols) {
                val sx = (rx * width) / cols
                if (inEy && sx in ex1..ex2) {
                    out[ry * cols + rx] = 0
                } else {
                    val px = argb[rowOff + sx]
                    val r = (px ushr 16) and 0xFF
                    val g = (px ushr 8) and 0xFF
                    val b = px and 0xFF
                    out[ry * cols + rx] = ((r * 77 + g * 150 + b * 29) ushr 8).toByte()
                }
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

        // 2x subsampled slate detection (4x fewer pixels, ~8x faster morphClose + BFS),
        // then full-res slate-column edge refinement for pixel-identical badge boxes.
        val sw = width / 2
        val sh = roiH / 2
        if (sw <= 0 || sh <= 0) return emptyList()

        val rawMask2x = BooleanArray(sw * sh)
        for (y in 0 until sh) {
            val srcOff = (y * 2 + safeTop) * width
            val dstOff = y * sw
            for (x in 0 until sw) {
                val px = argb[srcOff + x * 2]
                val dr = abs(((px ushr 16) and 0xFF) - SLATE_R)
                val dg = abs(((px ushr 8) and 0xFF) - SLATE_G)
                val db = abs((px and 0xFF) - SLATE_B)
                if (dr <= SLATE_TOL && dg <= SLATE_TOL && db <= SLATE_TOL) {
                    rawMask2x[dstOff + x] = true
                }
            }
        }

        // rx2 = 2 at half-res closes white digits (~10px full-res) without bridging the 13px gutter.
        val rx2 = max(2, (11.0 * scale / 4.0).roundToInt())
        val ry2 = max(1, (7.0 * scale / 4.0).roundToInt())
        val closed = morphCloseRect(rawMask2x, sw, sh, rx2, ry2)

        val visited = BooleanArray(sw * sh)
        val queue = IntArray(sw * sh / 4 + 512)
        val minW2 = (95.0 * scale / 2.0).roundToInt()
        val maxW2 = (195.0 * scale / 2.0).roundToInt()
        val minH2 = (34.0 * scale / 2.0).roundToInt()
        val maxH2 = (70.0 * scale / 2.0).roundToInt()
        val minArea2 = (3000.0 * scale * scale / 4.0).roundToInt()

        val minW = (95.0 * scale).roundToInt()
        val maxTrimW = (152.0 * scale).roundToInt()
        val badgeH = (BADGE_H_REF * scale).roundToInt()

        fun isRefinedSlate(x: Int, y: Int): Boolean {
            val px = argb[y * width + x]
            val r = (px ushr 16) and 0xFF
            val g = (px ushr 8) and 0xFF
            val b = px and 0xFF
            return abs(r - 78) <= 24 && abs(g - 94) <= 24 && abs(b - 116) <= 24 && (b - r) >= 18
        }

        fun isWhiteDigitPx(x: Int, y: Int): Boolean {
            val px = argb[y * width + x]
            val r = (px ushr 16) and 0xFF
            val g = (px ushr 8) and 0xFF
            val b = px and 0xFF
            val lum = (r * 77 + g * 150 + b * 29) ushr 8
            val sat = max(r, max(g, b)) - min(r, min(g, b))
            return lum > 165 && sat < 55
        }

        val badges = ArrayList<DetectedBadge>()
        val totalPx2 = sw * sh
        for (start in 0 until totalPx2) {
            if (!closed[start] || visited[start]) continue
            var head = 0
            var tail = 0
            queue[tail++] = start
            visited[start] = true

            var minX2 = start % sw
            var maxX2 = minX2
            var minY2 = start / sw
            var maxY2 = minY2
            var area2 = 0

            while (head < tail) {
                val cur = queue[head++]
                val cx = cur % sw
                val cy = cur / sw
                area2++
                if (cx < minX2) minX2 = cx
                if (cx > maxX2) maxX2 = cx
                if (cy < minY2) minY2 = cy
                if (cy > maxY2) maxY2 = cy

                if (cx > 0) {
                    val ni = cur - 1
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
                if (cx + 1 < sw) {
                    val ni = cur + 1
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
                if (cy > 0) {
                    val ni = cur - sw
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
                if (cy + 1 < sh) {
                    val ni = cur + sw
                    if (closed[ni] && !visited[ni]) {
                        visited[ni] = true
                        if (tail < queue.size) queue[tail++] = ni
                    }
                }
            }

            val bw2 = maxX2 - minX2 + 1
            val bh2 = maxY2 - minY2 + 1
            if (bw2 in minW2..maxW2 && bh2 in minH2..maxH2 && area2 >= minArea2) {
                // Refine bounds at full resolution (widened left/bottom pad recovers translucent edges over silver borders).
                val fMinX = max(0, minX2 * 2 - (14.0 * scale).roundToInt())
                val fMaxX = min(width - 1, maxX2 * 2 + (8.0 * scale).roundToInt())
                val fMinY = max(safeTop, safeTop + minY2 * 2 - (4.0 * scale).roundToInt())
                var fMaxY = min(safeBot - 1, safeTop + maxY2 * 2 + (16.0 * scale).roundToInt())

                // Tighten bottom edge to the exact last badge row: require slate >= 15% (so we
                // never stop on the grey background below the card) AND slate + white digits >= 45%
                // (so wide 2-digit counts like 10/12/14/19 never get bottom-clipped).
                val midX1 = fMinX + (fMaxX - fMinX) / 4
                val midX2 = fMaxX - (fMaxX - fMinX) / 4
                while (fMaxY > fMinY) {
                    var slateHit = 0
                    var digitHit = 0
                    val span = max(1, midX2 - midX1 + 1)
                    for (xx in midX1..midX2 step 2) {
                        if (isRefinedSlate(xx, fMaxY)) {
                            slateHit += 2
                        } else if (isWhiteDigitPx(xx, fMaxY)) {
                            digitHit += 2
                        }
                    }
                    val slateFrac = slateHit.toFloat() / span.toFloat()
                    val totalFrac = (slateHit + digitHit).toFloat() / span.toFloat()
                    if (slateFrac >= 0.15f && totalFrac >= 0.45f) break
                    fMaxY--
                }

                val trimY1 = max(fMinY, fMaxY - badgeH + 1)
                val tbh = fMaxY - trimY1 + 1
                var trimX1 = fMinX
                var trimX2 = fMaxX

                fun isSlateCol(x: Int): Boolean {
                    var hit = 0
                    for (yy in trimY1..fMaxY) {
                        if (isRefinedSlate(x, yy)) hit++
                    }
                    return hit.toFloat() / tbh.toFloat() >= 0.45f
                }

                while (trimX1 < trimX2 && !isSlateCol(trimX1)) trimX1++
                while (trimX2 > trimX1 && !isSlateCol(trimX2)) trimX2--
                if (trimX2 - trimX1 + 1 > maxTrimW) {
                    trimX2 = trimX1 + maxTrimW - 1
                }
                val tw = trimX2 - trimX1 + 1
                if (tw < minW) continue

                var slateCount = 0
                val boxArea = tw * tbh
                for (yy in trimY1..fMaxY) {
                    for (xx in trimX1..trimX2) {
                        if (isRefinedSlate(xx, yy)) slateCount++
                    }
                }
                if (slateCount.toFloat() / boxArea.toFloat() >= 0.55f) {
                    val y2 = fMaxY + 1
                    val y1 = max(safeTop, y2 - badgeH)
                    badges.add(DetectedBadge(trimX1, y1, trimX2 + 1, y2, area2 * 4))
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
            normW >= 283.0 -> (295.0 * scale).roundToInt() to ScanLayout.PACK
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

    /**
     * Replace the 10+ copy cosmetic gold outer border with neutral silver (`RGB(222, 222, 222)`)
     * before hashing so it matches the standard silver border in `hashes.json`.
     * Caller gates on `count >= 10` so Crown Rares / golden full-arts are never altered.
     */
    private fun neutralizeGoldBorder(crop: IntArray, cw: Int, ch: Int): IntArray {
        val bx = max(6, (cw * 0.044).roundToInt())
        val by = max(6, (ch * 0.032).roundToInt())
        var goldCount = 0
        var totalBorder = 0
        for (y in 0 until ch) {
            val isYBorder = y < by || y >= ch - by
            val off = y * cw
            for (x in 0 until cw) {
                if (!isYBorder && x >= bx && x < cw - bx) continue
                totalBorder++
                val px = crop[off + x]
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                if (r > 140 && g > 115 && (r - b) > 35 && (g - b) > 25) {
                    goldCount++
                }
            }
        }
        if (totalBorder == 0 || goldCount.toFloat() / totalBorder.toFloat() < 0.35f) {
            return crop
        }
        val out = crop.copyOf()
        for (y in 0 until ch) {
            val isYBorder = y < by || y >= ch - by
            val off = y * cw
            for (x in 0 until cw) {
                if (!isYBorder && x >= bx && x < cw - bx) continue
                out[off + x] = SILVER_BORDER_ARGB
            }
        }
        return out
    }

    /** Detects TCG Pocket's unloaded solid light-grey card placeholders before hashing. */
    private fun isBlankPlaceholder(crop: IntArray, cw: Int, ch: Int): Boolean {
        val x0 = (cw * 0.20).roundToInt().coerceIn(0, cw - 1)
        val x1 = (cw * 0.80).roundToInt().coerceIn(x0 + 1, cw)
        val y0 = (ch * 0.20).roundToInt().coerceIn(0, ch - 1)
        val y1 = (ch * 0.80).roundToInt().coerceIn(y0 + 1, ch)
        var sumR = 0.0
        var sumG = 0.0
        var sumB = 0.0
        var sumR2 = 0.0
        var sumG2 = 0.0
        var sumB2 = 0.0
        var cnt = 0
        var y = y0
        while (y < y1) {
            val off = y * cw
            var x = x0
            while (x < x1) {
                val px = crop[off + x]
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
                x += 8
            }
            y += 8
        }
        if (cnt == 0) return false
        val inv = 1.0 / cnt
        val mr = sumR * inv
        val mg = sumG * inv
        val mb = sumB * inv
        val stdR = kotlin.math.sqrt(max(0.0, sumR2 * inv - mr * mr))
        val stdG = kotlin.math.sqrt(max(0.0, sumG2 * inv - mg * mg))
        val stdB = kotlin.math.sqrt(max(0.0, sumB2 * inv - mb * mb))
        return (stdR + stdG + stdB) / 3.0 < 10.0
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
        val rows = (y2 - y1 + 1) / 2
        val cols = (sx2 - sx1 + 1) / 2
        val maxSamples = rows * cols
        if (maxSamples <= 0) return out

        val rs = IntArray(maxSamples)
        val gs = IntArray(maxSamples)
        val bs = IntArray(maxSamples)
        var n = 0
        var y = y1
        while (y < y2) {
            val off = y * cw
            var x = sx1
            while (x < sx2) {
                val px = out[off + x]
                rs[n] = (px ushr 16) and 0xFF
                gs[n] = (px ushr 8) and 0xFF
                bs[n] = px and 0xFF
                n++
                x += 2
            }
            y += 2
        }
        if (n == 0) return out
        rs.sort(0, n)
        gs.sort(0, n)
        bs.sort(0, n)
        val fill = (0xFF shl 24) or (rs[n / 2] shl 16) or (gs[n / 2] shl 8) or bs[n / 2]
        for (yy in y1 until y2) {
            val off = yy * cw
            for (xx in x1 until x2) {
                out[off + xx] = fill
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
     * Detects the right-edge white scrollbar pill (with `∧ ∨` chevrons / shadow) overlapping
     * right-column Binder cards by inspecting the narrow empty gutter just outside `x2`.
     */
    private fun isOccludedByScrollbarThumb(
        argb: IntArray,
        width: Int,
        height: Int,
        x1: Int,
        y1: Int,
        x2: Int,
        y2: Int,
    ): Boolean {
        if (x2 < (width * 0.90).roundToInt()) return false
        val sx = width / REF_W
        val sy = height / REF_H
        val gx1 = min(width - 1, x2 + (3.0 * sx).roundToInt())
        val gx2 = min(width - 1, x2 + (36.0 * sx).roundToInt())
        val xCheck = min(width - 1, x2 + (5.0 * sx).roundToInt())
        val gy1 = max(0, y1 + (16.0 * sy).roundToInt())
        val gy2 = min(height - 1, y2 - (16.0 * sy).roundToInt())
        if (gx2 <= gx1 || gy2 <= gy1) return false

        var shadowOrChevronPx = 0
        var pillBodyRows = 0
        var y = gy1
        while (y <= gy2) {
            val rowOff = y * width
            val px5 = argb[rowOff + xCheck]
            val r5 = (px5 ushr 16) and 0xFF
            val g5 = (px5 ushr 8) and 0xFF
            val b5 = px5 and 0xFF
            if (r5 >= 225 && g5 >= 234 && b5 >= 241) pillBodyRows++
            var x = gx1
            while (x <= gx2) {
                val px = argb[rowOff + x]
                val r = (px ushr 16) and 0xFF
                val b = px and 0xFF
                if (r < 192 && (b - r) >= 8) shadowOrChevronPx++
                x += 2
            }
            y += 2
        }
        return pillBodyRows >= 25 && shadowOrChevronPx >= 20
    }

    /** Detects the thin full-width rainbow divider above the Binder sticky search bar and returns the bar's bottom y. */
    private fun detectBinderHeaderBottom(argb: IntArray, width: Int, height: Int): Int? {
        val sx = width / REF_W
        val sy = height / REF_H
        val yLo = (150.0 * sy).roundToInt().coerceIn(0, height - 1)
        val yHi = (380.0 * sy).roundToInt().coerceIn(yLo, height - 1)
        val xLo = (width * 0.05).roundToInt().coerceIn(0, width - 1)
        val xHi = (width * 0.95).roundToInt().coerceIn(xLo + 1, width)
        val step = max(1, (8.0 * sx).roundToInt())

        var bestY = -1
        var bestFrac = 0f
        for (y in yLo..yHi) {
            val rowOff = y * width
            var satHit = 0
            var total = 0
            var x = xLo
            while (x < xHi) {
                val px = argb[rowOff + x]
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                val mx = max(r, max(g, b))
                val mn = min(r, min(g, b))
                total++
                if (mx - mn >= 35 && mx >= 160) satHit++
                x += step
            }
            if (total > 0) {
                val frac = satHit.toFloat() / total.toFloat()
                if (frac > bestFrac) {
                    bestFrac = frac
                    bestY = y
                }
            }
        }
        return if (bestFrac >= 0.70f && bestY >= 0) (bestY + 126.0 * sy).roundToInt() else null
    }

    /** Detects a Binder top-row card whose upper strip is faded/clipped behind the solid white header. */
    private fun isClippedByTopHeader(
        argb: IntArray,
        width: Int,
        height: Int,
        x1: Int,
        y1: Int,
        x2: Int,
    ): Boolean {
        val sx = width / REF_W
        val sy = height / REF_H
        if (y1 >= (390.0 * sy).roundToInt()) return false
        val yEnd = min(height, y1 + (24.0 * sy).roundToInt())
        val xStart = max(0, x1 + (20.0 * sx).roundToInt())
        val xEnd = min(width, x2 - (20.0 * sx).roundToInt())
        if (xEnd <= xStart || yEnd <= y1) return false

        var lightPx = 0
        var total = 0
        for (y in max(0, y1) until yEnd) {
            val rowOff = y * width
            var x = xStart
            while (x < xEnd) {
                val px = argb[rowOff + x]
                val r = (px ushr 16) and 0xFF
                val g = (px ushr 8) and 0xFF
                val b = px and 0xFF
                total++
                if (r >= 225 && g >= 225 && b >= 225 && abs(r - b) <= 18) lightPx++
                x += 4
            }
        }
        return total > 0 && lightPx.toFloat() / total.toFloat() >= 0.75f
    }

    private fun overlapsRect(x1: Int, y1: Int, x2: Int, y2: Int, rect: IntArray, sx: Double, sy: Double): Boolean {
        val ix1 = max(x1, rect[0])
        val iy1 = max(y1, rect[1])
        val ix2 = min(x2, rect[2])
        val iy2 = min(y2, rect[3])
        if (ix2 <= ix1 || iy2 <= iy1) return false
        return (ix2 - ix1).toDouble() * (iy2 - iy1).toDouble() > 200.0 * sx * sy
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
