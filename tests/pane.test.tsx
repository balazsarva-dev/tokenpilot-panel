import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'tokenpilot',
  component: 'Pane',
  requestId: 'tokenpilot',
  surface: 'terminal',
  props: {
    title: 'TokenPilot',
    isFocused: false,
    bodyColumns: 52,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const spend = {
  last30: 412.8,
  previous30: 368.57,
  daily: Array.from({ length: 30 }, (_, i) => i),
  topModels: [
    { label: 'claude-sonnet', usd: 210 },
    { label: 'gpt-4.1', usd: 120 },
  ],
  topProjects: [{ label: 'backend-prod', usd: 190 }],
  savingsCount: 5,
  savingsMonthlyUsd: 86,
  biggestSaving: 'gpt-4.1 → mini',
  dataThrough: '2026-11-26',
  isSynced: true,
}

const seed = (value: unknown) => ({ value: { value, version: 1 } })

test('the pane shows spend, change, top lists and savings', async ($, on) => {
  on('state.get', () =>
    seed({ checkedAt: Date.parse('2026-11-27T10:00:00'), isApiUp: true, isDbUp: true, problem: null, spend, spendCheckedAt: 0 }),
  )
  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /^\$412\.80$/ }))?.text).toBe('$412.80')
  expect((await ui.find({ type: 'Text', text: /vs previous/ }))?.text).toBe('▲ 12% vs previous')
  expect((await ui.find({ type: 'Text', text: /claude-sonnet/ }))?.text).toContain('claude-sonnet')
  expect((await ui.find({ type: 'Text', text: /backend-prod/ }))?.text).toContain('backend-prod')
  expect((await ui.find({ type: 'Text', text: /findings/ }))?.text).toContain('5 findings · ~$86.00/mo')
  await ui.unmount()
})

test('small savings stay hidden', async ($, on) => {
  on('state.get', () =>
    seed({ checkedAt: 0, isApiUp: true, isDbUp: true, problem: null, spend: { ...spend, savingsMonthlyUsd: 4 }, spendCheckedAt: 0 }),
  )
  const ui = await $.ui.mount(PANE)

  expect(await ui.find({ type: 'Text', text: /findings/ })).toBeUndefined()
  await ui.unmount()
})

test('with the API down the pane says so', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tokenpilot' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.parse('2026-11-27T10:00:00') }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('http.fetch', () => {
    throw new Error('connection refused')
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({
    command: 'tokenpilot',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })
  const ui = await $.ui.mount(PANE)

  expect((await ui.find({ type: 'Text', text: /not running/ }))?.text).toBe('API is not running: make run')
  await ui.unmount()
})

test('a share bar fills its column, with each share labelled', async ($, on) => {
  on('state.get', () =>
    seed({ checkedAt: 0, isApiUp: true, isDbUp: true, problem: null, spend, spendCheckedAt: 0 }),
  )
  const ui = await $.ui.mount(PANE)

  // Top models: 210 + 120 of 412.80, the rest is "other".
  const shares = await ui.find({ type: 'Text', text: /^51%/ })
  expect(shares?.text).toMatch(/^51%\s+29%\s+20%$/)
  const bar = await ui.find({ type: 'Text', text: /^█+$/ })
  expect(bar?.text.length).toBe(Math.floor((52 - 3) / 2))
  await ui.unmount()
})
