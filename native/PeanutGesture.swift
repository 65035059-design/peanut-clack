import Foundation
import AppKit
import CoreGraphics

final class SelectionView: NSView {
 var selectionRect: NSRect?
 override var isFlipped: Bool { true }

 private func drawPaw(in ctx: CGContext, at origin: CGPoint, size: CGFloat) {
  let s = size / 20.0
  ctx.saveGState()
  ctx.translateBy(x: origin.x, y: origin.y)
  ctx.scaleBy(x: s, y: s)
  ctx.setFillColor(NSColor(red: 183.0 / 255.0, green: 115.0 / 255.0, blue: 63.0 / 255.0, alpha: 0.96).cgColor)

  // Main pad
  ctx.fillEllipse(in: CGRect(x: 10.0 - 4.2, y: 13.2 - 3.4, width: 8.4, height: 6.8))
  // Middle two toes
  ctx.fillEllipse(in: CGRect(x: 8.0 - 1.9, y: 5.7 - 2.5, width: 3.8, height: 5.0))
  ctx.fillEllipse(in: CGRect(x: 12.0 - 1.9, y: 5.7 - 2.5, width: 3.8, height: 5.0))
  // Left outer toe (-28 deg)
  ctx.saveGState()
  ctx.translateBy(x: 4.5, y: 8.3)
  ctx.rotate(by: -28.0 * .pi / 180.0)
  ctx.fillEllipse(in: CGRect(x: -1.9, y: -2.5, width: 3.8, height: 5.0))
  ctx.restoreGState()
  // Right outer toe (+28 deg)
  ctx.saveGState()
  ctx.translateBy(x: 15.5, y: 8.3)
  ctx.rotate(by: 28.0 * .pi / 180.0)
  ctx.fillEllipse(in: CGRect(x: -1.9, y: -2.5, width: 3.8, height: 5.0))
  ctx.restoreGState()

  ctx.restoreGState()
 }

 override func draw(_ dirtyRect: NSRect) {
  guard let rect = selectionRect, rect.width >= 2, rect.height >= 2,
        let ctx = NSGraphicsContext.current?.cgContext else { return }

  // 1. Full-screen subtle dim mask with a crystal-clear cutout for the selected region (Youdao style)
  let maskPath = CGMutablePath()
  maskPath.addRect(bounds)
  maskPath.addRoundedRect(in: rect, cornerWidth: 4, cornerHeight: 4)
  ctx.saveGState()
  ctx.addPath(maskPath)
  ctx.setFillColor(NSColor(red: 0, green: 0, blue: 0, alpha: 0.28).cgColor)
  ctx.fillPath(using: .evenOdd)
  ctx.restoreGState()

  // 2. Crisp double-contrast border line (outer warm line + subtle light halo) so exact boundary is sharp on light & dark screens
  let borderPath = CGPath(roundedRect: rect, cornerWidth: 4, cornerHeight: 4, transform: nil)
  ctx.saveGState()
  ctx.addPath(borderPath)
  ctx.setStrokeColor(NSColor(white: 1.0, alpha: 0.72).cgColor)
  ctx.setLineWidth(3.5)
  ctx.strokePath()

  ctx.addPath(borderPath)
  ctx.setStrokeColor(NSColor(red: 196.0 / 255.0, green: 120.0 / 255.0, blue: 56.0 / 255.0, alpha: 0.98).cgColor)
  ctx.setLineWidth(2.0)
  ctx.strokePath()
  ctx.restoreGState()

  // 3. Cute paw prints riding neatly centered along the border line
  let pawSize: CGFloat = 12.0
  let pawGap: CGFloat = 24.0
  let half = pawSize / 2.0
  if rect.width >= 32 {
   var x = rect.minX + 16.0
   while x <= rect.maxX - 16.0 {
    drawPaw(in: ctx, at: CGPoint(x: x - half, y: rect.minY - half), size: pawSize)
    if rect.height >= 28 {
     drawPaw(in: ctx, at: CGPoint(x: x - half, y: rect.maxY - half), size: pawSize)
    }
    x += pawGap
   }
  }
  if rect.height >= 32 {
   var y = rect.minY + 16.0
   while y <= rect.maxY - 16.0 {
    drawPaw(in: ctx, at: CGPoint(x: rect.minX - half, y: y - half), size: pawSize)
    if rect.width >= 28 {
     drawPaw(in: ctx, at: CGPoint(x: rect.maxX - half, y: y - half), size: pawSize)
    }
    y += pawGap
   }
  }

  // 4. Four crisp corner handles (Youdao / macOS style)
  let handleSize: CGFloat = 7.0
  let corners = [
   CGPoint(x: rect.minX, y: rect.minY),
   CGPoint(x: rect.maxX, y: rect.minY),
   CGPoint(x: rect.minX, y: rect.maxY),
   CGPoint(x: rect.maxX, y: rect.maxY)
  ]
  for c in corners {
   let hRect = CGRect(x: c.x - handleSize / 2, y: c.y - handleSize / 2, width: handleSize, height: handleSize)
   ctx.setFillColor(NSColor.white.cgColor)
   ctx.fillEllipse(in: hRect)
   ctx.setStrokeColor(NSColor(red: 196.0 / 255.0, green: 120.0 / 255.0, blue: 56.0 / 255.0, alpha: 1.0).cgColor)
   ctx.setLineWidth(1.5)
   ctx.strokeEllipse(in: hRect)
  }

  // 5. Compact size badge above top-left corner (e.g. "320 × 180")
  let label = "\(Int(rect.width.rounded())) × \(Int(rect.height.rounded()))" as NSString
  let attrs: [NSAttributedString.Key: Any] = [
   .font: NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .medium),
   .foregroundColor: NSColor.white
  ]
  let textSize = label.size(withAttributes: attrs)
  let pillW = textSize.width + 14
  let pillH = textSize.height + 6
  let pillY = rect.minY >= pillH + 10 ? rect.minY - pillH - 8 : rect.minY + 8
  let pillX = min(max(8, rect.minX), bounds.maxX - pillW - 8)
  let pillRect = CGRect(x: pillX, y: pillY, width: pillW, height: pillH)
  let pillPath = CGPath(roundedRect: pillRect, cornerWidth: 5, cornerHeight: 5, transform: nil)
  ctx.saveGState()
  ctx.addPath(pillPath)
  ctx.setFillColor(NSColor(red: 0.14, green: 0.12, blue: 0.10, alpha: 0.84).cgColor)
  ctx.fillPath()
  ctx.restoreGState()
  label.draw(at: NSPoint(x: pillX + 7, y: pillY + 3), withAttributes: attrs)
 }
}

