# 参考项目与上游版本

更新：2026-12-23。所有引用固定到 commit；运行时不 import `references/` 下代码。

## 1. 参考仓库（git submodule）

| 路径 | 上游 | 固定 commit | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- | --- | --- |
| `references/kettu-hybrid-memory` | https://github.com/Rladmsrl/kettu-hybrid-memory | `8cd2f908c59b5784a88354a532798323a307d0ba` | 0.2.5 | MIT | 主参考：memoryBackend 7 hook、secret 设置、错误码、node:test、打包/运维文档 |
| `references/kettu-plugin-openviking-memory` | https://github.com/mlosun/kettu-plugin-openviking-memory | `a3efc61f2df13eb96296efaf4940d475ad311ef8` | 0.2.0（开发版） | MIT | 次参考：插件沙盒限制、纯函数+测试、超时预算、page/pane 视图、`@` 提及 |

### 可复用（思路与结构，不直接拷贝代码）

- `memory.getStatus/getSessionContext/list/get/create/update/delete` 的事件接线与返回整形。
- 设置项 `url`（必填、无 default）与 `secret` 的处理；错误文案不泄漏 key。
- `node --test` 的纯函数测试分层；mock `network.fetch`。
- 超时预算表、Kettu `params` 200 字 / 响应 256 KB 的处理方式。
- 视图：侧边栏 page、overview card、search source、message action 的声明方式。

### 不复用

- `kettu-hybrid-memory` 的 SQLite 服务端、FTS5、语义模型、整理策略。
- OpenViking 的 URI/记忆树模型与只读定位。
- 任何密钥、个人配置、`data/` 快照。

## 2. Hindsight 上游

| 项 | 值 |
| --- | --- |
| 仓库 | https://github.com/hindsightai/hindsight（原 vectorize-io/hindsight） |
| 许可证 | 仓库 MIT；OSS OpenAPI 元数据 Apache-2.0（有出入，按更严格者处理） |
| API 规范 | https://hindsight.ai/oss/openapi.json，version 1.4.1，访问于 2026-12-23 |
| 文档 | https://hindsight.ai/oss/developer/retain · /retrieval · /reflect · https://hindsight.ai/oss/api-reference |
| 客户端 | Python / TypeScript / Go / Rust（仅用于核对字段，不引入依赖） |

### 本项目依赖的关键接口

- `POST /v1/default/banks/{bank_id}/memories`（retain；`async` 默认 false；响应无 id）
- `GET /v1/default/banks/{bank_id}/memories/list`、`GET/PATCH .../memories/{memory_id}`
- `POST .../memories/recall`、`POST .../reflect`
- `GET .../documents`、`GET .../documents/{document_id}`（含 `original_text`）、`PATCH`（tags/scopes）、`DELETE`
- `GET /health`、`GET /version`、`GET .../stats`
- `PUT /v1/default/banks/{bank_id}`（创建/更新 bank）

字段与语义细节见 [development-plan.md](development-plan.md) §2.2 与 §4。

### 已知限制

- 无单条 memory 删除接口；单条删除需 `state=invalidated`。
- retain 依赖 LLM 抽取；`update_mode=replace` 会重新处理文档。
- 文档列表不返回正文；列表按 `time_field` 过滤，排序行为需 P0 实测。
- 上游迭代快（0.9 → 1.4.x），需在 `getStatus` 做 feature/version 检测。

## 3. 更新流程

```sh
git submodule update --remote references/kettu-hybrid-memory
git submodule update --remote references/kettu-plugin-openviking-memory
```

更新后：记录新 commit 与本文件；重跑受影响测试；确认许可证未变；不得把参考代码复制进 `plugin/` 或 `server/` 而不附归属。
