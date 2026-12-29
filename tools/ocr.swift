// macOS Vision OCR / 二维码识别命令行
// 用法：ocr <图片路径> [--qr]
//   默认输出按行拼接的识别文本；
//   带 --qr 时先尝试识别二维码，命中则输出 "QR:<内容>" 并退出。
// 编译：swiftc -O tools/ocr.swift -o bin/ocr
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
let wantQR = args.contains("--qr")
let path = args.dropFirst().first { !$0.hasPrefix("--") } ?? ""

guard !path.isEmpty,
      let img = NSImage(contentsOfFile: path),
      let tiff = img.tiffRepresentation,
      let bmp = NSBitmapImageRep(data: tiff),
      let cg = bmp.cgImage else {
    FileHandle.standardError.write(Data("cannot read image\n".utf8))
    exit(2)
}

let handler = VNImageRequestHandler(cgImage: cg, options: [:])

// 二维码优先：对应 通用视觉规范 的「优先识别二维码」
if wantQR {
    let qrReq = VNDetectBarcodesRequest()
    // 使用系统默认支持的条码类型集合（QR / Aztec / PDF417 / EAN / Code128 等）
    do {
        try handler.perform([qrReq])
        let codes = (qrReq.results ?? []) as? [VNBarcodeObservation] ?? []
        let found: [String] = codes.compactMap { $0.payloadStringValue }
        if let first = found.first {
            print("QR:\(first)")
            exit(0)
        }
    } catch {
        // 识别失败不影响后续文本识别
    }
}

let textReq = VNRecognizeTextRequest()
textReq.recognitionLevel = .accurate
textReq.recognitionLanguages = ["zh-Hans", "en-US"]
textReq.usesLanguageCorrection = true

do {
    try handler.perform([textReq])
} catch {
    FileHandle.standardError.write(Data("ocr failed: \(error)\n".utf8))
    exit(3)
}

let results = (textReq.results ?? []) as? [VNRecognizedTextObservation] ?? []
var lines: [String] = []
for obs in results {
    let cands: [VNRecognizedText] = obs.topCandidates(1)
    if cands.count > 0 { lines.append(cands[0].string) }
}
print(lines.joined(separator: "\n"))
