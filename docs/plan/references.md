# 参考项目与上游版本

更新：2026-12-24。所有引用固定到 commit；运行时不 import `references/` 下代码。

## 1. 参考仓库（git submodule）

| 路径 | 上游 | 固定 commit | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- | --- | --- |
| `references/kettu-hybrid-memory` | https://github.com/Rladmsrl/kettu-hybrid-memory | `8cd2f908c59b5784a88354a532798323a307d0ba` | 0.2.5 | MIT | 主参考：memoryBackend 7 hook、secret 设置、错误码、node:test、回收站视图、打包/运维文档 |
| `references/kettu-plugin-openviking-memory` | https://github.com/mlosun/kettu-plugin-openviking-memory | `a3efc61f2df13eb96296efaf4940d475ad311ef8` | 0.2.0（开发版） | MIT | 次参考：插件沙盒限制、纯函数+测试、超时预算、page/pane 视图、`@` 提及 |

### 可复用（思路与结构，不直接拷贝代码）

- `memory.getStatus/getSessionContext/list/get/create/update/delete` 的事件接线与返回整形。
- 设置项 `url`（必填、无 default）与 `secret` 的处理；错误文案不泄漏 key。
- `node --test` 的纯函数测试分层；mock `network.fetch`。
- 超时预算表、Kettu `params` 200 字 / 响应 256 KB 的处理方式。
- 回收站视图与恢复/永久清除的交互体例（数据层换成本项目的标签 + 失效方案）。

### 不复用

- `kettu-hybrid-memory` 的 SQLite 服务端、FTS5、语义模型、整理策略。
- OpenViking 的 URI/记忆树模型与只读定位。
- 任何密钥、个人配置、`data/` 快照。

## 2. Hindsight 上游

| 项 | 值 |
| --- | --- |
| 仓库 | https://github.com/hindsightai/hindsight（原 vectorize-io/hindsight） |
| 许可证 | 仓库 MIT；OSS OpenAPI 元数据 Apache-2.0（有出入，按更严格者处理） |
| 规范 | https://hindsight.ai/oss/openapi.json，version 1.4.1，访问于 2026-12-23 |
| 部署版本 | 容器 `hindsight` **1.4.1**（`ghcr.io/vectorize-io/hindsight:latest`，容器 2026-12-24 重建；`GET /version` 实测） |
| 文档 | https://hindsight.ai/oss/developer/retain · /retrieval · /reflect · https://hindsight.ai/oss/api-reference |
| 客户端 | Python / TypeScript / Go / Rust（仅用于核对字段，不引入依赖） |

### 已确认接口（1.4.1 实例）

- `POST /v1/default/banks/{bank_id}/memories`（retain；`async` 默认 false；响应无 id）
- `GET .../memories/list`、`GET/PATCH .../memories/{memory_id}`（PATCH 支持 `state=invalidated|valid`）
- `POST .../memories/invalidate`（批量失效，`memory_ids` ≤ 1,000，可带 `reason`；**无批量恢复**）
- `POST .../memories/recall`、`POST .../reflect`
- `GET .../documents`（`tags`、`tags_match`、`time_field`、`offset`/`cursor`）、`GET/PATCH/DELETE .../documents/{document_id}`
- `GET /health`、`GET /version`、`GET .../stats`、`PUT /v1/default/banks/{bank_id}`

### 1.4.1 与 1.3.0 的接口差异（历史参考，P0 以 1.4.1 为准）

1.3.0 的对比来自 2026-12-23 对当时实例的只读抓取，未保留原始 OpenAPI 文件；需要追溯时以 1.4.1 实测为准。

- 新增 `POST .../memories/invalidate` 批量失效（≤1,000/批）；恢复仍需逐条 PATCH `state='valid'`。
- 文档列表新增 `next_cursor`；`offset` 仍可用。
- 文档列表行仍只有 `document_metadata`、`tags`、`text_length`，**无正文**；正文走单文档 GET。
- `tags` / `tags_match`（`all_strict` 排除未打标项）可用。
- features：`observations=true`、`sessions=true`、`store_document_text=true`、`knowledge_banks=true`、`bank_config_api=true`、`audit_log=false`、`llm_trace=true`。
- `PATCH /documents/{id}` 仍只改 tags / observation scopes，不能改正文或 metadata。
- **没有**单条 memory 的 DELETE；永久清除条目 = `DELETE document`。

### 已知限制

- 无单条 memory 删除接口；单条删除需 `state=invalidated`。
- retain 依赖 LLM 抽取；`update_mode=replace` 会重新处理文档。
- 文档列表不返回正文；排序需显式 `time_field=updated_at`。
- 上游迭代快；需在 `getStatus` 做 version/feature 检测。

## 3. 测试环境（现有实例）

通过 SSH 主机执行 Docker 操作；**不新建实例**。

| 容器 | 版本/镜像 | 网络与端口 | 用途 |
| --- | --- | --- | --- |
| `hindsight` | 1.4.1（MIT） | `hindsight:8888` API，9999 UI（经 caddy） | Hindsight 被测服务 |
| `hindsight_db` | pgvector/pgvector:pg16 | 与 `hindsight` 同网络 | 数据库；不直接改 |
| `kettu` | 0.1.101（P0 已从 0.1.97 就地升级） | Web 8798（经 caddy） | Kettu 宿主与插件测试 |
| `caddy` | — | 反代 | 入口域名由 Codeg 配置提供，不写入仓库 |

Hindsight 配置要点（不含密钥）：LLM `auto/deepseek-v4.1-flash`、Embedding `auto/bge-m3`、Reranker `group/bge-reranker-v2-m3`；`ENABLE_OBSERVATIONS=true`、`ENABLE_AUTO_CONSOLIDATION=false`、`CONSOLIDATION_RECONCILE_INTERVAL_SECONDS=3600`（整理按小时级/主动触发，不随每回合）。数据库连接串含凭据，不记录。

Kettu 共享目录：宿主机 `/config/ai/kettu/root` ↔ 容器 `/root`，可从该路径安装文件夹插件。

Kettu 升级：在容器内就地替换（不重建容器）。安装器 `curl -fsSL https://kettu.sh/install | sh -s -- --no-service` 解压到 `~/.local/share/kettu/versions/<版本>`、切换到 `~/.local/bin/kettu` 并保留上一版；随后重启 s6 服务。备份与回滚步骤见 development-plan §5.1。2026-12-24 已从 0.1.97 升级到 **0.1.101**，旧版目录保留。

Hindsight 测试数据：`kettu-test-p0`（P0，33 文档）、`p1test-global`（P1 演示，3 文档）；现有 `codeg-source`、`ops` 等未修改。实测结论见 [spike-report.md](spike-report.md) 与 `evidence/p1/real-integration.json`。

数据卫生：现有 `codeg-source`、`ops` 等 bank 有生产数据；测试只用 `kettu-test-*`，写操作前后对比，清理需授权。

## 4. 更新流程

```sh
git submodule update --remote references/kettu-hybrid-memory
git submodule update --remote references/kettu-plugin-openviking-memory
```

更新后：记录新 commit 与本文件；重跑受影响测试；确认许可证未变；不得把参考代码复制进 `plugin/` 或 `server/` 而不附归属。
