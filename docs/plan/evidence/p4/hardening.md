# P4 加固与发布检查

- 日期：2026-12-24
- 版本：0.2.0
- 测试：`npm test` 29 项全部通过

## 覆盖

- 错误映射：401/403、404、409、429、超时、非 JSON、256 KB 超限、网络不可达。
- 写入校验：标题 1–80、描述 ≤200、正文 1–8000；超限返回 `invalid_params`，不静默截断。
- 回收失败回滚：批量失效后标签更新失败 → 逐条 `state=valid`，返回 `failed`。
- 恢复只反失效 `kettu-trash` 原因的 unit，其它失效原因不动。
- session context：5 秒缓存按 `bank + maxBytes` 分区；失败返回空 entries（fail-open）。
- 搜索：跨 bank 只查本插件前缀，回收站/非本插件 bank 不返回。
- 首次读取未创建的 bank 返回空列表，不把整个记忆提供方标成不可用。
- 密钥：只进 Authorization；错误文案与日志不含 key。

## 发布形式

- GitHub 子目录安装：`<repo>/tree/main/plugin`；Kettu 市场检查更新即可升级。
- 回滚：Kettu 插件页卸载/恢复上一版；Hindsight 侧只影响对应 bank。
- 未包含：npm 包、独立 zip、CI（P5 可选）。

## 未关闭

- 测试 bank 仍在：`kettu-test-p0`、`p1test-global`、`p2test-global`、`p3test-global`（OP-12）。
- 许可证未定（OP-9）。
- 默认记忆提供方切换需在 Kettu UI 操作（本轮执行）。
