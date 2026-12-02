// OCR approach adapted from TextFlow (MIT); see THIRD_PARTY_TRANSLATION.md.
import Foundation
import Vision
import NaturalLanguage
import Translation
import CoreImage
import ImageIO

struct Request: Decodable { let action: String; let image: String?; let text: String? }
struct TextBlock: Encodable { let text: String; let x: Double; let y: Double; let w: Double; let h: Double }
struct Reply: Encodable { let text: String?; let blocks: [TextBlock]?; let direction: String?; let error: String? }

func prepareOCRImage(imagePath: String) -> (image: CGImage, large: Bool)? {
 guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: imagePath) as CFURL, nil),
       let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
 // Upscale small/low-res crops 2x with Lanczos so small UI fonts read much more accurately in Vision
 let large = cg.width * cg.height > 1_500_000
 if cg.width < 1200 && cg.height < 600 {
  let ci = CIImage(cgImage: cg)
  let desiredScale: Double = (cg.width < 600 || cg.height < 300) ? 2.5 : 2.0
  let scale = min(desiredScale, 2400.0 / Double(max(cg.width, cg.height)))
  let scaled = ci.applyingFilter("CILanczosScaleTransform", parameters: [
   kCIInputScaleKey: scale,
   kCIInputAspectRatioKey: 1.0
  ])
  let ctx = CIContext(options: [.useSoftwareRenderer: false])
  if let out = ctx.createCGImage(scaled, from: scaled.extent) { return (out, large) }
 }
 return (cg, large)
}

func recognizeLines(imagePath: String) throws -> [TextBlock] {
 let handler: VNImageRequestHandler
 var largeImage = false
 if let prepared = prepareOCRImage(imagePath: imagePath) {
  largeImage = prepared.large
  handler = VNImageRequestHandler(cgImage: prepared.image, options: [:])
 } else {
  handler = VNImageRequestHandler(url: URL(fileURLWithPath: imagePath))
 }
 let vision = VNRecognizeTextRequest()
 vision.recognitionLevel = .accurate
 vision.usesLanguageCorrection = !largeImage
 vision.minimumTextHeight = 0.0
 if #available(macOS 13.0, *) {
  vision.automaticallyDetectsLanguage = true
 }
 let preferred = ["en-US", "zh-Hans", "zh-Hant"]
 let supported = try vision.supportedRecognitionLanguages()
 vision.recognitionLanguages = preferred.filter { supported.contains($0) }
 try handler.perform([vision])
 var raw: [TextBlock] = []
 for obs in (vision.results ?? []) {
  guard let str = obs.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines), !str.isEmpty else { continue }
  let box = obs.boundingBox
  raw.append(TextBlock(text: str, x: Double(box.minX), y: Double(1.0 - box.maxY), w: Double(box.width), h: Double(box.height)))
 }
 return raw.sorted { a, b in
  if abs(a.y - b.y) > min(a.h, b.h) * 0.5 { return a.y < b.y }
  return a.x < b.x
 }
}

func groupParagraphs(_ lines: [TextBlock]) -> [TextBlock] {
 struct Group {
  var text: String
  var x: Double
  var y: Double
  var w: Double
  var h: Double
  var lastLineH: Double
 }
 var groups: [Group] = []
 for line in lines {
  var mergedIndex: Int? = nil
  var bestGap = Double.infinity
  for i in groups.indices {
   let g = groups[i]
   let gBottom = g.y + g.h
   let gap = line.y - gBottom
   let refH = max(g.lastLineH, line.h, 0.015)
   let heightRatio = max(g.lastLineH, line.h) / max(0.001, min(g.lastLineH, line.h))
   let sameColLeft = abs(g.x - line.x) <= 0.06
   let overlapW = min(g.x + g.w, line.x + line.w) - max(g.x, line.x)
   let minW = max(0.001, min(g.w, line.w))
   let strongOverlap = overlapW / minW >= 0.45
   if gap >= -refH * 0.2 && gap <= refH * 0.65 && heightRatio <= 1.45 && (sameColLeft || strongOverlap) {
    if gap < bestGap {
     bestGap = gap
     mergedIndex = i
    }
   }
  }
  if let idx = mergedIndex {
   let g = groups[idx]
   let lastHasCJK = g.text.unicodeScalars.last.map { (0x4E00...0x9FFF).contains($0.value) } ?? false
   let sep = lastHasCJK ? "" : " "
   let minX = min(g.x, line.x)
   let minY = min(g.y, line.y)
   let maxX = max(g.x + g.w, line.x + line.w)
   let maxY = max(g.y + g.h, line.y + line.h)
   groups[idx] = Group(text: g.text + sep + line.text, x: minX, y: minY, w: maxX - minX, h: maxY - minY, lastLineH: line.h)
  } else {
   groups.append(Group(text: line.text, x: line.x, y: line.y, w: line.w, h: line.h, lastLineH: line.h))
  }
 }
 return groups.map { TextBlock(text: $0.text, x: $0.x, y: $0.y, w: $0.w, h: $0.h) }
}

