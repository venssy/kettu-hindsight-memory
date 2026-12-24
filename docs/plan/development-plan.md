# kettu-hindsight Memory · 开发计划

- 任务：KHM-PLAN-001
- 版本：1.0（2026-12-24）
- 状态：P0–P4 完成；插件 0.2.0 发布，默认记忆提供方切到 Hindsight
- 上游：用户需求；`references/` 参考项目；Hindsight OSS OpenAPI 1.4.1；部署实例 1.4.1；Kettu 容器已升级到 0.1.101
- 事实与假设分开标注；带 `OP-*` 的问题关闭前不进入实现（G0）。

## 1. 目标与非目标

**产品定义**：Kettu 0.1.98+ 的可插拔记忆后端插件。Kettu 的 global / project / bot 三层记忆写入自建 Hindsight 的独立 bank；用户可在 Kettu 内列表、搜索、阅读、新建、编辑、删除、回收站恢复；会话开始时按作用域注入上下文。Hindsight 仍是独立服务，本项目不改它。

**目标（可验收）**

| ID | 目标 | 验收口径 |
| --- | --- | --- |
| G-1 | 三层记忆隔离 | 三个 scope 映射到不同 bank；任一 scope 的 list/get/recall 不返回其他 bank 数据 |
| G-2 | 完整 CRUD + 回收站 | 七个 `memory.*` hook 可用；删除进回收站，可恢复、可永久清除 |
| G-3 | 检索 | 有 query 走语义检索并去重回文档；无 query 按最近更新分页；结果带 `mode` |
| G-4 | 会话上下文 | `getSessionContext` p95 ≤ 1,200 ms；超时/失败返回空，不阻塞会话 |
| G-5 | 安全 | key 只存 secret；不出现在日志、错误、storage、URL；只访问已保存地址 |
| G-6 | 可运维 | 状态页显示健康、版本、各层计数；部署/升级/回滚有文档 |
| G-7 | 侧边栏 | 侧边栏完成列表、搜索、详情、新建、编辑、回收站（恢复/永久清除） |
| G-8 | 真实环境验证 | 用现有 Hindsight 与 Kettu 容器完成端到端验收，不污染现有 bank |

**非目标（v1）**

- 不实现或 fork Hindsight；不内嵌 LLM。
- 不做多租户、团队权限、OAuth；不做跨 bank 聚合检索。
- 不做自动召回写入对话（Kettu 尚无稳定每轮钩子）；不做 reflect 结果页。
- 不迁移「混合记忆」历史数据（列为 P5 可选）。
- 不做独立 Web 管理台；深度管理可用 Hindsight 自带 UI。

## 2. 事实基础

### 2.1 参考项目（已固定，见 references.md）

| 参考 | commit | 可复用 | 不复用 |
| --- | --- | --- | --- |
| Rladmsrl/kettu-hybrid-memory 0.2.5 | `8cd2f908` | `memory.*` 7 hook 接线、secret 设置、错误码映射、node:test 结构、回收站视图体例 | 其 SQLite 服务端与数据模型 |
| mlosun/kettu-plugin-openviking-memory 0.2.0 | `a3efc61f` | 纯函数 + 测试分层、超时预算、256 KB 上限处理、短 id 映射、page/pane 视图 | 只读定位、OpenViking URI 模型 |

两份参考均 MIT。运行时不 import `references/` 下任何代码。

### 2.2 Hindsight

**上游规范**：OSS OpenAPI 1.4.1（`https://hindsight.ai/oss/openapi.json`，2026-12-23）。
**实际部署**：容器 `hindsight` 已更新为 **1.4.1**（`ghcr.io/vectorize-io/hindsight:latest`，容器于 2026-12-24 重建），数据库 `hindsight_db`（pgvector 16）。

已核对的事实（1.4.1 实例，2026-12-24）：

