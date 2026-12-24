# kettu-hindsight Memory

把 [Hindsight](https://github.com/hindsightai/hindsight) 作为 [Kettu](https://www.kettu.sh/) 的可插拔记忆后端：全局 / 项目 / 机器人记忆写入自建 Hindsight 的独立 bank，在 Kettu 内浏览、搜索、新建、编辑、删除，提供可恢复的回收站，并在会话开始时按作用域注入上下文。

**状态：P3 完成（总览卡、全局搜索、消息存入、分页），已在 Kettu 0.1.101 + Hindsight 1.4.1 验证。** 开发计划（v0.10）见 [docs/plan/development-plan.md](docs/plan/development-plan.md)，P0 实测见 [docs/plan/spike-report.md](docs/plan/spike-report.md)，参考项目与测试环境见 [docs/plan/references.md](docs/plan/references.md)。

## 当前实现（P3）

- `plugin/plugin.json`：memoryBackend + 侧边栏、overview.card、search.source、message.action 插槽。
- `plugin/sh.kettu/main.js`：七个 `memory.*` hook；首次写入自动建 bank 并设 chunks；删除=批量失效 unit + 回收站标签；恢复按 `kettu-trash` 原因反失效。
- `test/plugin.test.mjs`：25 项单测（映射、计数、分页、语义去重、写入、回收、恢复、清除、插槽、fail-open、视图、错误码）。
- GitHub 安装：市场 › 添加 › GitHub → `https://github.com/<org>/kettu-hindsight-memory/tree/main/plugin`；验证记录见 `docs/plan/evidence/p1/kettu-load.md`。
- Kettu 默认记忆提供方保持 Hybrid Memory；Hindsight 可在「设置 › 记忆」手动切换。
- 演示数据在 Hindsight bank `p1test-global`（3 条）；插件 settings 的 bank 前缀填 `p1test` 即可在侧边栏看到。

## 为什么

- Hindsight 提供 retain / recall / reflect、知识图谱与时间检索；Kettu 0.1.98+ 提供 `memoryBackend` 契约和原生槽位。
- 现有「混合记忆」自建 SQLite 服务，OpenViking 插件只读；本项目补上「用 Hindsight 做读写记忆后端」这一档。
- 回收站用文档标签 + memory unit 失效实现，恢复可逆，永久清除需二次确认。

## 预计结构

```
plugin/      Kettu 插件（plugin.json + sh.kettu/main.js + assets）
server/      仅在 P0 门禁失败时启用的可选适配层（默认不建）
test/        node --test，纯函数与 mock fetch 为主
docs/plan/   开发计划、参考说明、P0 实测报告
references/  参考项目（git submodule，固定 commit，运行时不引用）
```

## 关键约束

- Kettu ≥ 0.1.98，插件 API 1。现有 `kettu` 容器已在 P0 就地升级到 **0.1.101**，旧版本目录保留可回滚。
- 测试用现有 `hindsight` 1.4.1 与 `kettu` 容器，不新建实例；只用 `kettu-test-*` bank，不触碰 `codeg-source`、`ops`。
- 写入使用 Hindsight bank 级 `retain_extraction_mode='chunks'`：实测中位 ~167 ms；牺牲事实抽取/observation 换取可用写入。
- `memory.getSessionContext` 1,500 ms 硬截止（内部预算 1,200 ms）；`memory.getStatus` 5,000 ms。
- 插件沙盒只有 `network.fetch`（单响应 ≤ 256 KB）；API key 只存系统钥匙串，不进 storage、日志或错误文案。
- Hindsight 的整理/观察按小时级或主动触发，不随每回合执行；会话上下文读取文档而非 observation。
- 本项目不修改 Hindsight 服务端。

## 开发

```sh
git clone --recurse-submodules <repo>
npm test        # node --test test/*.test.mjs
```

## 许可证

待定，见计划中的 OP-9。
