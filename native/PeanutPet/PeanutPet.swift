// PeanutPet — 原生轻量版桌宠（M1+M2+M3+M4，2026-12 修复版）
// 严格遵守 VIBE_NATIVE_SPEC.md 铁律：只增不破、LRU 缓存上限 20、不预加载全量帧、
// 复用系统原生能力（AppKit / NSStatusBar / CGEvent tap），不引入第三方重型框架。
//
// 修复记录（对齐 Electron 版行为基线）：
// 1. 视线跟随：CGEvent 坐标（主屏左上原点、y 向下）与 NSWindow 坐标（主屏左下原点、y 向上）
//    之前混用导致纵轴反向；现在统一转成「左上原点」后按 workArea 归一化，与 main.js 完全一致。
// 2. 散步：不再随机平移窗口，改为和 walk-plan.js 一致——闲置 3 分钟 + 冷却 10 分钟、
//    只贴屏幕底边横向走、走完回座位、不把散步位置写回 settings.json。
// 3. 键盘：按键 mid→全压→回落重做（连击停下后一定回待机）；未授权时自动打开「辅助功能」
//    设置页并轮询，授权后热恢复事件 tap。
// 4. 补回：键名气泡、打字音效（合成轻嗒声）、双击摸头、投喂零食、闲时小动作、
//    时段问候、老板键 ⌘⇧H、托盘缩放/款式/音效开关。
import AppKit
import Foundation
import CoreGraphics
import AVFoundation

let PET_BASE_W: CGFloat = 460
let PET_BASE_H: CGFloat = 560
let FRAMES_DIR = "assets/dogs/frames-normalized/"
let WALK_DIR = "assets/dogs/walk/walk-right/"
let DESK_STYLES_DIR = "assets/desk/styles/"
let LRU_LIMIT = 20

// 散步规则与 walk-plan.js 保持一致
let WALK_IDLE_MS: TimeInterval = 180       // 闲置满 3 分钟才出门
let WALK_COOLDOWN_MS: TimeInterval = 600   // 两次散步至少隔 10 分钟
let WALK_MAX_BOTTOM_GAP: CGFloat = 120     // 窗口底边离 workArea 底边最多 120px
let WALK_MIN_DISTANCE: CGFloat = 250       // 目标点离座位至少 250px
let WALK_STRIDE_PX_PER_SEC: CGFloat = 348  // walk-manifest.json 的 stridePxPerSec
let WALK_FPS = 12

func projectRoot() -> String {
    if let res = Bundle.main.resourcePath,
       FileManager.default.fileExists(atPath: res + "/" + FRAMES_DIR) {
        return res
    }
    let exe = CommandLine.arguments[0]
    var url = URL(fileURLWithPath: exe).deletingLastPathComponent()
    for _ in 0..<3 {
        if FileManager.default.fileExists(atPath: url.appendingPathComponent(FRAMES_DIR).path) {
            return url.path
        }
        url.deleteLastPathComponent()
    }
    return Bundle.main.resourcePath ?? FileManager.default.currentDirectoryPath
}

func bundledElectronPath() -> String? {
    let dir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    let p = dir.appendingPathComponent("Peanut Clack Electron").path
    return FileManager.default.isExecutableFile(atPath: p) ? p : nil
}

func settingsPath() -> String {
    FileManager.default.homeDirectoryForCurrentUser.path
        + "/Library/Application Support/peanut-clack/settings.json"
}

// 主屏（AppKit 全局坐标原点所在屏）：frame.origin == (0,0)
func primaryScreen() -> NSScreen? {
    NSScreen.screens.first { $0.frame.origin.x == 0 && $0.frame.origin.y == 0 } ?? NSScreen.screens.first
}

struct PetSettings {
    var size: CGFloat = 1.0
    var windowX: Double? = nil
    var windowY: Double? = nil
    var clickThrough: Bool = true
    var trashDropEnabled: Bool = true
    var breakReminder: Bool = true
    var showQuota: Bool = true
    var walkEnabled: Bool = true
    var paused: Bool = false
    var hiddenProviders: [String] = []
    var consoleStyle: String = "spaceship"
    var showKeyNames: Bool = true
    var privacyMode: Bool = false
    var typingSound: Bool = true
    var petClock: Bool = true

    static func load() -> PetSettings {
        var s = PetSettings()
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: settingsPath())),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return s }
        if let v = obj["size"] as? Double { s.size = CGFloat(v) }
        if let v = obj["windowX"] as? Double { s.windowX = v }
        if let v = obj["windowY"] as? Double { s.windowY = v }
        if let v = obj["clickThrough"] as? Bool { s.clickThrough = v }
        if let v = obj["trashDropEnabled"] as? Bool { s.trashDropEnabled = v }
        if let v = obj["breakReminder"] as? Bool { s.breakReminder = v }
        if let v = obj["showQuota"] as? Bool { s.showQuota = v }
        if let v = obj["walkEnabled"] as? Bool { s.walkEnabled = v }
        if let v = obj["paused"] as? Bool { s.paused = v }
        if let v = obj["hiddenProviders"] as? [String] { s.hiddenProviders = v }
        if let v = obj["consoleStyle"] as? String { s.consoleStyle = v }
        if let v = obj["showKeyNames"] as? Bool { s.showKeyNames = v }
        if let v = obj["privacyMode"] as? Bool { s.privacyMode = v }
        if let v = obj["typingSound"] as? Bool { s.typingSound = v }
        if let v = obj["petClock"] as? Bool { s.petClock = v }
        return s
    }

    private func mutate(_ body: (inout [String: Any]) -> Void) {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: settingsPath())),
              var obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        body(&obj)
        if let out = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
            try? out.write(to: URL(fileURLWithPath: settingsPath()), options: .atomic)
        }
    }

    func saveBool(_ key: String, _ value: Bool) { mutate { $0[key] = value } }
    func saveDouble(_ key: String, _ value: Double) { mutate { $0[key] = value } }
    func saveString(_ key: String, _ value: String) { mutate { $0[key] = value } }

    // 位置存「左上原点」坐标，与 Electron 版 settings.json 格式一致。
    func savePosition(x: Int, y: Int) { mutate { $0["windowX"] = x; $0["windowY"] = y } }
}

// MARK: - LRU 图片与点击掩码缓存（上限 20 张，铁律）
struct AlphaMask {
    let width: Int
    let height: Int
    let alphas: [UInt8]
}

final class LRUImageCache {
    private var cache: [String: NSImage] = [:]
    private var masks: [String: AlphaMask] = [:]
    private var order: [String] = []
    private let limit = LRU_LIMIT

    func image(named: String) -> NSImage? {
        if let img = cache[named] {
            if let i = order.firstIndex(of: named) { order.remove(at: i) }
            order.append(named)
            return img
        }
        let path = projectRoot() + "/" + FRAMES_DIR + named
        guard let img = NSImage(contentsOfFile: path) else { return nil }
        cache[named] = img
        order.append(named)
        while order.count > limit {
            let evicted = order.removeFirst()
            cache.removeValue(forKey: evicted)
            masks.removeValue(forKey: evicted)
        }
        return img
    }

