# Changelog

## 0.2.0 — 2026-12-24

- Kettu memoryBackend：`getStatus / getSessionContext / list / get / create / update / delete`。
- 全局 / 项目 / Bot → 独立 Hindsight bank；首次写入自动建 bank 并设 `retain_extraction_mode=chunks`。
- 侧边栏：列表、语义/关键字搜索、详情、新建、编辑、回收站、恢复、永久清除。
- 回收站：批量失效 memory unit + 文档标签；恢复只反失效 `kettu-trash` 原因。
- 插槽：overview.card、search.source、message.action。
- 会话上下文 5 秒缓存，失败 fail-open；回收站 50 条分页。
- 28 项单测；真实 Hindsight 1.4.1 + Kettu 0.1.101 验证。

## 0.1.0 — 2026-12-24

- 首个只读版本：status/list/get、侧边栏浏览与搜索、详情。