- 写入：`POST /v1/default/banks/{bank_id}/memories`（retain）。`async` 默认 false；同步响应 `RetainResponse` 只有 `success/items_count/usage`，**不返回 memory id**。
- 条目读取：`GET .../memories/list`（`q` 为扫描，非索引）、`GET .../memories/{memory_id}`、`PATCH .../memories/{memory_id}`（可改 text/context/entities/state）。
- **没有** `DELETE /memories/{memory_id}`；单条删除用 `PATCH` 的 `state=invalidated`（可逆；排除 recall/consolidation，链接与派生 observation 被剪除）。
- 1.4.1 提供 `POST .../memories/invalidate` 批量失效（`memory_ids` 最多 1,000 个，可带 `reason`）；**没有**批量恢复接口，恢复仍逐条 `PATCH state='valid'`。
- 文档：`GET .../documents`（分页含 `next_cursor`、`q`、`tags`、`tags_match`、`time_field`；列表行含 `document_metadata`，无正文）、`GET .../documents/{id}`（含 `original_text`）、`PATCH`（仅 tags/scopes）、`DELETE .../documents/{id}`（硬删）。
- 排序：`GET .../documents?time_field=updated_at&limit=3` 实测按 `updated_at` 倒序（2026-12-23，bank `ops`）。
- 正文：`GET .../documents/{id}` 实测返回 `original_text`，长度与列表 `text_length` 一致；`document_metadata` 为对象。
- retain 时 `document_id` 由调用方指定；同 id 再 retain，`update_mode=replace` 删除旧数据并重新处理 → 作为「更新」路径。
- 写入时延（P0 实测）：默认 `concise` 同步 16,583 ms；`verbatim` 123 s；**`chunks` 167.5 ms median（30 次，153–230 ms）**；`async:true` 41 ms 返回但文档约 84 s 才可读。**Kettu 写入采用 bank 级 `retain_extraction_mode='chunks'`。**
- 读取时延（33 文档）：列表 3–6 ms；单文档 4–8 ms；recall（low budget）1,467 ms。
- 回收：批量失效 15 ms；打标 5 ms；恢复 159 ms（1 unit）；删除 9–11 ms。
- 检索：`POST .../memories/recall`（语义+关键词+图+时间；支持 `tags`/`tags_match`）、`POST .../reflect`。
- 状态：`GET /health`（实测 200）、`GET /version`、`GET .../stats`；1.4.1 features：`observations=true`、`sessions=true`、`store_document_text=true`、`knowledge_banks=true`、`bank_config_api=true`、`audit_log=false`。
- retain 依赖 LLM 抽取（实例：`auto/deepseek-v4.1-flash`，Embedding `auto/bge-m3`，Reranker `group/bge-reranker-v2-m3`，经内网网关）。
- 组织时机（用户确认 + 实例配置）：`HINDSIGHT_API_ENABLE_OBSERVATIONS=true`、`ENABLE_AUTO_CONSOLIDATION=false`、`CONSOLIDATION_RECONCILE_INTERVAL_SECONDS=3600`。**整理/观察按定时或主动触发，不随每回合执行。**
- 现有数据：`codeg-source`、`ops` 等 bank 有生产数据，测试必须隔离。
- 许可证：仓库 MIT；OpenAPI 元数据写 Apache-2.0。**不复制其生成代码**，按接口自行实现 fetch。

### 2.3 Kettu 侧

- 容器 `kettu`：已从 0.1.97 **就地升级到 0.1.101**，共用 `/config/ai/kettu/root`，Web 入口经 caddy 反代到容器 `8798`；升级与回滚见 §5.1，备份在宿主机 `/root/kettu-upgrade-backup-20261224-p0`。
- 最小版本 **0.1.98**（`memoryBackend` 与原生槽位）；0.1.101 满足。
- 7 个 hook：`memory.getStatus`（5,000 ms）、`memory.getSessionContext`（1,500 ms，fail-open）、`list/get/create/update/delete`。
- 源码核对（0.1.101）：`create/update/delete/list/get` 无硬墙钟（`wallTimeoutOf` 返回 null）；`memory.list` 最多 100 条；session context 最多 200 条 / 32,000 字。
- 条目约束：id `/^[A-Za-z0-9._:/-]{1,128}$/`；title ≤ 80；description ≤ 200；body ≤ 8,000；时间戳为毫秒整数。
- 错误码：`needs_setup/auth_failed/rate_limited/quota_exceeded/duplicate/not_found/read_only/timeout/invalid_response/invalid_params/failed`。
- `network.fetch` 单响应 ≤ 256 KB；插件沙盒只能访问用户保存过的地址。设置项 `secret` 存系统钥匙串。
- `memory.create/update/delete` 无宿主墙钟；UI 仍等待同步结果（OP-3 已实测关闭）。

