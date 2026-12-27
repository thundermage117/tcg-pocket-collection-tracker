import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'

// Resolve the Vite JSON URLs against the real assets when running the production modules in Node.
const assetHooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!/\.json\?url(?:&no-inline)?$/.test(specifier)) {
      return nextResolve(specifier, context)
    }
    const url = new URL(specifier, context.parentURL)
    url.search = ''
    const source = `export default ${JSON.stringify(url.href)}`
    return nextResolve(`data:text/javascript,${encodeURIComponent(source)}`, context)
  },
})

const originalFetch = globalThis.fetch
globalThis.fetch = async (input) => {
  assert.equal(typeof input, 'string')
  const url = new URL(String(input))
  assert.equal(url.protocol, 'file:')
  return new Response(await readFile(url))
}

const [{ allCards }, { getJointPacks, repeatedHit, scoreJointPair }, { canMoveToMain, latestExpansion }] = await Promise.all([
  import('../../frontend/src/lib/CardsDB.ts'),
  import('../../frontend/src/lib/jointPacks.ts'),
  import('../../frontend/src/lib/altSupport.ts'),
]).finally(() => {
  globalThis.fetch = originalFetch
  assetHooks.deregister()
})

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} ≠ ${b}`)

const targets = new Map([
  [1, { weight: 2, gift: true }],
  [2, { weight: 4, gift: false }],
])
const main = new Map([[1, 0.5]])
const alt = new Map([
  [1, 0.5],
  [2, 0.2],
])

const overlap = scoreJointPair(main, alt, targets)
close(overlap.direct, 0.5)
close(overlap.directValue, 1.0)
close(overlap.shares, 0.25)
close(overlap.trades, 0.2)
close(overlap.altAdds, 0.45)
close(overlap.altValue, 1.3)
close(overlap.expectedNew, 0.95)
close(overlap.value, 2.3)
close(overlap.overlap, 0.25)

close(repeatedHit(0.5, 0), 0)
close(repeatedHit(0.5, 2), 0.75)
close(repeatedHit(0.5, 100), 1)

// Complementary pulls beat overlapping duplicates when weights match
const split = scoreJointPair(new Map([[1, 1]]), new Map([[2, 0.6]]), targets)
const dup = scoreJointPair(new Map([[1, 1]]), new Map([[1, 1]]), targets)
assert.ok(split.expectedNew > dup.expectedNew && split.value > dup.value, 'Complementary pulls win over duplicate overlap')

// Dominant booster can still make same-pack optimal
const samePack = scoreJointPair(new Map([[2, 0.5]]), new Map([[2, 0.5]]), targets)
assert.ok(samePack.value > overlap.value, 'High-value booster can still be best on both accounts')

const row = (card: (typeof allCards)[number], amount_owned = 1) => ({
  email: 'fixture@example.test',
  internal_id: card.internal_id,
  amount_owned,
  amount_wanted: null,
  collected: true,
  created_at: new Date(0),
  updated_at: new Date(0),
})

const empty = new Map()
const start = performance.now()
const full = getJointPacks(empty, empty, [], { mainPacks: 10, altPacks: 10, allowTrades: true, honorUnlock: false })
const cold = performance.now() - start
assert.equal(full.cells.length, full.packs.length ** 2)
assert.equal(full.columns.length, full.packs.length)
assert.ok(full.cells.some((c) => c.shares > 0))
assert.ok(full.cells.some((c) => c.trades > 0))
assert.ok(full.cells.every((c) => Math.abs(c.altAdds - (c.shares + c.trades)) < 1e-10))
assert.ok(full.cells.every((c) => Math.abs(c.expectedNew - (c.direct + c.altAdds)) < 1e-10))

// allowTrades: false disables all trades while keeping free shares
const sharesOnly = getJointPacks(empty, empty, [], { mainPacks: 10, altPacks: 10, allowTrades: false, honorUnlock: false })
assert.ok(sharesOnly.cells.every((c) => c.trades === 0))
assert.ok(sharesOnly.cells.some((c) => c.shares > 0))

// Non-tradable rarities (☆☆☆, Crown Rare) never come from Alt
for (const rarity of ['☆☆☆', 'Crown Rare'] as const) {
  const rare = getJointPacks(empty, empty, [], { mainPacks: 10, altPacks: 10, rarity, allowTrades: true, honorUnlock: false })
  assert.ok(
    rare.cells.every((c) => c.altAdds === 0 && c.shares === 0 && c.trades === 0),
    `${rarity} must never transfer from Alt`,
  )
  assert.ok(
    rare.cells.some((c) => c.direct > 0),
    `${rarity} should still score Main pulls`,
  )
}

// Cards Alt already owns are excluded from missing targets via withAltCards
const gift = allCards.find((c) => c.rarity === '◊' && canMoveToMain(c))
assert.ok(gift)
const altWithGift = new Map([[gift.internal_id, row(gift)]])
const warmStart = performance.now()
const withGift = getJointPacks(empty, altWithGift, [], { mainPacks: 10, altPacks: 10, allowTrades: true, honorUnlock: false })
const warm = performance.now() - warmStart
assert.ok(!withGift.targets.has(gift.internal_id), 'Cards Alt can already hand over should be excluded from targets')

// Complete Main or 0 packs gives 0 everywhere
const complete = new Map(allCards.map((c) => [c.internal_id, row(c)]))
assert.ok(getJointPacks(complete, empty, [], { mainPacks: 10, altPacks: 10 }).cells.every((c) => c.expectedNew === 0 && c.value === 0))
assert.ok(getJointPacks(empty, empty, [], { mainPacks: 0, altPacks: 0 }).cells.every((c) => c.expectedNew === 0 && c.value === 0))

// honorUnlock narrows columns to latest expansion when Alt still has unlock cards
const unlock = getJointPacks(empty, empty, [], { mainPacks: 10, altPacks: 10, honorUnlock: true })
assert.ok(unlock.altUnlockLeft > 0)
assert.ok(unlock.columns.length < unlock.packs.length)
assert.ok(unlock.columns.every((pack) => pack.expansion.id === latestExpansion.id && pack.unlockChance > 0))

console.log(`Joint packs ${full.packs.length} × ${full.packs.length}, ${cold.toFixed(1)} ms cold, ${warm.toFixed(1)} ms warm`)