    func mask(named: String, image: NSImage) -> AlphaMask? {
        if let m = masks[named] { return m }
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let scale = 4 // 1/4 降采样（160×212），CPU 与内存开销降 16 倍
        let w = max(1, cg.width / scale), h = max(1, cg.height / scale)
        var bytes = [UInt8](repeating: 255, count: w * h * 4)
        let ok = bytes.withUnsafeMutableBytes { raw -> Bool in
            guard let ptr = raw.baseAddress,
                  let ctx = CGContext(data: ptr, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w * 4,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.interpolationQuality = .low
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard ok else { return nil }
        var alphas = [UInt8](repeating: 255, count: w * h)
        for i in 0..<(w * h) { alphas[i] = bytes[i * 4 + 3] }
        let m = AlphaMask(width: w, height: h, alphas: alphas)
        masks[named] = m
        return m
    }
}

// MARK: - 桌宠视图
final class PetView: NSView {
    let cache = LRUImageCache()
    weak var pet: AppDelegate?
    var settings = PetSettings.load()
    var currentName = "peanut-idle.webp"
    var quotaBubble: String? = nil
    var consoleVisible = true
    var flipHorizontal = false          // 往左走时水平镜像散步帧
    var walkImage: NSImage? = nil       // 散步中显示的行走帧（替代普通帧）
    var keyBubble: (label: String, xPct: CGFloat, at: TimeInterval)? = nil
    var toast: String? = nil
    var toastUntil: TimeInterval = 0
    private var currentMask: AlphaMask?
    private var consoleImage: NSImage?
    private var loadedConsoleStyle: String = ""

    private func consoleSpec(_ style: String) -> (file: String, widthPct: CGFloat, bottomPx: CGFloat) {
        switch style {
        case "spaceship": return ("spaceship.webp", 0.92, 14)
        case "retro-tkl": return ("retro-tkl.webp", 0.92, 14)
        default: return ("split-ergo.webp", 0.94, 12)
        }
    }

    func reloadConsoleImage() {
        let style = settings.consoleStyle
        if style == loadedConsoleStyle && consoleImage != nil { return }
        let spec = consoleSpec(style)
        let path = projectRoot() + "/" + DESK_STYLES_DIR + spec.file
        consoleImage = NSImage(contentsOfFile: path)
        loadedConsoleStyle = style
        needsDisplay = true
    }

    private func petDrawRect() -> NSRect {
        let scale = bounds.width / PET_BASE_W
        let dogH = 452.0 * scale
        let dogW = dogH * (640.0 / 848.0)
        let dogX = (bounds.width - dogW) / 2.0
        let dogY = 70.0 * scale
        return NSRect(x: dogX, y: dogY, width: dogW, height: dogH)
    }

    private func consoleDrawRect() -> NSRect? {
        guard let img = consoleImage, img.size.width > 0 else { return nil }
        let scale = bounds.width / PET_BASE_W
        let spec = consoleSpec(settings.consoleStyle)
        let w = bounds.width * spec.widthPct
        let h = w * (img.size.height / img.size.width)
        let x = (bounds.width - w) / 2.0
        let y = bounds.height - (spec.bottomPx * scale) - h
        return NSRect(x: x, y: y, width: w, height: h)
    }

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        registerForDraggedTypes([.fileURL]) // 拖文件进嘴里进废纸篓
    }
    required init?(coder: NSCoder) { super.init(coder: coder) }

    func showFrame(_ name: String) {
        guard let img = cache.image(named: name) else { return }
        currentName = name
        walkImage = nil
        currentMask = cache.mask(named: name, image: img)
        needsDisplay = true
    }

    func showToast(_ text: String, hold: TimeInterval) {
        toast = text
        toastUntil = Date().timeIntervalSince1970 + hold
        needsDisplay = true
    }

    private func alpha(at p: NSPoint) -> Int {
        if consoleVisible, let cr = consoleDrawRect(), cr.contains(p) { return 255 }
        let dr = petDrawRect()
        guard dr.contains(p), let m = currentMask, m.width > 0, m.height > 0 else { return 0 }
        let x = Int((p.x - dr.minX) / dr.width * CGFloat(m.width))
        let yTop = Int((p.y - dr.minY) / dr.height * CGFloat(m.height))
        guard x >= 0, x < m.width, yTop >= 0, yTop < m.height else { return 0 }
        let row = m.height - 1 - yTop // 位图缓冲自底向上存储
        return Int(m.alphas[row * m.width + x])
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        // 铁律：点到透明区域（alpha 阈值）且开启穿透时，不拦截底层应用点击
        if settings.clickThrough && alpha(at: point) < 10 { return nil }
        return super.hitTest(point)
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.set()
        dirtyRect.fill()
        // 先画键盘控制台底座，再画小狗，让爪子落在键盘上方；散步时收起底座
        if consoleVisible, let cr = consoleDrawRect(), let cImg = consoleImage {
            cImg.draw(in: cr, from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
        }
        if let wimg = walkImage {
            // 散步帧是横构图，底边对齐窗口底部（窗口底边贴着屏幕底边）
            let dh = bounds.height * 0.94
            let dw = dh * (wimg.size.width / max(1, wimg.size.height))
            let dr = NSRect(x: (bounds.width - dw) / 2.0, y: bounds.height - dh, width: dw, height: dh)
            if flipHorizontal, let ctx = NSGraphicsContext.current?.cgContext {
                ctx.saveGState()
                ctx.translateBy(x: dr.maxX, y: dr.minY)
                ctx.scaleBy(x: -1, y: 1)
                wimg.draw(in: dr, from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
                ctx.restoreGState()
            } else {
                wimg.draw(in: dr, from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
            }
        } else {
            cache.image(named: currentName)?.draw(in: petDrawRect(), from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
        }
        let now = Date().timeIntervalSince1970
        // 键名气泡：从按下那只爪子上方浮出（与 renderer.js 的位置一致）
        if let b = keyBubble, now - b.at < 0.72 {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: max(10, bounds.width * 0.05), weight: .bold),
                .foregroundColor: NSColor.white,
            ]
            let label = b.label as NSString
            let ts = label.size(withAttributes: attrs)
            let bw = ts.width + 14, bh = ts.height + 8
            let bx = bounds.width * b.xPct - bw / 2
            let by = bounds.height * 0.70
            NSColor(red: 0.12, green: 0.11, blue: 0.10, alpha: 0.82).set()
            NSBezierPath(roundedRect: CGRect(x: bx, y: by, width: bw, height: bh), xRadius: bh / 2, yRadius: bh / 2).fill()
            label.draw(at: NSPoint(x: bx + 7, y: by + 4), withAttributes: attrs)
        }
        // 顶部提示条（时段问候等）
        if let text = toast, now < toastUntil {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: max(10, bounds.width * 0.055), weight: .semibold),
                .foregroundColor: NSColor.white,
            ]
            let label = text as NSString
            let ts = label.size(withAttributes: attrs)
            let bw = min(ts.width + 18, bounds.width - 16), bh = ts.height + 10
            let bx = (bounds.width - bw) / 2, by: CGFloat = 6
            NSColor(red: 0.12, green: 0.11, blue: 0.10, alpha: 0.82).set()
            NSBezierPath(roundedRect: CGRect(x: bx, y: by, width: bw, height: bh), xRadius: bh / 2, yRadius: bh / 2).fill()
            label.draw(at: NSPoint(x: bx + 9, y: by + 5), withAttributes: attrs)
        } else if toast != nil && now >= toastUntil {
            toast = nil
        }
        // AI 额度气泡
        if let text = quotaBubble {
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: max(10, bounds.width * 0.085), weight: .semibold),
                .foregroundColor: NSColor.white,
            ]
            let label = text as NSString
            let ts = label.size(withAttributes: attrs)
            let bw = ts.width + 16, bh = ts.height + 8
            let bx = (bounds.width - bw) / 2, by = bounds.height - bh - 4
            let rect = CGRect(x: bx, y: by, width: bw, height: bh)
            NSColor(red: 0.12, green: 0.11, blue: 0.10, alpha: 0.82).set()
            NSBezierPath(roundedRect: rect, xRadius: bh / 2, yRadius: bh / 2).fill()
            label.draw(at: NSPoint(x: bx + 8, y: by + 4), withAttributes: attrs)
        }
    }

    // MARK: 拖拽 + 双击摸头 + 松手边缘吸附并写回 windowX/windowY
    private var dragOffset = NSPoint.zero
    private var dragMoved = false
    override func mouseDown(with event: NSEvent) {
        guard let win = window else { return }
        if event.clickCount == 2, alpha(at: convert(event.locationInWindow, from: nil)) >= 10 {
            pet?.headPat()
            return
        }
        dragMoved = false
        let loc = NSEvent.mouseLocation
        dragOffset = NSPoint(x: loc.x - win.frame.origin.x, y: loc.y - win.frame.origin.y)
    }
    override func mouseDragged(with event: NSEvent) {
        guard let win = window else { return }
        dragMoved = true
        let loc = NSEvent.mouseLocation
        win.setFrameOrigin(NSPoint(x: loc.x - dragOffset.x, y: loc.y - dragOffset.y))
    }
    override func mouseUp(with event: NSEvent) {
        guard let win = window, let screen = win.screen ?? NSScreen.main else { return }
        pet?.noteUserDrag()
        guard dragMoved else { return }
        var f = win.frame
        let vf = screen.visibleFrame
        if f.origin.x < vf.minX + 40 { f.origin.x = vf.minX }
        if f.origin.x + f.width > vf.maxX - 40 { f.origin.x = vf.maxX - f.width }
        if f.origin.y < vf.minY + 40 { f.origin.y = vf.minY }
        if f.origin.y + f.height > vf.maxY - 40 { f.origin.y = vf.maxY - f.height }
        win.setFrameOrigin(f.origin)
        let topLeftX = Int(round(f.origin.x))
        let topLeftY = Int(round(screen.frame.height - (f.origin.y + f.height)))
        settings.savePosition(x: topLeftX, y: topLeftY)
    }

    override func menu(for event: NSEvent) -> NSMenu? { AppDelegate.sharedStatusMenu }

    // MARK: 拖文件进嘴 → 废纸篓
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        settings.trashDropEnabled ? .copy : []
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        settings.trashDropEnabled ? .copy : []
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard settings.trashDropEnabled,
              let urls = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: nil) as? [URL],
              !urls.isEmpty else { return false }
        var ok = false
        for url in urls {
            if (try? FileManager.default.trashItem(at: url, resultingItemURL: nil)) != nil { ok = true }
        }
        if ok {
            pet?.showAction("peanut-treat-catch.webp", hold: 0.6)
            pet?.noteActivity()
        }
        return ok
    }
}

