// Run with node --import tsx scripts/packs/check-frontier.ts (Node 22.15+).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import type { Card, Collection, RaritySettingsRow } from '../../frontend/src/types/index.ts'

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

const [
  { allCards, expansions, getCardByInternalId },
  { getCardValue },
  { getPackFrontier, markPackFrontier, recommendFrontierPack, withFrontierTradePotential },
  { getTradePotential, marginalTrades, lostTrades, planAltTrades, tradeMarkets },
  { analyzeTradeNetwork, tradeBottleneck, duplicateTradeRoute },
  { tierWeight },
  { tierFor },
  { pullRate },
  { FAIR_BAND, shinedustCost },
  { cardScore, isTradable },
  { withAltCards },
] = await Promise.all([
  import('../../frontend/src/lib/CardsDB.ts'),
  import('../../frontend/src/lib/ValueDB.ts'),
  import('../../frontend/src/lib/packFrontier.ts'),
  import('../../frontend/src/lib/packTrade.ts'),
  import('../../frontend/src/lib/tradeNetwork.ts'),
  import('../../frontend/src/lib/packValue.ts'),
  import('../../frontend/src/lib/rankings.ts'),
  import('../../frontend/src/lib/stats.ts'),
  import('../../frontend/src/lib/tradeFairness.ts'),
  import('../../frontend/src/pages/trade/tradeCheckData.ts'),
  import('../../frontend/src/lib/altSupport.ts'),
]).finally(() => {
  globalThis.fetch = originalFetch
  assetHooks.deregister()
})

const date = new Date(0)

function put(collection: Collection, card: Card, owned: number, wanted: number | null = null, collected = owned > 0) {
  collection.set(card.internal_id, {
    email: 'benchmark@example.test',
    internal_id: card.internal_id,
    amount_owned: owned,
    amount_wanted: wanted,
    collected,
    created_at: date,
    updated_at: date,
  })
}

const cards = [...new Set(allCards.map((card) => card.internal_id))].map((id) => {
  const card = getCardByInternalId(id)
  assert.ok(card, `missing canonical print for ${id}`)
  return card
})

const openablePacks = expansions
  .filter((expansion) => expansion.openable && !expansion.promo && expansion.packStructure)
  .flatMap((expansion) => expansion.packs.filter((pack) => pack.name !== 'everypack').map((pack) => ({ expansion, pack })))

function collectionFor(cards: Card[], copies: number): Collection {
  const collection: Collection = new Map()
  for (const card of cards) {
    put(collection, card, copies)
  }
  return collection
}

function policy(rarity: Card['rarity'], keep: number, collect: number): RaritySettingsRow {
  return { rarity, to_keep: keep, to_collect: collect, collecting_carddex: false }
}

function chooseCard(predicate: (card: Card) => boolean, description: string) {
  const card = cards.find(predicate)
  assert.ok(card, `the card snapshot needs ${description}`)
  return card
}

function measure<T>(label: string, run: () => T): T {
  const start = performance.now()
  const result = run()
  console.log(`${label} — ${(performance.now() - start).toFixed(1)} ms`)
  return result
}

function near(actual: number, expected: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= 1e-10, `${label}: ${actual} vs ${expected}`)
}

