# Peanut Clack macOS 原生轻量版（Swift）施工说明书

> 给 Vibe 的执行指南：请严格按本说明书分阶段推进。**严禁一次性推翻或破坏现有 Electron 版本**，每完成一个阶段必须先编译通过并汇报实测结果，再进入下一阶段。

## 1. 背景与目标

- **现状问题**：当前 `/Applications/Peanut Clack.app` 是 Electron 常驻应用，启动后会加载 120 张 `640×848` 帧图并开启 WebGL 上下文，后台 `Helper (GPU)` 账面占用 ~333 MB、`Helper (Renderer)` ~172 MB，总体偏重。
- **核心目标**：为 macOS 打造一个**纯原生 Swift 常驻桌宠壳子（`PeanutPet`）**，平时后台**不运行任何 Electron/Chromium 进程**：
  - 常驻物理内存（RSS）控制在 **40 MB 以内**，无独立 GPU 进程常驻。
  - 保留用户现有配置目录 `~/Library/Application Support/peanut-clack/settings.json` 与现有图片素材 `assets/dogs/frames-normalized/*.webp`。
  - 设置页、翻译页、额度详情等重 UI 面板改为**按需拉起、关窗即退出释放**。

## 2. 铁律（防改坏约束）

1. **只增不破**：所有新增 Swift 代码放在 `native/PeanutPet/` 目录，独立编译运行，**不要删除或破坏**现有的 `main.js`、`renderer/`、`native/PeanutGesture.swift`、`native/PeanutTranslate.swift` 和现有 `package.json` 脚本。
2. **禁止全量预加载图片**：严禁启动时一次性把 120 张 `.webp` 全加载进内存！必须使用 **LRU 图片缓存（上限 20 张 `NSImage`）**，只预加载 `idle` 和眨眼等 3～5 张核心帧，其余按需从磁盘读取。
3. **复用系统原生能力**：
   - 窗口：`AppKit` (`NSWindow` / `NSPanel`)，`isOpaque = false`、`backgroundColor = .clear`、`hasShadow = false`、`level = .floating`、`collectionBehavior = [.canJoinAllSpaces, .stationary]`。
   - 状态栏：`NSStatusBar.system.statusItem` 提供托盘菜单（显示/隐藏、打开设置、退出）。
   - 全局键鼠监听：参考现有 `native/PeanutGesture.swift` 的 `CGEvent.tapCreate` 写法与权限检测方式，**不要引入第三方重型框架**。
   - 编译方式：参考 `scripts/build-native.cjs`，使用系统 `swiftc`（`-target arm64-apple-macosx26.0 -O`）直接编译，不强依赖 Xcode GUI。

## 3. 分阶段施工步骤

### 阶段 M1：最小原生桌宠窗口（先跑起来，测内存）
- **要做什么**：
  1. 在 `native/PeanutPet/` 新建 Swift 源码，创建一个透明无边框置顶小狗窗口。
  2. 读取 `~/Library/Application Support/peanut-clack/settings.json` 中的 `size`、`windowX`、`windowY`、`clickThrough` 字段，按相同位置与缩放比例显示小狗。
  3. 从 `assets/dogs/frames-normalized/` 按需加载 `idle` 与眨眼帧，实现基础待机 + 定时眨眼（使用带上限 20 的 LRU 缓存）。
  4. 支持鼠标拖拽移动窗口、松手边缘吸附并写回 `windowX`/`windowY`，支持右键或状态栏菜单退出。
  5. 支持基于图片透明通道（alpha 阈值）的点击穿透：点到透明区域不拦截底层应用点击。
- **验收标准**：
  - `swiftc` 编译零报错。
  - 启动运行 1 分钟后，用 `ps -eo pid,rss,comm | grep PeanutPet` 实测 RSS < **40 MB**。
  - 窗口显示正常、可拖动、透明区可穿透、托盘菜单可退出。

### 阶段 M2：全局键鼠同步与动作动画
- **要做什么**：
  1. 接入 `CGEvent.tapCreate` 监听全局键盘按键与鼠标点击（未授权辅助功能时温和提示，不能崩溃）。
  2. 参考 `renderer/renderer.js` 中的帧名映射，实现打字左右手交替、鼠标点击、发呆/眨眼状态机。
  3. 仅在有动画变化时刷新视图（无动作时停止定时器，CPU 占用趋近 0%）。
- **验收标准**：
  - 任意软件里打字、点鼠标，原生小狗能同步做出对应动作，无明显延迟。
  - 静置时 CPU < 1%，RSS 仍 < **40 MB**。

### 阶段 M3：按需拉起设置与翻译弹窗（冷热分离）
- **要做什么**：
  1. 托盘菜单增加「打开设置」「翻译设置」入口。
  2. 点击时才启动现有 Electron 应用的对应独立窗口模式（通过命令行参数如 `--only-settings` 让 `main.js` 只开设置窗、不开 `petWindow`），窗口关闭后 Electron 进程直接退出，释放全部内存。
  3. `PeanutPet` 监听 `settings.json` 文件变更（`DispatchSource.makeFileSystemObjectSource`），用户在设置页改完配置后原生小狗实时生效。
- **验收标准**：
  - 平时后台零 Electron 进程。
  - 点设置可正常打开修改并实时同步到原生小狗；关掉设置窗 3 秒内 Electron 进程完全退出。

### 阶段 M4：补齐剩余高频功能与回归对比
- **要做什么**（按优先级逐个加，每加一个测一次内存）：
  1. 拖文件到小狗嘴里进废纸篓（`NSDraggingDestination` + `FileManager.default.trashItem`）。
  2. 后台 AI 额度气泡与状态提醒（直接复用/调用现有 `ai-radar.js` 的轻量 JSON 输出或用原生定时读取本地日志）。
  3. 休息提醒与桌宠走动开关（遵守 `settings.json` 对应开关）。
- **最终验收**：
  - 输出改造前 vs 改造后的 `ps`（RSS）和 `top`（MEM）内存对比表。
  - 现有 `npm test` 测试全部保持通过。
