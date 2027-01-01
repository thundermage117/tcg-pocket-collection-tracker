package com.tcgpocket.scanner.vision

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

data class CardEntry(
    val internalId: Int,
    val cardId: String,
    val name: String,
    val expansion: String,
    val rarity: String,
    val foil: Boolean = false,
    val image: String = "",
)

data class CardMatch(
    val internalId: Int,
    val cardId: String,
    val name: String,
    val expansion: String,
    val rarity: String,
    val similarity: Float,
    val secondSimilarity: Float,
    val margin: Float,
    val sharedIds: List<String>,
    val foil: Boolean = false,
    val image: String = "",
)

/**
 * In-memory catalog and nearest-neighbor perceptual hash index.
 *
 * Mirrors `CardsDB.ts` canonical resolution: when multiple cards share an `internal_id`
 * (e.g. reprints like `A1-1` and `A4b-1`), the earliest entry is canonical, while
 * `idToExpansions` includes every set that shares that `internal_id`.
 */
class CardCatalog private constructor(
    private val internalIds: IntArray,
    private val hashFlat: IntArray, // size = N * 6
    val idToCard: Map<Int, CardEntry>,
    private val idToSharedIds: Map<Int, List<String>>,
    private val idToExpansions: Map<Int, Set<String>>,
    val expansions: List<String>,
) {
    val size: Int get() = internalIds.size

    fun match(queryHash: IntArray, expansion: String? = null, topK: Int = 2): List<CardMatch> {
        val n = internalIds.size
        if (n == 0) return emptyList()

        // Track topK using tiny fixed-size arrays (topK is normally 2..5)
        val k = topK.coerceIn(1, n)
        val bestIdx = IntArray(k) { -1 }
        val bestSim = FloatArray(k) { -1f }

        val q0 = queryHash[0]
        val q1 = queryHash[1]
        val q2 = queryHash[2]
        val q3 = queryHash[3]
        val q4 = queryHash[4]
        val q5 = queryHash[5]
        val invTotal = 1f / CardHasher.TOTAL_BITS.toFloat()

        for (i in 0 until n) {
            val iid = internalIds[i]
            if (expansion != null && idToExpansions[iid]?.contains(expansion) != true) {
                continue
            }
            val off = i * 6
            val dist = Integer.bitCount(hashFlat[off] xor q0) +
                Integer.bitCount(hashFlat[off + 1] xor q1) +
                Integer.bitCount(hashFlat[off + 2] xor q2) +
                Integer.bitCount(hashFlat[off + 3] xor q3) +
                Integer.bitCount(hashFlat[off + 4] xor q4) +
                Integer.bitCount(hashFlat[off + 5] xor q5)
            val sim = 1f - dist * invTotal

            if (sim > bestSim[k - 1]) {
                var pos = k - 1
                while (pos > 0 && sim > bestSim[pos - 1]) {
                    bestSim[pos] = bestSim[pos - 1]
                    bestIdx[pos] = bestIdx[pos - 1]
                    pos--
                }
                bestSim[pos] = sim
                bestIdx[pos] = i
            }
        }

        val validCount = bestIdx.count { it >= 0 }
        if (validCount == 0) return emptyList()
        val secondSim = if (validCount >= 2) bestSim[1] else 0f
        val topSim = bestSim[0]

        val out = ArrayList<CardMatch>(validCount)
        for (rank in 0 until validCount) {
            val iid = internalIds[bestIdx[rank]]
            val card = idToCard[iid] ?: continue
            val sim = bestSim[rank]
            val other = if (rank == 0) secondSim else topSim
            out.add(
                CardMatch(
                    internalId = iid,
                    cardId = card.cardId,
                    name = card.name,
                    expansion = card.expansion,
                    rarity = card.rarity,
                    similarity = sim,
                    secondSimilarity = other,
                    margin = if (rank == 0) sim - secondSim else sim - topSim,
                    sharedIds = idToSharedIds[iid] ?: listOf(card.cardId),
                    foil = card.foil,
                    image = card.image,
                ),
            )
        }
        return out
    }

    companion object {
        fun fromJsonStrings(hashesJson: String, cardsIndexJson: String): CardCatalog {
            val cardsArr = JSONArray(cardsIndexJson)
            val allCards = ArrayList<CardEntry>(cardsArr.length())
            val sharedIdsMut = HashMap<Int, MutableList<String>>()
            val expSetsMut = HashMap<Int, MutableSet<String>>()
            val expOrder = LinkedHashSet<String>()

            for (i in 0 until cardsArr.length()) {
                val obj = cardsArr.getJSONObject(i)
                val entry = CardEntry(
                    internalId = obj.getInt("internal_id"),
                    cardId = obj.getString("card_id"),
                    name = obj.getString("name"),
                    expansion = obj.getString("expansion"),
                    rarity = obj.getString("rarity"),
                    foil = obj.optBoolean("foil", false),
                    image = obj.optString("image", ""),
                )
                allCards.add(entry)
                sharedIdsMut.getOrPut(entry.internalId) { mutableListOf() }.add(entry.cardId)
                expSetsMut.getOrPut(entry.internalId) { mutableSetOf() }.add(entry.expansion)
                expOrder.add(entry.expansion)
            }

            // Reversed loop gives earliest card as canonical (matches CardsDB.ts)
            val idToCard = HashMap<Int, CardEntry>(allCards.size)
            for (i in allCards.size - 1 downTo 0) {
                val e = allCards[i]
                idToCard[e.internalId] = e
            }

            val hashesObj = JSONObject(hashesJson)
            val keys = hashesObj.keys()
            val idList = ArrayList<Int>(hashesObj.length())
            val vecList = ArrayList<Int>(hashesObj.length() * 6)
            val decoder = Base64.getDecoder()

            while (keys.hasNext()) {
                val k = keys.next()
                val iid = k.toIntOrNull() ?: continue
                if (!idToCard.containsKey(iid)) continue
                val bytes = decoder.decode(hashesObj.getString(k))
                if (bytes.size != 24) continue
                idList.add(iid)
                for (w in 0 until 6) {
                    val o = w * 4
                    val v = (bytes[o].toInt() and 0xFF) or
                        ((bytes[o + 1].toInt() and 0xFF) shl 8) or
                        ((bytes[o + 2].toInt() and 0xFF) shl 16) or
                        ((bytes[o + 3].toInt() and 0xFF) shl 24)
                    vecList.add(v)
                }
            }

            val idsArr = IntArray(idList.size) { idList[it] }
            val flatArr = IntArray(vecList.size) { vecList[it] }
            return CardCatalog(
                internalIds = idsArr,
                hashFlat = flatArr,
                idToCard = idToCard,
                idToSharedIds = sharedIdsMut,
                idToExpansions = expSetsMut,
                expansions = expOrder.toList(),
            )
        }
    }
}
