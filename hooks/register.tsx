import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Row, Snapshot, Spend } from '../types'

const PANE = 'tokenpilot'
const TITLE = 'TokenPilot'
const API = 'http://localhost:5001'
const TENANT = 'local'
const POLL_MS = 60_000
const COLUMNS = 52
const DAYS = 30
const TOP = 4
/** The savings line shows only above this many dollars a month. */
const MIN_SAVINGS_USD = 10

const snapshot = atom({ plugin: 'tokenpilot', key: 'snapshot' } as const, null)

// ---------------------------------------------------------------- dates and numbers

const pad = (n: number) => String(n).padStart(2, '0')
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const daysBefore = (now: number, n: number) => {
  const d = new Date(now)
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() - n)
  return d
}
const dayDiff = (fromIso: string, toIso: string) =>
  Math.round((Date.parse(`${toIso}T12:00:00`) - Date.parse(`${fromIso}T12:00:00`)) / 86_400_000)

const money = (usd: number) => `$${usd.toFixed(2)}`
const shortMoney = (usd: number) => (usd >= 100 ? `$${Math.round(usd)}` : `$${usd.toFixed(2)}`)
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const BARS = '▁▂▃▄▅▆▇█'
const sparkline = (values: number[]) => {
  const max = Math.max(...values)
  if (!(max > 0)) return '▁'.repeat(values.length)
  return values.map(v => BARS[Math.min(7, Math.round((v / max) * 7))]).join('')
}

// Categorical slots 1-4 (blue, orange, aqua, yellow), validated for CVD and contrast on a dark
// surface; what is left of the total ("other") is the theme's neutral gray.
const SLOTS = ['#338ced', '#e76624', '#00a888', '#d28e05'] as const
const OTHER = 'inactive'

// Colour follows the entity, not its rank: a label keeps its slot while it stays in the list.
const slotMaps = new Map<string, Map<string, number>>()
const colorsFor = (list: string, labels: string[]): string[] => {
  const map = slotMaps.get(list) ?? new Map<string, number>()
  for (const label of [...map.keys()]) if (!labels.includes(label)) map.delete(label)
  for (const label of labels) {
    if (map.has(label)) continue
    const used = new Set(map.values())
    const free = SLOTS.findIndex((_, i) => !used.has(i))
    if (free >= 0) map.set(label, free)
  }
  slotMaps.set(list, map)
  return labels.map(label => SLOTS[map.get(label) ?? 0] ?? SLOTS[0])
}

type Segment = { color: string; cells: number; share: number }

/** Splits `width` cells by share (largest remainder); every non-empty share gets a cell. */
const segments = (values: number[], colors: string[], total: number, width: number): Segment[] => {
  const other = Math.max(0, total - values.reduce((a, b) => a + b, 0))
  const all = [...values, other]
  const shares = all.map(v => (total > 0 ? v / total : 0))
  const exact = shares.map(sh => sh * width)
  const cells = exact.map(x => Math.floor(x))
  for (let i = 0; i < cells.length; i++) if (shares[i]! > 0 && cells[i] === 0) cells[i] = 1
  let left = width - cells.reduce((a, b) => a + b, 0)
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest)
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) cells[order[k]!.i]!++
  while (left < 0) {
    const big = cells.indexOf(Math.max(...cells))
    cells[big]!--
    left++
  }
  return all.map((_, i) => ({ color: i < values.length ? colors[i]! : OTHER, cells: cells[i]!, share: shares[i]! }))
}

/** The percentage row: each label starts under its segment, when it fits before the next one. */
const shareLabels = (segs: Segment[], width: number): string => {
  const line = Array.from({ length: width }, () => ' ')
  let at = 0
  for (const seg of segs) {
    const label = `${Math.round(seg.share * 100)}%`
    if (seg.cells >= label.length + 1 || (seg.cells >= label.length && at + seg.cells >= width)) {
      for (let j = 0; j < label.length; j++) line[at + j] = label[j]!
    }
    at += seg.cells
  }
  return line.join('').trimEnd()
}

// ---------------------------------------------------------------- reading the API

class Problem extends Error {}

const getJson = async ($: EngineInterface, path: string): Promise<any> => {
  const res = await $.http.fetch(`${API}${path}`)
  let body: any = null
  try {
    body = JSON.parse(res.text)
  } catch {
    // not JSON: handled below
  }
  if (res.ok) return body
  const type = body?.error?.type
  if (type === 'no_data') throw new Problem('No data yet: make sync or make import')
  if (res.status >= 500) throw new Problem(`API error (HTTP ${res.status}): did make migrate run?`)
  throw new Problem(body?.error?.message ?? `API error (HTTP ${res.status})`)
}

