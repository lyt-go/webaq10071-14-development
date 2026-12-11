import { TRIAL_CONCURRENCY_LIMIT } from '@/data/trial-catalog'
import { getRun, persistTrialRuns } from '@/data/trial-store'
import { makeId } from '@/domain/trial'
import type { TrialItem, TrialMeasurement, TrialRun } from '@/data/trial-types'

/**
 * 真实浏览器导航执行器。
 *
 * 每个页面用一个同源隐藏 iframe 发起真实文档导航（Playwright/浏览器网络层
 * 能观察到对应的 document 请求），以 iframe load 事件 + 页面标记核对真实完成。
 * 批量试跑由固定数量（=2）的工作槽消费页面队列，因此浏览器里同时在途的
 * 导航数严格不超过 2；取消只停止队列领取，已在途的导航照常结算并落回原组。
 */

const NAV_TIMEOUT_MS = 20_000

const activeBatchRuns = new Set<string>()

export function isBatchRunning(runId: string): boolean {
  return activeBatchRuns.has(runId)
}

/**
 * 全局真实导航闸门：无论批量工作槽还是单独重跑，同一时刻浏览器里
 * 在途的文档导航总数都不得超过 TRIAL_CONCURRENCY_LIMIT（=2）。
 */
class NavigationGate {
  private active = 0
  private waiters: Array<() => void> = []

  async acquire(): Promise<() => void> {
    if (this.active < TRIAL_CONCURRENCY_LIMIT) {
      this.active += 1
      return () => this.release()
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.active += 1
        resolve()
      })
    })
    return () => this.release()
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1)
    const next = this.waiters.shift()
    if (next) next()
  }

  get activeCount(): number {
    return this.active
  }
}

const navigationGate = new NavigationGate()

let sink: HTMLDivElement | null = null

function navigationSink(): HTMLDivElement {
  if (typeof document === 'undefined') throw new Error('导航执行器只能在浏览器中运行')
  if (!sink || !sink.isConnected) {
    sink = document.createElement('div')
    sink.id = 'trial-navigation-sink'
    sink.setAttribute('aria-hidden', 'true')
    sink.dataset.trialSink = 'true'
    sink.style.cssText =
      'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none;'
    document.body.appendChild(sink)
  }
  return sink
}

interface NavResult {
  status: 'completed' | 'canceled' | 'failed'
  durationMs: number
  pageTitle?: string
  markerKey?: string
  error?: string
}

function navigateOnce(run: TrialRun, measurement: TrialMeasurement): Promise<NavResult> {
  return new Promise<NavResult>((resolve) => {
    const startedPerf = performance.now()
    const iframe = document.createElement('iframe')
    iframe.className = 'trial-nav-frame'
    iframe.dataset.trialNav = 'true'
    iframe.dataset.trialMeasurement = measurement.id
    iframe.dataset.trialPage = measurement.pageKey
    iframe.dataset.trialRun = run.id
    iframe.setAttribute('aria-hidden', 'true')
    iframe.setAttribute('tabindex', '-1')
    iframe.style.cssText =
      'position:absolute;left:-9999px;top:0;width:1px;height:1px;border:0;opacity:0;'

    let settled = false
    const finish = (result: NavResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      iframe.remove()
      resolve(result)
    }

    const timer = window.setTimeout(() => {
      finish({
        status: run.cancelRequested ? 'canceled' : 'failed',
        durationMs: Math.round(performance.now() - startedPerf),
        error: run.cancelRequested ? '导航在等待中超过时限，随取消结算' : '导航超过 20 秒未完成',
      })
    }, NAV_TIMEOUT_MS)

    iframe.addEventListener('load', () => {
      const durationMs = Math.max(1, Math.round(performance.now() - startedPerf))
      let pageTitle = ''
      let markerKey = ''
      let sameOriginDocument = false
      let navigationStatus: number | undefined
      let currentPath = ''
      try {
        const win = iframe.contentWindow as (Window & { __TRIAL_PAGE__?: { key?: string } }) | null
        // 跨源错误文档（例如导航被 abort 后浏览器生成的错误页）访问 document 会抛 SecurityError。
        const doc = win?.document
        if (doc) {
          sameOriginDocument = true
          pageTitle = doc.title ?? ''
          markerKey = win?.__TRIAL_PAGE__?.key ?? ''
          const navEntry = win?.performance?.getEntriesByType?.('navigation')[0] as
            | (PerformanceNavigationTiming & { responseStatus?: number })
            | undefined
          navigationStatus = navEntry?.responseStatus
          currentPath = win?.location?.pathname ?? ''
        }
      } catch {
        // 保持 sameOriginDocument=false：跨源文档不能作为所选页面真实完成的证据。
      }
      const targetPath = new URL(measurement.url, window.location.origin).pathname
      const markerVerified = markerKey === measurement.pageKey
      const timingVerified =
        sameOriginDocument &&
        currentPath === targetPath &&
        (navigationStatus === undefined || (navigationStatus >= 200 && navigationStatus < 400))
      const verified = markerVerified || timingVerified
      if (verified) {
        finish({ status: 'completed', durationMs, pageTitle: pageTitle || undefined, markerKey: markerKey || undefined })
      } else if (run.cancelRequested) {
        finish({
          status: 'canceled',
          durationMs,
          pageTitle: pageTitle || undefined,
          error: sameOriginDocument
            ? '取消时在途导航加载的文档未核对到所选页面标记'
            : '导航被中止，浏览器错误文档不可作为完成证据',
        })
      } else {
        finish({
          status: 'failed',
          durationMs,
          pageTitle: pageTitle || undefined,
          error: sameOriginDocument ? '导航已加载但未核对到所选页面标记' : '导航失败或被中止，未形成可核对的页面文档',
        })
      }
    })

    iframe.addEventListener('error', () => {
      finish({
        status: run.cancelRequested ? 'canceled' : 'failed',
        durationMs: Math.round(performance.now() - startedPerf),
        error: 'iframe 导航触发 error 事件',
      })
    })

    // 干净的同源 URL（不带查询/哈希），保证网络层看到的导航地址稳定可核对。
    iframe.src = measurement.url
    navigationSink().appendChild(iframe)
  })
}

