export type Row = { label: string; usd: number }

export type Spend = {
  /** Last 30 full days, ending yesterday. */
  last30: number
  /** The 30 days before those, null when there was no usage then. */
  previous30: number | null
  /** One value per day of the last 30, oldest first, 0 for days without usage. */
  daily: number[]
  topModels: Row[]
  topProjects: Row[]
  savingsCount: number
  savingsMonthlyUsd: number
  biggestSaving: string | null
  /** Newest day the data covers (sync or import), YYYY-MM-DD. */
  dataThrough: string | null
  /** Whether `dataThrough` comes from an admin-API sync rather than a CSV import. */
  isSynced: boolean
}

export type Snapshot = {
  checkedAt: number
  isApiUp: boolean
  isDbUp: boolean | null
  /** Why there is nothing fresh to show, in the words the pane prints. */
  problem: string | null
  /** The newest good figures; kept (and marked stale) while a later check fails. */
  spend: Spend | null
  spendCheckedAt: number | null
}

declare module 'claude-code' {
  interface PluginState {
    tokenpilot: { snapshot: Snapshot | null }
  }
}