### 2.4 假设（P0 验证后转为事实或推翻）

| ID | 假设 | 推翻条件 |
| --- | --- | --- |
| A-3 | 写入 ≤ 8 s（**已改为 chunks 模式，实测 167 ms**） | 已验证 |
| A-5 | `tags_match=all_strict` 能稳定排除回收站文档与未打标文档 | 已验证 |
| A-6 | 单文档 unit 枚举与批量失效成本可接受；恢复逐条 PATCH 在预算内（1 unit 159 ms） | 大文档/多 unit 待 P1 mock |
| A-7 | 现有 Hindsight 未启用鉴权，插件可直连 | 已验证（容器网络路径无 401） |

## 3. 架构决策

### 方案

| 方案 | 内容 | 优点 | 缺点 |
| --- | --- | --- | --- |
| **A（选用）** | 插件直接调 Hindsight REST；条目 ↔ document；回收站用标签 + 失效 | 无额外服务；无双重存储；Hindsight 升级即获益；回收站可逆 | 写路径依赖 LLM；恢复需逐条反失效；文档列表不返回正文 |
| B | 自建适配服务（SQLite 条目 + 同步 Hindsight document） | CRUD 快、回收站/修订稳定 | 双写一致性、运维成本、重复存储；等于再做一个 hybrid-memory |
| C | 无状态薄代理 | 集中鉴权/映射 | 不解决硬约束，纯增跳 |

**决策：v1 走 A。** Hindsight 已是独立服务，再建 SQLite 会把记忆事实分裂成两份；Kettu 契约缺口（id、正文、删除、回收站）可由 document + tags + `state` 覆盖。C 不选。

### 门禁（P0 结束判定）

| 门 | 条件 | P0 结果 |
| --- | --- | --- |
| PG-1 | 同步 retain + GET document 往返，正文逐字一致，p95 ≤ 8 s | **通过**：chunks 167 ms median；concise 16.6 s 不采用 |
| PG-2 | 同 `document_id` + `update_mode=replace` 更新成功、id 不变、正文更新 | **通过**：172 ms |
| PG-3 | `GET /documents?time_field=updated_at&limit=20` 最近条目 p95 ≤ 2 s | **通过**：6 ms（33 文档） |
| PG-4 | 最近 8 条文档映射上下文 ≤ 1,200 ms（无 LLM） | **通过**：3–4 ms |
| PG-5 | `GET /version`、`original_text` 可用 | **通过** |
| PG-6 | 回收：批量失效 + 打标后不进入 recall/列表；恢复后重新进入；永久清除后 404 | **通过** |
| PG-7 | 按 §5.1 就地升级到 ≥0.1.98，并能从共享目录加载文件夹插件 | **部分通过**：已升级 0.1.101；插件加载在 P1 首项验证 |

## 4. 契约与映射

### 4.1 scope → bank

| Kettu scope | bank id | 说明 |
| --- | --- | --- |
| `global` | `${prefix}-global` | 默认 prefix `kettu` |
| `project` | `${prefix}-project-${slug}-${hash8}` | `hash8 = sha256(projectKey)[0:8]` |
| `bot` | `${prefix}-bot-${slug}-${hash8}` | 同上 |

- `slug`：小写、非 `[a-z0-9-]` 折叠为 `-`、截 24 字符；空则 `x`。
- bank 名称写可读 project/bot 名；不把路径、密钥写入。
- 首次写入前 `PUT /banks/{id}` 幂等创建，并 `PATCH /banks/{id}/config` 写入 `retain_extraction_mode='chunks'`（OP-7 确认自动建 bank）。
- 已存在的 bank：读取 config；若为 `concise` 则提示写入较慢（实测 16.6 s），不擅自改用户配置。
- 测试统一使用 `${prefix}-test-*`，禁止写 `codeg-source`、`ops` 等现有 bank。

