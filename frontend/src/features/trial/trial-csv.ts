import { ITEM_STATUS_LABEL, resolveAdoptedMeasurement } from '@/domain/trial'
import type { TrialRun } from '@/data/trial-types'

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

/** 导出一个试跑组的全部逐页测量（含测量编号、版本、时序、采用标记）。 */
export function downloadTrialGroupCsv(run: TrialRun): void {
  const header = [
    '试跑组', '候选版本', '页面路径', '页面Key', '测量编号', '测量次序', '测量方式',
    '状态', '导航URL', '发起时刻', '完成时刻', '耗时毫秒', '是否汇总采用', '页面标题',
  ]
  const lines = [header.map(csvCell).join(',')]
  for (const m of [...run.measurements].sort((a, b) => a.startedAt - b.startedAt)) {
    const item = run.items.find((candidate) => candidate.pageKey === m.pageKey)
    const adopted = item ? resolveAdoptedMeasurement(run, item)?.id === m.id : false
    const statusLabel = m.status === 'navigating' ? ITEM_STATUS_LABEL.navigating : ITEM_STATUS_LABEL[m.status]
    lines.push([
      run.id,
      run.candidateVersion,
      run.pages.find((page) => page.key === m.pageKey)?.path ?? m.pageKey,
      m.pageKey,
      m.id,
      m.attempt,
      m.kind === 'batch' ? '批量首跑' : '单独重跑',
      statusLabel,
      m.url,
      m.startedAt ? new Date(m.startedAt).toISOString() : '',
      m.finishedAt ? new Date(m.finishedAt).toISOString() : '',
      m.durationMs ?? '',
      adopted ? '是' : '否',
      m.pageTitle ?? '',
    ].map(csvCell).join(','))
  }
  const blob = new Blob([`﻿${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `trial-group-${run.id}.csv`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
