# kettu-hindsight Memory · 开发计划

- 任务：KHM-PLAN-001
- 版本：0.1（2026-12-23）
- 状态：规划，未开工
- 上游：用户需求；`references/` 两个参考项目；Hindsight OSS OpenAPI 1.4.1
- 事实与假设分开标注；带 `OP-*` 的问题关闭前不进入实现（G0）。

## 1. 目标与非目标

**产品定义**：Kettu 0.1.98+ 的可插拔记忆后端插件。Kettu 的 global / project / bot 三层记忆写入自建 Hindsight 的独立 bank；用户可在 Kettu 内列表、搜索、阅读、新建、编辑、删除；会话开始时按作用域注入上下文。Hindsight 仍是独立服务，本项目不改它。

**目标（可验收）**

| ID | 目标 | 验收口径 |
| --- | --- | --- |
| G-1 | 三层记忆隔离 | 三个 scope 映射到不同 bank；任一 scope 的 list/get/recall 不返回其他 bank 数据 |
| G-2 | 完整 CRUD | create / list / get / update / delete 七个 `memory.*` hook 全部可用；错误码按契约返回 |
| G-3 | 检索 | 有 query 时走语义检索并去重回文档；无 query 时按最近更新分页；结果带 `mode` |
| G-4 | 会话上下文 | `getSessionContext` p95 ≤ 1,200 ms；超时/失败返回空，不阻塞会话 |
| G-5 | 安全 | key 只存 secret；不出现在日志、错误、storage、URL；只访问已保存地址 |
| G-6 | 可运维 | 状态页显示健康、版本、各层计数；部署/升级/回滚有文档 |

**非目标（v1）**

- 不实现或 fork Hindsight；不内嵌 LLM。
- 不做多租户、团队权限、OAuth；不做跨 bank 聚合检索。
- 不做自动召回写入对话（Kettu 尚无稳定每轮钩子）；不做 reflect 结果页。
- 不迁移「混合记忆」历史数据（列为 P5 可选）。
- 不做移动端/独立 Web 管理台（Hindsight 自带 UI 可作深度管理）。

## 2. 事实基础

### 2.1 参考项目（已固定，见 references.md）

| 参考 | commit | 可复用 | 不复用 |
| --- | --- | --- | --- |
| Rladmsrl/kettu-hybrid-memory 0.2.5 | `8cd2f908` | `memory.*` 7 hook 接线、secret 设置、错误码映射、node:test 结构、部署文档体例 | 其 SQLite 服务端与数据模型 |
| mlosun/kettu-plugin-openviking-memory 0.2.0 | `a3efc61f` | 纯函数 + 测试分层、超时预算、256 KB 上限处理、短 id 映射、page/pane 视图 | 只读定位、OpenViking URI 模型 |

两份参考均 MIT。运行时不 import `references/` 下任何代码。

### 2.2 Hindsight（OSS OpenAPI 1.4.1，`https://hindsight.ai/oss/openapi.json`）

已核对的事实：

- 写入：`POST /v1/default/banks/{bank_id}/memories`（retain）。`RetainRequest.async` 默认 false；同步响应 `RetainResponse` 只有 `success/items_count/usage`，**不返回 memory id**。
- 条目读取：`GET .../memories/list`（子串 `q`，非索引扫描）、`GET .../memories/{memory_id}`、`PATCH .../memories/{memory_id}`（可改 text/context/entities/state）。
- **没有** `DELETE /memories/{memory_id}`；只有 `DELETE .../memories`（清空 bank）。删除单条需 `PATCH state=invalidated`（软删）。
- 文档：`GET .../documents`（分页、`q`、`time_field`、tags；列表行无正文）、`GET .../documents/{id}`（含 `original_text`）、`PATCH`（仅 tags/scopes）、`DELETE .../documents/{id}`（硬删）。
- retain 时 `document_id` 由调用方指定；同 id 再 retain，`update_mode=replace` 会删除旧数据并重新处理。→ 可作为「更新」路径。
- 检索：`POST .../memories/recall`（语义+关键词+图+时间，预算 `budget`/`max_tokens`）、`POST .../reflect`。
- 状态：`GET /health`、`GET /version`（含 feature flags）、`GET .../stats`（`total_documents`、`total_nodes`、`last_memory_write_at` 等）。
- retain 依赖 LLM 抽取（README），写入有模型延迟与费用；`update_mode=replace` 会重新抽取。
- bank：`PUT /v1/default/banks/{bank_id}` 创建/更新；需要唯一 id。
- 许可证：仓库 MIT；OpenAPI 元数据写 Apache-2.0。**不复制其生成代码**，按接口自行实现 fetch。