function checkFrontier(points: ReturnType<typeof getPackFrontier>) {
  for (const point of points) {
    const label = point.id
    assert.ok(point.perPack >= 0 && point.perPack <= 1 + 1e-10, `${label}: one-pack odds must be a probability`)
    assert.ok(point.perPack <= point.expectedNew + 1e-10, `${label}: at least one hit cannot exceed expected hits`)
    assert.ok(point.expectedNew >= 0 && point.expectedNew <= 6 + 1e-10, `${label}: no more than six distinct hits`)
    assert.ok(point.weighted >= 0 && point.tradePotential >= 0, `${label}: pack value must be nonnegative`)
    near(point.value, point.weighted + point.tradePotential, `${label}: value decomposition`)
    for (const [drivers, total] of [
      [point.newDrivers, point.expectedNew],
      [point.valueDrivers, point.weighted],
      [point.tradeDrivers, point.tradePotential],
    ] as const) {
      assert.ok(new Set(drivers.map(({ card }) => card.internal_id)).size === drivers.length, `${label}: distinct drivers`)
      near(
        drivers.reduce((sum, driver) => sum + driver.share, 0),
        total > 0 ? 1 : 0,
        `${label}: driver shares account for the total`,
      )
      for (const [i, driver] of drivers.entries()) {
        assert.ok(driver.contribution > 0 && driver.chance > 0 && driver.chance <= 1, `${label}: valid driver contribution`)
        assert.ok(i === 0 || drivers[i - 1].contribution >= driver.contribution, `${label}: driver sort order`)
        near(driver.share, driver.contribution / total, `${label}: driver share`)
      }
    }
  }
}

const complete = collectionFor(cards, 1)
const empty: Collection = new Map()
const initial = measure('Empty collection frontier, first run', () => getPackFrontier(empty))
assert.deepEqual(
  new Set(initial.map(({ expansionId, packName }) => `${expansionId}|${packName}`)),
  new Set(openablePacks.map(({ expansion, pack }) => `${expansion.id}|${pack.name}`)),
  'every openable pack should be included once',
)
assert.equal(initial.length, openablePacks.length)
assert.deepEqual(initial, getPackFrontier(undefined), 'an anonymous user starts with an empty collection')
checkFrontier(initial)

for (const { expansion, pack } of openablePacks) {
  const point = initial.find((candidate) => candidate.expansionId === expansion.id && candidate.packName === pack.name)
  assert.ok(point)
  const pullable = new Map(
    allCards
      .filter((card) => card.expansion === expansion.id && (card.pack === pack.name || card.pack === 'everypack'))
      .map((card) => [card.internal_id, card]),
  )
  const odds = [...pullable.values()].map((card) => ({ card, chance: pullRate([card], expansion, pack, false) })).filter(({ chance }) => chance > 0)
  assert.equal(point.missing, odds.length, `${point.id}: distinct pullable cards`)
  near(
    point.expectedNew,
    odds.reduce((sum, { chance }) => sum + chance, 0),
    `${point.id}: expected distinct hits`,
  )
  near(
    point.weighted,
    odds.reduce((sum, { card, chance }) => sum + chance * tierWeight(card), 0),
    `${point.id}: direct tier-weighted hits`,
  )
  near(
    point.perPack,
    pullRate(
      odds.map(({ card }) => card),
      expansion,
      pack,
      false,
    ),
    `${point.id}: direct hit odds`,
  )
}

const done = getPackFrontier(complete)
assert.equal(done.length, initial.length)
assert.ok(done.every((point) => point.missing === 0 && point.expectedNew === 0 && point.perPack === 0 && point.value === 0))

const example = markPackFrontier([
  { expectedNew: 10, value: 0, label: 'complete' },
  { expectedNew: 4, value: 4, label: 'balanced' },
  { expectedNew: 4, value: 4, label: 'equal' },
  { expectedNew: 0, value: 10, label: 'chase' },
  { expectedNew: 4, value: 3, label: 'less value' },
  { expectedNew: 3, value: 4, label: 'less completion' },
])
assert.deepEqual(
  example.map(({ efficient }) => efficient),
  [true, true, true, true, false, false],
)
assert.equal(recommendFrontierPack(example, 0)?.label, 'complete')
assert.equal(recommendFrontierPack(example, 0.5)?.label, 'balanced')
assert.equal(recommendFrontierPack(example, 1)?.label, 'chase')
assert.equal(recommendFrontierPack([], 0.5), undefined)
assert.equal(recommendFrontierPack(initial, 0)?.expectedNew, Math.max(...initial.map(({ expectedNew }) => expectedNew)))
assert.equal(recommendFrontierPack(initial, 1)?.value, Math.max(...initial.map(({ value }) => value)))

