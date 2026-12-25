# AGY Cold-Start Intro (2K 60fps)

[English](README.en.md) | **简体中文**

专为 **Google Antigravity** 打造的 **免改 `app.asar` 原生 CDP 2K (`2560×1440`) 真 60fps 六幕两段互动冷启动开场动画插件**。

## 核心亮点

- **100% 免改盘 & 零冲突**：绝不修改 `app.asar`、`config.json` 或 React `#root`。仅在冷启动时通过顶层隔离 `<iframe>` + 随机回环端口加载，与 `AGY-Context (context-viewer)` 等插件完全和平共存。
- **用完即焚、零常驻开销**：结尾星光转场自动切透明，直接融出你的真实 Antigravity 工作区；播放完成或按 `ESC` 跳过后立即彻底销毁覆层与临时 HTTP 端口（0 内存/DOM/端口残留）。
- **原生插件一键管理**：随 Antigravity **自定义（Customizations） → 插件（Plugins）** 开关自动启停，自带对话技能与 MCP 工具（随时重播、查状态、暂停/恢复下次冷启动自动播放）。
- **全片 2K (`2560×1440`) 真 60fps 六幕两段互动 + 48kHz 立体声电影级音效引擎（v1.1.0）**：
  1. **幕 0（低重力慢漫步待机）**：WebGL 3D 透视月面无限向后滚退 + 原生 2K 写实悬岩 3D 擦肩掠过 + 约 1.75 秒/步慢漫步律动（远景巨塔与星环严格锁距，始终巍然遥远），配无痕循环深空引力低频底噪与轻柔月尘微步声。
  2. **点击 #1 → 幕 1（失重空间急冲塔前）**：`2.33s` 2K 60fps 电影级缓入-高速飞掠-缓停掠过月面碎石，配纯净无引擎感深空失重空气滑行与时空晶莹扫频，零黑帧直抵 45 米冰蓝巨门。
  3. **幕 2（塔前 3D 微抬头仰望 + 莱茵核验环）**：鼠标移向屏幕上方或上拖/滚轮即可 3D 抬头仰望巨塔（带实时仰角标尺，深空底噪滤波随仰角实时变通透），中央展开精炼版全英文莱茵科技核验环（清冷瓷感全息音效）。
  4. **点击 #2 → 幕 3 & 4（精密解锁升空 + 重金属双门滑开）**：1.5s 钛合金机械锁栓核验 → 1.75s 60fps 无引擎反重力光柱垂直跃迁 → 顶层重型气密双门电磁解锁与泄压滑开。
  5. **幕 5 & 6（高潮一镜到底回眸 → 星光揭幕）**：`5.97s` 2K 60fps 轨道走廊推近与异瞳回眸，伴随宏大温柔弦乐渐入自然独奏钢琴收束 → 纤细电影标题 **`WELCOME TO ANTIGRAVITY`** 与影院大厅混响英文温柔女声（配乐自动平滑避让 Ducking）→ 金色星光穿透直达真实 Antigravity 界面。

## 环境要求

- **Node.js ≥ 22.4**（利用内置 `WebSocket`，零第三方 npm 依赖）
- **Antigravity 启动快捷方式带有 `--remote-debugging-port=0`**（若已使用 `AGY-Context (context-viewer)` 免改盘模式则已具备）

## 安装方式

### 方式一：一键脚本安装（推荐）
- **Windows**：双击或运行 `install.bat`
- **macOS / Linux**：运行 `bash install.sh`

安装后重启 Antigravity，或在 **自定义（Customizations） → 插件（Plugins）** 中确认 `agy-coldstart-intro` 已启用。

### 方式二：手动安装
将本仓库整个目录复制到：
- Windows: `%USERPROFILE%\.gemini\config\plugins\agy-coldstart-intro`
- macOS / Linux: `~/.gemini/config/plugins/agy-coldstart-intro`

## 常用控制

- **随时跳过**：播放过程中随时按 `ESC` 或点击右上角 `SKIP` 立即退出。
- **对话内直接控制**：在 Antigravity 对话里直接说：
  - 「重播冷启动动画」
  - 「查冷启动插件状态」
  - 「暂停 / 恢复下次冷启动自动播放」
- **CLI 命令**：
  - 状态自检：`node mcp/cli.mjs status`
  - 立即在当前窗口试播：`node mcp/cli.mjs replay`
  - 暂停 / 恢复冷启动自动播放：`node mcp/cli.mjs pause` / `node mcp/cli.mjs enable`

## 卸载方式
- Windows 运行 `uninstall.bat`（macOS / Linux 运行 `bash uninstall.sh`），或在 Antigravity **插件（Plugins）** 页直接点击卸载。
