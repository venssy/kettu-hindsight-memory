# kettu-hindsight Memory

把 [Hindsight](https://github.com/hindsightai/hindsight) 作为 [Kettu](https://www.kettu.sh/) 的可插拔记忆后端：全局 / 项目 / 机器人记忆写入自建 Hindsight 的独立 bank，在 Kettu 内浏览、检索、新建、编辑和删除，并在会话开始时按作用域注入上下文。

**状态：规划中，尚未实现。** 开发计划见 [docs/plan/development-plan.md](docs/plan/development-plan.md)，参考项目与固定版本见 [docs/plan/references.md](docs/plan/references.md)。

## 为什么

- Hindsight 提供 retain / recall / reflect、知识图谱与时间检索；Kettu 0.1.98+ 提供 `memoryBackend` 契约和原生槽位。
- 现有「混合记忆」自建 SQLite 服务，OpenViking 插件只读；本项目补上「用 Hindsight 做读写记忆后端」这一档。

## 预计结构

```
plugin/      Kettu 插件（plugin.json + sh.kettu/main.js + assets）
server/      仅在 P0 门禁失败时启用的可选适配层（默认不建）
test/        node --test，纯函数与 mock fetch 为主
docs/plan/   开发计划、参考说明、P0 实测报告
references/  参考项目（git submodule，固定 commit，运行时不引用）
```

## 关键约束

- Kettu ≥ 0.1.98，插件 API 1；插件运行在沙盒内，只有 `network.fetch`（响应上限 256 KB）。
- `memory.getSessionContext` 1,500 ms 硬截止；`memory.getStatus` 5,000 ms。
- 只连接用户保存过的 HTTPS/本机地址；API key 只存系统钥匙串，不进 storage、日志或错误文案。
- 本项目不修改 Hindsight 服务端。

## 开发

```sh
git clone --recurse-submodules <repo>
node --test test/
```

（P1 起生效；当前仓库只有规划文档。）

## 许可证

待定，见计划中的 OP-9。
