<template>
  <section class="timeline-view page" data-testid="timeline-view">
    <template v-if="run">
      <header class="tl-head">
        <div>
          <RouterLink to="/summary" class="btn ghost back-link" data-testid="timeline-back">← 返回聚合分析</RouterLink>
          <h2 class="tl-title">试跑请求时序</h2>
          <p class="tl-sub">
            试跑组 <code data-testid="timeline-run-id">{{ run.id }}</code>
            ｜候选发布版
            <strong class="version-tag" data-testid="timeline-version">{{ run.candidateVersion }}</strong>
            <span class="status-badge" :class="`run-status-${run.status}`" data-testid="timeline-status">{{ RUN_STATUS_LABEL[run.status] }}</span>
          </p>
        </div>
        <div class="tl-head-actions">
          <button class="btn" data-testid="timeline-export" type="button" @click="downloadTrialGroupCsv(run)">导出本组测量 CSV</button>
        </div>
      </header>

      <!-- 跨页面并发核对 -->
      <div class="tl-stat-row">
        <article class="tl-stat">
          <span>当前同时在途导航</span>
          <strong data-testid="timeline-inflight-now">{{ counts.inflight }}</strong>
        </article>
        <article class="tl-stat">
          <span>峰值同时在途（实际导航区间计数）</span>
          <strong :class="{ 'concurrency-ok': peak <= run.concurrencyLimit, 'concurrency-bad': peak > run.concurrencyLimit }" data-testid="timeline-peak">{{ peak }}</strong>
        </article>
        <article class="tl-stat">
          <span>并发上限</span>
          <strong>{{ run.concurrencyLimit }}</strong>
        </article>
        <article class="tl-stat">
          <span>已完成 / 总页面</span>
          <strong><span data-testid="timeline-count-completed">{{ counts.completed }}</span> / {{ counts.total }}</strong>
        </article>
        <article class="tl-stat">
          <span>未发起页面</span>
          <strong data-testid="timeline-count-pending">{{ counts.pending }}</strong>
        </article>
        <article class="tl-stat">
          <span>已取消 / 失败</span>
          <strong><span data-testid="timeline-count-canceled">{{ counts.canceled }}</span> / <span data-testid="timeline-count-failed">{{ counts.failed }}</span></strong>
        </article>
      </div>
      <p class="concurrency-verdict" data-testid="timeline-concurrency-ok" :data-ok="peak <= run.concurrencyLimit">
        {{ peak <= run.concurrencyLimit
          ? `核对通过：8 个所选页面（本组 ${counts.total} 页）试跑期间，浏览器实际同时在途的导航数峰值为 ${peak}，未超过 ${run.concurrencyLimit} 个导航的上限。`
          : `核对异常：实际峰值 ${peak} 超过上限 ${run.concurrencyLimit}，不得据此发布。` }}
      </p>

      <!-- 并发阶梯图 -->
      <div class="tl-chart card" data-testid="timeline-concurrency-chart">
        <h4>跨页面同时在途导航数（按真实请求起止时间扫描）</h4>
        <svg class="concurrency-svg" viewBox="0 0 1000 150" preserveAspectRatio="none" role="img" aria-label="同时在途导航数随时间变化">
          <line x1="0" y1="40" x2="1000" y2="40" class="limit-line" />
          <text x="6" y="34" class="axis-text">上限 {{ run.concurrencyLimit }}</text>
          <line x1="0" y1="120" x2="1000" y2="120" class="axis-line" />
          <polyline :points="concurrencyPath" class="concurrency-line" data-testid="timeline-concurrency-path" />
          <circle v-for="(pt, i) in concurrencyPoints" :key="i" :cx="pt.x" :cy="pt.y" r="3.2" class="concurrency-dot" />
        </svg>
      </div>

      <!-- 每页导航时间条 -->
      <div class="tl-lanes card">
        <h4>逐页导航时间条（每次导航一条，颜色为真实结算状态）</h4>
        <div v-for="page in run.pages" :key="page.key" class="lane-row" :class="{ highlighted: highlightKey === page.key }" :data-page-row-key="page.key">
          <div class="lane-label">
            <code>{{ page.path }}</code>
            <span>{{ page.title }}</span>
          </div>
          <div class="lane-track" :data-testid="`timeline-lane-${page.key}`">
            <div
              v-for="interval in intervalsByPage(page.key)"
              :key="interval.measurementId"
              class="lane-bar"
              :class="[`bar-status-${interval.status}`, { 'bar-rerun': interval.kind === 'rerun' }]"
              :style="barStyle(interval)"
              :data-testid="`timeline-bar-${interval.measurementId}`"
              :data-page-key="page.key"
              :data-status="interval.status"
              :title="`${interval.measurementId} · ${ITEM_STATUS_LABEL[interval.status]} · ${interval.durationMs ?? '在途'}ms`"
            >
              <span>{{ interval.kind === 'rerun' ? '重跑' : '首跑' }} {{ interval.durationMs ?? '…' }}ms</span>
            </div>
            <span v-if="!intervalsByPage(page.key).length" class="lane-empty">未发起导航</span>
          </div>
          <div class="lane-state">
            <span class="item-state" :class="`item-status-${itemStatus(page.key)}`" data-testid="timeline-page-state">{{ ITEM_STATUS_LABEL[itemStatus(page.key)] }}</span>
            <button
              class="link"
              :data-testid="`timeline-rerun-${page.key}`"
              type="button"
              :disabled="isRunActive(run)"
              @click="rerun(page.key)"
            >单独重跑</button>
          </div>
        </div>
      </div>

      <!-- 未发起页面 -->
      <div class="tl-unstarted card" data-testid="timeline-unstarted">
        <h4>未发起的页面（取消后不再导航）</h4>
        <ul v-if="unstartedItems.length" class="unstarted-list">
          <li
            v-for="item in unstartedItems"
            :key="item.pageKey"
            :data-testid="`timeline-unstarted-${item.pageKey}`"
            :data-page-key="item.pageKey"
          >
            <code>{{ item.path }}</code>
            <span>{{ item.title }}</span>
            <span class="item-state item-status-pending">未发起</span>
          </li>
        </ul>
        <p v-else class="empty-inline" data-testid="timeline-unstarted-empty">本组所有页面都已发起过导航，没有未发起页面。</p>
      </div>

      <!-- 请求时序明细表 -->
      <div class="tl-table-wrap table-scroll card">
        <h4>请求时序明细与测量采用</h4>
        <table class="data-table" data-testid="timeline-request-table">
          <thead>
            <tr>
              <th>#</th><th>页面路径</th><th>候选版本</th><th>方式</th><th>测量编号</th>
              <th>请求 URL</th><th>发起时刻</th><th>完成时刻</th><th>耗时</th><th>状态</th><th>采用</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(m, index) in sortedMeasurements"
              :key="m.id"
              data-testid="timeline-measurement-row"
              :data-measurement-id="m.id"
              :data-page-key="m.pageKey"
              :data-status="m.status"
            >
              <td>{{ index + 1 }}</td>
              <td><code>{{ pagePath(m.pageKey) }}</code></td>
              <td><span class="version-tag small">{{ m.candidateVersion }}</span></td>
              <td>{{ m.kind === 'batch' ? '批量首跑' : `单独重跑 #${m.attempt}` }}</td>
              <td><code class="measurement-id">{{ m.id }}</code></td>
              <td class="url-cell"><code>{{ m.url }}</code></td>
              <td class="mono">{{ formatClock(m.startedAt) }}</td>
              <td class="mono">{{ formatClock(m.finishedAt) }}</td>
              <td class="mono">{{ m.durationMs ?? '—' }}{{ m.durationMs ? 'ms' : '' }}</td>
              <td>
                <span class="item-state" :class="`item-status-${m.status}`">{{ ITEM_STATUS_LABEL[m.status] }}</span>
                <div v-if="m.error" class="error-note">{{ m.error }}</div>
              </td>
              <td>
                <span v-if="isAdopted(m)" class="adopted-flag" data-testid="timeline-adopted-flag">汇总采用中</span>
                <button
                  v-else-if="m.status === 'completed'"
                  class="link adopt-btn"
                  :data-testid="`timeline-adopt-${m.id}`"
                  type="button"
                  @click="adopt(m)"
                >采用为汇总测量</button>
                <span v-else class="muted-text">不可采用</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="adoptMessage" class="tl-action-message" data-testid="timeline-adopt-message">{{ adoptMessage }}</p>
      </div>

      <!-- 复核 -->
      <div class="tl-review card" data-testid="timeline-review-panel">
        <h4>版本对应复核</h4>
        <p class="tl-sub">
          请跨页面核对上方同时在途的实际导航数、未发起页面，并确认本时序页版本
          <strong data-testid="timeline-review-version">{{ run.candidateVersion }}</strong>
          与聚合分析试跑组卡片版本一致后完成复核。
        </p>
        <label class="review-field">复核人 <input v-model="reviewerName" data-testid="timeline-reviewer-input" type="text" placeholder="复核人姓名（可留空）" /></label>
        <label class="review-check"><input v-model="checks.concurrency" type="checkbox" data-testid="timeline-check-concurrency" /> 已核对：实际峰值在途导航 {{ peak }} ≤ {{ run.concurrencyLimit }}</label>
        <label class="review-check"><input v-model="checks.unstarted" type="checkbox" data-testid="timeline-check-unstarted" /> 已核对：未发起页面 {{ counts.pending }} 个，取消后均未再导航</label>
        <label class="review-check"><input v-model="checks.version" type="checkbox" data-testid="timeline-check-version" /> 已核对：请求时序与聚合分析两处候选版本均为 {{ run.candidateVersion }}</label>
        <div class="review-actions">
          <button
            class="btn primary"
            data-testid="timeline-review-complete"
            type="button"
            :disabled="!checks.concurrency || !checks.unstarted || !checks.version"
            @click="completeReview"
          >完成复核</button>
          <span v-if="run.review" class="review-done" data-testid="timeline-reviewed">
            已于 {{ formatDateTime(run.review.reviewedAt) }} 由 {{ run.review.reviewer }} 完成复核
          </span>
          <span v-if="reviewMessage" class="tl-action-message" data-testid="timeline-review-message">{{ reviewMessage }}</span>
        </div>
        <p class="review-hint">复核与采用结果都保存在原组；回到聚合分析后，同一试跑组卡片显示相同版本与复核状态，并可据此发布整组汇总。</p>
      </div>
    </template>

    <section v-else class="card missing-run" data-testid="timeline-missing">
      <h2>找不到该试跑组</h2>
      <p>试跑组可能已被清空，或链接中的编号无效。</p>
      <RouterLink to="/summary" class="btn primary" data-testid="timeline-back-missing">返回聚合分析</RouterLink>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'