function refreshPeak(run: TrialRun): void {
  const inflight = run.items.filter((item) => item.status === 'navigating').length
  if (inflight > run.peakConcurrent) run.peakConcurrent = inflight
}

/** 为组内一个页面执行一次导航并把测量与页面状态写回原组。 */
async function runItem(run: TrialRun, item: TrialItem, kind: 'batch' | 'rerun'): Promise<void> {
  // 先取得全局导航槽位：批量工作槽与单独重跑共享同一并发上限。
  const releaseSlot = await navigationGate.acquire()
  try {
    const priorCount = run.measurements.filter((m) => m.pageKey === item.pageKey).length
    const measurement: TrialMeasurement = {
      id: makeId('M'),
      runId: run.id,
      pageKey: item.pageKey,
      candidateVersion: run.candidateVersion,
      attempt: priorCount + 1,
      kind,
      status: 'navigating',
      url: item.url,
      startedAt: Date.now(),
      createdAt: Date.now(),
    }
    run.measurements.push(measurement)
    item.measurementIds.push(measurement.id)
    item.lastMeasurementId = measurement.id
    if (kind === 'batch' && !item.batchMeasurementId) item.batchMeasurementId = measurement.id
    item.status = 'navigating'
    item.navStartedAt = measurement.startedAt
    item.navFinishedAt = undefined
    refreshPeak(run)
    persistTrialRuns()

    const result = await navigateOnce(run, measurement)

    measurement.finishedAt = Date.now()
    measurement.durationMs = result.durationMs || measurement.finishedAt - measurement.startedAt
    measurement.pageTitle = result.pageTitle
    measurement.markerKey = result.markerKey
    measurement.error = result.error
    measurement.status = result.status

    item.navFinishedAt = measurement.finishedAt
    item.status = result.status === 'completed' ? 'completed' : result.status
    persistTrialRuns()
  } finally {
    releaseSlot()
  }
}

/**
 * 执行整组批量试跑：两个工作槽并发消费页面队列。
 * 取消标志由外部 requestCancelRun 置位；置位后不再领取新页面，
 * 已在途的导航等其真实结算，结果一律写回同一个原组。
 */
export async function startBatch(runId: string): Promise<void> {
  const run = getRun(runId)
  if (!run || activeBatchRuns.has(runId)) return
  activeBatchRuns.add(runId)
  try {
    let cursor = 0
    const worker = async (): Promise<void> => {
      for (;;) {
        if (run.cancelRequested) return
        const index = cursor++
        if (index >= run.items.length) return
        const item = run.items[index]
        if (run.cancelRequested) return
        await runItem(run, item, 'batch')
      }
    }
    await Promise.all(Array.from({ length: run.concurrencyLimit || TRIAL_CONCURRENCY_LIMIT }, () => worker()))
    run.finishedAt = Date.now()
    run.status = run.cancelRequested ? 'cancelled' : 'completed'
    persistTrialRuns()
  } finally {
    activeBatchRuns.delete(runId)
  }
}

/** 单独重跑某个页面：在同一原组、同一候选版本下追加一条新的真实测量。 */
export async function rerunPage(
  runId: string,
  pageKey: string,
): Promise<{ ok: boolean; message: string; measurementId?: string }> {
  const run = getRun(runId)
  if (!run) return { ok: false, message: '试跑组不存在' }
  if (run.status === 'running' || run.status === 'cancelling') {
    return { ok: false, message: '整组试跑仍在进行，请等待结束或取消后再单独重跑' }
  }
  const item = run.items.find((candidate) => candidate.pageKey === pageKey)
  if (!item) return { ok: false, message: '原组中没有该页面' }
  await runItem(run, item, 'rerun')
  const last = run.measurements[run.measurements.length - 1]
  return {
    ok: item.status === 'completed',
    message: item.status === 'completed' ? `页面 ${item.path} 重跑完成，测量 ${last?.id ?? ''}` : `重跑未完成：${item.status}`,
    measurementId: last?.id,
  }
}