### 2.3 Kettu 侧（插件 API 1，Kettu ≥ 0.1.98）

- 7 个 hook：`memory.getStatus`（5,000 ms）、`memory.getSessionContext`（1,500 ms，fail-open）、`list/get/create/update/delete`。
- 条目约束：id `/^[A-Za-z0-9._:/-]{1,128}$/`；title ≤ 80；description ≤ 200；body ≤ 8,000；时间戳为毫秒整数。
- 错误码：`needs_setup/auth_failed/rate_limited/quota_exceeded/duplicate/not_found/read_only/timeout/invalid_response/invalid_params/failed`。
- `network.fetch` 单响应 ≤ 256 KB；`params` 每值 ≤ 200 字。设置项 `secret` 存系统钥匙串；`network.custom` 只授权用户保存过的地址。
- `memory.create/update/delete` 的宿主截止时间未在类型中注明 → 必须实测（OP-3）。

### 2.4 假设（未验证，P0 验证后转为事实或推翻）

| ID | 假设 | 推翻条件 |
| --- | --- | --- |
| A-1 | 用户所指 Hindsight 是 `hindsightai/hindsight` 的 retain/recall/reflect 产品 | 用户给出其他同名项目 |
| A-2 | Hindsight 文档列表默认按 `updated_at` 倒序，或可用 `time_field` 达到等价效果 | P0 实测返回无序/旧序 |
| A-3 | 同步 retain 一条 ≤ 8,000 字在常见 LLM 下 p95 ≤ 8 s | P0 实测更慢 |
| A-4 | 自建 Hindsight 可关闭鉴权或使用 Bearer key，且插件只需一个 key | P0 发现需要多租户/代理鉴权 |

## 3. 架构决策

### 方案

| 方案 | 内容 | 优点 | 缺点 |
| --- | --- | --- | --- |
| **A（推荐 v1）** | 插件直接调 Hindsight REST；条目 ↔ document | 无额外服务；无双重存储；Hindsight 升级即获益 | 写路径依赖 LLM/延迟；无回收站；文档列表不返回正文（N+1 受限） |
| B | 自建适配服务（SQLite 条目 + 同步 Hindsight document） | CRUD 快、可回收站/修订、会话上下文稳定 | 双写一致性、运维成本、重复存储；等于再做一个 hybrid-memory |
| C | 无状态薄代理 | 集中鉴权/映射 | 不解决 A 的任何硬约束，纯增跳 |

**决策：v1 走 A；B 仅在 P0 门禁失败时启用。** 理由：Hindsight 已经是独立服务，再建 SQLite 会把「记忆事实」分裂成两份；Kettu 契约的缺口（id、正文、删除）已可由 document 模型覆盖。C 不选。

### 门禁（P0 结束判定）

| 门 | 条件 | 失败动作 |
| --- | --- | --- |
| PG-1 | 同步 retain + GET document 往返，正文逐字一致，p95 ≤ 8 s | 改异步 retain + 乐观条目；仍超宿主截止 → 转 B |
| PG-2 | 同 `document_id` + `update_mode=replace` 更新成功、id 不变、正文更新 | 转 B（或 PATCH unit，代价高） |
| PG-3 | `GET /documents?limit=20` 能按更新时间取最近条目，p95 ≤ 2 s | 若仅排序问题 → 用 `time_field`；否则转 B |
| PG-4 | 最近 8 条文档映射上下文 ≤ 1,200 ms（无 LLM） | 加 5 s 插件内缓存；缓存仍不达标 → B |
| PG-5 | `GET /version` 与文档 `original_text` 可用（feature flag） | 无正文 → 转 B |

### 组件与数据流

```
Kettu（memoryBackend / 视图）
  └─ plugin/sh.kettu/main.js（fetch + 纯函数映射）
       └─ Hindsight HTTP API（每 scope 一个 bank）
```

- 无中间服务、无本地数据库；插件 `storage` 只放短 id 映射与状态缓存，不放正文、key。
- 所有网络调用带 AbortController；超时预算按 hook 分配（见 §4.5）。

## 4. 契约与映射

### 4.1 scope → bank

