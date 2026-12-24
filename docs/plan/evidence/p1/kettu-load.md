# Kettu 加载验证（GitHub 安装）

- 日期：2026-12-24
- 安装源：`https://github.com/<org>/kettu-hindsight-memory/tree/main/plugin`（仓库经用户同意设为 public）
- 安装 revision：`7eee3fe`
- 插件 id：`p9ff8166d5484`，状态「可用」

## 步骤

1. CDP 浏览器用 `kettu pair --link` 配对，进入 Kettu Web 0.1.101。
2. 市场 › 添加 › GitHub → 输入子目录 URL → 扫描：识别 1 项，v0.1.0，2 个面板、2 项权限。
3. 继续安装 → 权限确认卡（查看会话、访问自定义地址）→ 安装。
4. 插件页设置：
   - Hindsight 地址：`http://hindsight:8888`（保存后状态从「需要设置」变为「可用」）
   - API 令牌：留空
   - bank 前缀：`p1test`
5. 侧边栏「Hindsight 记忆」：
   - 列出 `p1test-global` 的 3 条（偏好 / 项目信息 / 发布流程）
   - 搜索「发布」返回 3 条（semantic）
   - 点「发布流程」详情：标题、范围 `p1test-global`、创建/更新时间、tags、正文均正确
6. 设置 › 记忆：
   - 默认提供方切到 Hindsight Memory，全局显示 `· 3` 与 3 条记忆
   - 验证后已切回 Hybrid Memory（避免只读后端影响写入）
7. 清理：移除临时配对设备 `Chrome · Windows`，删除配对链接。

## 结论

AC-P1-01 通过：插件在 Kettu 0.1.101 安装、设置保存、状态可用、侧边栏与记忆提供方读取正常。