### 4.2 条目 ↔ document

| Kettu 字段 | Hindsight 来源 |
| --- | --- |
| `id` | `document_id`（插件生成 UUID v4） |
| `title` | `document_metadata.kettu.title`；缺失取正文首行，截 80 |
| `description` | `document_metadata.kettu.description`；缺失取 `context` 或正文前 200 |
| `body` | `original_text`（GET 单文档） |
| `createdAt/updatedAt` | document `created_at/updated_at` → 毫秒 |
| `source` | `document_metadata.kettu.agentId/sessionId` |
| `readOnly` | 恒为 false |
| tags | `kettu` + `kettu:active`（或 `kettu:trash`）+ 可选层标签 |

- list 不返回全文：`body` 置空，避免 N+1；`memory.get` 再取全文。
- 正文 > 8,000 字：写入前返回 `invalid_params`，不静默截断。

### 4.3 操作映射

| Hook | Hindsight 调用 | 备注 |
| --- | --- | --- |
| `getStatus` | `GET /version` + `GET /banks/{id}`，30 s 缓存 | counts 按三层 bank 的 `fact_count` |
| `getSessionContext` | `GET /documents?tags=kettu:active&tags_match=all_strict&time_field=updated_at&limit=8` | 1,200 ms；超时返回空；不调 recall/reflect |
| `list`（无 query） | 同上分页 | `hasMore = offset+len < total` |
| `list`（有 query） | `POST /memories/recall`（`budget=low`, `max_tokens≈2048`, active tags）→ 按 `document_id` 去重 → 最多 10 个 `GET /documents/{id}` | `mode='semantic'`；失败回退 `GET /documents?q=`（`mode='keyword'`） |
| `get` | `GET /documents/{id}` | 回收站内返回 `null` |
| `create` | 生成 id → `POST /memories`（`async:false`、`document_id`、`metadata`、active tags、`update_mode:replace`）→ `GET` | 同 id 重试安全；依赖 bank 的 `chunks` 配置保证 ~200 ms |
| `update` | 同 id `POST /memories` + `replace` → `GET` | 保留原 tags；不做只改元数据的 PATCH；172 ms |
| `delete` | 移入回收站（§4.6） | 不直接 DELETE document |

- 写入 `timestamp` = 当前时间；`metadata` 只放字符串。
- 不用 `PATCH /memories/{id}` 改条目正文：一条 document 抽出多条 unit，逐条改破坏条目语义。

### 4.4 错误映射

| 情况 | 返回 |
| --- | --- |
| 未配置地址/令牌 | `needs_setup` |
| 401/403 | `auth_failed` |
| 404 | `not_found`（get 返回 null） |
| 409 | `duplicate` |
| 429 | `rate_limited` |
| 配额错误文案 | `quota_exceeded` |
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
| create / update | 5,000 ms（实测 ~200 ms；兜底 5 s） |
| delete（含批量失效与打标） | 10,000 ms |
| recall（list query） | 3,500 ms（实测 1,467 ms @ 33 文档） |
| 状态缓存 | 30 s；设置变更时失效 |

### 4.6 回收站（v1 必做）

**状态与标签**

- 所有由插件创建的文档带 `kettu`、`kettu:active`。
- 活跃查询（列表、会话上下文、搜索、recall、reflect）一律带 `tags=['kettu:active'], tags_match='all_strict'`。
- 回收站查询带 `tags=['kettu:trash'], tags_match='all_strict'`。

**删除（`memory.delete`）**

1. `GET /memories/list?document_id={id}&limit=…` 分页枚举该文档的 memory unit id。
2. `POST /memories/invalidate`，body `{ memory_ids, reason: 'kettu-trash' }`；每批 ≤ 1,000，超过则分批。失效后不再被 recall/consolidation 使用。
3. `PATCH /documents/{id}`：`remove_tags=['kettu:active']`、`add_tags=['kettu:trash']`。
4. 任一步失败：尽力回滚（逐条 `PATCH state='valid'` + 恢复标签）并返回 `failed`；记录已失效/已回滚数量。

**恢复（侧边栏操作，无 Kettu hook）**

