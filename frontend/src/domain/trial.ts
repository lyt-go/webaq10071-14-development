import { TRIAL_CONCURRENCY_LIMIT } from '@/data/trial-catalog'
import type {
  PublishEvaluation,
  PublishPageDecision,
  TrialItem,
  TrialItemStatus,
  TrialMeasurement,
  TrialRun,
  TrialRunStatus,
} from '@/data/trial-types'

export const ITEM_STATUS_LABEL: Record<TrialItemStatus, string> = {
  pending: '未发起',
  navigating: '导航中',
  completed: '已完成',
  canceled: '已取消',
  failed: '失败',
}

export const RUN_STATUS_LABEL: Record<TrialRunStatus, string> = {
  running: '试跑中',
  cancelling: '取消中',
  completed: '已完成',
  cancelled: '已取消',
}

export function makeId(prefix: string): string {
  const now = new Date()
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const rand = Math.random().toString(16).slice(2, 6).toUpperCase()
  return `${prefix}-${stamp}-${rand}`
}

export interface RunCounts {
  total: number
  completed: number
  inflight: number
  pending: number
  canceled: number
  failed: number
  terminal: number
}

export function countItems(run: TrialRun): RunCounts {
  const counts: RunCounts = {
    total: run.items.length,
    completed: 0,
    inflight: 0,
    pending: 0,
    canceled: 0,
    failed: 0,
    terminal: 0,
  }
  for (const item of run.items) {
    if (item.status === 'completed') counts.completed++
    else if (item.status === 'navigating') counts.inflight++
    else if (item.status === 'pending') counts.pending++
    else if (item.status === 'canceled') counts.canceled++
    else if (item.status === 'failed') counts.failed++
    if (item.status !== 'pending' && item.status !== 'navigating') counts.terminal++
  }
  return counts
}

/** 一条导航区间（请求时序条与并发计数的最小单位）。 */
export interface NavInterval {
  measurementId: string
  pageKey: string
  pagePath: string
  kind: 'batch' | 'rerun'
  start: number
  end: number | null
  durationMs?: number
  status: TrialMeasurement['status']
}

export function intervalsOf(run: TrialRun): NavInterval[] {
  return [...run.measurements]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((m) => ({
      measurementId: m.id,
      pageKey: m.pageKey,
      pagePath: run.pages.find((p) => p.key === m.pageKey)?.path ?? m.pageKey,
      kind: m.kind,
      start: m.startedAt,
      end: m.finishedAt ?? null,
      durationMs: m.durationMs,
      status: m.status,
    }))
}

/**
 * 用真实导航区间做扫描线，计算任一时刻同时在途的实际导航数峰值。
 * end 为空（仍在途）时以 now 作为右端，保证实时面板也能算。
 */
export function peakConcurrentFromIntervals(intervals: NavInterval[], now: number = Date.now()): number {
  interface Event {
    t: number
    delta: number
  }
  const events: Event[] = []
  for (const interval of intervals) {
    events.push({ t: interval.start, delta: 1 })
    events.push({ t: interval.end ?? now, delta: -1 })
  }
  events.sort((a, b) => (a.t === b.t ? a.delta - b.delta : a.t - b.t))
  let active = 0
  let peak = 0
  for (const event of events) {
    active += event.delta
    if (active > peak) peak = active
  }
  return peak
}

/** 实时当前在途数（以 item 状态为准，和调度器计数一致）。 */
export function currentInflight(run: TrialRun): number {
  return run.items.filter((item) => item.status === 'navigating').length
}

/**
 * 解析一个页面被汇总采用的测量。
 * 规则严格限定：必须属于本组、本候选版本、状态真实完成；
 * 显式 adoptedMeasurementId 指向的测量若无效则直接判失败，
 * 绝不允许回退去拿别的版本或同页其他未被采用的试跑结果补缺。
 */
export function resolveAdoptedMeasurement(run: TrialRun, item: TrialItem): TrialMeasurement | null {
  const pageMeasurements = run.measurements.filter(
    (m) => m.runId === run.id && m.pageKey === item.pageKey && m.candidateVersion === run.candidateVersion,
  )
  if (item.adoptedMeasurementId) {
    const pinned = pageMeasurements.find((m) => m.id === item.adoptedMeasurementId)
    if (pinned && pinned.status === 'completed') return pinned
    return null
  }
  const batchCompleted = pageMeasurements
    .filter((m) => m.kind === 'batch' && m.status === 'completed')
    .sort((a, b) => a.startedAt - b.startedAt)[0]
  return batchCompleted ?? null
}

const STATUS_REASON: Record<TrialItemStatus, string> = {
  pending: '页面尚未发起导航，没有真实测量',
  navigating: '页面导航仍在途，尚未真实完成',
  canceled: '该页导航已取消，未形成完成测量',
  failed: '该页导航失败，未形成有效测量',
  completed: '缺少可采用的完成测量',
}

/**
 * 整组汇总发布裁决：组内每个所选页面都必须有本组本版真实完成、且可被采用的测量。
 * 只要有一页不满足，整组汇总不得发布。
 */
export function evaluatePublish(run: TrialRun): PublishEvaluation {
  const decisions: PublishPageDecision[] = run.items.map((item) => {
    const measurement = resolveAdoptedMeasurement(run, item)
    if (measurement) return { item, measurement, reason: '' }
    const reason = item.adoptedMeasurementId
      ? '指定采用的测量不属于本组本版或未真实完成'
      : STATUS_REASON[item.status]
    return { item, measurement: null, reason }
  })
  const blockers = decisions
    .filter((d) => !d.measurement)
    .map((d) => `${d.item.path}（${ITEM_STATUS_LABEL[d.item.status]}）：${d.reason}`)
  return {
    ok: blockers.length === 0 && run.candidateVersion.trim() !== '',
    version: run.candidateVersion,
    decisions,
    blockers,
    adoptedCount: decisions.filter((d) => d.measurement).length,
  }
}

/** 该组是否仍有活动导航（用于禁用重复发起）。 */
export function isRunActive(run: TrialRun): boolean {
  return run.status === 'running' || run.status === 'cancelling'
}

export function concurrencyLimit(): number {
  return TRIAL_CONCURRENCY_LIMIT
}

export function formatClock(epoch?: number): string {
  if (!epoch) return '—'
  const d = new Date(epoch)
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

export function formatDateTime(epoch?: number): string {
  if (!epoch) return '—'
  const d = new Date(epoch)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 候选版比较表需要的每个版本的采用值。 */
export interface VersionComparisonCell {
  runId: string
  version: string
  durationMs: number | null
  status: TrialRunStatus
  adoptedMeasurementId: string | null
}

export function buildVersionComparison(runs: TrialRun[], pageKey: string): VersionComparisonCell[] {
  return runs
    .filter((run) => run.items.some((item) => item.pageKey === pageKey))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((run) => {
      const item = run.items.find((i) => i.pageKey === pageKey)!
      const adopted = resolveAdoptedMeasurement(run, item)
      return {
        runId: run.id,
        version: run.candidateVersion,
        durationMs: adopted?.durationMs ?? null,
        status: run.status,
        adoptedMeasurementId: adopted?.id ?? null,
      }
    })
}
