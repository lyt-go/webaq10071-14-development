import type { TrialPage } from './trial-types'

/**
 * 批量试跑的并发上限：同一批试跑中浏览器实际同时在途的导航数不得超过 2。
 * 调度器（trial-runner）用两个工作槽保证这一点。
 */
export const TRIAL_CONCURRENCY_LIMIT = 2

/** 试跑记录在 localStorage 中的键，与业务登记数据 load-timeline:entries 分开。 */
export const TRIAL_STORAGE_KEY = 'load-timeline:trial-runs'

/**
 * 可选的 8 个页面。前 5 个与示例登记数据里的业务页面路径对应，
 * 后 3 个补齐候选版整组比较所需的页面集合。
 * url 指向 public/trial/pages 下的同源真实剖面页，浏览器会发起真实文档导航。
 */
export const TRIAL_PAGES: TrialPage[] = [
  { key: 'dashboard', path: '/dashboard', title: '工作台仪表盘', url: '/trial/pages/dashboard.html', desc: '首屏仪表盘与核心指标' },
  { key: 'products', path: '/products', title: '商品列表', url: '/trial/pages/products.html', desc: '商品网格与图片序列' },
  { key: 'checkout', path: '/checkout', title: '结算页', url: '/trial/pages/checkout.html', desc: '结算流程关键页面' },
  { key: 'profile', path: '/profile', title: '个人中心', url: '/trial/pages/profile.html', desc: '用户资料与订单入口' },
  { key: 'search', path: '/search', title: '搜索结果', url: '/trial/pages/search.html', desc: '搜索请求与结果渲染' },
  { key: 'orders', path: '/orders', title: '订单列表', url: '/trial/pages/orders.html', desc: '历史订单分页列表' },
  { key: 'settings', path: '/settings', title: '设置页', url: '/trial/pages/settings.html', desc: '偏好设置表单' },
  { key: 'atlas', path: '/atlas', title: '路线图册剖面', url: '/trial/pages/atlas.html', desc: '北岭步道三段观察剖面' },
]

export const TRIAL_PAGE_BY_KEY: Map<string, TrialPage> = new Map(
  TRIAL_PAGES.map((page) => [page.key, page]),
)

/** 候选发布版下拉建议；仍允许在输入框里填写任意候选版本号。 */
export const CANDIDATE_VERSIONS = ['v2.3.1', 'v2.3.0', 'v2.4.0', 'v2.5.0-rc1', 'v2.5.0-rc2']

export function trialPage(key: string): TrialPage {
  const page = TRIAL_PAGE_BY_KEY.get(key)
  if (!page) throw new Error(`试跑页面目录中没有 ${key}`)
  return page
}