const gift = chooseCard(
  (card) => card.rarity === '◊' && isTradable(card) && expansions.some((e) => e.openable && e.id === card.expansion),
  'a pullable Share card',
)
const giftMain = new Map(complete)
put(giftMain, gift, 0, null, true)
const giftAlt = collectionFor([gift], 1)
const giftScope = { rarity: gift.rarity, expansionId: gift.expansion }
assert.ok(getPackFrontier(giftMain, giftScope).some((point) => point.missing === 1 && point.expectedNew > 0))
assert.ok(getPackFrontier(withAltCards(giftMain, giftAlt), giftScope).every((point) => point.expectedNew === 0))
assert.equal(giftMain.get(gift.internal_id)?.amount_owned, 0, 'counting an alt Share preserves real main ownership')

function settled(card: Card) {
  const market = getCardValue(card.card_id)
  const { score, thin } = cardScore(card)
  return isTradable(card) && market?.wish && market.offers && !thin ? score : undefined
}

const openable = new Set(openablePacks.map(({ expansion }) => expansion.id))
const rainbow = chooseCard((card) => {
  const tier = tierFor(card)
  return card.rarity === '☆☆' && getCardValue(card.card_id)?.kind === 'rainbow' && tier !== undefined && tier > 0 && settled(card) !== undefined
}, 'a rated rainbow ☆☆ below the top tier')
const rainbowScore = settled(rainbow) as number
const offer = chooseCard((card) => {
  const score = settled(card)
  return (
    card.rarity === rainbow.rarity &&
    openable.has(card.expansion) &&
    getCardValue(card.card_id)?.kind !== 'rainbow' &&
    score !== undefined &&
    Math.abs(score - rainbowScore) <= FAIR_BAND
  )
}, `a fair non-rainbow match for ${rainbow.card_id}`)
const unfairOffer = chooseCard((card) => {
  const score = settled(card)
  return card.rarity === rainbow.rarity && score !== undefined && Math.abs(score - rainbowScore) > FAIR_BAND
}, `an unfair match for ${rainbow.card_id}`)
const tradeMain = new Map(complete)
tradeMain.delete(rainbow.internal_id)
const tradeScope = { rarity: '☆☆', kind: 'rainbow' } as const
const trade = getTradePotential(tradeMain, [], undefined, tradeScope)
assert.equal(trade.values.get(offer.internal_id), tierWeight(rainbow))
assert.equal(trade.details.get(offer.internal_id)?.target.internal_id, rainbow.internal_id)
assert.equal(trade.details.get(offer.internal_id)?.partner.internal_id, rainbow.internal_id)
assert.equal(trade.details.get(offer.internal_id)?.dust, shinedustCost['☆☆'])
assert.ok(!trade.values.has(unfairOffer.internal_id), 'an unfavourable trade on either side falls outside the fair band')

for (const options of [
  { rarity: '☆' },
  { ...tradeScope, kind: 'trainer' },
  { ...tradeScope, maxTier: 0 },
  { ...tradeScope, maxDust: shinedustCost['☆☆'] - 1 },
] as const) {
  assert.ok(!getTradePotential(tradeMain, [], undefined, options).values.has(offer.internal_id), 'target scope and dust budget must filter trade potential')
}
assert.ok(getTradePotential(tradeMain, [], undefined, { ...tradeScope, maxDust: shinedustCost['☆☆'] }).values.has(offer.internal_id))
assert.equal(getTradePotential(tradeMain, [], collectionFor([rainbow], 1), tradeScope).values.size, 0, 'alt-held targets stay out of public trade potential')
assert.equal(getTradePotential(empty, [], collectionFor([offer], 4), tradeScope).values.size, 0, 'alt duplicates cannot trade with the public')
assert.equal(getTradePotential(tradeMain, [policy('☆☆', 2, 1)], undefined, tradeScope).values.size, 0, 'keep target protects the next copy')
assert.equal(getTradePotential(tradeMain, [policy('☆☆', 1, 2)], undefined, tradeScope).values.size, 0, 'collect target protects the next copy')
assert.equal(getTradePotential(tradeMain, [policy('☆☆', 1, 0)], undefined, tradeScope).values.size, 0, 'rarity collect preference governs wanted targets')