| Kettu scope | bank id | 说明 |
| --- | --- | --- |
| `global` | `${prefix}-global` | 默认 prefix `kettu` |
| `project` | `${prefix}-project-${slug}-${hash8}` | `hash8 = sha256(projectKey)[0:8]`，防同名碰撞 |
| `bot` | `${prefix}-bot-${slug}-${hash8}` | 同上 |

- `slug`：小写、非 `[a-z0-9-]` 折叠为 `-`、截 24 字符；空则 `x`。
- bank 名称（`PUT` 的 `name`）写可读的 project/bot 名；不把路径、密钥写入。
- 首次写入前 `PUT /banks/{id}` 幂等创建（OP-7 确认是否允许自动建 bank）。

### 4.2 条目 ↔ document

| Kettu 字段 | Hindsight 来源 |
| --- | --- |
| `id` | `document_id`（插件生成 UUID v4，满足 id 正则） |
| `title` | `document_metadata.kettu.title`；缺失时取正文首行，截 80 |
| `description` | `document_metadata.kettu.description`；缺失取 `context` 或正文前 200 |
| `body` | `original_text`（GET 单文档） |
| `createdAt/updatedAt` | document `created_at/updated_at` → 毫秒 |
| `source` | `document_metadata.kettu.agentId/sessionId` |
| `readOnly` | 恒为 false（Hindsight 可写） |
| `externalUrl` | 可选：Hindsight UI 的文档页（若确认稳定 URL 模板，否则省略） |

- list 场景不返回全文：`body` 置空字符串（列表 UI 不需要正文），避免 N+1；`memory.get` 再取全文。此行为需在插件 README 说明。
- 超长正文：Kettu 上限 8,000 字；写入前校验，超限返回 `invalid_params`（不静默截断，避免数据丢失）。

### 4.3 操作映射

| Hook | Hindsight 调用 | 备注 |
| --- | --- | --- |
| `getStatus` | `GET /version` + `GET /banks/{id}`（或 stats），30 s 缓存 | `healthy` 以 version 成功为准；counts 按三层各 bank 的 `fact_count`/`total_documents` |
| `getSessionContext` | `GET /documents?limit=8`（最近更新）→ 紧凑 entries | 1,200 ms 截止；超时返回空 `entries`；不调 recall/reflect |
| `list`（无 query） | `GET /documents?limit&offset` | `hasMore = offset+len < total`；`total` 用返回值 |
| `list`（有 query） | `POST /memories/recall`（`budget=low`, `max_tokens≈2048`）→ 按 `document_id` 去重 → 最多取 10 个 `GET /documents/{id}` | 返回 `mode: 'semantic'`；recall 失败回退 `GET /documents?q=`（`mode: 'keyword'`）；总数标记为近似 |
| `get` | `GET /documents/{id}` | 404 → `null` |
| `create` | 生成 id → `POST /memories`（`async:false`, `document_id`, `metadata`, tags, `update_mode:replace`）→ `GET /documents/{id}` | 同 id 重试安全；抽取失败无文档 → `invalid_response`/`failed` |
| `update` | 同 id `POST /memories` + `update_mode=replace` → `GET` | 标题/描述随 metadata 重写；不做「只改元数据」的 PATCH |
| `delete` | `DELETE /documents/{id}` | 硬删，无回收站；UI 二次确认；`deleted` 按结果 |

- 写入使用 `timestamp` = Kettu 当前时间；`metadata` 仅放字符串（Hindsight Metadata 是 `Record<string,string>`）。
- 不用 `PATCH /memories/{id}` 做条目更新：一条 document 会抽出多条 memory unit，逐条改会破坏条目语义。

### 4.4 错误映射

| 情况 | 返回 |
| --- | --- |
| 未配置地址/令牌 | `needs_setup` |
| 401/403 | `auth_failed` |
| 404 | `not_found`（get 返回 null） |
| 409 | `duplicate` |
| 429 | `rate_limited` |
| 402/配额错误文案 | `quota_exceeded` |
| AbortError / 超时 | `timeout` |
| 非 JSON、缺字段、正文超限 | `invalid_response` |
| 参数校验失败 | `invalid_params` |
| 其他 | `failed` |

错误文案固定中文、含可操作建议，**不含 key、URL query、响应体**。

### 4.5 超时与缓存预算

| 调用 | 预算 |
| --- | --- |
| getStatus | 4,000 ms（宿主 5,000） |
| getSessionContext | 1,200 ms（宿主 1,500） |
| list / get | 4,000 ms |
| create / update | 默认 15,000 ms；宿主若更短（OP-3）下调并改异步 |
| delete | 5,000 ms |
| recall（list query） | 3,500 ms |
| 状态缓存 | 30 s；设置变更时失效 |

