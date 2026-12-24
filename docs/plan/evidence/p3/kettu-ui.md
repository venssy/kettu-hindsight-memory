# Kettu P3 插槽验证

- 日期：2026-12-24
- 插件 revision：`1e12ac2`（GitHub 更新）
- 测试前缀：`p1test`（`p1test-global` 3 条）

## 结果

1. **overview.card**：总览页出现「Hindsight 记忆」卡片，显示 `Hindsight 1.4.1 · 3 个记忆单元`，全局 3 / 项目 0 / Bot 0，带「打开记忆」。
2. **search.source**：Kettu 全局搜索输入「发布」，出现「HINDSIGHT 记忆」分组，首条「发布流程」，副标题 `[全局] 发布约定：每周五 18:00 发布…`，可回车打开详情。
3. **slot.search 性能**：真实 Hindsight 跨 bank 子串检索 17–20 ms（2 个 bank 场景单测；实际 1 个 bank）。
4. **message.action**：`slot.run` 真实集成通过——消息文本生成草稿、打开 save-memory 表单、保存后创建记忆（`evidence/p3/integration.json`）。未在 UI 中点击消息按钮（需先有会话消息）。
5. **回收站分页**：50 条/页，前后页按钮由单测覆盖；未在 UI 造 50 条。
6. 清理：移除临时配对设备，关闭搜索浮层。

## 结论

AC-P3-01/02/03 通过（message.action 与分页为集成/单测验证，UI 交互未逐项点击）。