const protectedMain = new Map(tradeMain)
put(protectedMain, offer, 1, 2)
assert.ok(!getTradePotential(protectedMain, [], undefined, tradeScope).values.has(offer.internal_id), 'per-card override protects the next copy')
put(protectedMain, offer, 1, 1)
assert.ok(
  getTradePotential(protectedMain, [policy('☆☆', 2, 2)], undefined, tradeScope).values.has(offer.internal_id),
  'per-card override replaces rarity defaults',
)
put(protectedMain, offer, 2)
assert.equal(getTradePotential(protectedMain, [], undefined, tradeScope).values.size, 0, 'one existing compatible spare covers the only missing target')
put(protectedMain, rainbow, 1, 2)
assert.equal(getTradePotential(protectedMain, [], undefined, tradeScope).values.size, 0, 'an already-owned card is outside distinct collection progress')

const marketUnknown = cards.find((card) => card.rarity === '☆☆' && !getCardValue(card.card_id) && isTradable(card))
if (marketUnknown) {
  const unknownMain = new Map(complete)
  unknownMain.delete(marketUnknown.internal_id)
  assert.equal(getTradePotential(unknownMain, []).values.size, 0, 'missing market data cannot back a trade')
}
assert.equal(getTradePotential(complete, []).values.size, 0, 'a complete collection has no targets')

const reprint = allCards.find((card) => card.rarity === '◊' && getCardValue(card.card_id)?.same_as)
assert.ok(reprint)
const original = getCardByInternalId(reprint.internal_id)
assert.ok(original && original.card_id !== reprint.card_id)
const reprintMain = new Map(complete)
reprintMain.delete(original.internal_id)
const freeTrade = getTradePotential(reprintMain, [], undefined, { rarity: '◊', maxDust: 0 })
assert.ok(freeTrade.details.size > 0)
assert.ok([...freeTrade.details.values()].every((detail) => detail.target.card_id === original.card_id && detail.dust === 0))
assert.equal(getTradePotential(reprintMain, [], collectionFor([reprint], 1), { rarity: '◊' }).values.size, 0, 'an alt reprint already covers its original')

const tradePoints = getPackFrontier(tradeMain, { ...tradeScope, tradeValue: trade.values })
const directPoints = getPackFrontier(tradeMain, tradeScope)
assert.deepEqual(tradePoints, withFrontierTradePotential(directPoints, trade.values, '☆☆'))
assert.deepEqual(
  tradePoints.map(({ expectedNew }) => expectedNew),
  directPoints.map(({ expectedNew }) => expectedNew),
)
assert.ok(tradePoints.some((point) => point.expansionId === offer.expansion && point.tradePotential > 0))
checkFrontier(tradePoints)

const oneOffer = new Map([[offer.internal_id, tierWeight(rainbow)]])
const offerPoints = withFrontierTradePotential(directPoints, oneOffer, '☆☆')
for (const { expansion, pack } of openablePacks) {
  const point = offerPoints.find((candidate) => candidate.expansionId === expansion.id && candidate.packName === pack.name)
  assert.ok(point)
  const chance = pullRate([offer], expansion, pack, false)
  near(point.tradePotential, chance * tierWeight(rainbow), `${point.id}: a duplicate contributes its pull chance multiplied by the target value`)
}
console.log(`Real ☆☆ trade case passed (${offer.name} ${offer.card_id} → ${rainbow.name} ${rainbow.card_id})`)

type Spare = Parameters<typeof marginalTrades>[0][number]
type Need = Parameters<typeof marginalTrades>[1][number]