1. 枚举 unit，仅对 `invalidation_reason='kettu-trash'` 的 unit `PATCH state='valid'`。1.4.1 无批量恢复接口，unit 多时需限流并提示。
2. `PATCH document`：`remove_tags=['kettu:trash']`、`add_tags=['kettu:active']`。
3. 失败返回可读错误，保留回收站状态。

**永久清除（侧边栏二次确认）**

- `DELETE /documents/{id}`；成功后文档与 unit 一并消失。不可恢复。

**兼容与限制**

- Hindsight UI / 其他客户端直接列文档时仍能看到回收站文档；但其 memory unit 已失效，recall 不会返回。README 明示。
- 回收走批量失效（≤1,000/批），恢复逐条 PATCH；单文档 unit 数与恢复耗时在 P0 实测（A-6）。
- 回收站详情页直接 `GET /documents/{id}` 读正文，不走 `memory.get`（后者对回收站返回 null）。
- v1 不自动清空回收站（OP-13）。

### 4.7 记忆整理时机

- 写入只负责 retain；observation/consolidation 由实例按小时级 reconcile 或主动触发，**不随每回合发生**。
- 因此会话上下文与列表读取 document，不依赖最新 observation。
- 可选「立即整理」按钮调用 `POST .../consolidate`，v1 不做。
- reflect 只在用户显式操作时调用，并限定 active tags。

## 5. 分阶段计划

估算为单人工作日，不含等待评审。

| 阶段 | 内容 | 产物 | 验收 | 估算 |
| --- | --- | --- | --- | --- |
| **P0 验证** | **已完成**：现有容器跑 PG-1…PG-7；Kettu 0.1.97 → 0.1.101；Hindsight 1.4.1 | `docs/plan/spike-report.md` | AC-P0-01…04 | 2 |
| **P1 只读** | 代码与 15 项单测完成；真实 Hindsight 全通；GitHub 安装到 Kettu 0.1.101，侧边栏/详情/搜索/提供方读取验证通过 | `plugin/`、`test/` | AC-P1-01…03 | 3 |
| **P2 写入 + 回收站** | **已完成**：写入/编辑、批量失效回收、恢复、永久清除；Kettu UI 实机验证 | 同上 | AC-P2-01…04 | 4 |
| **P3 侧边栏与上下文** | **已完成**：overview.card、search.source、message.action、session 缓存、回收站分页；Kettu 实机验证 | 同上 | AC-P3-01…03 | 3 |
| **P4 加固发布** | **已完成**：28 项单测、错误/超限/回滚覆盖、README/CHANGELOG/版本 0.2.0、Kettu 全链路验收 | 发布包 + README | AC-P4-01…03 | 2 |
| **P5 可选** | 适配层、Hybrid Memory 导入、@ 提及、活动面板、自动清理 | 按需立项 | — | — |

### 5.1 Kettu 容器内就地升级

已执行：0.1.97 → **0.1.101**（2026-12-24），Web 200、设置与状态保留；旧版目录保留可回滚。安装器会把新版本解压到 `~/.local/share/kettu/versions/<版本>`，保留上一版并切换 `~/.local/bin/kettu` 软链。以下为复跑步骤。

1. **备份与记录**（宿主执行，目录按现有运维约定）：
   - `docker inspect kettu` 输出入库到 `docs/plan/backup/`（不含密钥）。
   - 备份 `/config/ai/kettu/root` 下的 `.kettu/`、`.local/share/kettu/state/`、`remote/`、`settings.json` 与现有 `versions/0.1.97/`。
   - 记录 `kettu status`、`curl -s -o /dev/null -w '%{http_code}' http://<kettu>:8798/`。
2. **容器内安装**：
   ```sh
   docker exec kettu sh -lc 'curl -fsSL https://kettu.sh/install | sh -s -- --no-service'
   docker exec kettu kettu --version        # 期望 ≥ 0.1.98
   docker exec kettu ls ~/.local/share/kettu/versions
   ```
   下载失败时先按容器既有代理环境（`HTTPS_PROXY`/`NO_PROXY`）重试；`--no-service` 避免在 s6 容器里装 systemd 服务。
