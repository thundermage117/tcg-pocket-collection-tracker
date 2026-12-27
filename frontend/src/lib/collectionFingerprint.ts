import type { Card, Expansion } from '@/types'

export const fullTurn = Math.PI * 2
export const startingAngle = -Math.PI / 2

export interface FingerprintRing {
  expansion: Expansion
  cards: Card[]
  inner: number
  outer: number
  seriesStart: boolean
}

// Give each catalog printing the same geometric area before adding the visual separators.
// Reprints remain visible in their own expansions and use their shared inventory ID.
export function fingerprintRings(cards: readonly Card[], expansions: readonly Expansion[]): FingerprintRing[] {
  const byExpansion = Object.groupBy(cards, (card) => card.expansion)
  const populated = expansions.filter((expansion) => byExpansion[expansion.id]?.length)
  const total = populated.reduce((sum, expansion) => sum + (byExpansion[expansion.id]?.length ?? 0), 0)
  let consumed = 0
  let series = ''
  const radius = (count: number) => Math.sqrt(0.25 ** 2 + (1 - 0.25 ** 2) * (count / total))
  return populated.map((expansion) => {
    const entries = (byExpansion[expansion.id] ?? []).sort((a, b) => a.card_id.localeCompare(b.card_id, 'en', { numeric: true }))
    const inner = radius(consumed)
    consumed += entries.length
    const nextSeries = expansion.id.charAt(0)
    const seriesStart = series !== nextSeries
    series = nextSeries
    return { expansion, cards: entries, inner, outer: radius(consumed), seriesStart }
  })
}

export function fingerprintHit(rings: readonly FingerprintRing[], x: number, y: number) {
  const radius = Math.hypot(x, y)
  const ring = rings.find((entry) => radius >= entry.inner && radius < entry.outer)
  if (!ring) {
    return
  }
  const phase = (Math.atan2(y, x) - startingAngle + fullTurn) % fullTurn
  const index = Math.min(ring.cards.length - 1, Math.floor((phase / fullTurn) * ring.cards.length))
  return { ring, index }
}

export interface FingerprintCamera {
  x: number
  y: number
  zoom: number
}

export interface FingerprintPoint {
  x: number
  y: number
}

export const baseFingerprintCamera: FingerprintCamera = { x: 0, y: 0, zoom: 1 }

/** Start and end anchors are normalized viewport coordinates relative to its centre. */
export function moveFingerprintCamera(camera: FingerprintCamera, factor: number, from: FingerprintPoint, to: FingerprintPoint = from): FingerprintCamera {
  const zoom = Math.min(28, Math.max(1, camera.zoom * factor))
  if (zoom === 1) {
    return baseFingerprintCamera
  }
  const ratio = zoom / camera.zoom
  return { zoom, x: to.x - (from.x - camera.x) * ratio, y: to.y - (from.y - camera.y) * ratio }
}