## 5. 分阶段计划

估算为单人工作日，不含等待评审。

| 阶段 | 内容 | 产物 | 验收 | 估算 |
| --- | --- | --- | --- | --- |
| **P0 验证** | 在 SSH Docker 主机起 Hindsight；准备 100/1,000 文档；跑 PG-1…PG-5、测宿主截止、测鉴权 | `docs/plan/spike-report.md`（命令、数字、结论） | AC-P0-01/02 | 2 |
| **P1 只读** | 插件骨架、manifest、settings、纯函数映射、status/list/get、侧边栏列表/搜索/详情 | `plugin/`、`test/` | AC-P1-01…03 | 3 |
| **P2 写入** | create/update/delete、错误映射、超时、幂等重试、二次确认 | 同上 | AC-P2-01…03 | 3 |
| **P3 上下文与槽位** | getSessionContext、overview.card、search.source、message.action（存入） | 同上 | AC-P3-01/02 | 3 |
| **P4 加固发布** | 真机/浏览器验收、256 KB 与长文兜底、文档、打包、回滚说明 | 发布包 + README | AC-P4-01 | 2 |
| **P5 可选** | 适配层/回收站、Hybrid Memory 导入、@ 提及、活动面板 | 按需立项 | — | — |

### P0 任务清单

1. 通过 SSH 主机 code-server 用 Docker 起 Hindsight，配最小 LLM（低成本或本地）。
2. 验证鉴权方式与 `/version` feature flags；记录 `store_document_text`、`async`、`operations` 行为。
3. 用脚本造 100 / 1,000 条文档，测 `GET /documents` 排序与分页、`q` 延迟。
4. 测 retain 同步/异步时延（短/长正文）、`document_id` 往返、`update_mode=replace`、DELETE、404。
5. 用临时 Kettu 0.1.98 测 create/update/list 的宿主实际等待上限（插件打时间戳）。
6. 写 spike-report：每项给命令、原始数字、结论；按 PG 表更新架构。

### 依赖与顺序

- P0 关闭 OP-1…OP-4、OP-6；P1 依赖 P0 结论；P2 依赖 P1；P3 依赖 P2。
- P0 若判定转 B，P1 改为适配层接口 + 插件，计划需重新评审（G1）。

## 6. 测试与验收

### 自动化（node:test，无第三方依赖）

- 纯函数：scope→bank、hash、slug、document→entry、entry→retain body、错误码、超时合并、256 KB 截断策略。
- mock `kettu.call('network.fetch')`：状态码矩阵、非 JSON、慢响应、404、429、超大响应。
- 幂等：同 id create 重试不产生重复；update 保留 id；delete 404 → `deleted:false`。
- 安全：错误文案/日志不含 key；settings 只读 secret 一次。
- 命令：`node --test test/`；P1 起纳入 CI（GitHub Actions，Node 24）。

### 手工/真实环境

- Kettu 0.1.98 实机：安装文件夹插件、保存设置、连接、三层切换、新建/编辑/删除、搜索、会话启动上下文。
- Hindsight 真实服务：100/1,000 文档；断网、401、429、慢 LLM；检查列表分页与中文/英文查询。
- 浏览器检查侧边栏关键断点与控制台无报错。

### AC 映射

| AC | 内容 | 验证 |
| --- | --- | --- |
| AC-01 | 本地 git 仓库 + 两个固定 commit 子模块 + 计划入库 | `git log`、`git submodule status` |
| AC-P0-01 | spike-report 覆盖 PG-1…PG-5，含命令与数字 | 文档评审 |
| AC-P0-02 | 架构结论（A/B）与理由落盘 | 同上 |
| AC-P1-01 | 插件在 Kettu 0.1.98 加载，设置保存，status healthy | 实机截图/日志 |
| AC-P1-02 | 三层 list/get 隔离，无跨 bank 泄漏 | 集成测试 + 手工 |
| AC-P1-03 | query 走语义检索、去重、`mode` 正确；失败回退关键字 | 测试 + 真实服务 |
| AC-P2-01 | create 返回合法 id；get 正文逐字一致 | 集成测试 |
| AC-P2-02 | update 同 id 新正文；delete 后 404；错误码矩阵通过 | 测试 |
| AC-P2-03 | 超时受控；重试不重复；无密钥泄漏 | 故障注入 + grep |
| AC-P3-01 | 会话上下文 p95 ≤ 1,200 ms，失败 fail-open | 压测记录 |
| AC-P3-02 | 侧边栏/总览卡/全局搜索/消息存入可用 | 实机 + 浏览器 |
| AC-P4-01 | 文档、打包、升级/回滚步骤可复跑 | 按文档演练 |

