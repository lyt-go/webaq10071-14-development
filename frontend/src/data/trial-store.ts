import { ref } from 'vue'

import { listRows, saveRows } from '@/data/local-store'
import { TRIAL_STORAGE_KEY, TRIAL_PAGES } from '@/data/trial-catalog'
import { evaluatePublish, makeId } from '@/domain/trial'
import type {
  TrialRun,
  TrialReview,
  TrialPage,
  TrialRunStatus,
} from './trial-types'

/**
 * 试跑组的本地持久化与响应式状态。
 * 与业务登记数据共用 localStorage 但使用独立键，避免污染既有 entries 结构。
 */

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function reconcileRun(run: TrialRun): TrialRun {
  // 刷新/重开后内存中的导航已不存在：把仍在途的测量与页面裁决为中断，
  // 未发起页面保持未发起；组状态落为已取消，保证原组证据完整可查。
  if (run.status === 'running' || run.status === 'cancelling') {
    const now = Date.now()
    for (const item of run.items) {
      if (item.status === 'navigating') {
        item.status = 'canceled'
        item.navFinishedAt = now
        const lastId = item.lastMeasurementId ?? item.batchMeasurementId
        const measurement = run.measurements.find((m) => m.id === lastId)
        if (measurement && measurement.status === 'navigating') {
          measurement.status = 'canceled'
          measurement.finishedAt = now
          measurement.durationMs = now - measurement.startedAt
          measurement.error = '页面刷新或关闭，在途导航随页面中断'
        }
      }
    }
    run.cancelRequested = true
    run.cancelRequestedAt ??= run.finishedAt ?? now
    run.status = 'cancelled' satisfies TrialRunStatus
    run.finishedAt = now
  }
  return run
}

function readRuns(): TrialRun[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const raw = window.localStorage.getItem(TRIAL_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as TrialRun[]
    if (!Array.isArray(parsed)) return []
    return parsed.map((run) => reconcileRun(clone(run)))
  } catch {
    return []
  }
}

export const trialRuns = ref<TrialRun[]>(readRuns())

let initialized = false
export function initTrialStore(): void {
  if (initialized) return
  initialized = true
  trialRuns.value = readRuns()
}

export function persistTrialRuns(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(TRIAL_STORAGE_KEY, JSON.stringify(trialRuns.value))
}

export function resetTrialRuns(): void {
  trialRuns.value = []
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(TRIAL_STORAGE_KEY)
  }
}

export function getRun(runId: string): TrialRun | undefined {
  return trialRuns.value.find((run) => run.id === runId)
}

export function activeRun(): TrialRun | undefined {
  return trialRuns.value.find((run) => run.status === 'running' || run.status === 'cancelling')
}

/** 创建一个新的试跑组（原组），按所选页面快照初始化逐页状态。 */
export function createBatchRun(candidateVersion: string, reviewer: string, pageKeys: string[]): TrialRun {
  const version = candidateVersion.trim()
  if (!version) throw new Error('请填写候选发布版版本号')
  const keys = pageKeys.length ? pageKeys : TRIAL_PAGES.map((p) => p.key)
  const pages: TrialPage[] = keys
    .map((key) => TRIAL_PAGES.find((p) => p.key === key))
    .filter((p): p is TrialPage => Boolean(p))
  if (pages.length === 0) throw new Error('请至少选择一个试跑页面')

  const now = Date.now()
  const run: TrialRun = {
    id: makeId('TRIAL'),
    schema: 1,
    candidateVersion: version,
    reviewer: reviewer.trim(),
    status: 'running',
    cancelRequested: false,
    peakConcurrent: 0,
    concurrencyLimit: 2,
    createdAt: now,
    startedAt: now,
    pages,
    items: pages.map((page) => ({
      pageKey: page.key,
      path: page.path,
      title: page.title,
      url: page.url,
      status: 'pending',
      measurementIds: [],
    })),
    measurements: [],
    review: null,
    summaryRowIds: [],
  }
  trialRuns.value.unshift(run)
  persistTrialRuns()
  return run
}

/** 请求取消：只置标志并落盘；调度器停止发起新页，在途导航自然结算后写入原组。 */
export function requestCancelRun(run: TrialRun): void {
  if (run.status !== 'running' && run.status !== 'cancelling') return
  run.cancelRequested = true
  run.status = 'cancelling'
  run.cancelRequestedAt = Date.now()
  persistTrialRuns()
}

/** 显式采用某次测量作为该页汇总来源；只能采用本组本版已完成的测量。 */
export function adoptMeasurement(runId: string, pageKey: string, measurementId: string): { ok: boolean; message: string } {
  const run = getRun(runId)
  if (!run) return { ok: false, message: '试跑组不存在' }
  const item = run.items.find((i) => i.pageKey === pageKey)
  if (!item) return { ok: false, message: '组内没有该页面' }
  const measurement = run.measurements.find((m) => m.id === measurementId && m.pageKey === pageKey)
  if (!measurement || measurement.runId !== run.id || measurement.candidateVersion !== run.candidateVersion) {
    return { ok: false, message: '只能采用本组、本候选版本的测量' }
  }
  if (measurement.status !== 'completed') {
    return { ok: false, message: '未真实完成的测量不能被采用' }
  }
  item.adoptedMeasurementId = measurement.id
  persistTrialRuns()
  return { ok: true, message: `已采用测量 ${measurement.id}` }
}

