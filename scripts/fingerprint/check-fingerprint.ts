import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import input from '../../frontend/assets/cards.json'
import {
  baseFingerprintCamera,
  fingerprintHit,
  fingerprintRings,
  fullTurn,
  moveFingerprintCamera,
  startingAngle,
} from '../../frontend/src/lib/collectionFingerprint'
import type { Card, Expansion } from '../../frontend/src/types'

const cards = input as Card[]
const expansions = [...new Set(cards.map((card) => card.expansion))].map(
  (id, internalId): Expansion => ({ id, internalId, name: id, packs: [], tradeable: true, openable: true }),
)
const start = performance.now()
const rings = fingerprintRings(cards, expansions)
assert.deepEqual(fingerprintRings([], expansions), [])
assert.equal(rings.flatMap((ring) => ring.cards).length, cards.length)
assert.equal(fingerprintHit(rings, 0, 0), undefined)
assert.equal(fingerprintHit(rings, 2, 0), undefined)
const seen = new Set<number>()
let reprints = 0
for (const ring of rings) {
  const unitArea = (ring.outer ** 2 - ring.inner ** 2) / ring.cards.length
  assert.ok(Math.abs(unitArea - (1 - 0.25 ** 2) / cards.length) < 1e-12)
  const radius = (ring.outer + ring.inner) / 2
  ring.cards.forEach((card, index) => {
    if (seen.has(card.internal_id)) {
      reprints++
    }
    seen.add(card.internal_id)
    const angle = startingAngle + ((index + 0.5) / ring.cards.length) * fullTurn
    const hit = fingerprintHit(rings, radius * Math.cos(angle), radius * Math.sin(angle))
    assert.equal(hit?.ring.cards[hit.index], card)
  })
}
assert.ok(reprints > 0)
const mouseAnchor = { x: 0.25, y: -0.125 }
const zoomed = moveFingerprintCamera(baseFingerprintCamera, 2, mouseAnchor)
assert.deepEqual(zoomed, { zoom: 2, x: -0.25, y: 0.125 })
const pinchAnchor = { x: 0.375, y: 0 }
const pinched = moveFingerprintCamera(zoomed, 2, mouseAnchor, pinchAnchor)
assert.deepEqual(pinched, { zoom: 4, x: -0.625, y: 0.5 })
assert.deepEqual(moveFingerprintCamera(pinched, 1, pinchAnchor, mouseAnchor), { zoom: 4, x: -0.75, y: 0.375 })
assert.equal(moveFingerprintCamera(pinched, 20, pinchAnchor).zoom, 28)
assert.deepEqual(moveFingerprintCamera(pinched, 0.01, pinchAnchor), baseFingerprintCamera)

console.log(
  `Verified ${cards.length} printings (${reprints} shared inventory IDs), ${rings.length} rings and all segment hit tests in ${(performance.now() - start).toFixed(1)} ms`,
)