## 7. 风险

| ID | 风险 | 影响 | 缓解 | 触发信号 |
| --- | --- | --- | --- | --- |
| R-1 | retain 依赖 LLM，写入慢/费用高 | create 超时、成本失控 | P0 实测；`budget`/小模型；必要时异步 + 乐观条目；B 方案 | p95 > 8 s 或单条费用超预算 |
| R-2 | 宿主 create/update 截止短于 retain | 写入频繁失败 | P0 实测；异步；转 B | 宿主超时日志 |
| R-3 | 文档列表不返回正文，列表/搜索 N+1 | 延迟、256 KB 限制 | 列表不带 body；搜索去重后最多取 10；超 256 KB 降级 | 响应超限/慢 |
| R-4 | 无回收站，硬删不可逆 | 误删数据 | UI 二次确认；文档标注；P5 适配层回收站 | 用户反馈 |
| R-5 | bank 数量膨胀/命名碰撞 | 管理混乱、串数据 | slug+hash；prefix 可配；禁止跨 bank 检索 | 同名项目 |
| R-6 | Hindsight API 漂移 | 功能失效 | 锁最低版本；`/version` feature detect；契约测试 | 上游升级 |
| R-7 | 许可证/归属不清 | 合规风险 | 不复制上游代码；引用注明 MIT/Apache；NOTICE | 代码审查 |
| R-8 | 作用域泄漏（tag 过滤误用） | 隐私事故 | 只按 bank 隔离，不用 tag 模拟 scope；泄漏测试 | 跨 scope 查询 |
| R-9 | 插件沙盒 256 KB/超时限制 | 详情截断/失败 | 正文 ≤ 8,000 已低于上限；错误可读 | 大响应 |

## 8. 开放问题（OP）

| ID | 问题 | 需要谁决定 | 关闭条件 |
| --- | --- | --- | --- |
| OP-1 | 自建 Hindsight 的鉴权模型（无鉴权 / Bearer / 反代） | 用户 + P0 | P0 记录可用配置；插件 settings 定型 |
| OP-2 | retain 用哪个 LLM、成本与延迟预算 | 用户 | 给出每千次写入费用与 p95 |
| OP-3 | Kettu 对 create/update/list 的实际等待上限 | P0 实测 | 记录数字；超时预算定稿 |
| OP-4 | bank 策略：每 project 一个 bank vs 单 bank + tags | 架构 + 用户 | 确认隔离/运维取舍，写入 ADR |
| OP-5 | 是否接受 v1 硬删、无回收站 | 用户 | 明确接受或转 P5 |
| OP-6 | retain 抽取失败/异步时的 create 语义 | P0 + 架构 | 定义返回与重试策略 |
| OP-7 | 是否允许插件自动创建 bank | 用户 | 明确；默认建议允许并幂等 |
| OP-8 | v1 是否包含侧边栏 UI，还是先只做 backend | 用户 | 定 P1/P3 范围 |
| OP-9 | 项目许可证 | 用户 | 写入 LICENSE |
| OP-10 | 最低支持的 Hindsight 版本 | P0 | 写入 README 与 `getStatus` 检查 |

**G0 结论**：OP-1…OP-4、OP-6 未关闭前，不进入 P1 实现；可先做 P0 探针。

## 9. 仓库与流程

- 分支：`main` 保护；功能分支 `feat/<topic>`；每个 PR 附 AC 与命令输出。
- 提交：小步、可回滚；`references/` 以 submodule 固定，不直接改。
- 产物：计划/实测/ADR 放 `docs/plan/`；测试放 `test/`；不提交 `node_modules`、`.env`、Hindsight 数据卷。
- 评审：P0 结论与 P2 写路径需独立评审（非实现者复跑）。
- 回滚：插件按版本目录安装，保留上一版；Hindsight 侧删除仅影响对应 bank，操作前导出/快照。

## 10. 下一步

1. 用户确认 §1 目标、§3 方案 A 与 OP-5/OP-8/OP-9。
2. 提供 SSH Docker 主机与 LLM 配置后执行 P0，产出 spike-report。
3. 按 P0 结论更新本计划（版本 0.2），再开 P1。