export function markRunReviewed(
  runId: string,
  review: Omit<TrialReview, 'reviewedAt'> & { reviewedAt?: number },
): { ok: boolean; message: string } {
  const run = getRun(runId)
  if (!run) return { ok: false, message: '试跑组不存在' }
  run.review = {
    reviewer: review.reviewer.trim() || '本地复核人',
    reviewedAt: review.reviewedAt ?? Date.now(),
    concurrencyChecked: review.concurrencyChecked,
    unstartedChecked: review.unstartedChecked,
    versionMatched: review.versionMatched,
    note: review.note,
  }
  persistTrialRuns()
  return { ok: true, message: '复核完成' }
}

export interface PublishResult {
  ok: boolean
  message: string
  rowIds: number[]
  published: number
}

/**
 * 发布整组汇总：
 *  - 先用 evaluatePublish 严格裁决，任何页面没有本组本版真实完成且可采用的测量都拒绝；
 *  - 每个页面把被采用测量的真实耗时写入 summary 记录的「中位耗时」，
 *    并在「采用测量」「试跑组」字段留下可追查的编号；
 *  - 同 (页面路径, 候选版本) 已存在记录则原地更新（例如单独重跑后改采用新测量），
 *    绝不借用其他候选版或同页其他未采用测量补缺。
 */
export function publishRunSummary(runId: string, reviewer?: string): PublishResult {
  const run = getRun(runId)
  if (!run) return { ok: false, message: '试跑组不存在', rowIds: [], published: 0 }

  const evaluation = evaluatePublish(run)
  if (!evaluation.ok) {
    run.publishMessage = `整组汇总未发布：${evaluation.blockers.join('；')}`
    persistTrialRuns()
    return { ok: false, message: run.publishMessage, rowIds: [], published: 0 }
  }

  const rows = listRows('summary')
  const nextRows = [...rows]
  const rowIds: number[] = []
  const operator = (reviewer ?? run.reviewer ?? '').trim() || '试跑复核'

  for (const decision of evaluation.decisions) {
    const { item, measurement } = decision
    if (!measurement) continue
    const completedSamples = run.measurements.filter(
      (m) => m.pageKey === item.pageKey && m.status === 'completed',
    ).length
    const medianMs = Math.round(measurement.durationMs ?? 0)
    const existingIndex = nextRows.findIndex(
      (row) => String(row['页面路径'] ?? '') === item.path && String(row['生效版本'] ?? '') === run.candidateVersion,
    )

    if (existingIndex >= 0) {
      const existing = nextRows[existingIndex]
      const updated = {
        ...existing,
        '采样次数': String(Math.max(1, completedSamples)),
        '中位耗时': String(medianMs),
        '负责人': operator,
        '生效版本': run.candidateVersion,
        '采用测量': measurement.id,
        '试跑组': run.id,
        '附注': `候选版${run.candidateVersion}整组试跑；采用${measurement.kind === 'rerun' ? '单独重跑' : '批量首跑'}测量${measurement.id}，真实导航${medianMs}ms，组内完成样本${completedSamples}次，峰值并发${run.peakConcurrent}`,
        status: '已确认',
        pending: false,
        abnormal: false,
      }
      nextRows[existingIndex] = updated
      rowIds.push(Number(existing.id))
    } else {
      const id = Math.max(0, ...nextRows.map((row) => Number(row.id) || 0)) + 1
      const row = {
        id,
        status: '已确认',
        pending: false,
        abnormal: false,
        '页面路径': item.path,
        '采样次数': String(Math.max(1, completedSamples)),
        '中位耗时': String(medianMs),
        '登记编号': `SUMM-${run.id.replace(/[^A-Z0-9]/g, '').slice(-8)}-${item.pageKey.toUpperCase()}`,
        '负责人': operator,
        '生效版本': run.candidateVersion,
        '采用测量': measurement.id,
        '试跑组': run.id,
        '附注': `候选版${run.candidateVersion}整组试跑新登记；采用测量${measurement.id}，真实导航${medianMs}ms，峰值并发${run.peakConcurrent}`,
      }
      nextRows.push(row)
      rowIds.push(id)
    }
  }

  saveRows('summary', nextRows)
  run.publishedAt = Date.now()
  run.summaryRowIds = rowIds
  run.publishMessage = `已按候选版 ${run.candidateVersion} 本版真实完成的 ${rowIds.length} 个逐页测量发布整组汇总，采用测量编号已写入聚合分析记录。`
  if (reviewer) run.reviewer = reviewer.trim()
  persistTrialRuns()
  return { ok: true, message: run.publishMessage, rowIds, published: rowIds.length }
}