final class NativeSelectionOverlay {
 private let panel: NSPanel
 private let view: SelectionView
 private var currentScreenFrame: NSRect = .zero
 private var lastDrawnRect: NSRect?
 private var pendingRect: NSRect?
 private var updateScheduled = false

 init() {
  let frame = NSScreen.main?.frame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
  currentScreenFrame = frame
  panel = NSPanel(
   contentRect: frame,
   styleMask: [.borderless, .nonactivatingPanel],
   backing: .buffered,
   defer: false
  )
  panel.isOpaque = false
  panel.backgroundColor = .clear
  panel.hasShadow = false
  panel.ignoresMouseEvents = true
  panel.hidesOnDeactivate = false
  panel.level = .screenSaver
  panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
  view = SelectionView(frame: NSRect(origin: .zero, size: frame.size))
  view.autoresizingMask = [.width, .height]
  panel.contentView = view
 }

 private func primaryScreenHeight() -> CGFloat {
  return NSScreen.screens.first?.frame.height ?? currentScreenFrame.height
 }

 private func screenForQuartzPoint(_ p: CGPoint) -> NSScreen? {
  let cocoaPoint = NSPoint(x: p.x, y: primaryScreenHeight() - p.y)
  return NSScreen.screens.first(where: { $0.frame.contains(cocoaPoint) }) ?? NSScreen.main ?? NSScreen.screens.first
 }

 private func flushDraw() {
  updateScheduled = false
  guard let localRect = pendingRect else { return }
  let wasVisible = panel.isVisible
  let prev = lastDrawnRect
  view.selectionRect = localRect
  lastDrawnRect = localRect
  if !wasVisible {
   panel.orderFrontRegardless()
   view.setNeedsDisplay(view.bounds)
  } else if let prev = prev {
   let dirty = prev.union(localRect).insetBy(dx: -120, dy: -48)
   view.setNeedsDisplay(dirty.intersection(view.bounds))
  } else {
   view.setNeedsDisplay(view.bounds)
  }
 }

 func show(from a: CGPoint, to b: CGPoint) {
  let screen = screenForQuartzPoint(a)
  if let frame = screen?.frame, frame != currentScreenFrame {
   currentScreenFrame = frame
   lastDrawnRect = nil
   panel.setFrame(frame, display: false)
   view.frame = NSRect(origin: .zero, size: frame.size)
  }
  let qx = min(a.x, b.x)
  let qy = min(a.y, b.y)
  let qw = max(16.0, abs(a.x - b.x))
  let qh = max(16.0, abs(a.y - b.y))
  let primaryH = primaryScreenHeight()
  let screenTopQuartz = primaryH - currentScreenFrame.maxY
  pendingRect = NSRect(
   x: qx - currentScreenFrame.minX,
   y: qy - screenTopQuartz,
   width: qw,
   height: qh
  )
  if !updateScheduled {
   updateScheduled = true
   DispatchQueue.main.async { [weak self] in self?.flushDraw() }
  }
 }