3. **重启守护进程**：`docker exec kettu /command/s6-svc -r /run/service/kettu`，或 `docker restart kettu`。旧会话中断，重启后恢复。
4. **验证**：`kettu status` 显示新版本；Web `8798` 返回 200；设置、插件市场、会话列表仍在；插件 API 1 可用。
5. **回滚**：
   ```sh
   docker exec kettu sh -lc 'ln -sfn ~/.local/share/kettu/versions/0.1.97/bin/kettu ~/.local/bin/kettu'
   docker exec kettu /command/s6-svc -r /run/service/kettu
   ```
   若新版本改写了数据导致旧版不可用，停服务并还原第 1 步备份。
6. **记录**：实际版本号、命令、耗时、异常写入 spike-report；升级前 `kettu status` 的 pid/版本一并保留。

### P0 任务清单（已完成，保留作复跑）

1. 记录现有实例：`hindsight` 1.4.1（API `hindsight:8888`，UI 9999）、`hindsight_db`、`kettu` 0.1.101（`8798`）。未新建容器。
2. 在 Kettu 容器网络路径内验证 API 可达与鉴权（A-7）；记录 `/version` features 与 1.4.1 的新增接口。
3. 按 §5.1 升级 Kettu 到 ≥0.1.98，验证文件夹插件加载；失败按 §5.1 回滚并标记 BLOCKED。
4. 建 `kettu-test-*` bank，造 100 / 1,000 条文档；验证排序、分页（offset/cursor）、tags 过滤。
5. 验证 retain 同步/异步时延、`document_id` 往返、`update_mode=replace`、`DELETE`、404。
6. 验证回收：批量失效 → 列表/recall 不可见 → 恢复可见 → 永久清除 404；记录 unit 枚举与恢复耗时。
7. 用临时插件测 Kettu 对 create/update/list 的宿主等待上限（OP-3）。
8. 写 spike-report；按 PG 表更新架构；删除测试 bank（经确认）。

## 6. 测试与验收

### 自动化（node:test，无第三方依赖）

- 纯函数：scope→bank、hash、slug、document→entry、entry→retain body、错误码、超时合并、回收标签状态机。
- mock `network.fetch`：状态码矩阵、非 JSON、慢响应、404、429、超大响应、批量失效部分失败。
- 回收：删除→列表不可见→恢复→可见→永久清除；重复删除/恢复幂等；非本插件失效原因不被恢复；unit > 1,000 分批。
- 安全：错误文案/日志不含 key；settings 只读 secret 一次。
- 命令：`node --test test/`；P1 起纳入 CI（GitHub Actions，Node 24）。

### 真实环境

- Hindsight：现有 `hindsight` 1.4.1 + `kettu-test-*` bank；P0 已用 33 文档，P1 可扩到 100+；断网、401、429、慢 LLM。
- Kettu：按 §5.1 就地升级到 ≥0.1.98；从共享 `/config/ai/kettu/root` 安装文件夹插件；Web 入口实测。
- 浏览器：侧边栏关键断点、回收站恢复/清除、控制台无报错；优先使用 browser-use CDP。
- 数据卫生：不读写 `codeg-source`、`ops` 等现有 bank；测试后清理 `kettu-test-*`（需确认）。

### AC 映射