const rows = (list: any[] | undefined): Row[] =>
  (list ?? []).slice(0, TOP).map(r => ({
    label: String(r.label ?? '(default)'),
    usd: Number(r.computed_usd ?? 0),
  }))

const loadSpend = async ($: EngineInterface, now: number): Promise<Spend> => {
  const end = daysBefore(now, 1)
  const start = daysBefore(now, DAYS)
  const prevStart = daysBefore(now, DAYS * 2)
  const q = `tenant=${TENANT}`

  const [daily, audit, sync] = await Promise.all([
    getJson($, `/api/spend/daily?${q}&from=${isoDay(prevStart)}&to=${isoDay(end)}`),
    getJson($, `/api/spend/audit?${q}&from=${isoDay(start)}&to=${isoDay(end)}`),
    getJson($, `/api/spend/sync?${q}`).catch(() => null),
  ])

  const byDay = new Map<string, number>()
  for (const d of daily?.days ?? []) byDay.set(String(d.date), Number(d.computed_usd ?? 0))
  const window = (fromDaysAgo: number) =>
    Array.from({ length: DAYS }, (_, i) => byDay.get(isoDay(daysBefore(now, fromDaysAgo - i))) ?? 0)
  const last = window(DAYS)
  const prev = window(DAYS * 2)
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const hadPrevious = [...byDay.keys()].some(day => day < isoDay(start))

  const savings = (audit?.findings ?? [])
    .filter((f: any) => f.kind === 'saving' && f.monthly_savings_usd != null)
    .sort((a: any, b: any) => Number(b.monthly_savings_usd) - Number(a.monthly_savings_usd))

  const synced: string[] = (sync?.providers ?? [])
    .map((p: any) => p.synced_through)
    .filter((d: unknown): d is string => typeof d === 'string')
    .sort()
  const lastDataDay = [...byDay.keys()].sort().pop() ?? null
  const syncedThrough = synced.pop() ?? null

  return {
    last30: sum(last),
    previous30: hadPrevious ? sum(prev) : null,
    daily: last,
    topModels: rows(audit?.spend?.by_model),
    topProjects: rows(audit?.spend?.by_scope),
    savingsCount: Number(audit?.savings?.findings ?? savings.length),
    savingsMonthlyUsd: Number(audit?.savings?.likely_monthly_usd ?? 0),
    biggestSaving: savings[0]?.title ?? null,
    dataThrough: [syncedThrough, lastDataDay].filter(Boolean).sort().pop() ?? null,
    isSynced: syncedThrough !== null,
  }
}

const poll = async ($: EngineInterface, before: Snapshot | null): Promise<Snapshot> => {
  const checkedAt = await $.clock.now()
  const kept = { spend: before?.spend ?? null, spendCheckedAt: before?.spendCheckedAt ?? null }

  let health: any
  try {
    const res = await $.http.fetch(`${API}/health`)
    health = JSON.parse(res.text)
  } catch {
    return { checkedAt, isApiUp: false, isDbUp: null, problem: 'API is not running: make run', ...kept }
  }
  if (!health?.database) {
    return { checkedAt, isApiUp: true, isDbUp: false, problem: 'Database is not running: make db-up', ...kept }
  }

  try {
    const spend = await loadSpend($, checkedAt)
    return { checkedAt, isApiUp: true, isDbUp: true, problem: null, spend, spendCheckedAt: checkedAt }
  } catch (err) {
    const problem = err instanceof Problem ? err.message : 'Could not load the data'
    return { checkedAt, isApiUp: true, isDbUp: true, problem, ...kept }
  }
}

let isPolling = false
let isRefreshing = false

const refresh = async ($: EngineInterface) => {
  if (isRefreshing) return
  isRefreshing = true
  try {
    const after = await poll($, await read($, snapshot))
    await update($, snapshot, () => after)
  } finally {
    isRefreshing = false
  }
}

const startPolling = ($: EngineInterface): Promise<void> => {
  if (!isPolling) {
    isPolling = true
    $.clock.every(POLL_MS, () => void refresh($))
  }
  return refresh($)
}

