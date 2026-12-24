# CDP 安装尝试记录

- 日期：2026-12-24
- 浏览器：已有 EGO Chrome（CDP），已打开 `https://kettu.<host>/` 配对页
- 目标：通过 Kettu Web 市场「添加 › 文件夹或文件」安装 `plugin/`

## 步骤与结果

1. 用 `kettu pair --link --yes` 生成配对链接，在浏览器表单提交。
   - 结果：配对成功，`kettu devices` 新增 `Chrome · Windows`；页面重新加载后进入 Kettu 主界面。
2. 打开「市场」，已安装 4 项；点击右上「添加」。
3. 选择「文件夹或文件」。
   - Web 客户端只显示「从文件或文件夹安装主题」「来自文件的工作流…」。
   - 无插件目录/文件选择按钮；DOM 中无 `input[type=file]`，选择器是宿主原生对话框。
4. 尝试合成拖拽（DataTransfer 与 CDP `Input.dispatchDragEvent` 带 `/tmp/khm-plugin.zip`）到 `.mx-drop-zone`、对话框与主区域。
   - 结果：无反应；Web 客户端的本地插件目录安装不可用。
5. 尝试 `plugins.inspect` 所需的宿主端口 RPC：Web 端 `/channel` WebSocket 为加密帧（非 JSON），无法离线构造。
6. 清理：移除临时配对设备 `Chrome · Windows`，删除配对链接/zip/脚本注入。

## 结论

- Kettu **Web 客户端**不提供插件文件夹安装入口；该能力只在桌面应用（宿主原生选择器）或 GitHub 安装路径可用。
- P1 代码、15 项单测、真实 Hindsight 集成均通过；**AC-P1-01（Web 加载）标记 BLOCKED**，需改用桌面应用或 GitHub 仓库安装。