function bruteTradeValue(spares: Spare[], needs: Need[]) {
  const capacities = spares.map(({ capacity }) => capacity)
  function match(index: number): number {
    const need = needs[index]
    if (!need) {
      return 0
    }
    let best = match(index + 1)
    for (const [i, spare] of spares.entries()) {
      if (capacities[i] === 0 || Math.abs(need.score - spare.score) > FAIR_BAND) {
        continue
      }
      capacities[i]--
      best = Math.max(best, need.weight + match(index + 1))
      capacities[i]++
    }
    return best
  }
  return match(0)
}

function checkMarket(spares: Spare[], needs: Need[]) {
  const before = bruteTradeValue(spares, needs)
  const costs = lostTrades(spares, needs)
  const margins = marginalTrades(spares, needs)
  for (const [i, spare] of spares.entries()) {
    if (spare.capacity > 0) {
      const afterRemoval = bruteTradeValue(
        spares.map((s, j) => (i === j ? { ...s, capacity: s.capacity - 1 } : s)),
        needs,
      )
      const lost = costs.get(i)
      assert.equal(lost ? needs[lost.target].weight : 0, before - afterRemoval)
      if (lost) {
        assert.ok(Math.abs(needs[lost.partner].score - spare.score) <= FAIR_BAND)
      }
    }
    const margin = margins.get(i)
    const after = bruteTradeValue(
      spares.map((other, j) => (i === j ? { ...other, capacity: other.capacity + 1 } : other)),
      needs,
    )
    assert.equal(margin === undefined ? 0 : needs[margin.target].weight, after - before, `marginal gain in ${JSON.stringify({ spares, needs, i })}`)
    if (margin !== undefined) {
      assert.ok(Math.abs(needs[margin.partner].score - spare.score) <= FAIR_BAND, 'the new spare must be fair for its immediate trade partner')
    }
  }
}

// The new spare gets the high-tier card and the original spare moves to the low-tier card.
const swapSpares = [
  { score: 10, capacity: 1 },
  { score: 30, capacity: 0 },
]
const swapNeeds = [
  { score: 20, weight: 8 },
  { score: 0, weight: 2 },
]
assert.deepEqual(marginalTrades(swapSpares, swapNeeds).get(1), { target: 1, partner: 0 })
checkMarket(swapSpares, swapNeeds)

const [giveA, giveB, getA, getB] = allCards.filter((card) => card.rarity === '☆☆').slice(0, 4)
const networkFixture = {
  rarity: giveA.rarity,
  dust: shinedustCost['☆☆'],
  spares: swapSpares.map((spare, i) => ({ ...spare, card: [giveA, giveB][i] })),
  needs: swapNeeds.map((need, i) => ({ ...need, card: [getA, getB][i] })),
}
const initialNetwork = analyzeTradeNetwork(networkFixture)
assert.equal(initialNetwork.weight, 8)
assert.equal(initialNetwork.pairs.get(getA.internal_id), giveA.internal_id)
assert.deepEqual(tradeBottleneck(initialNetwork, { target: 0 }), { targets: [1, 0], inventory: [0], copies: 1, shortfall: 1 })
assert.deepEqual(duplicateTradeRoute(initialNetwork, 1), [
  { spare: 1, target: 0 },
  { spare: 0, target: 1 },
])

const alternativeNetwork = analyzeTradeNetwork(networkFixture, { copies: new Map([[giveB.internal_id, 1]]), acquired: new Set() })
assert.equal(alternativeNetwork.weight, 10)
assert.equal(tradeBottleneck(alternativeNetwork, { target: 0 }).shortfall, 0)
assert.equal(alternativeNetwork.pairs.get(getA.internal_id), giveB.internal_id)
assert.equal(alternativeNetwork.pairs.get(getB.internal_id), giveA.internal_id)
assert.equal(analyzeTradeNetwork(networkFixture, { copies: new Map([[giveA.internal_id, -1]]), acquired: new Set() }).weight, 0)
assert.equal(analyzeTradeNetwork(networkFixture, { copies: new Map(), acquired: new Set([getA.internal_id]) }).weight, 2)
assert.equal(analyzeTradeNetwork(networkFixture).weight, 8, 'scenarios preserve baseline inventory')
checkMarket(
  [{ score: 0, capacity: 0 }],
  [
    { score: FAIR_BAND, weight: 1 },
    { score: FAIR_BAND + 1, weight: 2 },
  ],
)

