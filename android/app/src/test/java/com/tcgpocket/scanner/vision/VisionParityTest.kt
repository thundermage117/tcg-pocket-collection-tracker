package com.tcgpocket.scanner.vision

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

class VisionParityTest {
    private val repoRoot: File = generateSequence(File(".").canonicalFile) { it.parentFile }
        .firstOrNull { File(it, "frontend/assets/cards.json").exists() }
        ?: File("../..").canonicalFile

    private fun loadCatalog(): CardCatalog {
        val hashesFile = File(repoRoot, "frontend/public/hashes/en-US/hashes.json")
        val cardsFile = File(repoRoot, "frontend/assets/cards.json")
        assumeTrue("Repo card assets must exist", hashesFile.exists() && cardsFile.exists())

        val cardsFull = JSONArray(cardsFile.readText())
        val slim = JSONArray()
        for (i in 0 until cardsFull.length()) {
            val c = cardsFull.getJSONObject(i)
            slim.put(
                JSONObject()
                    .put("internal_id", c.getInt("internal_id"))
                    .put("card_id", c.getString("card_id"))
                    .put("name", c.getString("name"))
                    .put("expansion", c.getString("expansion"))
                    .put("rarity", c.getString("rarity"))
                    .put("foil", c.optBoolean("foil", false))
                    .put("image", c.optString("image", "")),
            )
        }
        return CardCatalog.fromJsonStrings(hashesFile.readText(), slim.toString())
    }

    private fun loadImageArgb(file: File): Triple<IntArray, Int, Int> {
        val imageIo = Class.forName("javax.imageio.ImageIO")
        val img = imageIo.getMethod("read", File::class.java).invoke(null, file)
        val cls = img.javaClass
        val w = cls.getMethod("getWidth").invoke(img) as Int
        val h = cls.getMethod("getHeight").invoke(img) as Int
        val getRgb = cls.getMethod(
            "getRGB",
            Int::class.javaPrimitiveType,
            Int::class.javaPrimitiveType,
            Int::class.javaPrimitiveType,
            Int::class.javaPrimitiveType,
            IntArray::class.java,
            Int::class.javaPrimitiveType,
            Int::class.javaPrimitiveType,
        )
        val argb = getRgb.invoke(img, 0, 0, w, h, null, 0, w) as IntArray
        return Triple(argb, w, h)
    }