 func hide() {
  pendingRect = nil
  lastDrawnRect = nil
  updateScheduled = false
  view.selectionRect = nil
  panel.orderOut(nil)
 }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.finishLaunching()

let args = Array(CommandLine.arguments.dropFirst())
if args.count == 6 && args[0] == "--demo-box",
   let x = Double(args[1]), let y = Double(args[2]),
   let w = Double(args[3]), let h = Double(args[4]),
   let ms = Double(args[5]) {
 let overlay = NativeSelectionOverlay()
 overlay.show(from: CGPoint(x: x, y: y), to: CGPoint(x: x + w, y: y + h))
 DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000.0) {
  overlay.hide()
  NSApp.terminate(nil)
 }
 app.run()
 exit(0)
}

let modifierNames: Set<String> = ["Command", "Shift", "Option", "Control"]
let wantedModifiers = Set(args.filter { modifierNames.contains($0) })
let wantedKeys: [CGKeyCode] = args.compactMap { name in
 guard name.hasPrefix("Key:"), let code = Int(name.dropFirst(4)), (0...127).contains(code) else { return nil }
 return CGKeyCode(code)
}
let wantedKeySet = Set(wantedKeys)
let hasTarget = !wantedModifiers.isEmpty || !wantedKeys.isEmpty
let overlay = NativeSelectionOverlay()
var tapRef: CFMachPort?
var dragging = false
var start = CGPoint.zero
var heldWantedKeys = Set<CGKeyCode>()

func emit(_ kind: String, _ p: CGPoint) {
 let event: [String: Any] = ["type": kind, "x": Int(p.x.rounded()), "y": Int(p.y.rounded())]
 if let d = try? JSONSerialization.data(withJSONObject: event), let s = String(data: d, encoding: .utf8) {
  print(s); fflush(stdout)
 }
}

func modifiers(_ flags: CGEventFlags) -> Set<String> {
 var result = Set<String>()
 if flags.contains(.maskCommand) { result.insert("Command") }
 if flags.contains(.maskShift) { result.insert("Shift") }
 if flags.contains(.maskAlternate) { result.insert("Option") }
 if flags.contains(.maskControl) { result.insert("Control") }
 return result
}

func targetKeysPressed(_ flags: CGEventFlags) -> Bool {
 guard hasTarget, modifiers(flags) == wantedModifiers else { return false }
 return wantedKeys.allSatisfy { heldWantedKeys.contains($0) || CGEventSource.keyState(.combinedSessionState, key: $0) }
}

let callback: CGEventTapCallBack = { _, type, event, _ in
 if type == .tapDisabledByTimeout {
  if let tap = tapRef { CGEvent.tapEnable(tap: tap, enable: true) }
  return Unmanaged.passUnretained(event)
 }
 if type == .tapDisabledByUserInput {
  if let tap = tapRef { CGEvent.tapEnable(tap: tap, enable: true) }
  if dragging {
   overlay.hide()
   emit("cancel", event.location)
  }
  dragging = false
  heldWantedKeys.removeAll()
  return Unmanaged.passUnretained(event)
 }
 if type == .keyDown {
  let code = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
  if wantedKeySet.contains(code) { heldWantedKeys.insert(code) }
  return Unmanaged.passUnretained(event)
 }
 if type == .keyUp {
  let code = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
  heldWantedKeys.remove(code)
  return Unmanaged.passUnretained(event)
 }
 if type == .leftMouseDown && targetKeysPressed(event.flags) {
  dragging = true
  start = event.location
  overlay.show(from: start, to: start)
  emit("down", start)
  return nil
 }
 if type == .leftMouseDown {
  emit("pointerdown", event.location)
 }
 if dragging && (type == .leftMouseDragged || type == .mouseMoved) {
  overlay.show(from: start, to: event.location)
  return type == .leftMouseDragged ? nil : Unmanaged.passUnretained(event)
 }
 if dragging && type == .leftMouseUp {
  dragging = false
  overlay.hide()
  emit("up", event.location)
  return nil
 }
 return Unmanaged.passUnretained(event)
}

var mask = (1 << CGEventType.leftMouseDown.rawValue) | (1 << CGEventType.leftMouseDragged.rawValue) | (1 << CGEventType.leftMouseUp.rawValue) | (1 << CGEventType.mouseMoved.rawValue)
if !wantedKeys.isEmpty {
 mask |= (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue)
}
guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: CGEventMask(mask), callback: callback, userInfo: nil) else {
 print("{\"type\":\"permission\"}"); fflush(stdout); exit(2)
}
tapRef = tap
let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)
print("{\"type\":\"ready\"}"); fflush(stdout)
app.run()
