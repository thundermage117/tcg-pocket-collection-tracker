import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { expansions } from '@/lib/CardsDB'
import type { FrontierPack } from '@/lib/packFrontier'
import { getCardNameByLang } from '@/lib/utils'
import { packArtworkUrl } from '@/pages/overview/components/BestPackCard'
import './packEfficiencyChart.css'

interface Props {
  points: readonly FrontierPack[]
  recommendedId?: string
  selectedId?: string
  onSelect: (id: string) => void
  includeTrade: boolean
}

interface Point {
  pack: FrontierPack
  x: number
  y: number
}

interface Group {
  anchor: Point
  points: Point[]
}

const metric = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 })
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumSignificantDigits: 3 })

function ticksFor(max: number, intervals: number) {
  const raw = Math.max(max, max === 0 ? 1 : 0) / intervals
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor >= raw / power) ?? 10) * power
  const count = Math.ceil(max / step) || intervals
  const limit = count * step
  return { limit: Math.max(limit, max * 1.08), ticks: Array.from({ length: count + 1 }, (_, index) => step * index) }
}

// Keep every mark at its true coordinates. A shared hit target lets users reach marks that are too close to tap individually.
function groupPoints(points: Point[], radius: number) {
  const groups: Group[] = []
  for (const point of points.toSorted((a, b) => Number(b.pack.efficient) - Number(a.pack.efficient))) {
    const group = groups.find(({ anchor }) => Math.hypot(anchor.x - point.x, anchor.y - point.y) < radius)
    if (group) {
      group.points.push(point)
    } else {
      groups.push({ anchor: point, points: [point] })
    }
  }
  return groups
}

const position = ({ x, y }: Point) => ({ transform: `translate(${x}px, ${y}px)` })