// ---------------------------------------------------------------- the pane

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'tokenpilot', description: 'Open the TokenPilot spend panel' })
    // After a reload the pane may still be up: keep it fed.
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) void startPolling($)

    return next(e)
  })

  on('command.run', { command: 'tokenpilot' }, async $ => {
    await startPolling($)
    await $.ui.open({ id: PANE, title: TITLE, columns: COLUMNS })

    return { text: 'TokenPilot panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const snap = await read($, snapshot)
    if (!snap) return <Text dimColor>Loading…</Text>

    const width = e.props.bodyColumns ?? COLUMNS
    const spend = snap.spend
    const isStale = snap.problem !== null

    const header = (
      <Box justifyContent="space-between">
        <Text bold color="claude">
          TokenPilot
        </Text>
        <Text dimColor>
          {isStale && snap.spendCheckedAt ? `stale · ${clock(snap.spendCheckedAt)}` : `↻ ${clock(snap.checkedAt)}`}
        </Text>
      </Box>
    )

    const statusRow = (
      <Box columnGap={2} flexWrap="wrap">
        <Text>
          <Text color={snap.isDbUp ? 'success' : snap.isDbUp === false ? 'error' : 'inactive'}>
            {snap.isDbUp ? '●' : '○'}
          </Text>{' '}
          <Text dimColor>DB</Text>
        </Text>
        <Text>
          <Text color={snap.isApiUp ? 'success' : 'error'}>{snap.isApiUp ? '●' : '○'}</Text>{' '}
          <Text dimColor>API :5001</Text>
        </Text>
        {spend?.dataThrough && (
          <Text
            color={dayDiff(spend.dataThrough, isoDay(new Date(snap.checkedAt))) > 2 ? 'warning' : undefined}
            dimColor={dayDiff(spend.dataThrough, isoDay(new Date(snap.checkedAt))) <= 2}
          >
            {spend.isSynced ? 'synced' : 'data'}: {spend.dataThrough.slice(5)}
          </Text>
        )}
      </Box>
    )

    if (!spend) {
      return (
        <Box flexDirection="column">
          {header}
          <Box marginY={1}>
            <Text color="warning">{snap.problem ?? 'No data'}</Text>
          </Box>
          {statusRow}
        </Box>
      )
    }

    const change =
      spend.previous30 && spend.previous30 > 0 ? (spend.last30 - spend.previous30) / spend.previous30 : null
    const changeText =
      change === null ? '' : `${change >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(change * 100))}% vs previous`
    const trend = sparkline(spend.daily.slice(-Math.max(7, Math.min(DAYS, width - 2))))
    const isSideBySide = width >= 46

    const columnWidth = isSideBySide ? Math.floor((width - 3) / 2) : width
    const list = (title: string, items: Row[]) => {
      const colors = colorsFor(title, items.map(item => item.label))
      const segs = segments(items.map(item => item.usd), colors, spend.last30, columnWidth)
      return (
        <Box flexDirection="column" width={isSideBySide ? '50%' : '100%'}>
          <Text dimColor>{title}</Text>
          {items.length === 0 && <Text dimColor>  —</Text>}
          {items.map((item, i) => (
            <Box justifyContent="space-between" columnGap={1}>
              <Text wrap="truncate-end">
                <Text color={colors[i]}>■</Text> {item.label}
              </Text>
              <Text>{shortMoney(item.usd)}</Text>
            </Box>
          ))}
          {items.length > 0 && spend.last30 > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Text>
                {segs.filter(seg => seg.cells > 0).map(seg => (
                  <Text color={seg.color}>{'█'.repeat(seg.cells)}</Text>
                ))}
              </Text>
              <Text dimColor>{shareLabels(segs, columnWidth)}</Text>
            </Box>
          )}
        </Box>
      )
    }

    const showSavings = spend.savingsMonthlyUsd >= MIN_SAVINGS_USD

    return (
      <Box flexDirection="column" gap={1}>
        {header}

        <Box flexDirection="column">
          <Box columnGap={2} flexWrap="wrap">
            <Text dimColor>Costs ({DAYS} days)</Text>
            <Text bold>{money(spend.last30)}</Text>
            {changeText && <Text color={change! > 0 ? 'warning' : 'success'}>{changeText}</Text>}
          </Box>
          <Text color="suggestion">  {trend}</Text>
        </Box>

        <Box flexDirection={isSideBySide ? 'row' : 'column'} columnGap={3} rowGap={1}>
          {list('Top models', spend.topModels)}
          {list('Top projects', spend.topProjects)}
        </Box>

        {showSavings && (
          <Text wrap="wrap">
            <Text color="success">Savings: </Text>
            {spend.savingsCount} {spend.savingsCount === 1 ? 'finding' : 'findings'} · ~{shortMoney(spend.savingsMonthlyUsd)}/mo
            {spend.biggestSaving && <Text dimColor> (biggest: {spend.biggestSaving})</Text>}
          </Text>
        )}

        {isStale && <Text color="warning">{snap.problem}</Text>}

        {statusRow}
      </Box>
    )
  })
}
