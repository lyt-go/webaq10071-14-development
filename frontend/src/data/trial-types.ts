/**
 * 候选发布版批量试跑的数据模型。
 *
 * 一个 TrialRun 就是一个「试跑组（原组）」：按某个候选发布版选择若干页面，
 * 以不超过 2 的并发发起真实浏览器导航。组内每个页面挂一个 TrialItem，
 * 每次导航（批量首跑或单独重跑）对应一条 TrialMeasurement 测量证据。
 * 聚合分析发布整组汇总时，只允许采用本组、本版本、真实完成的测量。
 */

/** 页面在试跑组内的状态：未发起 / 导航中（在途）/ 已完成 / 已取消 / 失败。 */
export type TrialItemStatus =
  | 'pending' // 未发起：取消时仍在队列里，从未创建导航
  | 'navigating' // 导航中：浏览器里已有真实在途导航
  | 'completed' // 已完成：iframe load 真实完成并核对到页面标记
  | 'canceled' // 已取消：导航因取消/页面关闭而中断
  | 'failed' // 失败：导航或加载超时/出错

export type TrialRunStatus = 'running' | 'cancelling' | 'completed' | 'cancelled'

export type MeasurementStatus = 'navigating' | 'completed' | 'canceled' | 'failed'

/** 试跑可选页面目录项：path 是业务页面路径，url 是浏览器真实导航地址（同源静态剖面页）。 */
export interface TrialPage {
  key: string
  path: string
  title: string
  url: string
  desc: string
}

/** 一次逐页测量 = 一次真实导航的完整证据。 */
export interface TrialMeasurement {
  id: string
  runId: string
  pageKey: string
  /** 该次测量所属的候选发布版，必须与试跑组版本一致才可被汇总采用。 */
  candidateVersion: string
  /** 同一页面在组内的第几次测量（1 为批量首跑，>=2 为单独重跑）。 */
  attempt: number
  kind: 'batch' | 'rerun'
  status: MeasurementStatus
  url: string
  /** 导航发起时刻（epoch ms），请求时序图以此为起点。 */
  startedAt: number
  /** 导航结束时刻（epoch ms）。 */
  finishedAt?: number
  /** 真实导航耗时（毫秒，由导航起点到 iframe load 完成测得）。 */
  durationMs?: number
  /** 目标页面加载后读到的标题 / 页面标记，作为真实完成的证据。 */
  pageTitle?: string
  markerKey?: string
  error?: string
  createdAt: number
}

/** 组内一个所选页面的聚合状态，挂着它的全部测量。 */
export interface TrialItem {
  pageKey: string
  path: string
  title: string
  url: string
  status: TrialItemStatus
  /** 批量首跑产生的测量编号（同一批试跑的原始证据）。 */
  batchMeasurementId?: string
  /** 该页面在本组内的全部测量编号（含单独重跑），按时间顺序。 */
  measurementIds: string[]
  /** 汇总明确采用的测量编号；未显式指定时发布逻辑默认采用批量已完成测量。 */
  adoptedMeasurementId?: string
  /** 最近一次导航的区间，用于时序条。 */
  navStartedAt?: number
  navFinishedAt?: number
  lastMeasurementId?: string
}

export interface TrialReview {
  reviewer: string
  reviewedAt: number
  /** 复核勾选：同时在途导航数未超过 2。 */
  concurrencyChecked: boolean
  /** 复核勾选：未发起页面已逐页核对。 */
  unstartedChecked: boolean
  /** 复核勾选：请求时序与聚合分析两处候选版本一致。 */
  versionMatched: boolean
  note?: string
}

/** 一个试跑组（原组）。所有逐页证据、请求时序、复核与发布回执都保存在这里。 */
export interface TrialRun {
  id: string
  schema: 1
  candidateVersion: string
  reviewer: string
  status: TrialRunStatus
  /** 是否已请求取消；为 true 后调度器不再发起任何新页面导航。 */
  cancelRequested: boolean
  cancelRequestedAt?: number
  /** 浏览器实际同时在途导航数的峰值（由真实导航区间计数）。 */
  peakConcurrent: number
  concurrencyLimit: number
  createdAt: number
  startedAt: number
  finishedAt?: number
  /** 发起试跑时所选页面的快照。 */
  pages: TrialPage[]
  items: TrialItem[]
  measurements: TrialMeasurement[]
  review: TrialReview | null
  publishedAt?: number
  /** 发布整组汇总后写入/更新的 summary 记录 id。 */
  summaryRowIds: number[]
  publishMessage?: string
}

/** 发布前对单个页面的采用裁决。 */
export interface PublishPageDecision {
  item: TrialItem
  measurement: TrialMeasurement | null
  /** 不可发布原因（measurement 为 null 时）。 */
  reason: string
}

export interface PublishEvaluation {
  ok: boolean
  version: string
  decisions: PublishPageDecision[]
  blockers: string[]
  adoptedCount: number
}
