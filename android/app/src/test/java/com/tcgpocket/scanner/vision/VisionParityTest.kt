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
                    .put("rarity", c.getString("rarity")),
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

        // 1. Binder 3-col (f_0225.png)
        val fBinder = File(scratchDir, "f_0225.png")
        if (fBinder.exists()) {
            val (argb, w, h) = loadImageArgb(fBinder)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0225.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.BINDER, res.layout)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            assertEquals(listOf("C2-4", "C2-5", "C2-6", "C2-7", "C2-8", "C2-9", "C2-10", "C2-11", "C2-12"), ids)
        }

        // 2. Pack Opening Results (f_0100.png)
        val fPack = File(scratchDir, "f_0100.png")
        if (fPack.exists()) {
            val (argb, w, h) = loadImageArgb(fPack)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0100.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.PACK, res.layout)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            assertEquals(listOf("C2-59", "C2-29", "C2-45", "C2-41", "C2-3"), ids)
        }

        // 3. Wonder Pick Results (f_0306_b.png)
        val fWpRes = File(scratchDir, "f_0306_b.png")
        if (fWpRes.exists()) {
            val (argb, w, h) = loadImageArgb(fWpRes)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0306_b.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.WONDER_RESULT, res.layout)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            assertEquals(listOf("C2-7", "C2-84", "C2-13", "C2-7", "C2-34"), ids)
        }

        // 4. Wonder Pick Feed (f_0313.png)
        val fWpFeed = File(scratchDir, "f_0313.png")
        if (fWpFeed.exists()) {
            val (argb, w, h) = loadImageArgb(fWpFeed)
            val res = BadgeScanner.scanFrame(argb, w, h, catalog)
            println("f_0313.png: layout=${res.layout} cardW=${res.cardWidth} cards=${res.candidates.size} ms=${res.elapsedMs}")
            assertEquals(ScanLayout.WONDER_FEED, res.layout)
            val ids = res.candidates.map { it.topMatches.first().cardId }
            assertEquals(listOf("C2-11", "C2-45", "C2-48", "C2-74", "C2-81"), ids)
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
}
