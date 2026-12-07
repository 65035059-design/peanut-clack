# Peanut Clack · 花生桌宠

[English](./README.md) | **简体中文**

**你敲键盘，花生也跟着敲。**

以自家柴犬花生为原型做的 Mac 桌宠。你打字，它抬爪；你移动鼠标，它跟着看；摸摸头，它会眯起眼睛。它有自己的机械键盘，也能帮你划屏翻译、把拖来的文件送进废纸篓、看看本机 AI 工具的活动。

[![MIT 开源](https://img.shields.io/badge/License-MIT-b89a62)](./LICENSE)
[![最新版本](https://img.shields.io/github/v/release/65035059-design/peanut-clack)](https://github.com/65035059-design/peanut-clack/releases)
[![macOS](https://img.shields.io/badge/macOS-26%2B%20%C2%B7%20Apple%20Silicon-343434?logo=apple)](https://github.com/65035059-design/peanut-clack/releases/tag/v0.19.0)

![新手指引主视觉：花生坐在自己的键盘前](./assets/guide/peanut-welcome.webp)

**[下载 v0.19.0 Mac 安装包](https://github.com/65035059-design/peanut-clack/releases/tag/v0.19.0)** · [看看花生怎么动](#先认识一下花生) · [从源码运行](#本地开发与构建)

## 先认识一下花生

![打字连击：花生交替抬爪，专注低头，再眨眨眼](./docs/media/peanut-typing.gif)

![摸头与情绪：花生享受摸头、露出笑脸，慢慢犯困](./docs/media/peanut-moods.gif)

*以上是用应用原画合成的无声循环演示，不是实机录屏。应用共有 120 张动作原画，“120 帧”指素材数量，不代表每秒播放 120 帧。*

## 它会做什么

### 跟你一起敲，也有自己的小脾气

- 键盘与鼠标动作同步，支持全向视线跟随；快速连击会进入专注状态。
- 摸头、眨眼、嗅闻、打哈欠、犯困等动作，让桌角多一点动静。
- 屏幕底边散步：花生靠在屏幕底部时，你闲置几分钟，它会从键盘前起身沿着屏幕底边走一段、坐下发呆；你一碰键盘或鼠标就走回座位（可在顶部菜单栏开关）。
- 三款控制台：飞船控制台、复古键盘、分体人体工学键盘。
- 六种声音选择：轻柔合成，以及奥利奥麻将音、紫晶清脆轴、樱桃青轴、樱桃茶轴、静电容 Topre 五套真实录音。声音可以关闭。
- 支持 `0.3×～1.5×` 缩放、边缘吸附，支持简体中文 / English / ภาษาไทย 三语界面切换；按 `⌘⇧H` 隐藏或唤回花生。

### 用小狗爪印，圈住看不懂的文字

配置一键或双键手势，配合鼠标左键拖选，原生 Swift AppKit 选框带着小狗爪印出现。Apple Vision 在本机识字，再进行中英互译。

可用下载好的 macOS 系统语言包在本机翻译，也可配置 OpenAI 兼容 API 或本机模型。支持原文对照与原位覆盖显示、复制和全文查看。本机 `localhost` / `127.0.0.1` 服务可以免 API 密钥使用；远程服务需要自行配置，可能产生服务商费用。

### 把不要的文件，拖给花生

文件拖到花生身上后，会先弹出确认窗口，默认选中「留着」。确认后才移入系统废纸篓。

**这是把拖入的文件移进废纸篓，不是清空废纸篓。** 后续恢复或清空仍由你在系统里决定。

### AI 在忙什么，桌角看一眼

AI 雷达读取本机 Codex、Claude Code、MiMo、OpenCode 的活动或用量；存在兼容的 onWatch 数据时，再补充相应额度信息。不同来源展示的指标不同，本机用量不能直接当成剩余额度。

完工哨兵依据本机活动增长后的一段停顿推测任务结束，通常在约 30～45 秒无增长后提醒。它适合提示你回去看看，不能代替工具本身的任务状态。

### 一天的搬砖，也留张小票

今日小票记录敲键数、活跃分钟与峰值手速。每满 1,000 键攒一块虚拟小零食，可以投喂花生。另有早安、饭点、久坐喝水与深夜作息轻提醒。新手指引首次启动展示，也能从设置重新打开。

## 下载与第一次打开

1. 前往 **[v0.19.0 Release](https://github.com/65035059-design/peanut-clack/releases/tag/v0.19.0)**，下载适用于 Apple Silicon 的 **macOS arm64 DMG**。
2. 打开 DMG，将 **Peanut Clack.app** 拖入「应用程序」。
3. 启动应用，跟随新手指引完成设置。

**系统要求：**当前原生组件以 **macOS 26.0 / arm64** 为构建目标。本版原生功能请使用 macOS 26 或更新系统；Intel Mac 与 Windows 尚无本次首发的实机验收版本。

**首次打开提示：**当前安装包未做 Apple Developer ID 签名和公证。若被拦截，可先在访达中按住 Control 点按应用，选择「打开」；仍被阻止时，进入「系统设置 → 隐私与安全性 → 仍要打开」确认。请先确认下载来源。

按使用的功能授予权限：

| 权限 | 用途 |
| --- | --- |
| 辅助功能 / 输入监控 | 全局键鼠互动、划选手势及外部拖拽处理 |
| 屏幕录制 | 截取你圈选的区域，供 OCR 和翻译使用 |

系统本机翻译需要先下载相应语言包。API 模式需要自己的服务地址和模型，不附赠远程模型额度。

## 本地开发与构建

桌面外壳使用 **Electron**；界面使用 **React / Astryx / StyleX**；macOS 划选、OCR 与翻译由 **Swift AppKit / Vision / Translation** 原生组件处理。

需要 Node.js **20+**、npm。当前原生构建需要 Apple Silicon、macOS **26+**、Xcode Command Line Tools，以及支持 macOS 26 的 Swift 工具链与 SDK。先确认 `swiftc` 可用。

```bash
git clone https://github.com/65035059-design/peanut-clack.git
cd peanut-clack
npm ci
npm start
```

`npm start` 会先构建 UI 和原生组件，再启动 Electron。

```bash
npm run build:mac   # macOS arm64 DMG，输出至 dist/
npm run pack        # macOS arm64 未封装应用，输出至 dist/
npm run build:win   # Windows x64 构建路径，尚未实机验收
```

Windows 构建不包含 macOS 原生翻译与手势组件；该命令供开发使用，不表示已具备相同功能。

## 隐私与数据

- 键鼠统计在本机保存为计数与每日汇总。默认互动可以显示实时键名气泡；开启「隐私模式」会隐藏键名，仍保留全局输入监听与计数。
- AI 雷达读取支持的本机数据库与日志。onWatch 可选；没有兼容数据源，就无法显示对应额度。
- 翻译设置保存在应用本机 `userData` 目录；API 密钥通过 Electron `safeStorage` 加密保存，系统安全存储不可用时不会保存新密钥。
- 选区文字由 Apple Vision 在本机识别。系统翻译使用已下载语言包；选择 API 翻译时，识别出的文字会发给你配置的端点，适用该服务商的数据政策与收费规则。

## 开源与致谢

制作：**北鱼bobo · 九天青年工作室**。原型是我领养的黑柴「花生」——如果现实里暂时还没办法养一只自己的小狗，先把花生领回你的电脑桌角吧。

<p align="center">
  <img src="./docs/media/peanut-real.jpg" alt="原型本人：黑柴花生" width="320" />
  <br />
  <em>原型本人：花生。</em>
</p>

程序源码采用 [MIT License](./LICENSE) 免费开源；花生原创角色原画、真实照片与品牌标识保留所有权利，详见 [ASSETS-LICENSE.md](./ASSETS-LICENSE.md)（个人免费使用，禁止商业倒卖与换皮上架）。欢迎 Star、提交 [Issue](https://github.com/65035059-design/peanut-clack/issues)，也欢迎通过 Pull Request 一起完善。

- 机械轴体录音来自 [Mechvibes](https://github.com/hainguyents13/mechvibes)（MIT）。
- OCR / 翻译实现参考 [TextFlow](https://github.com/BA7IEE/TextFlow) 与 [translate](https://github.com/Arthur-Ficial/translate)（MIT）。
- 界面使用 Astryx、React 与 StyleX（MIT）。

完整许可见 [THIRD_PARTY](./THIRD_PARTY/) 与 [翻译组件致谢](./THIRD_PARTY_TRANSLATION.md)。