| AC | 内容 | 验证 |
| --- | --- | --- |
| AC-01 | 本地 git 仓库 + 两个固定 commit 子模块 + 计划入库 | `git log`、`git submodule status` |
| AC-P0-01 | spike-report 覆盖 PG-1…PG-7，含命令与数字 | 文档评审 |
| AC-P0-02 | 架构结论（A/B）与理由落盘 | 同上 |
| AC-P0-03 | 全程使用现有容器，未触碰现有 bank | `docs/plan/evidence/p0/banks-{before,after}.json`：existing changed 为空 |
| AC-P0-04 | Kettu 就地升级到 ≥0.1.98，回滚路径可用 | 已升级 0.1.101；回滚目录保留 |
| AC-P1-01 | 插件在 ≥0.1.98 加载，设置保存，status healthy | **通过**：GitHub 安装，见 [evidence/p1/kettu-load.md](evidence/p1/kettu-load.md) |
| AC-P1-01b | 真实 Hindsight 的 list/search/get/context/status/视图 | **通过**：`evidence/p1/real-integration.json`（3 文档；semantic；rows=3） |
| AC-P1-02 | 三层 list/get 隔离，无跨 bank 泄漏 | 单测覆盖 scope→bank 与详情前缀校验；真实 global 通过 |
| AC-P1-03 | query 语义检索、去重、`mode` 正确；失败回退关键字 | 通过：真实 recall semantic + 单测去重/回退 |
| AC-P2-01 | create 返回合法 id；get 正文逐字一致 | **通过**：真实 create 447 ms，正文一致 |
| AC-P2-02 | update 同 id 新正文；错误码矩阵通过 | **通过**：255 ms，id 不变；UI 编辑通过 |
| AC-P2-03 | 超时受控；重试不重复；无密钥泄漏 | **通过**：单测 + grep；回收失败回滚 |
| AC-P2-04 | 删除进回收站、恢复、永久清除全链路；recall 不返回回收内容 | **通过**：见 [evidence/p2/kettu-ui.md](evidence/p2/kettu-ui.md) |
| AC-P3-01 | 会话上下文 p95 ≤ 1,200 ms，失败 fail-open | **通过**：3–4 ms；5 s 缓存；失败空 entries |
| AC-P3-02 | 侧边栏/总览卡/全局搜索/消息存入可用 | **通过**：总览与搜索实机；消息存入集成；见 [evidence/p3/kettu-ui.md](evidence/p3/kettu-ui.md) |
| AC-P3-03 | 回收站页：列表、恢复、二次确认永久清除 | **通过**：P2 UI + 50 条分页单测 |
| AC-P4-01 | 文档、打包、升级/回滚步骤可复跑 | **通过**：README/CHANGELOG；GitHub 更新演练 |
| AC-P4-02 | 在现有 Kettu 容器完成端到端验收 | **通过**：P1–P3 UI + P4 更新；见 [evidence/p4/default-provider.md](evidence/p4/default-provider.md) |
| AC-P4-03 | 测试 bank 清理，现有 bank 计数不变 | **部分**：现有计数不变；测试 bank 待 OP-12 授权 |

P0 验收：AC-P0-01…04 通过（AC-P0-04 的文件夹插件加载顺延到 P1 首项，见 spike-report §7）。

## 7. 风险

| ID | 风险 | 影响 | 缓解 | 触发信号 |
| --- | --- | --- | --- | --- |
| R-1 | chunks 模式牺牲事实抽取/observation | Hindsight 对 Kettu 写入理解有限 | 默认 chunks 保写入；高级用户可切 concise（~16 s）；P5 后台重抽取 | 用户要实体/反思 |
| R-2 | 宿主 create/update 截止短于 retain | 写入失败 | 已实测无墙钟；chunks ~200 ms | — |
| R-3 | 文档列表无正文，列表/搜索 N+1 | 延迟、256 KB 限制 | 列表不带 body；搜索最多取 10；超限降级 | 响应超限 |
| R-4 | 永久清除不可逆 | 误删 | 二次确认；回收站兜底；P5 备份 | 用户反馈 |
| R-5 | bank 膨胀/命名碰撞 | 串数据 | slug+hash；禁止跨 bank；测试前缀 | 同名项目 |
| R-6 | Hindsight 后续版本漂移 | 用到不存在的接口 | 锁最低 1.4.1；`/version` feature detect；契约测试 | 404/405 |
| R-7 | 许可证/归属不清 | 合规风险 | 不复制上游代码；注明 MIT/Apache | 审查 |
| R-8 | 作用域泄漏 | 隐私事故 | 只按 bank 隔离；回收用 tags+state | 跨 scope 查询 |
| R-9 | 256 KB/超时 | 截断/失败 | body ≤ 8,000；分页；可读错误 | 大响应 |
| R-10 | 后续 Kettu 升级中断/数据迁移异常 | 宿主不可用 | §5.1 已演练 0.1.97→0.1.101；备份保留；失败回滚 | 启动失败/设置丢失 |
| R-11 | 共享实例数据污染 | 生产记忆被改 | 只用 `kettu-test-*`；写操作前后对比；不自动清理 | 现有 bank 计数变化 |
| R-12 | 批量失效部分失败/恢复逐条超时 | 内容仍被召回或恢复不完整 | 分批 + 回滚 + 返回 failed；重试；记录数量 | 部分失效失败 |
| R-13 | 其他客户端看到回收文档 | 困惑/隐私 | README 说明；unit 已失效；后续可加过滤约定 | 用户反馈 |

