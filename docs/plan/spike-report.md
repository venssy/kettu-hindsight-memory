# P0 实测报告

- 任务：KHM-PLAN-001 / P0
- 日期：2026-12-24
- 环境：现有容器 `hindsight`（Hindsight 1.4.1）、`hindsight_db`、`kettu`（升级到 0.1.101）
- 执行：SSH → Docker；测试 bank `kettu-test-p0`；未触碰 `codeg-source`、`ops` 等现有 bank

## 1. 结论

| 门 | 结果 | 证据 |
| --- | --- | --- |
| PG-1 写入往返 | **通过（改用 chunks 模式）** | 默认 concise 同步 retain 16,583 ms；`retain_extraction_mode=chunks` 30 次 median 167.5 ms（min 153 / max 230）；正文逐字一致 |
| PG-2 更新 | **通过** | 同 `document_id` + `update_mode=replace`，id 不变，正文/标题更新，tags 保留；chunks 模式 172 ms |
| PG-3 列表 | **通过** | 33 文档：`limit=8` 3–4 ms；`limit=20/100` 6 ms；按 `updated_at` 倒序 |
| PG-4 会话上下文 | **通过** | 最近 8 条文档查询 3–4 ms，远低于 1,200 ms |
| PG-5 正文 | **通过** | 单文档 GET 返回 `original_text`，与写入逐字一致 |
| PG-6 回收站 | **通过** | 批量失效 15 ms；打标 5 ms；活跃列表不可见、回收站可见；recall 不返回；恢复 159 ms；永久清除后 404 |
| PG-7 Kettu 升级 | **通过（插件加载待 P1）** | 就地升级 0.1.97 → 0.1.101；Web 200；设置/状态文件保留；旧版本目录保留 |

**架构维持 A（插件直连）**；v1 写入统一使用 bank 级 `retain_extraction_mode=chunks`。

## 2. 环境与升级

- Kettu：`0.1.97` → **`0.1.101`**（安装器 `https://kettu.sh/install`，`--no-service`；s6 重启）。
- 备份：宿主机 `/root/kettu-upgrade-backup-20261224-p0`（2.3 GB；含 `.kettu`、`state`、`remote`、`settings.json`、`versions/0.1.97`、`docker inspect`）。
- 升级后：`kettu status` 正常；`8798` 返回 200；`settings.json` 7,473 B、`state/kettu-plugins.json` 287,963 B 仍在；旧 `versions/0.1.97` 保留，可软链回滚。
- Hindsight：`/version` = `1.4.1`；features 含 `observations`、`sessions`、`store_document_text`、`bank_config_api`；内网无鉴权。
- 现有 bank 计数不变：测试前后快照见 `docs/plan/evidence/p0/banks-{before,after}.json`；对比结果 `existing changed: {}`，仅新增 `kettu-test-p0`。`codeg-source` 1190、`ops` 564、`codeg` 798、`hermes` 1433。

## 3. 写入模式对比

| 模式 | 同步 retain | 结果 |
| --- | --- | --- |
| 默认 `concise` | **16,583 ms**（n=1） | 抽取 1–3 个 fact；正文仍按原文保存 |
| `verbatim` | **123,080 ms**（n=1） | 不可用 |
| `chunks` | **167.5 ms median**（n=30） | 1–3 个 unit，正文逐字一致；无 fact 抽取/observation |
| `async:true` | 41 ms 返回 operation；文档 **404 约 84 s** | 不能用于 Kettu create（宿主需要立即拿到 entry） |

`chunks` 模式以「不做 LLM 事实抽取」换取写入可用性；recall 仍可基于 chunk 的向量/关键词工作。若用户要 Hindsight 的实体/observation 能力，需显式选 `concise` 并接受十几秒写入（P5 可做「后台重抽取」）。

## 4. 回收站

测试文档 1 个 unit：

1. `GET /memories/list?document_id=…` → 1 个 unit。
2. `POST /memories/invalidate`（`memory_ids`, `reason='kettu-trash'`）→ 200，15 ms。
3. `PATCH /documents/{id}` `remove_tags=['kettu:active'], add_tags=['kettu:trash']` → 200，5 ms。
4. 活跃列表（`tags=kettu:active&tags_match=all_strict`）不含该 id；回收站列表含该 id。
5. `POST /memories/recall`（active tags）→ 251 ms，未返回该文档。
6. 恢复：逐条 `PATCH state='valid'`（159 ms/1 unit）+ 标签换回 → 活跃列表可见。
7. `DELETE /documents/{id}` → 200，9–11 ms；随后 GET 404。

限制：批量失效 ≤1,000/批；恢复无批量接口（unit 多时线性增长）；Hindsight UI 仍能在文档列表看到回收站文档，但其 unit 已失效。

## 5. 其它测量

- recall（low budget，33 文档）：**1,467 ms**，36 条结果；只用于带 query 的列表，不用于会话上下文。
- 大文档 6,006 字（chunks）：retain 331 ms，3 units，正文一致。
- 文档统计：33 documents / 36 nodes / pending_consolidation 36 / observations 0（自动 consolidation 关闭，符合定时整理语义）。

## 6. Kettu 宿主限制（源码核对，0.1.101）

- `PLUGIN_MEMORY_DEADLINES`：`getSessionContext` **1,500 ms**、`getStatus` **5,000 ms**。
- `create/update/delete/list/get` 的 `wallTimeoutOf` 返回 `null`（无硬墙钟），但 UI 仍等待同步结果。
- `memory.list` 最多 100 条；session context 最多 200 条 / 32,000 字。
- 结论：chunks 写入（~200 ms）在会话/列表路径舒适；concise（~16 s）虽不会触发宿主超时，但交互不可接受。

## 7. 偏离与未完成

- 原计划 100/1,000 文档：实际 33（写入模式验证优先；列表在 33 条已到 6 ms，P1 可再扩）。
- `concise`/`verbatim` 只测 1 次，用于判断不可行；chunks 测 30 次。
- 回收站恢复只测 1 个 unit；多 unit 线性成本待 P1 用 mock 覆盖。
- **文件夹插件安装/加载未验证**：插件尚未实现，P1 首项在 Kettu Web 安装后验证。
- 测试 bank `kettu-test-p0`（33 文档）保留；删除需授权。`DELETE /v1/default/banks/{bank_id}` 见 1.4.1 OpenAPI，**未实跑**（避免破坏性验证）。

## 8. 复跑命令

```sh
# 版本
ssh <host> 'docker exec kettu kettu --version'
curl -s http://<hs>:8888/version

# 测试脚本与 bank 前后快照：docs/plan/evidence/p0/（p0*.mjs、banks-*.json）
# 通过 Kettu 容器执行，走插件同网络路径：
ssh <host> 'docker exec -i kettu sh -lc "node --input-type=module -"' < p0bulk.mjs
```

## 9. 残余风险

- chunks 模式牺牲事实抽取与 observation；Hindsight reflect 对 Kettu 写入内容的理解有限。
- 恢复无批量接口；单文档 unit 极多时需限流。
- 测试 bank 未清理；现有 bank 未被修改（前后计数快照见 evidence/p0）。
- 升级后旧版本回滚未实跑（仅保留目录与软链方案）。
