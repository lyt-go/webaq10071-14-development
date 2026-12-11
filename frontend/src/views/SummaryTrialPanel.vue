<template>
  <section class="trial-workspace" data-testid="summary-trial" aria-label="候选发布版批量试跑">
    <div class="trial-titlebar">
      <div>
        <h3 class="trial-h3">候选发布版 · 所选页面批量试跑</h3>
        <p class="trial-sub">
          按候选发布版对所选页面发起真实浏览器导航，调度器保证同时在途导航不超过
          <strong>{{ TRIAL_CONCURRENCY_LIMIT }}</strong> 个。聚合分析只采用本版试跑组里真实完成的逐页测量决定能否发布整组汇总。
        </p>
      </div>
      <span class="trial-badge" data-testid="trial-concurrency-rule">并发上限 {{ TRIAL_CONCURRENCY_LIMIT }} 个导航</span>
    </div>

    <div class="trial-form card">
      <div class="trial-form-row">
        <label class="trial-field">
          <span>候选发布版</span>
          <input
            v-model="version"
            data-testid="trial-version-input"
            list="trial-version-options"
            type="text"
            placeholder="例如 v2.5.0-rc1"
            autocomplete="off"
          />
          <datalist id="trial-version-options">
            <option v-for="item in CANDIDATE_VERSIONS" :key="item" :value="item"></option>
          </datalist>
        </label>
        <label class="trial-field trial-field-reviewer">
          <span>复核人（可选）</span>
          <input v-model="reviewer" data-testid="trial-reviewer-input" type="text" placeholder="默认：本地复核人" autocomplete="off" />
        </label>
      </div>

      <fieldset class="page-picker">
        <legend>
          选择试跑页面
          <span class="selected-count" data-testid="trial-selected-count">已选 {{ selectedKeys.length }} / {{ TRIAL_PAGES.length }} 页</span>
        </legend>
        <label class="page-check page-check-all">
          <input
            type="checkbox"
            data-testid="trial-select-all"
            :checked="allSelected"
            @change="toggleAll"
          />
          <span>全选 {{ TRIAL_PAGES.length }} 个页面</span>
        </label>
        <div class="page-grid">
          <label
            v-for="page in TRIAL_PAGES"
            :key="page.key"
            class="page-check"
            :data-testid="`trial-page-${page.key}`"
          >
            <input
              v-model="selectedKeys"
              type="checkbox"
              data-testid="trial-page-checkbox"
              :value="page.key"
            />
            <span class="page-check-body">
              <span class="page-check-line">
                <code class="page-path">{{ page.path }}</code>
                <span class="page-title">{{ page.title }}</span>
              </span>
              <code class="page-url">{{ page.url }}</code>
              <span class="page-desc">{{ page.desc }}</span>
            </span>
          </label>
        </div>
      </fieldset>

      <div class="trial-actions">
        <button
          class="btn primary trial-start-btn"
          data-testid="trial-start"
          type="button"
          :disabled="Boolean(activeRun) || starting"
          @click="startBatchNow"
        >
          {{ activeRun ? '已有试跑进行中' : `开始批量试跑（${selectedKeys.length} 页）` }}
        </button>
        <button
          v-if="activeRun"
          class="btn danger"
          data-testid="trial-cancel"
          type="button"
          @click="cancelActive"
        >
          取消试跑
        </button>
        <button class="btn ghost" data-testid="trial-clear" type="button" @click="clearRuns">
          清空试跑记录
        </button>
        <span v-if="actionMessage" class="trial-action-message" data-testid="trial-action-message">{{ actionMessage }}</span>
      </div>
      <p v-if="formError" class="trial-error" data-testid="trial-form-error">{{ formError }}</p>
    </div>

    <!-- 活动试跑的实时进度 -->
    <article
      v-if="activeRun && activeCounts"
      class="trial-live card"
      data-testid="trial-progress"
      :data-run-id="activeRun.id"
      :data-version="activeRun.candidateVersion"
    >
      <header class="trial-live-head">
        <div>
          <strong>进行中的试跑组</strong>
          <span class="run-id" data-testid="trial-active-run-id">{{ activeRun.id }}</span>
          <span class="version-tag" data-testid="trial-active-version">{{ activeRun.candidateVersion }}</span>
          <span class="status-badge" :class="`run-status-${activeRun.status}`" data-testid="trial-active-status">
            {{ RUN_STATUS_LABEL[activeRun.status] }}
          </span>
        </div>
        <div class="count-chips" data-testid="trial-counts">
          <span class="chip chip-completed" data-testid="trial-count-completed">已完成 {{ activeCounts.completed }}</span>
          <span class="chip chip-inflight" data-testid="trial-count-inflight">导航中 {{ activeCounts.inflight }}</span>
          <span class="chip chip-pending" data-testid="trial-count-pending">未发起 {{ activeCounts.pending }}</span>
          <span v-if="activeCounts.canceled" class="chip chip-canceled" data-testid="trial-count-canceled">已取消 {{ activeCounts.canceled }}</span>
          <span v-if="activeCounts.failed" class="chip chip-failed" data-testid="trial-count-failed">失败 {{ activeCounts.failed }}</span>
          <span class="chip chip-peak" data-testid="trial-count-peak">峰值在途 {{ activeRun.peakConcurrent }} / {{ activeRun.concurrencyLimit }}</span>
        </div>
      </header>
      <ul class="live-page-list">
        <li
          v-for="item in activeRun.items"
          :key="item.pageKey"
          class="live-page-row"
          data-testid="trial-page-row"
          :data-page-key="item.pageKey"
          :data-status="item.status"
        >
          <span class="status-dot" :class="`item-status-${item.status}`"></span>
          <code class="page-path">{{ item.path }}</code>
          <span class="page-title">{{ item.title }}</span>
          <span class="item-state" :class="`item-status-${item.status}`" data-testid="trial-page-state">{{ ITEM_STATUS_LABEL[item.status] }}</span>
          <span class="item-meta">
            <template v-if="item.status === 'completed'">
              实测 {{ lastDuration(activeRun, item.pageKey) }}ms ·
              <code>{{ lastMeasurementId(activeRun, item.pageKey) }}</code>
            </template>
            <template v-else-if="item.status === 'navigating'">导航已发起，等待真实加载…</template>
            <template v-else-if="item.status === 'pending'">队列等待，取消后不会发起导航</template>
            <template v-else>{{ item.status === 'canceled' ? '导航中断，结果保留在原组' : '导航失败，证据保留在原组' }}</template>
          </span>
        </li>
      </ul>
      <p class="trial-live-tip">
        取消后：已完成证据留在原组可核对；未发起页面不再导航；在途页面之后真实完成或被取消，其结果都会写回同一试跑组。
      </p>
    </article>

    <!-- 历史试跑组（原组证据） -->
    <div class="trial-groups">
      <h4 class="trial-section-title">试跑组与逐页证据（原组可核对）</h4>
      <p v-if="trialRuns.length === 0" class="empty-state">
        尚无候选版试跑记录。填写版本、选择页面后发起第一批整组试跑。
      </p>
      <article
        v-for="run in trialRuns"
        :key="run.id"
        class="trial-group card"
        data-testid="trial-group-card"
        :data-run-id="run.id"
        :data-version="run.candidateVersion"
      >
        <header class="group-head">
          <div class="group-head-main">
            <strong class="run-id" data-testid="trial-group-run-id">{{ run.id }}</strong>
            <span class="version-tag" :data-testid="`trial-group-version-${run.id}`">{{ run.candidateVersion }}</span>
            <span class="status-badge" :class="`run-status-${run.status}`" :data-testid="`trial-group-status-${run.id}`">
              {{ RUN_STATUS_LABEL[run.status] }}
            </span>
            <span class="group-time">{{ formatDateTime(run.createdAt) }}</span>
          </div>
          <div class="group-head-actions">
            <RouterLink
              :to="`/summary/trials/${run.id}`"
              class="btn"
              :data-testid="`trial-timeline-link-${run.id}`"
            >
              查看请求时序
            </RouterLink>
            <button
              class="btn primary"
              :data-testid="`trial-publish-${run.id}`"
              type="button"
              :disabled="!evaluatePublish(run).ok"
              :title="evaluatePublish(run).ok ? '用本组本版真实完成的逐页测量发布整组汇总' : evaluatePublish(run).blockers.join('；')"
              @click="publishGroup(run)"
            >
              发布整组汇总
            </button>
            <button class="btn" :data-testid="`trial-review-${run.id}`" type="button" @click="quickReview(run)">
              {{ run.review ? '复核已完成' : '完成复核' }}
            </button>
            <button class="btn ghost" :data-testid="`trial-export-group-${run.id}`" type="button" @click="exportGroupCsv(run)">
              导出本组测量
            </button>
          </div>
        </header>

        <div class="group-stats" :data-testid="`trial-group-counts-${run.id}`">
          <span>页面 {{ countItems(run).total }}</span>
          <span class="text-completed">已完成 {{ countItems(run).completed }}</span>
          <span class="text-inflight">在途 {{ countItems(run).inflight }}</span>
          <span class="text-pending">未发起 {{ countItems(run).pending }}</span>
          <span class="text-canceled" v-if="countItems(run).canceled">已取消 {{ countItems(run).canceled }}</span>
          <span class="text-failed" v-if="countItems(run).failed">失败 {{ countItems(run).failed }}</span>
          <span>峰值同时在途 <strong :class="{ 'concurrency-ok': run.peakConcurrent <= run.concurrencyLimit }" data-testid="trial-group-peak">{{ run.peakConcurrent }}</strong> / {{ run.concurrencyLimit }}</span>
          <span v-if="run.review" class="review-badge" :data-testid="`trial-group-reviewed-${run.id}`">
            已复核 · {{ run.review.reviewer }} · {{ formatDateTime(run.review.reviewedAt) }}
          </span>
          <span v-if="run.publishedAt" class="published-badge" :data-testid="`trial-group-published-${run.id}`">
            整组汇总已发布 · {{ formatDateTime(run.publishedAt) }}
          </span>
        </div>

        <ul class="group-page-list">
          <li
            v-for="item in run.items"
            :key="item.pageKey"
            class="group-page-row"
            data-testid="trial-group-page-row"
            :data-run-id="run.id"
            :data-page-key="item.pageKey"
            :data-status="item.status"
          >
            <span class="status-dot" :class="`item-status-${item.status}`"></span>
            <code class="page-path">{{ item.path }}</code>
            <span class="item-state" :class="`item-status-${item.status}`">{{ ITEM_STATUS_LABEL[item.status] }}</span>
            <span class="group-measure">
              <template v-if="adoptedId(run, item)">
                采用测量
                <code :data-testid="`trial-adopted-id-${run.id}-${item.pageKey}`">{{ adoptedId(run, item) }}</code>
              </template>
              <template v-else-if="item.lastMeasurementId">最近测量 <code>{{ item.lastMeasurementId }}</code></template>
              <template v-else>无测量</template>
            </span>
            <span class="group-row-actions">
              <button
                class="link"
                :data-testid="`trial-rerun-${run.id}-${item.pageKey}`"
                type="button"
                :disabled="isRunActive(run)"
                @click="rerunOne(run, item.pageKey)"
              >
                单独重跑
              </button>
              <RouterLink
                :to="`/summary/trials/${run.id}?page=${item.pageKey}`"
                class="link"
                :data-testid="`trial-measurements-link-${run.id}-${item.pageKey}`"
              >
                测量/采用
              </RouterLink>
            </span>
          </li>
        </ul>

        <p v-if="!evaluatePublish(run).ok" class="publish-block" :data-testid="`trial-publish-block-${run.id}`">
          暂不能发布整组汇总：{{ evaluatePublish(run).blockers.join('；') }}。未实际完成的页面不得算作通过。
        </p>
        <p v-else class="publish-ready" :data-testid="`trial-publish-ready-${run.id}`">
          组内 {{ evaluatePublish(run).adoptedCount }} 个页面均有本组本版真实完成的采用测量，可以发布整组汇总。
        </p>
      </article>
    </div>

    <!-- 候选版整组结果比较 -->
    <div v-if="comparisonRows.length" class="trial-compare card" data-testid="trial-comparison">
      <h4 class="trial-section-title">候选发布版整组试跑比较</h4>
      <div class="table-scroll">
        <table class="data-table compare-table">
          <thead>
            <tr>
              <th>页面路径</th>
              <th v-for="col in comparisonColumns" :key="col.runId">
                {{ col.version }}
                <br /><small>{{ col.runId }}</small>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in comparisonRows" :key="row.page.key">
              <td><code>{{ row.page.path }}</code> {{ row.page.title }}</td>
              <td v-for="cell in row.cells" :key="cell.runId" :data-testid="`trial-compare-cell-${row.page.key}-${cell.runId}`">
                <span v-if="cell.durationMs !== null" class="compare-duration">{{ cell.durationMs }}ms</span>
                <span v-else class="compare-missing">— {{ RUN_STATUS_LABEL[cell.status] }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 汇总采用溯源：下载的聚合分析记录里也带这两个编号 -->
    <div class="adoption-trace" data-testid="adoption-trace">
      <h4 class="trial-section-title">汇总采用测量溯源</h4>
      <p class="trial-sub">每条候选版汇总记录都写明采用了哪一次测量、属于哪个试跑组；不会用其他候选版或同页其他未被采用的试跑结果补缺。</p>
      <div class="table-scroll" v-if="adoptedSummaryRows.length">
        <table class="data-table">
          <thead>
            <tr>
              <th>聚合记录</th><th>页面路径</th><th>候选版本</th><th>采样次数</th><th>中位耗时</th>
              <th>采用测量</th><th>试跑组</th><th>时序核对</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in adoptedSummaryRows" :key="String(row.id)" data-testid="adoption-row" :data-measurement="String(row['采用测量'] ?? '')">
              <td>#{{ row.id }}</td>
              <td><code>{{ row['页面路径'] }}</code></td>
              <td>{{ row['生效版本'] }}</td>
              <td>{{ row['采样次数'] }}</td>
              <td>{{ row['中位耗时'] }}ms</td>
              <td><code class="adopted-measurement-id" :data-testid="`adopted-measurement-${String(row['页面路径']).replace(/\//g, '')}`">{{ row['采用测量'] }}</code></td>
              <td><code>{{ row['试跑组'] }}</code></td>
              <td>
                <RouterLink
                  class="link"
                  :to="`/summary/trials/${String(row['试跑组'])}`"
                  :data-testid="`adoption-timeline-${String(row.id)}`"
                >
                  打开请求时序
                </RouterLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="empty-state" data-testid="adoption-empty">
        尚未发布任何候选版整组汇总。完成 8 页真实试跑并发布后，这里会列出每条汇总采用的测量编号。
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { CANDIDATE_VERSIONS, TRIAL_CONCURRENCY_LIMIT, TRIAL_PAGES } from '@/data/trial-catalog'
import {
  createBatchRun,
  getRun,
  markRunReviewed,
  publishRunSummary,
  requestCancelRun,
  resetTrialRuns,
  trialRuns,
} from '@/data/trial-store'
import { rerunPage, startBatch } from '@/features/trial/trial-runner'
import { downloadTrialGroupCsv } from '@/features/trial/trial-csv'
import {
  ITEM_STATUS_LABEL,
  RUN_STATUS_LABEL,
  buildVersionComparison,
  countItems,
  evaluatePublish,
  formatDateTime,
  isRunActive,
  resolveAdoptedMeasurement,
} from '@/domain/trial'
import type { TrialItem, TrialRun } from '@/data/trial-types'

const emit = defineEmits<{ (event: 'published'): void }>()

const version = ref('v2.5.0-rc1')
const reviewer = ref('')
const selectedKeys = ref<string[]>(TRIAL_PAGES.map((page) => page.key))
const starting = ref(false)
const formError = ref('')
const actionMessage = ref('')
const summaryRows = ref<EntryRow[]>([])

const allSelected = computed(() => selectedKeys.value.length === TRIAL_PAGES.length)

const activeRun = computed<TrialRun | null>(
  () => trialRuns.value.find((run) => isRunActive(run)) ?? null,
)
const activeCounts = computed(() => (activeRun.value ? countItems(activeRun.value) : null))

const adoptedSummaryRows = computed(() =>
  summaryRows.value
    .filter((row) => Boolean(row['采用测量']))
    .sort((a, b) => Number(b.id) - Number(a.id)),
)

const comparisonColumns = computed(() =>
  trialRuns.value
    .filter((run) => evaluatePublish(run).adoptedCount > 0 || run.status === 'completed' || run.status === 'cancelled')
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((run) => ({ runId: run.id, version: run.candidateVersion })),
)

const comparisonRows = computed(() =>
  TRIAL_PAGES.map((page) => ({
    page,
    cells: buildVersionComparison(trialRuns.value, page.key),
  })).filter((row) => row.cells.length > 0),
)

function toggleAll(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  selectedKeys.value = checked ? TRIAL_PAGES.map((page) => page.key) : []
}

function refreshSummaryRows(): void {
  summaryRows.value = listRows('summary')
}

onMounted(refreshSummaryRows)

async function startBatchNow(): Promise<void> {
  formError.value = ''
  actionMessage.value = ''
  if (!version.value.trim()) {
    formError.value = '请先填写候选发布版版本号（例如 v2.5.0-rc1）。'
    return
  }
  if (selectedKeys.value.length === 0) {
    formError.value = '请至少选择一个试跑页面。'
    return
  }
  if (activeRun.value) {
    formError.value = '已有试跑组正在进行，请先取消或等待结束。'
    return
  }
  starting.value = true
  try {
    const run = createBatchRun(version.value, reviewer.value, [...selectedKeys.value])
    actionMessage.value = `试跑组 ${run.id} 已按候选版 ${run.candidateVersion} 发起，并发上限 ${run.concurrencyLimit}。`
    await startBatch(run.id)
    const finished = getRun(run.id) ?? run
    actionMessage.value = `试跑组 ${run.id} 已结束：${RUN_STATUS_LABEL[finished.status]}，证据已保存在原组。`
  } catch (error) {
    formError.value = error instanceof Error ? error.message : '发起试跑失败'
  } finally {
    starting.value = false
  }
}

function cancelActive(): void {
  const run = activeRun.value
  if (!run) return
  requestCancelRun(run)
  actionMessage.value = `已请求取消试跑组 ${run.id}：未发起页面不再导航；在途页面的最终结果会继续写回原组。`
}

function publishGroup(run: TrialRun): void {
  const result = publishRunSummary(run.id, reviewer.value || undefined)
  actionMessage.value = result.message
  if (result.ok) {
    refreshSummaryRows()
    emit('published')
  }
}

function quickReview(run: TrialRun): void {
  const result = markRunReviewed(run.id, {
    reviewer: reviewer.value || run.reviewer || '本地复核人',
    concurrencyChecked: true,
    unstartedChecked: true,
    versionMatched: true,
  })
  actionMessage.value = result.message ? `试跑组 ${run.id} 已完成复核（两处版本：${run.candidateVersion}）。` : result.message
}

async function rerunOne(run: TrialRun, pageKey: string): Promise<void> {
  actionMessage.value = ''
  const result = await rerunPage(run.id, pageKey)
  actionMessage.value = result.message
}

function adoptedId(run: TrialRun, item: TrialItem): string | undefined {
  return resolveAdoptedMeasurement(run, item)?.id ?? item.adoptedMeasurementId
}

function lastMeasurementId(run: TrialRun, pageKey: string): string {
  const item = run.items.find((candidate) => candidate.pageKey === pageKey)
  if (!item) return '—'
  return item.lastMeasurementId ?? item.batchMeasurementId ?? '—'
}

function lastDuration(run: TrialRun, pageKey: string): number {
  const item = run.items.find((candidate) => candidate.pageKey === pageKey)
  const id = item?.lastMeasurementId
  const measurement = run.measurements.find((m) => m.id === id)
  return measurement?.durationMs ?? 0
}

function exportGroupCsv(run: TrialRun): void {
  downloadTrialGroupCsv(run)
  actionMessage.value = `已导出试跑组 ${run.id} 的 ${run.measurements.length} 条逐页测量。`
}

function clearRuns(): void {
  if (trialRuns.value.some((run) => isRunActive(run))) {
    formError.value = '有试跑正在进行，不能清空记录。'
    return
  }
  if (window.confirm('确定清空全部候选版试跑组与测量证据吗？已发布的聚合分析记录不会被删除。')) {
    resetTrialRuns()
    summaryRows.value = []
    actionMessage.value = '试跑记录已清空。'
  }
}
</script>

<style scoped>
.trial-workspace {
  background: #fbfdfb;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
  padding: 16px 18px;
  margin: 14px 0 20px;
}
.trial-titlebar { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.trial-h3 { margin: 0 0 6px; font-size: 19px; color: #163e32; }
.trial-sub { margin: 0; font-size: 13px; color: var(--muted, #50665e); line-height: 1.7; max-width: 920px; }
.trial-badge { white-space: nowrap; background: #dce9cc; color: #163e32; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 700; }
.card { background: #fff; border: 1px solid var(--border, #cfdbd5); border-radius: 10px; }
.trial-form { padding: 14px 16px; margin-top: 14px; }
.trial-form-row { display: flex; gap: 14px; flex-wrap: wrap; }
.trial-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted, #50665e); flex: 1; min-width: 220px; }
.trial-field-reviewer { max-width: 240px; }
.trial-field input { font: inherit; padding: 8px 10px; border: 1px solid #9eafa4; border-radius: 6px; }
.page-picker { border: 1px dashed #9eafa4; border-radius: 8px; margin: 14px 0 0; padding: 10px 12px 12px; }
.page-picker legend { font-size: 13px; font-weight: 700; color: #163e32; padding: 0 6px; }
.selected-count { font-weight: 400; color: var(--muted, #50665e); font-size: 12px; margin-left: 8px; }
.page-check-all { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; padding: 4px 0 8px; cursor: pointer; }
.page-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 8px; }
.page-check { display: flex; gap: 8px; align-items: flex-start; border: 1px solid var(--border, #cfdbd5); border-radius: 8px; padding: 8px 10px; background: #f7faf6; cursor: pointer; }
.page-check input { margin-top: 3px; }
.page-check-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.page-check-line { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.page-path { color: #173c32; font-size: 12px; font-weight: 700; }
.page-title { font-size: 12px; color: #192e27; }
.page-url { font-size: 11px; color: #6b7f76; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.page-desc { font-size: 11px; color: var(--muted, #50665e); }
.trial-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 14px; }
.btn.danger { border-color: #b42318; color: #b42318; background: #fff; }
.btn.danger:hover { background: #fef3f2; }
.trial-start-btn { min-width: 220px; }
.trial-action-message { font-size: 12px; color: #163e32; background: #eef5ea; border: 1px solid #c4d6b8; border-radius: 6px; padding: 6px 10px; flex: 1; min-width: 240px; }
.trial-error { color: #b42318; font-size: 13px; margin: 10px 0 0; }
.trial-live { padding: 14px 16px; margin-top: 14px; border-color: #708c70; }
.trial-live-head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: center; }
.run-id { font-family: "IBM Plex Mono", monospace; font-size: 12px; color: #344e40; margin: 0 8px; }
.version-tag { display: inline-block; background: #173c32; color: #e7f2ea; border-radius: 6px; padding: 2px 8px; font-size: 12px; font-weight: 700; margin-right: 6px; }
.status-badge { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; }
.run-status-running { background: #dbeafe; color: #1d4ed8; }
.run-status-cancelling { background: #fef3c7; color: #92400e; }
.run-status-completed { background: #c6f6d5; color: #1b5e21; }
.run-status-cancelled { background: #fee2e2; color: #991b1b; }
.count-chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chip { font-size: 12px; border-radius: 999px; padding: 3px 10px; border: 1px solid transparent; }
.chip-completed { background: #c6f6d5; color: #1b5e21; }
.chip-inflight { background: #dbeafe; color: #1d4ed8; }
.chip-pending { background: #e5e7eb; color: #374151; }
.chip-canceled { background: #fee2e2; color: #991b1b; }
.chip-failed { background: #fecaca; color: #7f1d1d; }
.chip-peak { background: #e6ede7; color: #163e32; font-weight: 700; }
.live-page-list, .group-page-list { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.live-page-row, .group-page-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; border: 1px solid #e2e8e4; border-radius: 8px; padding: 8px 10px; background: #fcfdfc; }
.status-dot { width: 9px; height: 9px; border-radius: 50%; background: #9ca3af; flex: none; }
.status-dot.item-status-pending { background: #9ca3af; }
.status-dot.item-status-navigating { background: #2563eb; box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.15); animation: pulse 1s infinite; }
.status-dot.item-status-completed { background: #16a34a; }
.status-dot.item-status-canceled { background: #dc2626; }
.status-dot.item-status-failed { background: #b91c1c; }
@keyframes pulse { 50% { opacity: 0.45; } }
.item-state { font-size: 12px; font-weight: 700; border-radius: 999px; padding: 1px 8px; }
.item-status-pending { color: #4b5563; background: #f3f4f6; }
.item-status-navigating { color: #1d4ed8; background: #dbeafe; }
.item-status-completed { color: #1b5e21; background: #c6f6d5; }
.item-status-canceled { color: #991b1b; background: #fee2e2; }
.item-status-failed { color: #7f1d1d; background: #fecaca; }
.item-meta, .group-measure { font-size: 12px; color: var(--muted, #50665e); display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.item-meta code, .group-measure code, .adopted-measurement-id { font-family: "IBM Plex Mono", monospace; font-size: 11px; color: #163e32; }
.trial-live-tip { font-size: 12px; color: var(--muted, #50665e); margin: 10px 0 0; }
.trial-groups { margin-top: 18px; display: flex; flex-direction: column; gap: 12px; }
.trial-section-title { font-size: 15px; margin: 0 0 4px; color: #163e32; }
.trial-group { padding: 14px 16px; }
.group-head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.group-head-main { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.group-head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.group-head-actions .btn { min-height: 34px; padding: 4px 12px; font-size: 12px; }
.group-time { font-size: 11px; color: var(--muted, #50665e); }
.group-stats { display: flex; gap: 12px; flex-wrap: wrap; font-size: 12px; color: #344e40; margin-top: 10px; }
.group-stats .text-completed { color: #1b5e21; font-weight: 700; }
.group-stats .text-inflight { color: #1d4ed8; font-weight: 700; }
.group-stats .text-pending { color: #4b5563; font-weight: 700; }
.group-stats .text-canceled, .group-stats .text-failed { color: #991b1b; font-weight: 700; }
.concurrency-ok { color: #1b5e21; }
.review-badge, .published-badge { background: #dce9cc; color: #163e32; border-radius: 999px; padding: 2px 10px; font-weight: 700; }
.published-badge { background: #c6f6d5; color: #1b5e21; }
.group-row-actions { margin-left: auto; display: flex; gap: 10px; }
.group-row-actions .link { font-size: 12px; }
.publish-block { margin: 10px 0 0; font-size: 12px; color: #9a4b00; background: #fef3c7; border: 1px solid #f3d9a0; border-radius: 6px; padding: 8px 10px; }
.publish-ready { margin: 10px 0 0; font-size: 12px; color: #1b5e21; background: #ecfdf3; border: 1px solid #a6f4c5; border-radius: 6px; padding: 8px 10px; }
.trial-compare, .adoption-trace { margin-top: 18px; padding: 14px 16px; }
.compare-table small { color: var(--muted, #50665e); font-family: monospace; }
.compare-duration { font-family: "IBM Plex Mono", monospace; font-weight: 700; color: #163e32; }
.compare-missing { color: #9a4b00; font-size: 12px; }
.adoption-trace .table-scroll { margin-top: 10px; }
@media (max-width: 720px) {
  .group-row-actions { margin-left: 0; width: 100%; }
  .trial-field-reviewer { max-width: none; }
}
</style>