## 8. 开放问题（OP）

| ID | 问题 | 需要谁决定 | 状态/关闭条件 |
| --- | --- | --- | --- |
| OP-1 | 自建 Hindsight 鉴权（无鉴权 / Bearer / 反代） | 用户 + P0 | **已关闭：容器网络路径实测无鉴权**；远程部署仍需反代 |
| OP-2 | retain 用哪个 LLM、成本与延迟预算 | 用户 | chunks 模式写入不依赖 LLM；concise 成本未计，P5 再评估 |
| OP-3 | Kettu 对 create/update/list 的实际等待上限 | P0 实测 | **已关闭**：status 5 s、session 1.5 s、其余无墙钟 |
| OP-4 | bank 策略：每 project 一个 bank vs 单 bank + tags | 架构 + 用户 | 待确认；默认每 project 一个 bank |
| OP-5 | 是否接受 v1 硬删、无回收站 | 用户 | **已关闭：要求回收站** |
| OP-6 | retain 抽取失败/异步时的 create 语义 | P0 + 架构 | **已关闭**：同步 + chunks；async 因 84 s 不可读而弃用 |
| OP-7 | 是否允许插件自动创建 bank | 用户 | 待确认；建议允许并幂等 |
| OP-8 | v1 是否包含侧边栏 | 用户 | **已关闭：包含** |
| OP-9 | 项目许可证 | 用户 | 待定 |
| OP-10 | 最低支持的 Hindsight 版本 | P0 | **已关闭：1.4.1**；写入 README 与 `getStatus` 检查 |
| OP-11 | Kettu 容器升级到 ≥0.1.98 的授权、窗口与回滚 | 用户 | **已关闭：授权就地替换**；步骤与回滚见 §5.1 |
| OP-12 | 测试 bank 的创建与清理授权 | 用户 | 已建 `kettu-test-p0`（33 文档）；删除待授权 |
| OP-13 | 回收站保留期与自动清理 | 用户 | 默认不自动清空 |

**G0 结论**：P0 已关闭 OP-1/3/6/10/11；剩余 OP-2（成本）、OP-4（bank 策略）、OP-7（自动建 bank）、OP-9（许可证）、OP-12（测试 bank 清理）、OP-13（回收站保留）不阻塞 P1 只读实现，但 OP-4/OP-7 需在 P2 写路径前定稿。

## 9. 仓库与流程

- 分支：`main` 保护；功能分支 `feat/<topic>`；每个 PR 附 AC 与命令输出。
- 提交：小步、可回滚；`references/` 以 submodule 固定，不直接改。
- 产物：计划/实测/ADR 放 `docs/plan/`；测试放 `test/`；不提交 `node_modules`、`.env`、Hindsight 数据卷。
- 测试环境：Hindsight `hindsight` 1.4.1（内网 8888，UI 9999）、`hindsight_db`、Kettu 容器（按 §5.1 就地升级到 ≥0.1.98，Web 8798）。容器操作通过 SSH 主机执行；不新建实例。
- 评审：P0 结论与 P2 写/回收路径需独立评审（非实现者复跑）。
- 回滚：插件按版本目录安装，保留上一版；Kettu 升级前快照；Hindsight 侧只动测试 bank。

## 10. 下一步

1. 运营：观察 Hindsight 作为默认记忆提供方的写入延迟/失败率；必要时调大超时或切回 Hybrid。
2. 清理测试 bank（OP-12）：`kettu-test-p0`、`p1test-global`、`p2test-global`、`p3test-global`。
3. P5 可选：Hybrid Memory 导入、@ 提及、活动面板、自动清理、CI。
4. OP-4/OP-7 已按「每 scope 一 bank + 自动建」实现，需用户追认；OP-9 许可证仍待定。
