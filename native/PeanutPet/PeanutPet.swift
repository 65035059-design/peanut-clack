// PeanutPet — 原生轻量版桌宠（M1+M2+M3+M4）
// 严格遵守 VIBE_NATIVE_SPEC.md 铁律：只增不破、LRU 缓存上限 20、不预加载全量帧、
// 复用系统原生能力（AppKit / NSStatusBar / CGEvent tap），不引入第三方重型框架。
import AppKit
import Foundation
import CoreGraphics

let PET_BASE_W: CGFloat = 460
let PET_BASE_H: CGFloat = 560
let FRAMES_DIR = "assets/dogs/frames-normalized/"
let DESK_STYLES_DIR = "assets/desk/styles/"
let LRU_LIMIT = 20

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
    var consoleStyle: String = "split-ergo"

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
        return s
    }

    func saveBool(_ key: String, _ value: Bool) {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: settingsPath())),
              var obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        obj[key] = value
        if let out = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
            try? out.write(to: URL(fileURLWithPath: settingsPath()), options: .atomic)
        }
    }

    func savePosition(x: Int, y: Int) {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: settingsPath())),
              var obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        obj["windowX"] = x
        obj["windowY"] = y
        if let out = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
            try? out.write(to: URL(fileURLWithPath: settingsPath()), options: .atomic)
        }
    }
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
        registerForDraggedTypes([.fileURL]) // M4：拖文件进嘴里进废纸篓
    }
    required init?(coder: NSCoder) { super.init(coder: coder) }

    func showFrame(_ name: String) {
        guard let img = cache.image(named: name) else { return }
        currentName = name
        currentMask = cache.mask(named: name, image: img)
        needsDisplay = true
    }

    private func alpha(at p: NSPoint) -> Int {
        if let cr = consoleDrawRect(), cr.contains(p) { return 255 }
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
        // 先画键盘控制台底座，再画小狗，让爪子落在键盘上方
        if let cr = consoleDrawRect(), let cImg = consoleImage {
            cImg.draw(in: cr, from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
        }
        cache.image(named: currentName)?.draw(in: petDrawRect(), from: .zero, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
        // M4：AI 额度气泡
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

    // MARK: 拖拽 + 松手边缘吸附并写回 windowX/windowY（M1）
    private var dragOffset = NSPoint.zero
    override func mouseDown(with event: NSEvent) {
        guard let win = window else { return }
        let loc = NSEvent.mouseLocation
        dragOffset = NSPoint(x: loc.x - win.frame.origin.x, y: loc.y - win.frame.origin.y)
    }
    override func mouseDragged(with event: NSEvent) {
        guard let win = window else { return }
        let loc = NSEvent.mouseLocation
        win.setFrameOrigin(NSPoint(x: loc.x - dragOffset.x, y: loc.y - dragOffset.y))
    }
    override func mouseUp(with event: NSEvent) {
        guard let win = window, let screen = win.screen ?? NSScreen.main else { return }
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

    // MARK: M4 拖文件进嘴 → 废纸篓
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

// MARK: - App Delegate（状态机 + 事件 tap + 托盘 + M3/M4 定时任务）
final class AppDelegate: NSObject, NSApplicationDelegate {
    static var sharedStatusMenu: NSMenu?
    var window: NSPanel!
    var view: PetView!
    var settings = PetSettings.load()
    var statusItem: NSStatusItem?

    // M2 动画状态机
    private var lastInputAt: TimeInterval = 0
    private var revertWork: DispatchWorkItem?
    private var blinkTimer: Timer?
    private var gazeTimer: Timer?
    private var lastGazeFrame = ""
    private var lastMouseMoveAt: TimeInterval = 0
    private var tapRef: CFMachPort?

    // M4
    private var walkTimer: Timer?
    private var breakTimer: Timer?
    private var quotaTimer: Timer?
    private var activeSince: TimeInterval = 0
    private var settingsWatcher: DispatchSourceFileSystemObject?
    private var isRefreshingQuota = false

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

        guard let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        let screenH = NSScreen.screens.first?.frame.height ?? screen.frame.height
        let vf = screen.visibleFrame
        let x: CGFloat = settings.windowX.map { CGFloat($0) } ?? (vf.maxX - w - 80)
        let topY: CGFloat = settings.windowY.map { CGFloat($0) } ?? 120
        panel.setFrameOrigin(NSPoint(x: x, y: screenH - topY - h))

        view = PetView(frame: NSRect(x: 0, y: 0, width: w, height: h))
        view.settings = settings
        view.pet = self
        panel.contentView = view
        window = panel

        // 铁律：只预加载 idle + 眨眼核心帧 + 键盘底座
        view.reloadConsoleImage()
        view.showFrame(settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp")
        _ = view.cache.image(named: "peanut-blink.webp")
        panel.orderFrontRegardless()

        setupEventTap()      // M2
        scheduleBlink()      // M2 眨眼
        setupStatusBar()     // M1/M3 托盘
        startSettingsWatcher() // M3 实时生效
        startWalkTimer()     // M4 走动
        startBreakReminder() // M4 休息提醒
        startQuotaBubble()   // M4 额度气泡
    }

    // MARK: M2 — 全局键鼠 tap（未授权时弹系统引导，授权后自动热恢复）
    private var axPollTimer: Timer?
    private func setupEventTap(prompt: Bool = true) {
        let opts: CFDictionary = [kAXTrustedCheckOptionPrompt.takeUnretainedValue(): prompt] as CFDictionary
        if !AXIsProcessTrustedWithOptions(opts) {
            postNotification(title: "PeanutPet 需要辅助功能权限", body: "请在 系统设置 → 隐私与安全性 → 辅助功能 中勾选 Peanut Clack，勾选后会自动恢复打字同步。")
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
        let mask: CGEventMask = (1 << CGEventType.keyDown.rawValue)
            | (1 << CGEventType.leftMouseDown.rawValue)
            | (1 << CGEventType.rightMouseDown.rawValue)
            | (1 << CGEventType.mouseMoved.rawValue)
        let callback: CGEventTapCallBack = { _, type, event, userInfo in
            let pet: AppDelegate? = userInfo.map { Unmanaged<AppDelegate>.fromOpaque($0).takeUnretainedValue() }
            switch type {
            case .tapDisabledByTimeout, .tapDisabledByUserInput:
                if let tap = pet?.tapRef { CGEvent.tapEnable(tap: tap, enable: true) }
            case .keyDown:
                let code = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
                if let pet = pet { DispatchQueue.main.async { pet.onKey(keycode: code) } }
            case .leftMouseDown, .rightMouseDown:
                if let pet = pet { DispatchQueue.main.async { pet.onClick() } }
            case .mouseMoved:
                if let pet = pet {
                    let now = Date().timeIntervalSince1970
                    if now - pet.lastMouseMoveAt > 0.12 {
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
            return
        }
        tapRef = tap
        CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0), .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
    }

    // 左手键左爪、右手键右爪、空格双爪，其他键左右交替（与 renderer.js 的 keySide 一致）
    private static let leftCodes: Set<CGKeyCode> = [12, 13, 14, 15, 17, 0, 1, 2, 3, 5, 6, 7, 8, 9, 11, 18, 19, 20, 21, 23, 48, 57]
    private static let rightCodes: Set<CGKeyCode> = [16, 32, 34, 31, 35, 4, 38, 40, 37, 41, 42, 45, 46, 43, 47, 44, 22, 26, 28, 25, 29, 36, 51, 117]
    private var typeSide = 0

    private func sideFor(keycode: CGKeyCode) -> String {
        if keycode == 49 { return "both" } // 空格双爪
        if AppDelegate.leftCodes.contains(keycode) { return "left" }
        if AppDelegate.rightCodes.contains(keycode) { return "right" }
        typeSide = 1 - typeSide
        return typeSide == 1 ? "right" : "left"
    }

    func noteActivity() {
        lastInputAt = Date().timeIntervalSince1970
        if activeSince == 0 { activeSince = lastInputAt }
    }

    private func onKey(keycode: CGKeyCode) {
        guard !settings.paused else { return }
        noteActivity()
        press(side: sideFor(keycode: keycode))
    }

    private func onClick() {
        guard !settings.paused else { return }
        noteActivity()
        press(side: "both")
    }

    private func press(side: String) {
        revertWork?.cancel()
        let prefix = "peanut-"
        let mid = prefix + side + "-mid"
        let full = prefix + side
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
            }
        }
        revertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.16, execute: work)
    }

    private func onGaze(at screenLoc: CGPoint) {
        guard !settings.paused, let win = window else { return }
        let f = win.frame
        let primaryH = NSScreen.screens.first?.frame.height ?? f.maxY
        let relX = (screenLoc.x - f.midX) / max(1, f.width / 2)
        let relY = ((primaryH - screenLoc.y) - f.midY) / max(1, f.height / 2)
        let frame: String
        if hypot(relX, relY) < 0.14 { frame = "peanut-idle.webp" }
        else if relY < -0.34 {
            if relX < -0.22 { frame = "peanut-tilt-up-left.webp" }
            else if relX > 0.22 { frame = "peanut-tilt-up-right.webp" }
            else { frame = "peanut-look-up.webp" }
        } else if relY > 0.42 {
            if relX < -0.24 { frame = "peanut-tilt-down-left.webp" }
            else if relX > 0.24 { frame = "peanut-tilt-down-right.webp" }
            else { frame = "peanut-head-down.webp" }
        } else {
            let level = max(1, min(4, Int(ceil((abs(relX) - 0.12) / 0.22))))
            frame = (relX < 0 ? "peanut-tilt-left-" : "peanut-tilt-right-") + "\(level).webp"
        }
        guard frame != lastGazeFrame, Date().timeIntervalSince1970 - lastInputAt > 0.3 else { return }
        lastGazeFrame = frame
        view.showFrame(frame)
        gazeTimer?.invalidate()
        gazeTimer = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: false) { [weak self] _ in
            guard let self = self, Date().timeIntervalSince1970 - self.lastInputAt > 2.5 else { return }
            self.view.showFrame("peanut-idle.webp")
            self.lastGazeFrame = ""
        }
    }

    // MARK: M2 — 眨眼（仅待机时，静置 CPU 趋近 0）
    private func scheduleBlink() {
        blinkTimer?.invalidate()
        blinkTimer = Timer.scheduledTimer(withTimeInterval: Double.random(in: 2.8...5.2), repeats: false) { [weak self] _ in
            guard let self = self else { return }
            if !self.settings.paused && Date().timeIntervalSince1970 - self.lastInputAt > 0.5 {
                self.view.showFrame("peanut-blink.webp")
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    if self.view.currentName == "peanut-blink.webp" { self.view.showFrame("peanut-idle.webp") }
                }
            }
            self.scheduleBlink()
        }
    }

    func showAction(_ name: String, hold: Double) {
        revertWork?.cancel()
        view.showFrame(name)
        let work = DispatchWorkItem { [weak self] in
            self?.view.showFrame(self?.settings.paused == true ? "peanut-sleepy.webp" : "peanut-idle.webp")
        }
        revertWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + hold, execute: work)
    }

    // MARK: M1/M3 — 托盘菜单
    private var pauseItem: NSMenuItem?
    private var clickThroughItem: NSMenuItem?

    private func setupStatusBar() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.title = "🐶"
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "显示 / 隐藏", action: #selector(toggleVisible), keyEquivalent: ""))
        let pItem = NSMenuItem(title: settings.paused ? "恢复同步" : "暂停同步", action: #selector(togglePause), keyEquivalent: "")
        menu.addItem(pItem)
        pauseItem = pItem
        let cItem = NSMenuItem(title: "透明点击穿透", action: #selector(toggleClickThrough), keyEquivalent: "")
        cItem.state = settings.clickThrough ? .on : .off
        menu.addItem(cItem)
        clickThroughItem = cItem
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "打开设置", action: #selector(openSettings), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "翻译设置", action: #selector(openTranslate), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "刷新 AI 额度", action: #selector(manualRefreshQuota), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "退出 PeanutPet", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        menu.items.forEach { $0.target = self }
        item.menu = menu
        statusItem = item
        AppDelegate.sharedStatusMenu = menu
    }

    @objc func togglePause() {
        settings.paused.toggle()
        view.settings.paused = settings.paused
        settings.saveBool("paused", settings.paused)
        pauseItem?.title = settings.paused ? "恢复同步" : "暂停同步"
        view.showFrame(settings.paused ? "peanut-sleepy.webp" : "peanut-idle.webp")
    }

    @objc func toggleClickThrough() {
        settings.clickThrough.toggle()
        view.settings.clickThrough = settings.clickThrough
        settings.saveBool("clickThrough", settings.clickThrough)
        clickThroughItem?.state = settings.clickThrough ? .on : .off
    }

    @objc func manualRefreshQuota() { refreshQuota() }

    @objc func toggleVisible() {
        if window.isVisible { window.orderOut(nil) } else { window.orderFrontRegardless() }
    }

    // MARK: M3 — 按需拉起 Electron 设置/翻译面板（关窗即退出释放）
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

    // MARK: M3 — 监听 settings.json 变更，实时生效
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
        guard let win = window, let screen = NSScreen.main else { return }
        let w = round(PET_BASE_W * s.size), h = round(PET_BASE_H * s.size)
        if w != win.frame.width || h != win.frame.height {
            var f = win.frame
            f.size = NSSize(width: w, height: h)
            win.setFrame(f, display: true)
            view.frame = NSRect(x: 0, y: 0, width: w, height: h)
        }
        if old.windowX != s.windowX || old.windowY != s.windowY {
            if let x = s.windowX, let y = s.windowY {
                win.setFrameOrigin(NSPoint(x: CGFloat(x), y: screen.frame.height - CGFloat(y) - h))
            }
        }
        if old.consoleStyle != s.consoleStyle { view.reloadConsoleImage() }
        pauseItem?.title = s.paused ? "恢复同步" : "暂停同步"
        clickThroughItem?.state = s.clickThrough ? .on : .off
        if s.paused && !old.paused { view.showFrame("peanut-sleepy.webp") }
        if !s.paused && old.paused { view.showFrame("peanut-idle.webp") }
        if s.showQuota { refreshQuota() }
    }

    // MARK: M4 — 走动开关（遵守 walkEnabled）
    private func startWalkTimer() {
        walkTimer?.invalidate()
        scheduleWalk()
    }
    private func scheduleWalk() {
        walkTimer = Timer.scheduledTimer(withTimeInterval: Double.random(in: 40...70), repeats: false) { [weak self] _ in
            guard let self = self else { return }
            if self.settings.walkEnabled && !self.settings.paused, let win = self.window, let vf = (win.screen ?? NSScreen.main)?.visibleFrame {
                var f = win.frame
                f.origin.x += CGFloat.random(in: -120...120)
                f.origin.y += CGFloat.random(in: -120...120)
                f.origin.x = min(max(f.origin.x, vf.minX), vf.maxX - f.width)
                f.origin.y = min(max(f.origin.y, vf.minY), vf.maxY - f.height)
                NSAnimationContext.runAnimationGroup { ctx in
                    ctx.duration = 0.8
                    win.animator().setFrameOrigin(f.origin)
                }
                let primaryH = NSScreen.screens.first?.frame.height ?? (win.screen ?? NSScreen.main)?.frame.height ?? f.maxY
                self.settings.savePosition(x: Int(round(f.origin.x)),
                                           y: Int(round(primaryH - (f.origin.y + f.height))))
            }
            self.scheduleWalk()
        }
    }

    // MARK: M4 — 休息提醒（遵守 breakReminder，连续活跃 45 分钟提醒一次）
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

    // MARK: M4 — AI 额度气泡（定时调用 ai-radar.js 轻量 JSON 输出，不常驻）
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
