# 默认记忆提供方切换到 Hindsight

- 日期：2026-12-24
- 目标：Kettu 默认记忆后端改为 `plugin:p9ff8166d5484:hindsight-memory`
- bank 前缀：`kettu`

## 过程

1. 插件从 GitHub 更新到 0.2.0（revision `e55957e`，含空 bank 读取修复）。
2. 设置 › 记忆 › 默认提供方 → Hindsight Memory。
3. 首次切换时 Kettu 显示「Hindsight Memory is unavailable」：
   - 原因：`kettu-global` 尚未创建，Hindsight 对不存在 bank 的 `GET /documents` 返回 404，`memory.list` 抛错。
   - 修复：`list` / 回收站列表把 404 当作空列表（0.2.1 / `e55957e`，29 项单测）。
4. 更新后重新打开设置：默认提供方 Hindsight Memory，全局显示「Nothing in global memory yet」，不再报不可用。
5. 配置落盘：`/root/.local/share/kettu/memory/settings.json` → `defaultBackend = plugin:p9ff8166d5484:hindsight-memory`。

## 结果

- Kettu 默认记忆提供方已切到 Hindsight；新会话写入将进入 `kettu-global` / `kettu-project-*` / `kettu-bot-*`。
- 全局 bank 为空属正常（尚未写入）。
- 回滚：设置 › 记忆 改回 Hybrid Memory；插件可单独禁用。