function PackPreview({ pack, includeTrade, onClose }: { pack: FrontierPack; includeTrade: boolean; onClose?: () => void }) {
  const { t, i18n } = useTranslation(['common/packs', 'common/sets'])
  const source = expansions.find((expansion) => expansion.id === pack.expansionId)?.packs.find((entry) => entry.name === pack.packName)
  const artwork = source && packArtworkUrl(source)
  const drivers = [
    { label: 'Completion', driver: pack.newDrivers[0] },
    { label: 'Missing value', driver: pack.valueDrivers[0] },
    ...(includeTrade ? [{ label: 'Trade value', driver: pack.tradeDrivers[0] }] : []),
  ]

  return (
    <>
      <div className="pack-efficiency-preview-header" style={{ backgroundImage: `radial-gradient(ellipse at 98% 65%, ${pack.color}65, transparent 63%)` }}>
        <div>
          <p>{t(pack.expansionName, { ns: 'common/sets' })}</p>
          <strong>{t(pack.packName, { ns: 'common/packs' })}</strong>
        </div>
        {artwork && <img src={artwork} alt="" decoding="async" />}
        {onClose && (
          <button type="button" className="pack-efficiency-preview-close" onClick={onClose} aria-label="Close pack details">
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <dl className="pack-efficiency-preview-metrics">
        <div>
          <dt>New / pack</dt>
          <dd>{metric.format(pack.expectedNew)}</dd>
        </div>
        <div>
          <dt>Value / pack</dt>
          <dd>{metric.format(pack.value)}</dd>
        </div>
        <div>
          <dt>Odds of ≥1 new</dt>
          <dd>{percent.format(pack.perPack)}</dd>
        </div>
      </dl>
      {includeTrade && (
        <p className="pack-efficiency-preview-value">
          {metric.format(pack.weighted)} missing value + {metric.format(pack.tradePotential)} trade value
        </p>
      )}
      {drivers.some(({ driver }) => driver) && (
        <dl className="pack-efficiency-preview-drivers">
          {drivers.map(
            ({ label, driver }) =>
              driver && (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{getCardNameByLang(driver.card, i18n.language)}</dd>
                  <dd title={`${percent.format(driver.chance)} odds per pack · ${percent.format(driver.share)} of this score`}>
                    {percent.format(driver.chance)}
                  </dd>
                </div>
              ),
          )}
        </dl>
      )}
    </>
  )
}

export function PackEfficiencyChart({ points, recommendedId, selectedId, onSelect, includeTrade }: Props) {
  const { t } = useTranslation(['common/packs', 'common/sets'])
  const plotRef = useRef<HTMLDivElement>(null)
  const chooserRef = useRef<HTMLDivElement>(null)
  const focusChooser = useRef(false)
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const chartId = useId()
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hoverId, setHoverId] = useState<string>()
  const [nearest, setNearest] = useState<string>()
  const [focusId, setFocusId] = useState<string>()
  const [openId, setOpenId] = useState<string>()

  useEffect(() => {
    const plot = plotRef.current
    if (!plot) {
      return
    }
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(plot)
    return () => {
      observer.disconnect()
      clearTimeout(hoverTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!openId) {
      return
    }
    if (focusChooser.current) {
      chooserRef.current?.querySelector('button')?.focus()
      focusChooser.current = false
    }
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('[data-pack-chart-control]')) {
        setOpenId(undefined)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [openId])

  const { width, height } = size
  const compact = width < 460
  const left = compact ? 43 : 55
  const right = width - 21
  const top = 14
  const bottom = height - 30
  const xAxis = ticksFor(Math.max(0, ...points.map((p) => p.expectedNew)), compact ? 4 : 6)
  const yAxis = ticksFor(Math.max(0, ...points.map((p) => p.value)), 5)
  const x = (value: number) => left + (value / xAxis.limit) * (right - left)
  const y = (value: number) => bottom - (value / yAxis.limit) * (bottom - top)
  const positioned = width > 0 ? points.map((pack) => ({ pack, x: x(pack.expectedNew), y: y(pack.value) })) : []
  const frontier = positioned.filter(({ pack }) => pack.efficient).toSorted((a, b) => a.x - b.x || a.y - b.y)
  const recommendation = positioned.find((point) => point.pack.id === recommendedId)
  const selected = positioned.find((point) => point.pack.id === selectedId)
  // Reserve the space on the chart for actual points if an inline name would cover one.
  const fitsName =
    recommendation &&
    !compact &&
    !positioned.some((p) => {
      const dx = (p.x - recommendation.x) * (recommendation.x > width / 2 ? -1 : 1)
      return dx > 0 && dx < Math.min(166, t(recommendation.pack.packName, { ns: 'common/packs' }).length * 7 + 30) && Math.abs(p.y - recommendation.y) < 21
    })
  const groups = groupPoints(positioned, compact ? 30 : 22)
  const activeGroup = [openId, hoverId, focusId].map((id) => groups.find(({ anchor }) => anchor.pack.id === id)).find((group) => group !== undefined)
  const activePoint =
    (!openId && hoverId ? activeGroup?.points.find(({ pack }) => pack.id === nearest) : undefined) ??
    activeGroup?.points.find(({ pack }) => pack.id === selectedId) ??
    activeGroup?.points.find(({ pack }) => pack.id === recommendedId) ??
    activeGroup?.anchor
  const pinned = openId !== undefined && activeGroup?.anchor.pack.id === openId
  const chooserOpen = pinned && (activeGroup?.points.length ?? 0) > 1
  const previewWidth = Math.min(276, width - 16)
  const previewAbove = (activeGroup?.anchor.y ?? 0) > height / 2
  const previewX = Math.max(8, Math.min(width - previewWidth - 8, (activeGroup?.anchor.x ?? 0) - previewWidth / 2))
  const nameOf = (pack: FrontierPack) => t(pack.packName, { ns: 'common/packs' })
  const expansionOf = (pack: FrontierPack) => t(pack.expansionName, { ns: 'common/sets' })

  const clearPreview = (restoreFocus = false) => {
    clearTimeout(hoverTimer.current)
    if (restoreFocus && activeGroup) {
      document.getElementById(`${chartId}-${activeGroup.anchor.pack.id}`)?.focus()
    }
    setHoverId(undefined)
    setFocusId(undefined)
    setOpenId(undefined)
  }
  const leavePreview = () => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setHoverId(undefined), 180)
  }

  return (
    <figure className="pack-efficiency-chart" aria-label="Pack efficiency scatterplot" aria-describedby={`${chartId}-key`}>
      <div className="pack-efficiency-axis-title">{includeTrade ? 'Missing + trade value / pack' : 'Tier-weighted missing value / pack'}</div>
      <div ref={plotRef} className="pack-efficiency-plot">
        {width > 0 && (
          <svg className="pack-efficiency-grid" width={width} height={height} aria-hidden="true">
            {xAxis.ticks.map((tick) => (
              <g key={tick}>
                <line x1={x(tick)} x2={x(tick)} y1={top} y2={bottom} />
                <text x={x(tick)} y={bottom + 20} textAnchor="middle">
                  {metric.format(tick)}
                </text>
              </g>
            ))}
            {yAxis.ticks.map((tick) => (
              <g key={tick}>
                <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} />
                <text x={left - 10} y={y(tick)} textAnchor="end" dominantBaseline="middle">
                  {metric.format(tick)}
                </text>
              </g>
            ))}
            <path d={`M${left},${top} V${bottom} H${right}`} />
          </svg>
        )}
        {recommendation && (
          <span
            className="pack-efficiency-guides"
            aria-hidden="true"
            style={{ left, bottom: height - bottom, width: recommendation.x - left, height: bottom - recommendation.y }}
          >
            {fitsName && (
              <span
                className="pack-efficiency-name"
                style={{ [recommendation.x > width / 2 ? 'right' : 'left']: recommendation.x > width / 2 ? 16 : 'calc(100% + 16px)' }}
              >
                {nameOf(recommendation.pack)}
              </span>
            )}
          </span>
        )}
        {includeTrade && selected && y(selected.pack.weighted) - selected.y > 8 && (
          <span className="pack-efficiency-lift" aria-hidden="true" style={{ ...position(selected), height: y(selected.pack.weighted) - selected.y }} />
        )}
        {(recommendedId ? frontier : []).slice(1).map((point, index) => {
          const start = frontier[index]
          const dx = point.x - start.x
          const dy = point.y - start.y
          return (
            <span
              key={`${start.pack.id}:${point.pack.id}`}
              aria-hidden="true"
              className="pack-efficiency-segment"
              style={{ width: Math.hypot(dx, dy), transform: `translate(${start.x}px, ${start.y}px) rotate(${Math.atan2(dy, dx)}rad)` }}
            />
          )
        })}
        {positioned.map((point) => (
          <span
            key={point.pack.id}
            className="pack-efficiency-mark"
            data-efficient={(recommendedId && point.pack.efficient) || undefined}
            data-selected={point.pack.id === selectedId || undefined}
            data-recommended={point.pack.id === recommendedId || undefined}
            aria-hidden="true"
            style={position(point)}
          />
        ))}
        {groups.map(({ anchor, points: nearby }) => {
          const id = anchor.pack.id
          const clustered = nearby.length > 1
          const description = `${nameOf(anchor.pack)} · ${expansionOf(anchor.pack)}. ${metric.format(anchor.pack.expectedNew)} expected new cards, ${metric.format(anchor.pack.value)} value per pack. ${percent.format(anchor.pack.perPack)} chance of at least one new card.${anchor.pack.efficient ? ' On the efficient frontier.' : ''}${id === recommendedId ? ' Recommended.' : ''}`
          return (
            <button
              key={id}
              id={`${chartId}-${id}`}
              type="button"
              className="pack-efficiency-target"
              style={position(anchor)}
              data-pack-chart-control
              aria-label={clustered ? `${nearby.length} packs near ${nameOf(anchor.pack)}. Open to choose a pack.` : description}
              aria-expanded={openId === id}
              aria-controls={activeGroup?.anchor.pack.id === id ? `${chartId}-preview` : undefined}
              aria-pressed={clustered ? undefined : id === selectedId}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') {
                  clearTimeout(hoverTimer.current)
                  setHoverId(id)
                }
              }}
              onPointerMove={(event) => {
                if (event.pointerType !== 'mouse' || !clustered || openId) {
                  return
                }
                const bounds = event.currentTarget.getBoundingClientRect()
                const px = event.clientX - bounds.left - bounds.width / 2 + anchor.x
                const py = event.clientY - bounds.top - bounds.height / 2 + anchor.y
                const distance = (p: Point) => Math.hypot(px - p.x, py - p.y)
                setNearest(nearby.reduce((a, b) => (distance(a) <= distance(b) ? a : b)).pack.id)
              }}
              onPointerLeave={leavePreview}
              onFocus={(event) => {
                if (event.currentTarget.matches(':focus-visible')) {
                  setFocusId(id)
                }
              }}
              onBlur={() => setFocusId(undefined)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  clearPreview()
                }
              }}
              onClick={(event) => {
                if (!clustered) {
                  onSelect(id)
                }
                focusChooser.current = clustered && event.detail === 0 && openId !== id
                setOpenId((current) => (current === id ? undefined : id))
              }}
            >
              {nearby.slice(1).map((point) => (
                <span
                  key={point.pack.id}
                  className="pack-efficiency-member-target"
                  style={{ left: point.x - anchor.x, top: point.y - anchor.y }}
                  aria-hidden="true"
                />
              ))}
              {clustered && (
                <span className="pack-efficiency-count" aria-hidden="true">
                  {nearby.length}
                </span>
              )}
            </button>
          )
        })}
        {activeGroup && activePoint && (
          <div
            id={`${chartId}-preview`}
            className="pack-efficiency-preview"
            style={{
              left: previewX,
              width: previewWidth,
              ...(previewAbove ? { bottom: height - activeGroup.anchor.y + 20 } : { top: activeGroup.anchor.y + 20 }),
            }}
            data-pack-chart-control
            onPointerEnter={() => clearTimeout(hoverTimer.current)}
            onPointerLeave={leavePreview}
          >
            <PackPreview pack={activePoint.pack} includeTrade={includeTrade} onClose={pinned ? () => clearPreview(true) : undefined} />
            {activeGroup.points.length > 1 && (
              <div ref={chooserRef} className="pack-efficiency-chooser">
                <p>{activeGroup.points.length} packs close together</p>
                {chooserOpen && (
                  <ul>
                    {activeGroup.points.map(({ pack }) => (
                      <li key={pack.id}>
                        <button
                          type="button"
                          aria-label={`${nameOf(pack)} · ${expansionOf(pack)}${pack.id === recommendedId ? ' · Recommended' : ''}`}
                          aria-pressed={selectedId === pack.id}
                          onClick={() => onSelect(pack.id)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                              clearPreview(true)
                            }
                          }}
                        >
                          <span>{nameOf(pack)}</span>
                          <small>{pack.expansionId}</small>
                          {pack.id === recommendedId && (
                            <span className="pack-efficiency-chooser-star" aria-hidden="true">
                              ★
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="pack-efficiency-axis-title pack-efficiency-axis-title-x">Expected distinct missing cards / pack</div>
      <figcaption id={`${chartId}-key`} className="pack-efficiency-key">
        <span className="pack-efficiency-key-frontier" title="No other pack gives as much on both axes and more on at least one">
          Efficient frontier
        </span>
        {recommendedId && <span className="pack-efficiency-key-recommended">Recommended</span>}
        <span className="pack-efficiency-key-other">Other packs</span>
        {includeTrade && selected && y(selected.pack.weighted) - selected.y > 8 && <span className="pack-efficiency-key-lift">Trade potential</span>}
      </figcaption>
    </figure>
  )
}