let seed = 76
function randomInt(max: number) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return Math.floor((seed / 2 ** 32) * max)
}

for (let trial = 0; trial < 750; trial++) {
  const spares = Array.from({ length: randomInt(5) }, () => ({ capacity: randomInt(3), score: randomInt(55) }))
  const needs = Array.from({ length: randomInt(7) }, () => ({ weight: 2 ** randomInt(4), score: randomInt(55) }))
  checkMarket(spares, needs)
}
console.log('Exhaustive marginal trade comparison passed for 752 small markets')

const midMain: Collection = new Map()
const midAlt: Collection = new Map()
for (const card of cards) {
  if (randomInt(100) < 45) {
    put(midMain, card, randomInt(100) < 75 ? 1 : 2 + randomInt(2))
  }
  if (randomInt(100) < 20) {
    put(midAlt, card, 1 + randomInt(3))
  }
}
const networkStart = performance.now()
for (const market of tradeMarkets(midMain, [], midAlt, {})) {
  const network = analyzeTradeNetwork(market)
  assert.equal(network.pairs.size, network.matches.size)
  assert.ok(network.pairs.size <= network.capacity)
}
console.log(`Bundled trade network and scenario checks passed (${(performance.now() - networkStart).toFixed(1)} ms)`)
const scored = measure('Mid-collection market scan', () => getTradePotential(midMain, [], midAlt))
assert.ok(scored.values.size > 0, 'the mixed fixture exercises the full market model')
for (const [id, value] of scored.values) {
  const give = getCardByInternalId(id)
  const detail = scored.details.get(id)
  assert.ok(give && detail)
  assert.ok(isTradable(give) && isTradable(detail.target) && isTradable(detail.partner))
  assert.equal(value, tierWeight(detail.target))
  assert.equal(give.rarity, detail.target.rarity)
  assert.equal(give.rarity, detail.partner.rarity)
  assert.ok((midMain.get(id)?.amount_owned ?? 0) > 0)
  assert.ok(!midMain.get(detail.target.internal_id)?.amount_owned && !midAlt.get(detail.target.internal_id)?.amount_owned)
}
const combined = measure('Mid-collection frontier with trade potential', () => getPackFrontier(midMain, { tradeValue: scored.values }))
checkFrontier(combined)
console.log(
  `Checked ${allCards.length} card prints, ${cards.length} identities, ${combined.length} packs and ${scored.values.size} additional spare opportunities`,
)

const jolteon = chooseCard((c) => c.card_id === 'B1-276', 'rainbow Jolteon ex')
const altStock = collectionFor([unfairOffer], 1)
const spares = collectionFor([jolteon], 2)
const [first, second] = planAltTrades(spares, [], altStock, [unfairOffer, offer])
assert.equal(first.back?.internal_id, jolteon.internal_id)
assert.ok(first.loss)
assert.notEqual(first.loss.target.internal_id, unfairOffer.internal_id)
assert.equal(second.back, undefined)
assert.equal(spares.get(jolteon.internal_id)?.amount_owned, 2)
assert.equal(planAltTrades(spares, [policy('☆☆', 2, 1)], altStock, [unfairOffer])[0].back, undefined)
const mixedPlan = measure('Alt trade plan', () =>
  planAltTrades(
    midMain,
    [],
    midAlt,
    cards.filter((c) => c.rarity === '☆☆' && midAlt.has(c.internal_id) && !midMain.has(c.internal_id)),
  ),
)
console.log('Alt swap checks passed', mixedPlan.length, 'rows')