// MARK: - App Delegate（状态机 + 事件 tap + 托盘 + 定时任务）
final class AppDelegate: NSObject, NSApplicationDelegate {
    static var sharedStatusMenu: NSMenu?
    var window: NSPanel!
    var view: PetView!
    var settings = PetSettings.load()
    var statusItem: NSStatusItem?

    // 输入与姿势状态
    private var lastInputAt: TimeInterval = 0
    private var activeSince: TimeInterval = 0
    private var revertWork: DispatchWorkItem?
    private var blinkTimer: Timer?
    private var idleActionTimer: Timer?
    private var gazeRevertWork: DispatchWorkItem?
    private var lastGazeFrame = ""
    private var lastGazeSwitchAt: TimeInterval = 0
    private var lastMouseMoveAt: TimeInterval = 0
    private var poseUntil: TimeInterval = 0   // 姿势（按键/动作/散步）占用到的时间，期间视线不接管
    private var tapRef: CFMachPort?

    // 散步状态
    private var walking = false
    private var seatOrigin: NSPoint?
    private var lastWalkAt: TimeInterval = 0
    private var walkCheckTimer: Timer?
    private var walkFrameTimer: Timer?
    private var walkFrameIdx = 0
    private var walkFrames: [NSImage] = []
    private var stayWork: DispatchWorkItem?
    private var returnWork: DispatchWorkItem?

    // 其他定时任务
    private var breakTimer: Timer?
    private var clockTimer: Timer?
    private var quotaTimer: Timer?
    private var settingsWatcher: DispatchSourceFileSystemObject?
    private var isRefreshingQuota = false
    private var axPollTimer: Timer?
    private var claimedPeriods: Set<String> = []