@main struct PeanutTranslate {
 static func main() async {
  do {
   let request = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
   var result: String? = nil
   var outBlocks: [TextBlock]? = nil
   var direction: String? = nil
   if request.action == "ocr", let image = request.image {
    let lines = try recognizeLines(imagePath: image)
    let joined = lines.map { $0.text }.joined(separator: "\n")
    if joined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { throw NSError(domain: "未识别到文字，请重新框选。", code: 1) }
    result = joined
   } else if request.action == "ocr_blocks", let image = request.image {
    let lines = try recognizeLines(imagePath: image)
    let blocks = groupParagraphs(lines)
    let joined = blocks.map { $0.text }.joined(separator: "\n\n")
    if joined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { throw NSError(domain: "未识别到文字，请重新框选。", code: 1) }
    result = joined
    outBlocks = lines
   } else if request.action == "translate", let text = request.text, !text.isEmpty {
    guard #available(macOS 26.0, *) else { throw NSError(domain: "本机翻译需要 macOS 26 或更新版本。", code: 2) }
    let recognizer = NLLanguageRecognizer()
    recognizer.processString(text)
    let hypotheses = recognizer.languageHypotheses(withMaximum: 5)
    let detectedLang = recognizer.dominantLanguage
    let detected = detectedLang?.rawValue ?? "en"
    let topConfidence = detectedLang.flatMap { hypotheses[$0] } ?? 0
    let hasHan = text.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) || (0x3400...0x4DBF).contains($0.value) }
    let hasKana = text.unicodeScalars.contains { (0x3040...0x30FF).contains($0.value) }
    let hasHangul = text.unicodeScalars.contains { (0xAC00...0xD7AF).contains($0.value) }
    let hasLatin = text.unicodeScalars.contains { ($0.value >= 0x41 && $0.value <= 0x5A) || ($0.value >= 0x61 && $0.value <= 0x7A) }

    var sourceID = detected.hasPrefix("zh") ? "zh-Hans" : detected
    var targetID = detected.hasPrefix("zh") ? "en" : "zh-Hans"
    let availability = LanguageAvailability()
    var status = await availability.status(from: Locale.Language(identifier: sourceID), to: Locale.Language(identifier: targetID))

    if status != .installed {
     if hasHan && !hasKana && !hasHangul && (sourceID == "ja" || topConfidence < 0.85) {
      let zhStatus = await availability.status(from: Locale.Language(identifier: "zh-Hans"), to: Locale.Language(identifier: "en"))
      if zhStatus == .installed { sourceID = "zh-Hans"; targetID = "en"; status = zhStatus }
     } else if hasLatin && !hasKana && !hasHangul && topConfidence < 0.85 {
      let enStatus = await availability.status(from: Locale.Language(identifier: "en"), to: Locale.Language(identifier: "zh-Hans"))
      if enStatus == .installed { sourceID = "en"; targetID = "zh-Hans"; status = enStatus }
     }
    }

    let source = Locale.Language(identifier: sourceID)
    let target = Locale.Language(identifier: targetID)
    guard status == .installed else {
     let langName = Locale(identifier: "zh-Hans").localizedString(forLanguageCode: sourceID) ?? sourceID
     throw NSError(domain: "识别为「\(langName)」，本机尚未安装该语言包，请在系统设置的通用 → 语言与地区 → 翻译语言中下载。", code: 3)
    }
    let session = TranslationSession(installedSource: source, target: target)
    result = try await session.translate(text).targetText
    direction = sourceID.hasPrefix("zh") ? "中文(简) ⇄ 英语" : "英语 ⇄ 中文(简)"
   } else { throw NSError(domain: "无法处理翻译请求。", code: 4) }
   let data = try JSONEncoder().encode(Reply(text: result, blocks: outBlocks, direction: direction, error: nil))
   FileHandle.standardOutput.write(data)
  } catch {
   let nsError = error as NSError
   let message = nsError.domain.hasPrefix("本机") || nsError.domain.hasPrefix("未识别") || nsError.domain.hasPrefix("识别为") ? nsError.domain : error.localizedDescription
   let data = try! JSONEncoder().encode(Reply(text: nil, blocks: nil, direction: nil, error: message))
   FileHandle.standardOutput.write(data)
  }
 }
}
