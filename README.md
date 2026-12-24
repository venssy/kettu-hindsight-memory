# kettu-hindsight Memory

把 [Hindsight](https://github.com/hindsightai/hindsight) 作为 [Kettu](https://www.kettu.sh/) 的可插拔记忆后端：全局 / 项目 / 机器人记忆写入自建 Hindsight 的独立 bank，在 Kettu 内浏览、搜索、写入、编辑，并提供可恢复的回收站。

**版本 0.2.0** · Kettu ≥ 0.1.98 · Hindsight ≥ 1.4.1

## 安装

1. Kettu 市场 › 添加 › GitHub → `https://github.com/<org>/kettu-hindsight-memory/tree/main/plugin`。
2. 插件设置：
   - **Hindsight 地址**：如 `http://127.0.0.1:8888`（自建）；远程用 HTTPS。
   - **API 令牌**：自建无鉴权时留空；反代需要 Bearer 时填写。
   - **bank 前缀**：默认 `kettu`；测试可用独立前缀。
3. 设置 › 记忆 → 默认提供方选择「Hindsight Memory」。

## 使用

- 侧边栏「Hindsight 记忆」：搜索、详情、新建、编辑、删除（入回收站）、回收站恢复/永久清除。
- Kettu 全局搜索：出现 Hindsight 分组，可直接打开记忆。
- 消息/划选文字：菜单「存入 Hindsight」→ 确认标题/正文 → 保存。
- 总览：健康状态与全局/项目/Bot 计数。

## 映射与限制

- scope → bank：`<前缀>-global`、`<前缀>-project-<slug>-<hash>`、`<前缀>-bot-<slug>-<hash>`。
- 条目 ↔ Hindsight document；`id` = `document_id`；正文上限 8,000 字。
- 写入使用 bank 级 `retain_extraction_mode=chunks`：中位约 167 ms，但不做 LLM 事实抽取/observation。已有 bank 若为 `concise` 则写入会慢（约 16 s），插件不覆盖其配置。
- 删除 = 批量失效 memory unit + `kettu:trash` 标签；Hindsight UI 仍能看到回收站文档，但其 unit 不会被 recall。
- 恢复逐条反失效，unit 很多时线性增长；永久清除必须二次确认。
- 只访问插件设置里保存的地址；令牌只存系统钥匙串，不写 storage/日志。

## 开发

```sh
git clone --recurse-submodules <repo>
npm test        # node --test test/*.test.mjs
```

- `plugin/`：Kettu 插件（manifest + `sh.kettu/main.js`）。
- `test/`：28 项单测。
- `docs/plan/`：计划、P0 实测、P1–P3 验收证据。
- `references/`：固定 commit 的参考项目（submodule）。

## 许可证

待定（OP-9）。
