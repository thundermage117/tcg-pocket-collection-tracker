import { lostTrades, type Market, marginalTrades, matchTrades } from '@/lib/packTrade'

export interface TradeScenario {
  copies: ReadonlyMap<number, number>
  acquired: ReadonlySet<number>
}

export const emptyTradeScenario: TradeScenario = { copies: new Map(), acquired: new Set() }

export function analyzeTradeNetwork(market: Market, scenario = emptyTradeScenario) {
  const spares = market.spares.map((spare) => ({
    ...spare,
    capacity: Math.max(0, spare.capacity + (scenario.copies.get(spare.card.internal_id) ?? 0)),
  }))
  const needs = market.needs.filter((need) => !scenario.acquired.has(need.card.internal_id))
  const matching = matchTrades(spares, needs)
  const { assigned, edges } = matching
  const gain = marginalTrades(spares, needs, matching)
  const loss = lostTrades(spares, needs, matching)
  const matches = new Map<number, number>()
  const adjacent = spares.map(() => [] as number[])
  for (const [j, indices] of edges.entries()) {
    for (const i of indices) {
      adjacent[i].push(j)
    }
  }
  for (const [i, targets] of assigned.entries()) {
    for (const j of targets) {
      matches.set(j, i)
    }
  }
  const pairs = new Map([...matches].map(([j, i]) => [needs[j].card.internal_id, spares[i].card.internal_id]))
  return {
    ...market,
    spares,
    needs,
    edges,
    adjacent,
    assigned,
    matches,
    pairs,
    capacity: spares.reduce((sum, spare) => sum + spare.capacity, 0),
    weight: [...matches.keys()].reduce((sum, j) => sum + needs[j].weight, 0),
    gain,
    loss,
  }
}

type Network = ReturnType<typeof analyzeTradeNetwork>

/** Find the unmatched targets that depend on the focus, then trace every spare they can displace. */
export function tradeBottleneck(network: Network, focus: { spare: number } | { target: number }) {
  const { adjacent, edges, matches, spares, assigned } = network
  const starts = 'target' in focus ? [focus.target] : spares[focus.spare].capacity > 0 ? adjacent[focus.spare] : []
  const reverse = new Set(starts)
  const roots: number[] = []
  for (const target of reverse) {
    const owner = matches.get(target)
    if (owner === undefined) {
      if (edges[target].some((i) => spares[i].capacity > 0)) {
        roots.push(target)
      }
      continue
    }
    for (const need of adjacent[owner]) {
      reverse.add(need)
    }
  }
  const targets = new Set(roots)
  const inventory = new Set<number>()
  for (const target of targets) {
    for (const spare of edges[target]) {
      if (!spares[spare].capacity || inventory.has(spare)) {
        continue
      }
      inventory.add(spare)
      for (const displaced of assigned[spare]) {
        targets.add(displaced)
      }
    }
  }
  const copies = [...inventory].reduce((sum, i) => sum + spares[i].capacity, 0)
  return { targets: [...targets], inventory: [...inventory], copies, shortfall: targets.size - copies }
}

/** New pairings along an augmenting path, starting with the extra copy. */
export function duplicateTradeRoute(network: Network, spare: number) {
  const gain = network.gain.get(spare)
  if (!gain) {
    return []
  }
  const queue = new Map<number, { previous: number; spare: number } | undefined>([[gain.target, undefined]])
  const visited = new Set<number>()
  for (const [target] of queue) {
    for (const i of network.edges[target]) {
      if (i === spare) {
        const route = [{ spare, target }]
        let step = queue.get(target)
        while (step) {
          route.push({ spare: step.spare, target: step.previous })
          step = queue.get(step.previous)
        }
        return route
      }
      if (!visited.has(i)) {
        visited.add(i)
        for (const displacement of network.assigned[i]) {
          if (!queue.has(displacement)) {
            queue.set(displacement, { previous: target, spare: i })
          }
        }
      }
    }
  }
  return []
}
