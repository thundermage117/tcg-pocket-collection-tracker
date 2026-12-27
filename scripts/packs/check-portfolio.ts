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

const [{ allCards, expansions }, { getPackFrontier }, { cardChance }, { tierWeight }, portfolio] = await Promise.all([
  import('../../frontend/src/lib/CardsDB.ts'),
  import('../../frontend/src/lib/packFrontier.ts'),
  import('../../frontend/src/lib/packSim.ts'),
  import('../../frontend/src/lib/packValue.ts'),
  import('../../frontend/src/lib/packPortfolio.ts'),
]).finally(() => {
  globalThis.fetch = originalFetch
  assetHooks.deregister()
})

const { evaluatePortfolio, makePortfolioPool, portfolioCandidates, portfolioMarginals, portfolioOdds, portfolioPreference, recommendPortfolio } = portfolio
const cards = allCards.slice(0, 3)
const synthetic = {
  cards,
  weights: [1, 4, 0],
  pulls: [
    [
      { index: 0, chance: 0.5 },
      { index: 1, chance: 0.25 },
    ],
    [
      { index: 0, chance: 0.5 },
      { index: 2, chance: 1 },
    ],
  ],
}
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)
portfolioOdds(synthetic, [1, 1]).forEach((actual, index) => {
  close(actual, [0.75, 0.25, 1][index])
})
assert.deepEqual(evaluatePortfolio(synthetic, [0, 0]), { counts: [0, 0], expectedNew: 0, value: 0 })
close(evaluatePortfolio(synthetic, [1, 1]).value, 1.75)
close(portfolioMarginals(synthetic, evaluatePortfolio(synthetic, [1, 1]))[1].expectedNew, 0.125)
close(evaluatePortfolio(synthetic, [1000, 1000]).expectedNew, 3)

const all = getPackFrontier(new Map())
const apex = all.filter((pack) => pack.expansionId === 'A1')
const expansion = expansions.find((item) => item.id === 'A1')
assert.ok(expansion)
const pool = makePortfolioPool(apex)
for (const scenario of [
  [0, 0, 30],
  [10, 10, 10],
  [6, 9, 15],
]) {
  const byBooster = new Map(['Mewtwo', 'Charizard', 'Pikachu'].map((name, index) => [name, scenario[index]]))
  const countFor = (name: string) => [...byBooster].find(([key]) => name.toLowerCase().includes(key.toLowerCase()))?.[1] ?? 0
  const counts = apex.map((pack) => countFor(pack.packName))
  assert.equal(
    counts.reduce((sum, count) => sum + count, 0),
    30,
  )
  const actual = evaluatePortfolio(pool, counts)
  const distinct = new Set<number>()
  let unique = 0
  let value = 0
  for (const card of allCards.filter((card) => card.expansion === 'A1')) {
    if (distinct.has(card.internal_id)) {
      continue
    }
    distinct.add(card.internal_id)
    const acquired =
      1 -
      expansion.packs.reduce((miss, pack) => {
        const count = countFor(pack.name)
        return count ? miss * (1 - cardChance(expansion, pack, card)) ** count : miss
      }, 1)
    unique += acquired
    value += acquired * tierWeight(card)
  }
  close(actual.expectedNew, unique)
  close(actual.value, value)
  console.log(`Genetic Apex [Mewtwo/Charizard/Pikachu] ${scenario.join('/')} — ${unique.toFixed(2)} distinct, ${value.toFixed(2)} tier value`)
}

const exact = portfolioCandidates(pool, [0, 5, 30])
assert.equal(exact.get(0)?.points.length, 1)
const thirty = exact.get(30)
assert.ok(thirty?.exact)
assert.equal(thirty.points.length, 496)
const points = exact.get(5)?.points ?? []
assert.equal(points.length, 21)
for (const preference of [0, 0.5, 1]) {
  const picked = recommendPortfolio(points, preference)
  assert.ok(picked)
  const { score } = portfolioPreference(points, preference)
  close(score(picked), Math.max(...points.map(score)))
  const frontier = points.filter(
    (p) => !points.some((q) => q.value >= p.value && q.expectedNew >= p.expectedNew && (q.value > p.value || q.expectedNew > p.expectedNew)),
  )
  const x = frontier.map((p) => p.expectedNew)
  const y = frontier.map((p) => p.value)
  const loss = (p: typeof picked) =>
    Math.max(
      ((1 - preference) * (Math.max(...x) - p.expectedNew)) / (Math.max(...x) - Math.min(...x) || 1),
      (preference * (Math.max(...y) - p.value)) / (Math.max(...y) - Math.min(...y) || 1),
    )
  close(loss(picked), Math.min(...frontier.map(loss)))
}
const complete = new Map(
  allCards.map((card) => [
    card.internal_id,
    { email: '', internal_id: card.internal_id, amount_owned: 1, amount_wanted: null, collected: true, created_at: new Date(0), updated_at: new Date(0) },
  ]),
)
const completePool = makePortfolioPool(getPackFrontier(complete))
assert.equal(completePool.cards.length, 0)
const missing = pool.cards[0]
complete.delete(missing.internal_id)
const nearlyComplete = makePortfolioPool(getPackFrontier(complete))
assert.deepEqual(
  nearlyComplete.cards.map((card) => card.internal_id),
  [missing.internal_id],
)
const fullPool = makePortfolioPool(all)
const start = performance.now()
const sample = portfolioCandidates(fullPool, [1, 5, 10, 20, 30, 50, 100])
assert.ok(sample.get(1)?.exact)
assert.equal(sample.get(100)?.exact, false)
assert.equal(
  recommendPortfolio(sample.get(100)?.points ?? [], 0.5)?.counts.reduce((sum, count) => sum + count, 0),
  100,
)
console.log(`All openable boosters, seven budgets — ${(performance.now() - start).toFixed(1)} ms`)
