# Peanut Clack（花生桌宠）

一只陪你上班的键鼠同步桌宠。实时同步你的打字与鼠标动作，集成机械键盘音效、macOS 原生划屏翻译、本机 AI 额度雷达、拖文件清废纸篓与日常工位陪伴功能。

## 主要功能

- **120 帧键鼠同步与情绪互动**：支持 360° 全向视线跟随、摸头弹性微跳、打字连击专注、久坐犯困、断网惊醒等状态，支持 `0.3× ~ 1.5×` 四角自由缩放、边缘吸附与 `⌘⇧H` 全局躲猫猫。
- **3 款 2.5D 机械键盘控制台 + 6 款轴体音效**：内置飞船控制台、复古全尺寸、分体人体工学三款控制台；提供轻柔合成与 5 套开源真实机械轴体录音（奥利奥麻将音、紫晶清脆轴、樱桃青轴、樱桃茶轴、静电容 Topre）。
- **花生划屏翻译（macOS）**：
  - 原生 Swift AppKit 选框 + 小狗爪印装饰，支持自定义一键/双键 + 鼠标左键拖选。
  - 使用 Apple Vision 精确 OCR，支持 macOS 系统离线翻译语言包（macOS 26+）及自定义 OpenAI 兼容 API（支持本机 `localhost`/`127.0.0.1` 免密钥模型，支持流式逐段显示与思考标签过滤）。
  - 提供对照与覆盖两种模式，按原行/列位置排版，支持复制与全文查看。
- **本机 AI 自动雷达 & 完工哨兵**：自动识别本机已安装的 Codex / Claude Code / MiMo / OpenCode 活动状态与额度信息，AI 任务完成后自动提醒。
- **工位日常陪伴**：
  - **拖文件给花生**：将文件拖到花生身上，确认后移入系统废纸篓（默认焦点在「留着」，防止误删）。
  - **今日搬砖小票 & 投喂小零食**：记录每日敲键数、活跃分钟与峰值手速，每满 1,000 键攒一块小零食。
  - **时段生物钟**：早安、饭点、久坐喝水与深夜作息轻提醒。
  - **新手指引**：首次启动自动展示，也可随时在设置页重新打开。

## 下载安装

前往本仓库的 [Releases](https://github.com/65035059-design/peanut-clack/releases) 页面下载最新安装包（当前提供 macOS Apple Silicon `arm64` DMG）。

> **提示**：目前 macOS 安装包未进行 Apple Developer ID 签名与公证。首次打开如遇系统拦截，请在「访达」中右键 `Peanut Clack.app` 选择「打开」，或在「系统设置 → 隐私与安全性」中点击「仍要打开」。划屏翻译、全局键鼠同步与外部拖拽功能需要按提示授予辅助功能 / 输入监控 / 屏幕录制权限。

## 本地开发与构建

### 环境要求

- Node.js `>= 20`
- macOS 构建原生 Swift 组件需要 Xcode Command Line Tools（`swiftc`）

### 启动与打包

```bash
# 安装依赖
npm install

# 本地运行（会自动构建 React/Astryx UI 与 macOS 原生组件）
npm start

# 打包 macOS arm64 DMG
npm run build:mac

# 打包 Windows x64（未实机验收，按需使用）
npm run build:win
```

## 隐私说明

- 所有自定义 API 地址、模型与密钥仅保存在本机系统 `userData` 目录，API 密钥通过 Electron `safeStorage` 加密存储，不会上传或写死在源码中。
- 键鼠统计仅保留本地计数与按日统计数据；开启隐私模式后不显示实时键名气泡。

## 开源许可与致谢

本项目采用 [MIT License](./LICENSE) 开源。制作：**北鱼bobo**。

第三方开源组件与许可详见 [`THIRD_PARTY/`](./THIRD_PARTY) 及 [`THIRD_PARTY_TRANSLATION.md`](./THIRD_PARTY_TRANSLATION.md)：
- 机械键盘轴体音效源自 [mechvibes](https://github.com/hainguyents13/mechvibes)（MIT）
- OCR 与 Apple Translation 实现思路参考 [TextFlow](https://github.com/BA7IEE/TextFlow)（MIT）与 [translate](https://github.com/Arthur-Ficial/translate)（MIT）
- 设置与浮窗界面使用 Astryx、React 与 StyleX（MIT）