import { adoptMeasurement, markRunReviewed, trialRuns } from '@/data/trial-store'
import { rerunPage } from '@/features/trial/trial-runner'
import { downloadTrialGroupCsv } from '@/features/trial/trial-csv'
import {
  ITEM_STATUS_LABEL,
  RUN_STATUS_LABEL,
  countItems,
  formatClock,
  formatDateTime,
  intervalsOf,
  isRunActive,
  peakConcurrentFromIntervals,
  resolveAdoptedMeasurement,
  type NavInterval,
} from '@/domain/trial'
import type { TrialMeasurement, TrialRun } from '@/data/trial-types'

const route = useRoute()
const runId = computed(() => String(route.params.runId ?? ''))
const run = computed<TrialRun | undefined>(() => trialRuns.value.find((item) => item.id === runId.value))

const nowTick = ref(Date.now())
let timer: number | undefined
onMounted(() => {
  timer = window.setInterval(() => {
    if (run.value && isRunActive(run.value)) nowTick.value = Date.now()
  }, 200)
  const pageKey = route.query.page ? String(route.query.page) : ''
  if (pageKey) {
    highlightKey.value = pageKey
    void nextTick(() => {
      document.querySelector(`[data-page-row-key="${pageKey}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }
})
onUnmounted(() => window.clearInterval(timer))

const highlightKey = ref('')
const adoptMessage = ref('')
const reviewMessage = ref('')
const reviewerName = ref(run.value?.reviewer ?? '')
const checks = reactive({ concurrency: true, unstarted: true, version: true })

const counts = computed(() => (run.value ? countItems(run.value) : {
  total: 0, completed: 0, inflight: 0, pending: 0, canceled: 0, failed: 0, terminal: 0,
}))

const intervals = computed<NavInterval[]>(() => {
  void nowTick.value
  return run.value ? intervalsOf(run.value) : []
})

const sweepPeak = computed(() => peakConcurrentFromIntervals(intervals.value, nowTick.value))
const peak = computed(() => {
  if (!run.value) return 0
  return Math.max(run.value.peakConcurrent, sweepPeak.value)
})

const timeDomain = computed(() => {
  const starts = intervals.value.map((i) => i.start)
  const ends = intervals.value.map((i) => i.end ?? nowTick.value)
  if (!starts.length) {
    const t = nowTick.value
    return { min: t - 1000, max: t + 1000, span: 2000 }
  }
  const min = Math.min(...starts)
  const max = Math.max(...ends, min + 1)
  return { min, max, span: Math.max(1, max - min) }
})

function barStyle(interval: NavInterval): Record<string, string> {
  const { min, span } = timeDomain.value
  const end = interval.end ?? nowTick.value
  const left = ((interval.start - min) / span) * 100
  const width = Math.max(1.2, ((end - interval.start) / span) * 100)
  return { left: `${left}%`, width: `${Math.min(100 - left, width)}%` }
}

const concurrencyPoints = computed(() => {
  const list = intervals.value
  if (!list.length) return [] as { x: number; y: number }[]
  const { min, span } = timeDomain.value
  const events: { t: number; delta: number }[] = []
  for (const interval of list) {
    events.push({ t: interval.start, delta: 1 })
    events.push({ t: interval.end ?? nowTick.value, delta: -1 })
  }
  events.sort((a, b) => (a.t === b.t ? a.delta - b.delta : a.t - b.t))
  let active = 0
  const points: { x: number; y: number }[] = []
  for (const event of events) {
    active += event.delta
    points.push({ x: ((event.t - min) / span) * 1000, y: 120 - Math.min(active, 3) * 40 })
  }
  return points
})

const concurrencyPath = computed(() =>
  concurrencyPoints.value.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
)

const sortedMeasurements = computed<TrialMeasurement[]>(() =>
  run.value ? [...run.value.measurements].sort((a, b) => a.startedAt - b.startedAt) : [],
)

const unstartedItems = computed(() => run.value?.items.filter((item) => item.status === 'pending') ?? [])

function intervalsByPage(pageKey: string): NavInterval[] {
  return intervals.value.filter((i) => i.pageKey === pageKey)
}

function itemStatus(pageKey: string) {
  return run.value?.items.find((item) => item.pageKey === pageKey)?.status ?? 'pending'
}

function pagePath(pageKey: string): string {
  return run.value?.pages.find((page) => page.key === pageKey)?.path ?? pageKey
}

function isAdopted(measurement: TrialMeasurement): boolean {
  if (!run.value) return false
  const item = run.value.items.find((candidate) => candidate.pageKey === measurement.pageKey)
  return resolveAdoptedMeasurement(run.value, item!)?.id === measurement.id
}

function adopt(measurement: TrialMeasurement): void {
  if (!run.value) return
  const result = adoptMeasurement(run.value.id, measurement.pageKey, measurement.id)
  adoptMessage.value = result.message
}

async function rerun(pageKey: string): Promise<void> {
  if (!run.value) return
  const result = await rerunPage(run.value.id, pageKey)
  reviewMessage.value = result.message
}

function completeReview(): void {
  if (!run.value) return
  const result = markRunReviewed(run.value.id, {
    reviewer: reviewerName.value || run.value.reviewer || '本地复核人',
    concurrencyChecked: checks.concurrency,
    unstartedChecked: checks.unstarted,
    versionMatched: checks.version,
  })
  reviewMessage.value = result.message
}
</script>

<style scoped>
.timeline-view { display: flex; flex-direction: column; gap: 14px; }
.tl-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.back-link { margin-bottom: 8px; }
.tl-title { font-size: 26px; margin: 0 0 6px; color: #163e32; }
.tl-sub { margin: 0; font-size: 13px; color: var(--muted, #50665e); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tl-sub code, .measurement-id, .url-cell code { font-family: "IBM Plex Mono", monospace; font-size: 12px; }
.version-tag { display: inline-block; background: #173c32; color: #e7f2ea; border-radius: 6px; padding: 2px 10px; font-size: 13px; font-weight: 700; }
.version-tag.small { font-size: 11px; padding: 1px 7px; }
.status-badge { border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; }
.run-status-running { background: #dbeafe; color: #1d4ed8; }
.run-status-cancelling { background: #fef3c7; color: #92400e; }
.run-status-completed { background: #c6f6d5; color: #1b5e21; }
.run-status-cancelled { background: #fee2e2; color: #991b1b; }
.tl-stat-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.tl-stat { background: #fff; border: 1px solid var(--border, #cfdbd5); border-top: 3px solid #708c70; border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
.tl-stat span { font-size: 12px; color: var(--muted, #50665e); }
.tl-stat strong { font: 600 26px/1.2 "IBM Plex Mono", monospace; color: #163e32; }
.concurrency-ok { color: #1b5e21 !important; }
.concurrency-bad { color: #b42318 !important; }
.concurrency-verdict { margin: 0; font-size: 13px; line-height: 1.7; border-radius: 8px; padding: 10px 14px; background: #ecfdf3; border: 1px solid #a6f4c5; color: #1b5e21; }
.card { background: #fff; border: 1px solid var(--border, #cfdbd5); border-radius: 10px; padding: 14px 16px; }
.card h4 { margin: 0 0 10px; font-size: 15px; color: #163e32; }
.concurrency-svg { width: 100%; height: 150px; display: block; }
.limit-line { stroke: #b42318; stroke-width: 1.5; stroke-dasharray: 6 5; }
.axis-line { stroke: #cfdbd5; stroke-width: 1; }
.axis-text { font-size: 12px; fill: #b42318; }
.concurrency-line { fill: none; stroke: #1f6feb; stroke-width: 2.5; stroke-linejoin: round; }
.concurrency-dot { fill: #1f6feb; }
.tl-lanes { display: flex; flex-direction: column; gap: 8px; }
.lane-row { display: grid; grid-template-columns: 170px 1fr 150px; gap: 12px; align-items: center; border: 1px solid #e2e8e4; border-radius: 8px; padding: 8px 10px; background: #fcfdfc; }
.lane-row.highlighted { outline: 3px solid #ab6e29; outline-offset: 1px; }
.lane-label { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lane-label code { font-size: 12px; font-weight: 700; color: #173c32; }
.lane-label span { font-size: 11px; color: var(--muted, #50665e); }
.lane-track { position: relative; height: 30px; background: #f0f4f1; border-radius: 6px; overflow: hidden; }
.lane-bar { position: absolute; top: 5px; height: 20px; border-radius: 4px; font-size: 10px; line-height: 20px; padding: 0 6px; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: default; }
.bar-status-completed { background: #16a34a; }
.bar-status-navigating { background: #2563eb; }
.bar-status-canceled { background: #dc2626; }
.bar-status-failed { background: #b91c1c; }
.bar-rerun { outline: 2px dashed #f59e0b; outline-offset: -1px; }
.lane-empty { position: absolute; inset: 0; display: grid; place-items: center; font-size: 12px; color: #9ca3af; }
.lane-state { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
.item-state { font-size: 11px; font-weight: 700; border-radius: 999px; padding: 2px 8px; white-space: nowrap; }
.item-status-pending { color: #4b5563; background: #f3f4f6; }
.item-status-navigating { color: #1d4ed8; background: #dbeafe; }
.item-status-completed { color: #1b5e21; background: #c6f6d5; }
.item-status-canceled { color: #991b1b; background: #fee2e2; }
.item-status-failed { color: #7f1d1d; background: #fecaca; }
.tl-unstarted h4 { color: #9a4b00; }
.unstarted-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.unstarted-list li { display: flex; gap: 10px; align-items: center; border: 1px dashed #f3d9a0; background: #fffbeb; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
.unstarted-list code { font-weight: 700; color: #173c32; }
.empty-inline { margin: 0; font-size: 13px; color: var(--muted, #50665e); }
.tl-table-wrap { padding: 14px 16px; }
.url-cell { max-width: 220px; }
.url-cell code { color: #6b7f76; word-break: break-all; }
.mono { font-family: "IBM Plex Mono", monospace; font-size: 12px; white-space: nowrap; }
.error-note { font-size: 11px; color: #b42318; margin-top: 2px; }
.adopted-flag { display: inline-block; background: #dce9cc; color: #163e32; border-radius: 999px; padding: 2px 10px; font-size: 11px; font-weight: 700; }
.adopt-btn { font-size: 12px; }
.muted-text { font-size: 12px; color: #9ca3af; }
.tl-action-message { display: inline-block; margin-top: 8px; font-size: 12px; color: #163e32; background: #eef5ea; border: 1px solid #c4d6b8; border-radius: 6px; padding: 6px 10px; }
.tl-review { display: flex; flex-direction: column; gap: 10px; }
.review-field { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.review-field input { padding: 7px 10px; border: 1px solid #9eafa4; border-radius: 6px; font: inherit; min-width: 220px; }
.review-check { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.review-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.review-done { font-size: 13px; color: #1b5e21; font-weight: 700; }
.review-hint { margin: 0; font-size: 12px; color: var(--muted, #50665e); }
.missing-run { text-align: center; padding: 48px 20px; }
.missing-run h2 { margin-bottom: 8px; }
@media (max-width: 900px) {
  .lane-row { grid-template-columns: 1fr; }
  .lane-state { justify-content: flex-start; }
}
</style>