    @Test
    fun hasherAndCatalogParityOnScratchFrames() {
        val catalog = loadCatalog()
        assertTrue("Catalog should load >4000 hashes, got ${catalog.size}", catalog.size > 4000)

        val scratchDir = File("/Users/abhin/.gemini/antigravity/brain/dc24560f-a8e0-4a7b-8de0-0c366eab9400/scratch")
        assumeTrue("Local scratch frames not present", scratchDir.exists())
        val ocr = DigitRecognizer()

        // 1. Binder 3-col (f_0225.png)
        val fBinder = File(scratchDir, "f_0225.png")
        if (fBinder.exists()) {
            val (argb, w, h) = loadImageArgb(fBinder)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0225.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.BINDER, res.layout)
            assertEquals(
                listOf("C2-4", "C2-5", "C2-6", "C2-7", "C2-8", "C2-9", "C2-10", "C2-11", "C2-12"),
                res.candidates.map { it.topMatches.first().cardId },
            )
            assertEquals(
                listOf(6, 2, 3, 5, 7, 4, 5, 8, 6),
                res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first },
            )
        }

        // 2. Pack Opening Results (f_0100.png)
        val fPack = File(scratchDir, "f_0100.png")
        if (fPack.exists()) {
            val (argb, w, h) = loadImageArgb(fPack)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0100.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.PACK, res.layout)
            assertEquals(
                listOf("C2-59", "C2-29", "C2-45", "C2-41", "C2-3"),
                res.candidates.map { it.topMatches.first().cardId },
            )
            assertEquals(
                listOf(8, 11, 10, 2, 5),
                res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first },
            )
        }

        // 3. Wonder Pick Results (f_0306_b.png)
        val fWpRes = File(scratchDir, "f_0306_b.png")
        if (fWpRes.exists()) {
            val (argb, w, h) = loadImageArgb(fWpRes)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0306_b.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.WONDER_RESULT, res.layout)
            assertEquals(
                listOf("C2-7", "C2-84", "C2-13", "C2-7", "C2-34"),
                res.candidates.map { it.topMatches.first().cardId },
            )
            assertEquals(
                listOf(5, 6, 6, 5, 7),
                res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first },
            )
        }

        // 4. Wonder Pick Feed (f_0313.png)
        val fWpFeed = File(scratchDir, "f_0313.png")
        if (fWpFeed.exists()) {
            val (argb, w, h) = loadImageArgb(fWpFeed)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0313.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.WONDER_FEED, res.layout)
            assertEquals(
                listOf("C2-11", "C2-45", "C2-48", "C2-74", "C2-81"),
                res.candidates.map { it.topMatches.first().cardId },
            )
            assertEquals(
                listOf(8, 10, 4, 10, 7),
                res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first },
            )
        }

        // 5. High-count 2-digit badges (frames_highcount/frame_006.jpg)
        val fHigh = File(scratchDir, "frames_highcount/frame_006.jpg")
        if (fHigh.exists()) {
            val (argb, w, h) = loadImageArgb(fHigh)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("frame_006.jpg: layout=${res.layout} cards=${res.candidates.size}")
            assertEquals(ScanLayout.BINDER, res.layout)
            assertEquals(
                listOf(37, 33, 31, 30, 29, 28, 27, 27, 26),
                res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first },
            )
        }
    }

    @Test
    fun phoneDebugFramesMatchIdsCountsAndSkipOverlay() {
        val catalog = loadCatalog()
        val phoneDir = File(repoRoot, "android-scanner-poc/out/phone_debug/20270101_113314")
        assumeTrue("Phone debug capture not present", phoneDir.exists())
        val ocr = DigitRecognizer()

        // frame_0005.jpg: simulated floating pill over Braixen (top-left) skips it cleanly; rest 100% exact
        val f05 = File(phoneDir, "frame_0005.jpg")
        if (f05.exists()) {
            val (argb, w, h) = loadImageArgb(f05)
            val pillRect = intArrayOf(40, 350, 360, 620)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog, excludeRect = pillRect)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            val counts = res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first }
            println("phone frame_0005: ids=$ids counts=$counts")
            assertEquals(
                listOf("C2-14", "C2-15", "C2-16", "C2-17", "C2-18", "C2-19", "C2-20", "C2-21"),
                ids,
            )
            assertEquals(listOf(1, 5, 7, 8, 9, 4, 8, 2), counts)
        }

        // frame_0021.jpg: simulated floating pill over Dreepy (top-left) skips it cleanly; rest 100% exact
        val f21 = File(phoneDir, "frame_0021.jpg")
        if (f21.exists()) {
            val (argb, w, h) = loadImageArgb(f21)
            val pillRect = intArrayOf(40, 350, 380, 520)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog, excludeRect = pillRect)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            val counts = res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first }
            println("phone frame_0021: ids=$ids counts=$counts")
            assertEquals(
                listOf("C2-74", "C2-75", "C2-76", "C2-77", "C2-78", "C2-79", "C2-80", "C2-81", "C2-82", "C2-83", "C2-84"),
                ids,
            )
            assertEquals(listOf(10, 2, 7, 6, 6, 2, 8, 7, 3, 4, 6), counts)
        }
    }

    @Test
    fun marillGutterAndWonderResultNewPullMatch() {
        val catalog = loadCatalog()
        val session2 = File(repoRoot, "android-scanner-poc/out/phone_debug/20270101_114443")
        assumeTrue("Session 20270101_114443 not present", session2.exists())
        val ocr = DigitRecognizer()

        // Regression A: frame_0021.jpg — Marill x3 must NOT merge with Mew ex's dark purple corner.
        val f21 = File(session2, "frame_0021.jpg")
        if (f21.exists()) {
            val (argb, w, h) = loadImageArgb(f21)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            val counts = res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first }
            println("session2 frame_0021: ids=$ids counts=$counts")
            assertEquals(ScanLayout.BINDER, res.layout)
            val marillIdx = ids.indexOfFirst { it.startsWith("C1-") && res.candidates[ids.indexOf(it)].topMatches.first().name == "Marill" }
            assertTrue("Expected Marill in frame_0021, got $ids", marillIdx >= 0)
            assertEquals(3, counts[marillIdx])
            assertTrue("Toxel must not appear in frame_0021: $ids", ids.none { it == "B4b-301" })
        }

        // Brand-new 0 -> 1 Wonder Pick result: Mega Eelektross ex
        val f28 = File(session2, "frame_0028.jpg")
        if (f28.exists()) {
            val (argb, w, h) = loadImageArgb(f28)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            val counts = res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first }
            println("session2 frame_0028: layout=${res.layout} ids=$ids counts=$counts")
            assertEquals(ScanLayout.WONDER_RESULT, res.layout)
            assertEquals(listOf("C2-103"), ids)
            assertEquals(listOf(1), counts)
        }
    }

    @Test
    fun deluxe10PackOpeningResultsFoilDiscrimination() {
        val catalog = loadCatalog()
        val scratchDir = File("/Users/abhin/.gemini/antigravity/brain/dc24560f-a8e0-4a7b-8de0-0c366eab9400/scratch")
        val f08 = File(scratchDir, "deluxe_0208.png")
        val f16 = File(scratchDir, "deluxe_0216.png")
        assumeTrue("Deluxe frames not present", f08.exists() && f16.exists())
        val ocr = DigitRecognizer()

        run {
            val (argb, w, h) = loadImageArgb(f08)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            val counts = res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first }
            println("deluxe_0208: layout=${res.layout} cardW=${res.cardWidth} ids=$ids counts=$counts")
            assertEquals(ScanLayout.PACK, res.layout)
            assertEquals(listOf("B1-33", "B4b-339", "B2-86", "B3-37", "B3b-68", "B1-120"), ids)
            assertEquals(listOf(9, 1, 7, 2, 16, 4), counts)
            assertEquals(false, res.candidates[0].topMatches.first().foil)
            assertEquals(true, res.candidates[1].topMatches.first().foil)
        }

        run {
            val (argb, w, h) = loadImageArgb(f16)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            val counts = res.candidates.map { ocr.recognizeCount(argb, w, h, it.badge).first }
            println("deluxe_0216: layout=${res.layout} cardW=${res.cardWidth} ids=$ids counts=$counts")
            assertEquals(ScanLayout.PACK, res.layout)
            assertEquals(listOf("B3-79", "B4-103", "B4b-272", "B2b-54", "B3b-64", "B4-35"), ids)
            assertEquals(listOf(7, 5, 1, 5, 15, 3), counts)
        }
    }

    @Test
    fun hasherMatchesPythonPoCSelfTestOnCardCrop() {
        val catalog = loadCatalog()
        val scratchDir = File("/Users/abhin/.gemini/antigravity/brain/dc24560f-a8e0-4a7b-8de0-0c366eab9400/scratch")
        val fBinder = File(scratchDir, "f_0225.png")
        assumeTrue("f_0225.png not present", fBinder.exists())

        val (argb, w, h) = loadImageArgb(fBinder)
        val res = BadgeScanner.scanFrame(argb, w, h, catalog)
        assertTrue(res.candidates.isNotEmpty())
        val avgSim = res.candidates.map { it.topMatches.first().similarity }.average()
        val minMargin = res.candidates.minOf { it.topMatches.first().margin }
        println("Kotlin CardHasher avgSim=%.4f minMargin=%.4f".format(avgSim, minMargin))
        assertTrue("Expected avgSim >= 0.88, got $avgSim", avgSim >= 0.88)
        assertTrue("Expected minMargin >= 0.05, got $minMargin", minMargin >= 0.05f)
    }

    @Test
    fun tenPlusGoldBorderNeutralizationFixesAmbiguousAndRank() {
        val catalog = loadCatalog()
        val session3 = File(repoRoot, "android-scanner-poc/out/phone_debug/20270101_120126")
        val f16 = File(session3, "frame_0016.jpg")
        val f17 = File(session3, "frame_0017.jpg")
        val f30 = File(session3, "frame_0030.jpg")
        assumeTrue("Session 20270101_120126 frames not present", f16.exists() && f17.exists() && f30.exists())

        fun scanAndLog(label: String, file: File): FrameScanResult {
            val (argb, w, h) = loadImageArgb(file)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            for (c in res.candidates) {
                val top = c.topMatches.first()
                println(
                    "$label: ${top.cardId} ${top.name} x${c.digitResult.count} " +
                        "sim=%.4f margin=%.4f".format(top.similarity, top.margin),
                )
            }
            return res
        }

        // frame_0016.jpg: Sandygast x26 (B3b-39), Alolan Vulpix x25 (B2-28)
        val r16 = scanAndLog("120126/frame_0016", f16)
        val byId16 = r16.candidates.associateBy { it.topMatches.first().cardId }
        val sandygast = byId16["B3b-39"]
        assertTrue("Expected B3b-39 Sandygast in frame_0016, got ${byId16.keys}", sandygast != null)
        assertTrue(
            "Expected B3b-39 margin >= 0.06, got ${sandygast!!.topMatches.first().margin}",
            sandygast.topMatches.first().margin >= 0.06f,
        )
        val vulpix = byId16["B2-28"]
        assertTrue("Expected B2-28 Alolan Vulpix in frame_0016, got ${byId16.keys}", vulpix != null)
        assertTrue(
            "Expected B2-28 margin >= 0.06, got ${vulpix!!.topMatches.first().margin}",
            vulpix.topMatches.first().margin >= 0.06f,
        )

        // frame_0017.jpg: Snorunt x22 (B3b-16), Feebas x22 (B3b-14), Growlithe x24 (B3b-10)
        val r17 = scanAndLog("120126/frame_0017", f17)
        val byId17 = r17.candidates.associateBy { it.topMatches.first().cardId }
        val snorunt = byId17["B3b-16"]
        assertTrue("Expected B3b-16 Snorunt in frame_0017, got ${byId17.keys}", snorunt != null)
        assertTrue(
            "Expected B3b-16 margin >= 0.06, got ${snorunt!!.topMatches.first().margin}",
            snorunt.topMatches.first().margin >= 0.06f,
        )
        assertTrue("Expected B3b-14 Feebas ranked #1 in frame_0017, got ${byId17.keys}", byId17.containsKey("B3b-14"))
        assertTrue("B4b-282 must not outrank B3b-14 in frame_0017", !byId17.containsKey("B4b-282"))

        // frame_0030.jpg: Exeggcute x10 (A1-21)
        val r30 = scanAndLog("120126/frame_0030", f30)
        val byId30 = r30.candidates.associateBy { it.topMatches.first().cardId }
        val exeggcute = byId30["A1-21"]
        assertTrue("Expected A1-21 Exeggcute in frame_0030, got ${byId30.keys}", exeggcute != null)
        assertTrue(
            "Expected A1-21 margin >= 0.06, got ${exeggcute!!.topMatches.first().margin}",
            exeggcute.topMatches.first().margin >= 0.06f,
        )

        // frame_0065.jpg: Staryu x12 (A1-74) — inspect score/margin improvement
        val f65 = File(session3, "frame_0065.jpg")
        if (f65.exists()) {
            val r65 = scanAndLog("120126/frame_0065", f65)
            val byId65 = r65.candidates.associateBy { it.topMatches.first().cardId }
            val staryu = byId65["A1-74"]
            assertTrue("Expected A1-74 Staryu in frame_0065, got ${byId65.keys}", staryu != null)
        }

        // highcount/frame_040.jpg: Yamper x20 (B3b-25) vs B4b-300
        val f40 = File("/Users/abhin/.gemini/antigravity/brain/dc24560f-a8e0-4a7b-8de0-0c366eab9400/scratch/frames_highcount/frame_040.jpg")
        if (f40.exists()) {
            val r40 = scanAndLog("highcount/frame_040", f40)
            val byId40 = r40.candidates.associateBy { it.topMatches.first().cardId }
            assertTrue("Expected B3b-25 Yamper ranked #1 in frame_040, got ${byId40.keys}", byId40.containsKey("B3b-25"))
            assertTrue("B4b-300 must not outrank B3b-25 in frame_040", !byId40.containsKey("B4b-300"))
        }
    }

    @Test
    fun scrollbarThumbOccludedCardsFlaggedWithoutFalsePositives() {
        val catalog = loadCatalog()
        val session = File(repoRoot, "android-scanner-poc/out/phone_debug/20270101_124100")
        val f03 = File(session, "frame_0003.jpg")
        val f04 = File(session, "frame_0004.jpg")
        val f06 = File(session, "frame_0006.jpg")
        val f10 = File(session, "frame_0010.jpg")
        val f15 = File(session, "frame_0015.jpg")
        assumeTrue("Session 20270101_124100 frames not present", f03.exists() && f04.exists() && f06.exists() && f10.exists() && f15.exists())

        fun byId(file: File): Map<String, CardCandidate> {
            val (argb, w, h) = loadImageArgb(file)
            return BadgeScanner.scanFrame(argb, w, h, catalog).candidates.associateBy { it.topMatches.first().cardId }
        }

        val r03 = byId(f03)
        assertEquals(true, r03["B4-56"]?.occludedUi) // Tynamo
        assertEquals(false, r03["B1-182"]?.occludedUi) // Pidgeot

        val r04 = byId(f04)
        assertEquals(true, r04["A4-115"]?.occludedUi) // Sneasel
        assertEquals(false, r04["A4-102"]?.occludedUi) // Hitmontop
        assertEquals(false, r04["A4-151"]?.occludedUi) // Elemental Switch

        val r10 = byId(f10)
        assertEquals(false, r10["A2-119"]?.occludedUi) // Dialga ex (y1=333, clean)

        val r15 = byId(f15)
        assertEquals(true, r15["B2b-45"]?.occludedUi) // Morpeko
        assertEquals(false, r15["B2b-60"]?.occludedUi) // Miltank

        val r06 = byId(f06)
        assertEquals(false, r06["B3-6"]?.occludedUi) // Grovyle foil twin stays in ?
    }

    @Test
    fun unloadedPlaceholdersSkippedAndTwoDigitBadgesNotClipped() {
        val catalog = loadCatalog()

        // 1. Unloaded grey placeholders in 132929/frame_0002.jpg must be skipped cleanly
        val fBlank = File(repoRoot, "android-scanner-poc/out/phone_debug/20270101_132929/frame_0002.jpg")
        assumeTrue("132929/frame_0002.jpg not present", fBlank.exists())
        run {
            val (argb, w, h) = loadImageArgb(fBlank)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("132929/frame_0002: placeholders=${res.hasUnloadedPlaceholders} candidates=${res.candidates.size} ms=${res.elapsedMs}")
            assertTrue("Expected unloaded placeholders detected", res.hasUnloadedPlaceholders)
            assertEquals("Expected 0 blank placeholder candidates", 0, res.candidates.size)
        }

        // 2. Two-digit `10` badges in 130703/frame_0004.jpg must NOT be bottom-clipped (0 ocr_failed)
        val f10 = File(repoRoot, "android-scanner-poc/out/phone_debug/20270101_130703/frame_0004.jpg")
        if (f10.exists()) {
            val (argb, w, h) = loadImageArgb(f10)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            val failed = res.candidates.filter { it.digitResult.count == null }
            println("130703/frame_0004: cards=${res.candidates.size} ocrFailed=${failed.size} ms=${res.elapsedMs}")
            for (c in res.candidates) {
                val top = c.topMatches.first()
                println("  ${top.cardId} ${top.name}: count=${c.digitResult.count} raw=${c.digitResult.rawDebug}")
            }
            assertEquals("Expected 0 OCR failures on 10-copy badges: ${failed.map { it.digitResult.rawDebug }}", 0, failed.size)
        }
    }
}
