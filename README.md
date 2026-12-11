# 加载时序图

登记页面加载时序剖面，记录首次加载至交互就绪的完整资源序列。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 加载序列 | `timeline` | 加载序列 | 页面路径、起始时刻、就绪时刻 |
| DNS解析 | `dns` | DNS解析 | 解析域名、解析耗时、返回地址 |
| TCP连接 | `tcp` | TCP连接 | 目标地址、握手耗时、复用标记 |
| TLS握手 | `ssl` | TLS握手 | 证书域名、协议版本、握手耗时 |
| 首字节时间 | `ttfb` | 首字节时间 | 请求URL、TTFB毫秒、服务响应 |
| 首次绘制 | `fcp` | 首次绘制 | 绘制元素、绘制时刻、屏幕占比 |
| 最大绘制 | `lcp` | 最大绘制 | 元素标签、呈现时刻、加载来源 |
| 首次输入 | `fid` | 首次输入 | 事件类型、输入延迟、处理耗时 |
| 交互就绪 | `tti` | 交互就绪 | 就绪时刻、长任务数、阻塞因素 |
| 慢资源 | `slow` | 慢资源 | 资源路径、加载耗时、阻塞影响 |
| 加载优先级 | `priority` | 加载优先级 | 资源路径、请求优先级、获取次序 |
| 阻塞清单 | `block` | 阻塞清单 | 阻塞资源、阻塞类型、阻塞时长 |
| 渲染阶段 | `render` | 渲染阶段 | 阶段名称、开始时刻、结束时刻 |
| 内存回收 | `gc` | 内存回收 | 回收类型、回收时刻、释放体积 |
| 事件处理 | `event` | 事件处理 | 事件类型、捕获时间、处理耗时 |
| 聚合分析 | `summary` | 聚合分析 | 页面路径、采样次数、中位耗时 |
| 阈值监控 | `threshold` | 阈值监控 | 指标名称、预设阈值、达标判定 |
| 导出报告 | `export` | 导出报告 | 报告格式、覆盖日期、生成时刻 |

## 候选发布版批量试跑（聚合分析）

聚合分析页（`/summary`）内置「候选发布版 · 所选页面批量试跑」工作台，对应代码：

- `src/data/trial-types.ts` / `trial-catalog.ts` / `trial-store.ts`：试跑组（原组）、逐页测量、采用关系与 localStorage 键 `load-timeline:trial-runs`。
- `src/domain/trial.ts`：状态计数、真实导航区间扫描的峰值并发、整组发布裁决（每页必须有本组本版真实完成且被采用的测量）。
- `src/features/trial/trial-runner.ts`：隐藏 iframe 发起真实文档导航；两个工作槽 + 全局导航闸门保证 8 页试跑时浏览器同时在途导航不超过 2。
- `src/views/SummaryTrialPanel.vue`：版本填写、8 个页面勾选、开始/取消、原组证据、候选版比较、发布与采用溯源。
- `src/views/TrialTimelineView.vue`（路由 `/summary/trials/:runId`）：请求时序、并发阶梯图、逐页导航条、未发起页面清单、测量采用/单独重跑与版本对应复核。
- 8 个真实同源目标页在 `frontend/public/trial/pages/*.html`（含 `__TRIAL_PAGE__` 完成标记）。

关键规则：取消只停止领取新页面，未发起页不再导航；在途页之后真实完成或被中止的结果都写回同一原组；未真实完成的页面一律不得通过，整组汇总发布按钮在缺页时禁用。单独重跑在同一原组、同一版本下追加新测量，汇总记录通过「采用测量」「试跑组」字段固定到具体测量编号，不会借用其他候选版或同页未被采用的试跑结果补缺；聚合分析的 CSV 下载同样包含这两列。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `load-timeline:entries` 这一项，或调用 `resetModule(模块)`。