    // 打字音效（合成轻嗒声，对应 Electron 版的 synth 音效包）
    private var clickPlayers: [AVAudioPlayer] = []
    private var clickIdx = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        let w = round(PET_BASE_W * settings.size)
        let h = round(PET_BASE_H * settings.size)

        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: w, height: h),
                            styleMask: [.nonactivatingPanel, .fullSizeContentView, .borderless],
                            backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary]
        panel.hidesOnDeactivate = false
        panel.title = "PeanutPet"

        guard let screen = primaryScreen() ?? NSScreen.screens.first else { return }
        let screenH = screen.frame.height
        let vf = screen.visibleFrame
        let x: CGFloat = settings.windowX.map { CGFloat($0) } ?? (vf.maxX - w - 80)
        let topY: CGFloat = settings.windowY.map { CGFloat($0) } ?? 120
        panel.setFrameOrigin(NSPoint(x: x, y: screenH - topY - h))

        view = PetView(frame: NSRect(x: 0, y: 0, width: w, height: h))
        view.settings = settings
        view.pet = self
        panel.contentView = view
        window = panel
        seatOrigin = panel.frame.origin
        lastInputAt = Date().timeIntervalSince1970 // 闲置时间从启动开始算，与 Electron 版一致

        // 铁律：只预加载 idle + 眨眼核心帧 + 键盘底座
        view.reloadConsoleImage()
        view.showFrame(settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp")
        _ = view.cache.image(named: "peanut-blink.webp")
        panel.orderFrontRegardless()

        setupClickSound()
        setupEventTap()         // 全局键鼠 tap
        scheduleBlink()         // 眨眼
        scheduleIdleActions()   // 闲时小动作
        setupStatusBar()        // 托盘
        startSettingsWatcher()  // settings.json 实时生效
        startWalkChecker()      // 散步（闲置门控）
        startBreakReminder()    // 休息提醒
        startClockReminder()    // 时段问候
        startQuotaBubble()      // 额度气泡
    }

    // MARK: 打字音效（内存里生成 30ms 白噪声衰减的 WAV，4 个播放器轮询避免叠音切尾）
    private func setupClickSound() {
        let sr = 44100
        let n = Int(Double(sr) * 0.03)
        var pcm = Data()
        for i in 0..<n {
            let t = Double(i) / Double(n)
            let s = Int16((Double.random(in: -1...1)) * 32767 * (1 - t) * 0.6)
            var v = s.littleEndian
            pcm.append(Data(bytes: &v, count: 2))
        }
        var data = Data()
        func u32(_ v: UInt32) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 4)) }
        func u16(_ v: UInt16) { var x = v.littleEndian; data.append(Data(bytes: &x, count: 2)) }
        data.append("RIFF".data(using: .ascii)!); u32(UInt32(36 + pcm.count)); data.append("WAVE".data(using: .ascii)!)
        data.append("fmt ".data(using: .ascii)!); u32(16); u16(1); u16(1); u32(UInt32(sr))
        u32(UInt32(sr * 2)); u16(2); u16(16)
        data.append("data".data(using: .ascii)!); u32(UInt32(pcm.count)); data.append(pcm)
        for _ in 0..<4 {
            if let p = try? AVAudioPlayer(data: data) {
                p.volume = 0.35
                p.prepareToPlay()
                clickPlayers.append(p)
            }
        }
    }

    private func playClick() {
        guard settings.typingSound, !clickPlayers.isEmpty else { return }
        let p = clickPlayers[clickIdx % clickPlayers.count]
        clickIdx += 1
        p.currentTime = 0
        p.play()
    }

    // MARK: 全局键鼠 tap（未授权时自动打开「辅助功能」设置页并轮询，授权后热恢复）
    private func setupEventTap(prompt: Bool = true) {
        let opts: CFDictionary = [kAXTrustedCheckOptionPrompt.takeUnretainedValue(): prompt] as CFDictionary
        if !AXIsProcessTrustedWithOptions(opts) {
            postNotification(title: "PeanutPet 需要辅助功能权限", body: "正在打开系统设置，请在「隐私与安全性 → 辅助功能」中勾选 Peanut Clack，勾选后会自动恢复打字同步。")
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
                NSWorkspace.shared.open(url)
            }
            axPollTimer?.invalidate()
            axPollTimer = Timer.scheduledTimer(withTimeInterval: 3.0, repeats: true) { [weak self] t in
                guard let self = self else { t.invalidate(); return }
                if AXIsProcessTrusted() {
                    t.invalidate()
                    self.axPollTimer = nil
                    self.setupEventTap(prompt: false)
                }
            }
            return
        }
        let mask: CGEventMask = CGEventMask(1) << CGEventType.keyDown.rawValue
            | CGEventMask(1) << CGEventType.leftMouseDown.rawValue
            | CGEventMask(1) << CGEventType.rightMouseDown.rawValue
            | CGEventMask(1) << CGEventType.mouseMoved.rawValue
        let callback: CGEventTapCallBack = { _, type, event, userInfo in
            let pet: AppDelegate? = userInfo.map { Unmanaged<AppDelegate>.fromOpaque($0).takeUnretainedValue() }
            switch type {
            case .tapDisabledByTimeout, .tapDisabledByUserInput:
                if let tap = pet?.tapRef { CGEvent.tapEnable(tap: tap, enable: true) }
            case .keyDown:
                let code = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
                let flags = event.flags
                // 老板键 ⌘⇧H：收起/显示花生
                if code == 35 && flags.contains(.maskCommand) && flags.contains(.maskShift) {
                    if let pet = pet { DispatchQueue.main.async { pet.toggleVisible() } }
                } else if let pet = pet {
                    DispatchQueue.main.async { pet.onKey(keycode: code) }
                }
            case .leftMouseDown, .rightMouseDown:
                if let pet = pet { DispatchQueue.main.async { pet.onClick() } }
            case .mouseMoved:
                if let pet = pet {
                    let now = Date().timeIntervalSince1970
                    if now - pet.lastMouseMoveAt > 0.03 { // 30ms 节流，与 main.js 一致
                        pet.lastMouseMoveAt = now
                        let loc = event.location
                        DispatchQueue.main.async { pet.onGaze(at: loc) }
                    }
                }
            default: break
            }
            return Unmanaged.passUnretained(event)
        }
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap,
                                          options: .defaultTap, eventsOfInterest: mask,
                                          callback: callback,
                                          userInfo: Unmanaged.passUnretained(self).toOpaque()) else {
            postNotification(title: "PeanutPet 事件监听不可用", body: "无法创建 CGEvent tap，打字同步已停用，桌宠窗口不受影响。")
            // tap 创建失败也轮询重试（权限刚批下来的场景）
            axPollTimer?.invalidate()
            axPollTimer = Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { [weak self] t in
                guard let self = self else { t.invalidate(); return }
                if self.tapRef == nil { self.setupEventTap(prompt: false) } else { t.invalidate() }
            }
            return
        }
        tapRef = tap
        CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0), .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
    }

    // MARK: 键名标签（与 main.js buildLabelMap 一致）+ 左右手分边（与 renderer.js keySide 一致）
    private static let keyLabels: [CGKeyCode: String] = {
        var m: [CGKeyCode: String] = [
            49: "Space", 36: "Enter", 48: "Tab", 51: "Backspace", 117: "Delete", 53: "Esc",
            123: "←", 124: "→", 125: "↓", 126: "↑",
            56: "Shift", 60: "Shift", 59: "Ctrl", 62: "Ctrl", 58: "Option", 61: "Option",
            55: "⌘", 54: "⌘", 57: "Caps",
            27: "-", 24: "=", 33: "[", 30: "]", 42: "\\", 41: ";", 39: "'", 43: ",", 47: ".", 44: "/", 50: "`",
            122: "F1", 121: "F2", 99: "F3", 120: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8",
            101: "F9", 109: "F10", 103: "F11", 111: "F12",
        ]
        let letters: [(CGKeyCode, String)] = [
            (0, "A"), (1, "S"), (2, "D"), (3, "F"), (4, "H"), (5, "G"), (6, "Z"), (7, "X"), (8, "C"), (9, "V"),
            (11, "B"), (12, "Q"), (13, "W"), (14, "E"), (15, "R"), (16, "Y"), (17, "T"),
            (45, "N"), (46, "M"), (31, "O"), (34, "I"), (32, "U"), (35, "P"), (37, "L"), (38, "J"), (40, "K"),
        ]
        for (c, l) in letters { m[c] = l }
        let digits: [(CGKeyCode, String)] = [(18, "1"), (19, "2"), (20, "3"), (21, "4"), (23, "5"), (22, "6"), (26, "7"), (28, "8"), (25, "9"), (29, "0")]
        for (c, d) in digits { m[c] = d }
        return m
    }()

    private static let leftKeys: Set<String> = Set("QWERTASDFGZXCVB12345".map(String.init))
    private static let rightKeys: Set<String> = Set(["Y", "U", "I", "O", "P", "H", "J", "K", "L", ";", "'", "N", "M", ",", ".", "/", "6", "7", "8", "9", "0"])
    private var typeSide = 0

    private func sideFor(label: String) -> String {
        let upper = label.uppercased()
        if upper == "SPACE" { return "both" }
        if upper == "TAB" || upper == "CAPS" { return "left" }
        if upper == "ENTER" || upper == "BACKSPACE" || upper == "DELETE" { return "right" }
        if AppDelegate.leftKeys.contains(upper) { return "left" }
        if AppDelegate.rightKeys.contains(upper) { return "right" }
        typeSide = 1 - typeSide
        return typeSide == 1 ? "right" : "left"
    }

    func noteActivity() {
        lastInputAt = Date().timeIntervalSince1970
        if activeSince == 0 { activeSince = lastInputAt }
        if walking { abortWalk() } // 有动静立刻收工回座位（与 Electron 散步一致）
    }

    // 用户拖动窗口（区别于程序内移动）
    func noteUserDrag() { seatOrigin = window?.frame.origin }

    private func onKey(keycode: CGKeyCode) {
        guard !settings.paused else { return }
        noteActivity()
        let label = AppDelegate.keyLabels[keycode] ?? "·"
        // 键名气泡（隐私模式或关闭键名时不显示，与 renderer.js 一致）
        if settings.showKeyNames && !settings.privacyMode && label != "·" {
            let side = sideFor(label: label)
            let xPct: CGFloat = side == "left" ? 0.24 : side == "right" ? 0.45 : 0.35
            view.keyBubble = (label, xPct, Date().timeIntervalSince1970)
            view.needsDisplay = true
        }
        playClick()
        press(side: sideFor(label: label))
    }

    private func onClick() {
        // 与 Electron 版一致：鼠标点击不做画面反馈，只记活跃、打断散步
        guard !settings.paused else { return }
        noteActivity()
    }

    // 按键动画：有 mid 帧先露 70ms 再全压，连击期间保持按压帧，停下 0.14s 后回待机
    private func press(side: String) {
        revertWork?.cancel()
        let prefix = "peanut-"
        let mid = prefix + side + "-mid"
        let full = prefix + side
        poseUntil = Date().timeIntervalSince1970 + 0.25
        if view.cache.image(named: mid + ".webp") != nil {
            view.showFrame(mid + ".webp")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.07) { [weak self] in
                guard let self = self else { return }
                if Date().timeIntervalSince1970 - self.lastInputAt < 0.5 { self.view.showFrame(full + ".webp") }
            }
        } else {
            view.showFrame(full + ".webp")
        }
        scheduleRevert()
    }

    private func scheduleRevert() {
        revertWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            if Date().timeIntervalSince1970 - self.lastInputAt > 0.14 && !self.settings.paused {
                self.view.showFrame("peanut-idle.webp")
                self.lastGazeFrame = ""
                self.poseUntil = 0
            } else if !self.settings.paused {
                self.scheduleRevert() // 还在连击：重新排队，确保停下后一定回待机
            }
        }
        revertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.16, execute: work)
    }

    // MARK: 视线跟随（坐标与 main.js/renderer.js 完全对齐）
    // CGEvent.location 是主屏左上原点、y 向下；NSWindow/NSRect 是左下原点、y 向上。
    // 统一转成左上原点后，按「当前显示器 workArea」归一化 relX/relY ∈ [-1,1]。
    private func onGaze(at screenLoc: CGPoint) {
        guard !settings.paused, let win = window, !walking else { return }
        noteActivity()
        let now = Date().timeIntervalSince1970
        if now < poseUntil { return } // 姿势/动作播放中不打断
        guard let primary = primaryScreen() else { return }
        let primaryH = primary.frame.height
        let f = win.frame
        // 鼠标（左上原点）
        let mx = screenLoc.x
        let my = screenLoc.y
        // 窗口（左上原点）
        let winX = f.origin.x
        let winY = primaryH - f.maxY
        let w = f.width, h = f.height
        // 窗口所在显示器的 workArea（左上原点）
        let scr = NSScreen.screens.first { $0.frame.intersects(f) } ?? primary
        let wa = scr.visibleFrame
        let waX = wa.origin.x
        let waY = primaryH - wa.maxY
        let petCenterX = winX + w / 2
        let petEyeY = winY + h * 0.34
        let offsetX = mx - petCenterX
        let offsetY = my - petEyeY
        let leftSpan = max(w * 0.75, petCenterX - waX)
        let rightSpan = max(w * 0.75, waX + wa.width - petCenterX)
        let upSpan = max(h * 0.55, petEyeY - waY)
        let downSpan = max(h * 0.55, waY + wa.height - petEyeY)
        let relX: CGFloat = offsetX < 0 ? max(-1, offsetX / leftSpan) : min(1, offsetX / rightSpan)
        let relY: CGFloat = offsetY < 0 ? max(-1, offsetY / upSpan) : min(1, offsetY / downSpan)

        let frame = AppDelegate.gazeFrameFor(relX: relX, relY: relY)
        // 90ms 换帧防抖，避免光标擦在角度边界上时抽搐
        if frame != lastGazeFrame && now - lastGazeSwitchAt >= 0.09 {
            lastGazeSwitchAt = now
            lastGazeFrame = frame
            view.showFrame(frame)
        }
        // 光标停住 1.2 秒后回待机
        gazeRevertWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            let t = Date().timeIntervalSince1970
            if t - self.lastInputAt > 1.2 && t >= self.poseUntil && self.lastGazeFrame != "" {
                self.view.showFrame("peanut-idle.webp")
                self.lastGazeFrame = ""
            }
        }
        gazeRevertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
    }

    // 与 renderer.js gazeFrameFor 一致的帧选择
    private static func gazeFrameFor(relX: CGFloat, relY: CGFloat) -> String {
        let x = relX, y = relY
        if hypot(x, y) < 0.14 { return "peanut-idle.webp" }
        if y < -0.34 {
            if x < -0.22 { return "peanut-tilt-up-left.webp" }
            if x > 0.22 { return "peanut-tilt-up-right.webp" }
            if abs(x) < 0.58 { return "peanut-look-up.webp" }
        }
        if y > 0.42 {
            if x < -0.24 { return "peanut-tilt-down-left.webp" }
            if x > 0.24 { return "peanut-tilt-down-right.webp" }
            if abs(x) < 0.52 { return "peanut-head-down.webp" }
        }
        let ax = abs(x)
        if ax < 0.12 { return "peanut-idle.webp" }
        let level = max(1, min(4, Int(ceil((ax - 0.12) / 0.22))))
        return (x < 0 ? "peanut-tilt-left-" : "peanut-tilt-right-") + "\(level).webp"
    }

    // MARK: 眨眼（仅待机时）
    private func scheduleBlink() {
        blinkTimer?.invalidate()
        blinkTimer = Timer.scheduledTimer(withTimeInterval: Double.random(in: 2.8...5.2), repeats: false) { [weak self] _ in
            guard let self = self else { return }
            let now = Date().timeIntervalSince1970
            if !self.settings.paused && !self.walking && now - self.lastInputAt > 0.5 && now >= self.poseUntil {
                self.view.showFrame("peanut-blink.webp")
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    if self.view.currentName == "peanut-blink.webp" { self.view.showFrame("peanut-idle.webp") }
                }
            }
            self.scheduleBlink()
        }
    }

    // MARK: 闲时小动作（待机时随机演一点，替代 Electron 行为引擎的轻量版）
    private func scheduleIdleActions() {
        idleActionTimer?.invalidate()
        idleActionTimer = Timer.scheduledTimer(withTimeInterval: Double.random(in: 18...32), repeats: false) { [weak self] _ in
            guard let self = self else { return }
            let now = Date().timeIntervalSince1970
            if !self.settings.paused && !self.walking && now - self.lastInputAt > 1.2 && now >= self.poseUntil {
                switch Int.random(in: 0..<5) {
                case 0: self.showAction("peanut-yawn.webp", hold: 1.2)
                case 1: self.showAction("peanut-lick-nose.webp", hold: 1.2)
                case 2: self.showAction("peanut-scratch-ear.webp", hold: 1.2)
                case 3: self.showAction(Bool.random() ? "peanut-tilt-left-1.webp" : "peanut-tilt-right-1.webp", hold: 0.7)
                default: self.showAction("peanut-look-up.webp", hold: 0.9)
                }
            }
            self.scheduleIdleActions()
        }
    }

    func showAction(_ name: String, hold: Double) {
        revertWork?.cancel()
        poseUntil = Date().timeIntervalSince1970 + hold + 0.1
        view.showFrame(name)
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.poseUntil = 0
            if !self.walking { self.view.showFrame(self.settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp") }
        }
        revertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + hold, execute: work)
    }

    // MARK: 双击摸头
    func headPat() {
        guard !settings.paused, !walking else { return }
        noteActivity()
        revertWork?.cancel()
        let beats: [(String, Double)] = [
            ("peanut-pat-ready.webp", 0.12), ("peanut-pat-lean.webp", 0.18),
            ("peanut-pat-soft.webp", 0.35), ("peanut-pat-release.webp", 0.22),
        ]
        poseUntil = Date().timeIntervalSince1970 + 1.0
        var delay = 0.0
        for (frame, hold) in beats {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.view.showFrame(frame) }
            delay += hold
        }
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.poseUntil = 0
            self.view.showFrame("peanut-idle.webp")
        }
        revertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    // MARK: 投喂小零食（托盘触发）
    private func feedPet() {
        guard !settings.paused, !walking else { return }
        noteActivity()
        revertWork?.cancel()
        let beats: [(String, Double)] = [
            ("peanut-look-up-start.webp", 0.09), ("peanut-look-up-mid.webp", 0.09),
            ("peanut-treat-track.webp", 0.32), ("peanut-treat-catch.webp", 0.2),
            ("peanut-treat-lick.webp", 0.22), ("peanut-happy.webp", 0.68),
        ]
        poseUntil = Date().timeIntervalSince1970 + 1.9
        view.showToast("啊呜！这块好吃。", hold: 2.4)
        var delay = 0.0
        for (frame, hold) in beats {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.view.showFrame(frame) }
            delay += hold
        }
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.poseUntil = 0
            self.view.showFrame("peanut-idle.webp")
        }
        revertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    // MARK: 散步（与 walk-plan.js 一致：闲置 3 分钟 + 冷却 10 分钟 + 只贴底边横向走 + 回座位）
    private func startWalkChecker() {
        walkCheckTimer?.invalidate()
        walkCheckTimer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            let now = Date().timeIntervalSince1970
            if !self.walking
                && self.settings.walkEnabled && !self.settings.paused
                && self.window?.isVisible == true
                && now - self.lastInputAt >= WALK_IDLE_MS
                && (self.lastWalkAt == 0 || now - self.lastWalkAt >= WALK_COOLDOWN_MS) {
                self.startWalk(manual: false)
            }
        }
    }

    @objc func walkNowFromTray() { startWalk(manual: true) }

    private func startWalk(manual: Bool) {
        guard !walking, let win = window, win.isVisible else { return }
        if settings.paused { return }
        let now = Date().timeIntervalSince1970
        if !manual {
            if !settings.walkEnabled { return }
            if now - lastInputAt < WALK_IDLE_MS { return }
            if lastWalkAt != 0 && now - lastWalkAt < WALK_COOLDOWN_MS { return }
        }
        guard let scr = win.screen ?? primaryScreen() ?? NSScreen.screens.first ?? NSScreen.main else { return }
        let wa = scr.visibleFrame // AppKit 左下原点
        let f = win.frame
        let bottomGap = f.minY - wa.minY // 窗口底边离 workArea 底边
        if bottomGap > WALK_MAX_BOTTOM_GAP {
            if manual { postNotification(title: "花生没出门", body: "花生得贴着屏幕底边才肯出门，把它往下拖一点。") }
            return
        }
        let leftRoom = f.minX - wa.minX
        let rightRoom = wa.maxX - f.maxX
        var options: [(CGFloat, CGFloat)] = [] // (targetX, dir: +1 右 / -1 左)
        if rightRoom >= WALK_MIN_DISTANCE {
            let d = CGFloat.random(in: WALK_MIN_DISTANCE...rightRoom)
            options.append((min(f.minX + d, wa.maxX - f.width), 1))
        }
        if leftRoom >= WALK_MIN_DISTANCE {
            let d = CGFloat.random(in: WALK_MIN_DISTANCE...leftRoom)
            options.append((max(f.minX - d, wa.minX), -1))
        }
        guard let (targetX, dir) = options.randomElement() else { return }

        seatOrigin = f.origin
        walking = true
        lastWalkAt = now
        poseUntil = .infinity
        win.ignoresMouseEvents = true
        view.consoleVisible = false
        view.flipHorizontal = dir < 0
        if walkFrames.isEmpty {
            for i in 1...14 {
                let name = String(format: "walk-right-%02d.webp", i)
                if let img = NSImage(contentsOfFile: projectRoot() + "/assets/dogs/walk/walk-right/" + name) {
                    walkFrames.append(img)
                }
            }
        }
        guard !walkFrames.isEmpty else { abortWalk(); return }
        walkFrameIdx = 0
        walkFrameTimer?.invalidate()
        walkFrameTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / Double(WALK_FPS), repeats: true) { [weak self] _ in
            guard let self = self, self.walking else { return }
            self.view.walkImage = self.walkFrames[self.walkFrameIdx % self.walkFrames.count]
            self.walkFrameIdx += 1
            self.view.needsDisplay = true
        }
        view.walkImage = walkFrames[0]
        view.needsDisplay = true

        let dist = abs(targetX - f.minX)
        let dur = max(1.0, Double(dist / WALK_STRIDE_PX_PER_SEC))
        let target = NSPoint(x: targetX, y: wa.minY)
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = dur
            win.animator().setFrameOrigin(target)
        }
        stayWork = DispatchWorkItem { [weak self] in self?.walkArrived(seat: target, backTo: NSPoint(x: f.origin.x, y: f.origin.y)) }
        DispatchQueue.main.asyncAfter(deadline: .now() + dur, execute: stayWork!)
    }

    private func walkArrived(seat target: NSPoint, backTo seat: NSPoint) {
        guard walking else { return }
        walkFrameTimer?.invalidate()
        walkFrameTimer = nil
        view.walkImage = nil
        view.showFrame("peanut-idle.webp")
        // 到地方发呆 20–60 秒，然后走回座位
        let stay = Double.random(in: 20...60)
        returnWork = DispatchWorkItem { [weak self] in
            guard let self = self, self.walking else { return }
            let win = self.window
            let f = win?.frame ?? .zero
            let dist = abs(seat.x - f.minX)
            let dur = max(0.6, Double(dist / WALK_STRIDE_PX_PER_SEC))
            self.view.flipHorizontal = seat.x < f.minX
            self.walkFrameIdx = 0
            self.walkFrameTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / Double(WALK_FPS), repeats: true) { [weak self] _ in
                guard let self = self, self.walking else { return }
                self.view.walkImage = self.walkFrames[self.walkFrameIdx % self.walkFrames.count]
                self.walkFrameIdx += 1
                self.view.needsDisplay = true
            }
            if let win = win {
                NSAnimationContext.runAnimationGroup { ctx in
                    ctx.duration = dur
                    win.animator().setFrameOrigin(seat)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + dur) { [weak self] in self?.walkFinished() }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + stay, execute: returnWork!)
    }

    private func walkFinished() {
        guard walking else { return }
        walking = false
        walkFrameTimer?.invalidate()
        walkFrameTimer = nil
        stayWork?.cancel()
        returnWork?.cancel()
        view.walkImage = nil
        view.flipHorizontal = false
        view.consoleVisible = true
        window?.ignoresMouseEvents = false
        poseUntil = 0
        view.showFrame(settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp")
    }

    private func abortWalk() {
        guard walking else { return }
        walking = false
        walkFrameTimer?.invalidate()
        walkFrameTimer = nil
        stayWork?.cancel()
        returnWork?.cancel()
        view.walkImage = nil
        view.flipHorizontal = false
        view.consoleVisible = true
        if let win = window, let seat = seatOrigin {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.4
                win.animator().setFrameOrigin(seat)
            }
        }
        window?.ignoresMouseEvents = false
        poseUntil = 0
        view.showFrame(settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp")
    }

    // MARK: 托盘菜单
    private func setupStatusBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem?.button?.title = "🐶"
        rebuildTrayMenu()
    }

    private func rebuildTrayMenu() {
        let menu = NSMenu()
        let add = { (item: NSMenuItem) in menu.addItem(item); item.target = self }
        add(NSMenuItem(title: "收起花生（⌘⇧H）", action: #selector(toggleVisible), keyEquivalent: ""))
        add(NSMenuItem(title: settings.paused ? "恢复同步" : "暂停同步", action: #selector(togglePause), keyEquivalent: ""))
        let cItem = NSMenuItem(title: "透明点击穿透", action: #selector(toggleClickThrough), keyEquivalent: "")
        cItem.state = settings.clickThrough ? .on : .off
        add(cItem)
        let wItem = NSMenuItem(title: "让花生出去溜达", action: #selector(toggleWalk), keyEquivalent: "")
        wItem.state = settings.walkEnabled ? .on : .off
        add(wItem)
        let sItem = NSMenuItem(title: "键盘音效", action: #selector(toggleSound), keyEquivalent: "")
        sItem.state = settings.typingSound ? .on : .off
        add(sItem)
        add(NSMenuItem(title: "投喂小零食", action: #selector(feedFromTray), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        // 小狗大小
        let sizeMenu = NSMenu()
        for (label, val) in [("超迷你 (0.3×)", 0.3), ("迷你 (0.5×)", 0.5), ("小巧 (0.8×)", 0.8), ("标准 (1.0×)", 1.0), ("大号 (1.2×)", 1.2), ("超大 (1.5×)", 1.5)] {
            let it = NSMenuItem(title: label, action: #selector(changeSize(_:)), keyEquivalent: "")
            it.representedObject = val
            it.state = abs(settings.size - val) < 0.05 ? .on : .off
            it.target = self
            sizeMenu.addItem(it)
        }
        let sizeItem = NSMenuItem(title: "小狗大小", action: nil, keyEquivalent: "")
        sizeItem.submenu = sizeMenu
        menu.addItem(sizeItem)
        // 控制台款式
        let styleMenu = NSMenu()
        for (id, name) in [("spaceship", "飞船控制台"), ("retro-tkl", "复古全尺寸"), ("split-ergo", "分体人体工学")] {
            let it = NSMenuItem(title: name, action: #selector(changeConsole(_:)), keyEquivalent: "")
            it.representedObject = id
            it.state = settings.consoleStyle == id ? .on : .off
            it.target = self
            styleMenu.addItem(it)
        }
        let styleItem = NSMenuItem(title: "控制台款式", action: nil, keyEquivalent: "")
        styleItem.submenu = styleMenu
        menu.addItem(styleItem)
        menu.addItem(NSMenuItem.separator())
        add(NSMenuItem(title: "现在带花生出去溜达", action: #selector(walkNowFromTray), keyEquivalent: ""))
        add(NSMenuItem(title: "打开设置", action: #selector(openSettings), keyEquivalent: ""))
        add(NSMenuItem(title: "翻译设置", action: #selector(openTranslate), keyEquivalent: ""))
        add(NSMenuItem(title: "刷新 AI 额度", action: #selector(manualRefreshQuota), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        add(NSMenuItem(title: "退出 PeanutPet", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        statusItem?.menu = menu
        AppDelegate.sharedStatusMenu = menu
    }

    @objc func togglePause() {
        settings.paused.toggle()
        view.settings.paused = settings.paused
        settings.saveBool("paused", settings.paused)
        if settings.paused { abortWalk() }
        view.showFrame(settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp")
        rebuildTrayMenu()
    }

    @objc func toggleClickThrough() {
        settings.clickThrough.toggle()
        view.settings.clickThrough = settings.clickThrough
        settings.saveBool("clickThrough", settings.clickThrough)
        rebuildTrayMenu()
    }

    @objc func toggleWalk() {
        settings.walkEnabled.toggle()
        settings.saveBool("walkEnabled", settings.walkEnabled)
        if !settings.walkEnabled { abortWalk() }
        rebuildTrayMenu()
    }

    @objc func toggleSound() {
        settings.typingSound.toggle()
        settings.saveBool("typingSound", settings.typingSound)
        rebuildTrayMenu()
    }

    @objc func feedFromTray() { feedPet() }

    @objc func changeSize(_ sender: NSMenuItem) {
        guard let v = sender.representedObject as? Double else { return }
        applySize(CGFloat(v))
        settings.saveDouble("size", Double(v))
        rebuildTrayMenu()
    }

    private func applySize(_ newSize: CGFloat) {
        guard let win = window else { return }
        settings.size = newSize
        guard let scr = NSScreen.screens.first(where: { $0.frame.intersects(win.frame) }) ?? primaryScreen() ?? NSScreen.main else { return }
        let wa = scr.visibleFrame
        let newW = round(PET_BASE_W * newSize), newH = round(PET_BASE_H * newSize)
        // 锚定右下角，与 Electron applyPetSize 默认行为一致
        var f = win.frame
        f.origin.x = min(max(wa.minX, f.maxX - newW), wa.maxX - newW)
        f.origin.y = min(max(wa.minY, f.maxY - newH), wa.maxY - newH)
        f.size = NSSize(width: newW, height: newH)
        win.setFrame(f, display: true)
        view.frame = NSRect(x: 0, y: 0, width: newW, height: newH)
        view.needsDisplay = true
    }

    @objc func changeConsole(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        settings.consoleStyle = id
        view.settings.consoleStyle = id
        settings.saveString("consoleStyle", id)
        view.reloadConsoleImage()
        rebuildTrayMenu()
    }

    @objc func manualRefreshQuota() { refreshQuota() }

    @objc func toggleVisible() {
        guard let win = window else { return }
        if win.isVisible {
            abortWalk()
            win.orderOut(nil)
        } else {
            win.orderFrontRegardless()
        }
    }

    // MARK: 按需拉起 Electron 设置/翻译面板（关窗即退出释放）
    @objc func openSettings() { launchPanel("settings") }
    @objc func openTranslate() { launchPanel("translate") }

    private func launchPanel(_ mode: String) {
        if let bundled = bundledElectronPath() {
            let task = Process()
            task.executableURL = URL(fileURLWithPath: bundled)
            task.arguments = ["--only-\(mode)"]
            if (try? task.run()) != nil { return }
        }
        // 开发环境：仓库内支持 --only-* 的最新 electron
        let localElectron = projectRoot() + "/node_modules/.bin/electron"
        if FileManager.default.isExecutableFile(atPath: localElectron) {
            let task = Process()
            task.executableURL = URL(fileURLWithPath: localElectron)
            task.arguments = [".", "--only-\(mode)"]
            task.currentDirectoryURL = URL(fileURLWithPath: projectRoot())
            if (try? task.run()) != nil { return }
        }
        let fallback = Process()
        fallback.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        fallback.arguments = ["-n", "-a", "Peanut Clack", "--args", "--only-\(mode)"]
        try? fallback.run()
    }

    // MARK: 监听 settings.json 变更，实时生效
    private func startSettingsWatcher() {
        watchSettingsFile()
    }

    private func watchSettingsFile() {
        settingsWatcher?.cancel()
        let fd = open(settingsPath(), O_EVTONLY)
        guard fd >= 0 else { return }
        let src = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd,
                                                            eventMask: [.write, .rename, .delete],
                                                            queue: .main)
        var pending: DispatchWorkItem?
        src.setEventHandler { [weak self] in
            guard let self = self else { return }
            pending?.cancel()
            let work = DispatchWorkItem { self.applySettings(PetSettings.load()) }
            pending = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
            let ev = DispatchSource.FileSystemEvent(rawValue: src.data)
            if ev.contains(.rename) || ev.contains(.delete) { self.watchSettingsFile() }
        }
        src.setCancelHandler { close(fd) }
        src.resume()
        settingsWatcher = src
    }

    private func applySettings(_ s: PetSettings) {
        let old = settings
        settings = s
        view.settings = s
        guard let win = window, let primary = primaryScreen() else { return }
        if abs(s.size - old.size) >= 0.001 {
            applySize(s.size)
        }
        if old.windowX != s.windowX || old.windowY != s.windowY {
            if let x = s.windowX, let y = s.windowY, !walking {
                win.setFrameOrigin(NSPoint(x: CGFloat(x), y: primary.frame.height - CGFloat(y) - win.frame.height))
            }
        }
        if old.consoleStyle != s.consoleStyle { view.reloadConsoleImage() }
        if s.paused && !old.paused {
            abortWalk()
            view.showFrame("peanut-sleepy.webp")
        }
        if !s.paused && old.paused { view.showFrame("peanut-idle.webp") }
        if s.showQuota { refreshQuota() }
        rebuildTrayMenu()
    }

    // MARK: 休息提醒（连续活跃 45 分钟提醒一次）
    private func startBreakReminder() {
        breakTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            guard self.settings.breakReminder, !self.settings.paused, self.activeSince > 0 else { return }
            let now = Date().timeIntervalSince1970
            if now - self.activeSince > 45 * 60 {
                self.activeSince = now
                self.postNotification(title: "花生提醒你休息一下 🐾", body: "已经连续活跃 45 分钟了，起来喝口水、转转脖子吧。")
                self.showAction("peanut-yawn.webp", hold: 1.2)
            }
        }
    }

    // MARK: 时段问候（早安/饭点/深夜，每天每时段一次，需最近有活动）
    private func startClockReminder() {
        clockTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            guard self.settings.petClock, !self.settings.paused else { return }
            let now = Date()
            let cal = Calendar.current
            let day = String(format: "%04d-%02d-%02d",
                             cal.component(.year, from: now),
                             cal.component(.month, from: now),
                             cal.component(.day, from: now))
            let hour = cal.component(.hour, from: now)
            let minute = cal.component(.minute, from: now)
            let h = Double(hour) + Double(minute) / 60
            let recentlyActive = now.timeIntervalSince1970 - self.lastInputAt < 20
            guard recentlyActive else { return }
            var period = ""
            var frame = ""
            var line = ""
            if (6..<11).contains(hour) { period = "morning"; frame = "peanut-happy.webp"; line = "早呀！花生陪你开工。" }
            else if hour == 12 && minute < 30 { period = "lunch"; frame = "peanut-lick-nose.webp"; line = "午饭时间到了，吃口热乎的吧。" }
            else if hour == 18 && minute < 30 { period = "dinner"; frame = "peanut-lick-nose.webp"; line = "晚饭时间到了，先去吃饭吧。" }
            else if h >= 22.5 || h < 4 { period = "late"; frame = "peanut-yawn.webp"; line = "哈欠……夜深啦，早点休息。" }
            guard !period.isEmpty, !self.claimedPeriods.contains(day + period) else { return }
            self.claimedPeriods.insert(day + period)
            self.view.showToast(line, hold: 3.3)
            self.showAction(frame, hold: 1.6)
        }
    }

    // MARK: AI 额度气泡（定时调用 ai-radar.js 轻量 JSON 输出，不常驻）
    private func startQuotaBubble() {
        quotaTimer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in
            self?.refreshQuota()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in self?.refreshQuota() }
    }

    private func refreshQuota() {
        guard settings.showQuota else { view.quotaBubble = nil; view.needsDisplay = true; return }
        guard !isRefreshingQuota else { return }
        isRefreshingQuota = true
        let root = projectRoot()
        let asarPath = (Bundle.main.resourcePath ?? root) + "/app.asar"
        let radarBase = FileManager.default.fileExists(atPath: root + "/ai-radar.js") ? root : asarPath
        let bundled = bundledElectronPath()
        let hiddenJSON = (try? JSONSerialization.data(withJSONObject: settings.hiddenProviders)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        DispatchQueue.global(qos: .utility).async { [weak self] in
            defer { DispatchQueue.main.async { self?.isRefreshingQuota = false } }
            let script = """
            const m = require(process.argv[1] + '/ai-radar.js');
            m.scanAllAI({ localOnly: true, hiddenProviders: process.argv[2] ? JSON.parse(process.argv[2]) : [] })
             .then(r => {
               let min = null;
               for (const p of (r.providers || [])) for (const it of (p.items || [])) {
                 if (typeof it.remaining === 'number' && (min === null || it.remaining < min)) min = it.remaining;
               }
               console.log(min === null ? '' : String(min));
             }).catch(() => console.log(''));
            """
            let task = Process()
            if let electronBin = bundled {
                task.executableURL = URL(fileURLWithPath: electronBin)
                var env = ProcessInfo.processInfo.environment
                env["ELECTRON_RUN_AS_NODE"] = "1"
                task.environment = env
                task.arguments = ["-e", script, radarBase, hiddenJSON]
            } else {
                task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                task.arguments = ["node", "-e", script, radarBase, hiddenJSON]
            }
            let pipe = Pipe()
            task.standardOutput = pipe
            task.standardError = Pipe()
            guard (try? task.run()) != nil else { return }
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            task.waitUntilExit()
            let str = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.settings.showQuota else { return }
                if let pct = Double(str), pct >= 0 {
                    self.view.quotaBubble = "AI 额度 \(Int(pct))%"
                } else {
                    self.view.quotaBubble = nil
                }
                self.view.needsDisplay = true
            }
        }
    }

    private func postNotification(title: String, body: String) {
        let esc: (String) -> String = { $0.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") }
        let t = Process()
        t.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        t.arguments = ["-e", "display notification \"\(esc(body))\" with title \"\(esc(title))\""]
        if (try? t.run()) == nil {
            NSLog("[PeanutPet] %@ %@", title, body)
        }
    }
}

// MARK: - 入口
let delegate = AppDelegate()
NSApplication.shared.delegate = delegate
NSApplication.shared.run()
