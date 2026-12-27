import type { FrontierPack } from '@/lib/packFrontier'

export interface PortfolioPoint {
  counts: number[]
  expectedNew: number
  value: number
}

export interface PortfolioPool {
  pulls: { index: number; chance: number }[][]
  cards: FrontierPack['newDrivers'][number]['card'][]
  weights: number[]
}

export function makePortfolioPool(packs: readonly FrontierPack[]): PortfolioPool {
  const cards: PortfolioPool['cards'] = []
  const weights: number[] = []
  const indexes = new Map<number, number>()
  const pulls = packs.map((pack) => {
    const weighted = new Map(pack.valueDrivers.map((driver) => [driver.card.internal_id, driver.contribution]))
    return pack.newDrivers.map(({ card, chance }) => {
      let index = indexes.get(card.internal_id)
      if (index === undefined) {
        index = cards.length
        indexes.set(card.internal_id, index)
        cards.push(card)
        weights.push((weighted.get(card.internal_id) ?? 0) / chance)
      }
      return { index, chance }
    })
  })
  return { pulls, cards, weights }
}

export function portfolioOdds(pool: PortfolioPool, counts: readonly number[]) {
  const logMiss = new Float64Array(pool.cards.length)
  pool.pulls.forEach((pulls, booster) => {
    const count = counts[booster]
    if (count > 0) {
      for (const { index, chance } of pulls) {
        logMiss[index] += count * Math.log1p(-chance)
      }
    }
  })
  return logMiss.map((miss) => -Math.expm1(miss))
}

export function evaluatePortfolio(pool: PortfolioPool, counts: number[]): PortfolioPoint {
  let expectedNew = 0
  let value = 0
  portfolioOdds(pool, counts).forEach((probability, index) => {
    expectedNew += probability
    value += probability * pool.weights[index]
  })
  return { counts, expectedNew, value }
}

function stateCount(budget: number, boosters: number, limit: number) {
  let states = 1
  const k = Math.min(budget, boosters - 1)
  for (let j = 1; j <= k && states <= limit; j++) {
    states = (states * (budget + boosters - j)) / j
  }
  return Math.round(states)
}

function enumerate(pool: PortfolioPool, budget: number) {
  const points: PortfolioPoint[] = []
  const counts = pool.pulls.map(() => 0)
  function visit(index: number, remaining: number) {
    if (index === counts.length - 1) {
      counts[index] = remaining
      points.push(evaluatePortfolio(pool, [...counts]))
      return
    }
    for (let count = 0; count <= remaining; count++) {
      counts[index] = count
      visit(index + 1, remaining - count)
    }
  }
  visit(0, budget)
  return points
}

function greedyPaths(pool: PortfolioPool, budget: number, interested: ReadonlySet<number>) {
  const initialNew = Math.max(...pool.pulls.map((pulls) => pulls.reduce((sum, { chance }) => sum + chance, 0))) || 1
  const initialQuality = Math.max(...pool.pulls.map((pulls) => pulls.reduce((sum, { index, chance }) => sum + pool.weights[index] * chance, 0))) || 1
  const candidates = new Map<number, PortfolioPoint[]>()
  for (let step = 0; step <= 8; step++) {
    const quality = step / 8
    const weights = pool.weights.map((weight) => (1 - quality) / initialNew + (quality * weight) / initialQuality)
    const miss = new Float64Array(pool.weights.length).fill(1)
    const counts = pool.pulls.map(() => 0)
    for (let n = 1; n <= budget; n++) {
      let best = 0
      let gain = -1
      pool.pulls.forEach((pulls, booster) => {
        let marginal = 0
        for (const { index, chance } of pulls) {
          marginal += miss[index] * chance * weights[index]
        }
        if (marginal > gain) {
          gain = marginal
          best = booster
        }
      })
      counts[best]++
      for (const { index, chance } of pool.pulls[best]) {
        miss[index] *= 1 - chance
      }
      if (interested.has(n)) {
        const entry = evaluatePortfolio(pool, [...counts])
        candidates.set(n, [...(candidates.get(n) ?? []), entry])
      }
    }
  }
  return candidates
}

function pareto(points: PortfolioPoint[]) {
  let maxQuality = -Infinity
  const frontier = []
  for (const point of points.toSorted((a, b) => b.expectedNew - a.expectedNew || b.value - a.value)) {
    if (point.value > maxQuality) {
      frontier.push({ ...point, efficient: true })
      maxQuality = point.value
    }
  }
  return frontier
}

export function portfolioPreference(points: PortfolioPoint[], preference: number) {
  const frontier = pareto(points)
  const maxNew = frontier[0]?.expectedNew ?? 0
  const maxValue = frontier.at(-1)?.value ?? 0
  const rangeNew = maxNew - (frontier.at(-1)?.expectedNew ?? 0) || 1
  const rangeValue = maxValue - (frontier[0]?.value ?? 0) || 1
  const quality = Math.min(1, Math.max(0, preference))
  const compare = (point: PortfolioPoint) => {
    const completion = ((maxNew - point.expectedNew) / rangeNew) * (1 - quality)
    const chase = ((maxValue - point.value) / rangeValue) * quality
    return { distance: Math.max(completion, chase), sum: completion + chase }
  }
  const recommendation = frontier.map((point) => ({ point, ...compare(point) })).sort((a, b) => a.distance - b.distance || a.sum - b.sum)[0]?.point
  return { recommendation, score: (point: PortfolioPoint) => -compare(point).distance }
}

export function recommendPortfolio(points: PortfolioPoint[], preference: number) {
  return portfolioPreference(points, preference).recommendation
}

export function portfolioCandidates(pool: PortfolioPool, requestedBudgets: number[], exactLimit = 6000) {
  const budgets = [...new Set(requestedBudgets)]
  const boosters = pool.pulls.length
  const approximate = new Set(budgets.filter((budget) => boosters > 0 && stateCount(budget, boosters, exactLimit) > exactLimit))
  const greedy = approximate.size ? greedyPaths(pool, Math.max(...approximate), approximate) : new Map<number, PortfolioPoint[]>()
  return new Map(
    budgets.map((budget) => {
      const exact = !approximate.has(budget)
      const points = boosters ? (exact ? enumerate(pool, budget) : (greedy.get(budget) ?? [])) : [evaluatePortfolio(pool, [])]
      // Include all concentrated allocations so the recommendation always considers these baselines.
      if (!exact) {
        for (let booster = 0; booster < boosters; booster++) {
          points.push(
            evaluatePortfolio(
              pool,
              pool.pulls.map((_, index) => (index === booster ? budget : 0)),
            ),
          )
        }
      }
      return [budget, { exact, points }]
    }),
  )
}

export function portfolioMarginals(pool: PortfolioPool, point: PortfolioPoint) {
  const odds = portfolioOdds(pool, point.counts)
  return pool.pulls.map((pulls) => {
    let expectedNew = 0
    let value = 0
    for (const { index, chance } of pulls) {
      const gain = (1 - odds[index]) * chance
      expectedNew += gain
      value += gain * pool.weights[index]
    }
    return { expectedNew, value }
  })
}
