// stitchoffset —— 计算两张图之间的垂直位移（滚动截图拼接用）
// 编译：swiftc -O tools/stitchoffset.swift -o bin/stitchoffset
//
// 为什么不用自己写的行指纹：把图缩到 480 宽、每行只取 40 个采样列，
// 文字类页面上下两屏的指纹差异很容易超过阈值，被判成"画面跳变"直接丢掉，
// 实际表现就是滚了半天只拼上两三帧。Vision 的平移配准是全分辨率做的，
// 精度和鲁棒性都不是一个量级。
import Foundation
import Vision
import CoreGraphics
import ImageIO

func emit(_ s: String) { print(s); fflush(stdout) }

func loadImage(_ p: String) -> CGImage? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    emit("{\"error\":\"usage: stitchoffset <prev.png> <next.png>\"}")
    exit(2)
}
guard let prev = loadImage(args[1]), let next = loadImage(args[2]) else {
    emit("{\"error\":\"image load failed\"}")
    exit(3)
}

let req = VNTranslationalImageRegistrationRequest(targetedCGImage: next, options: [:])
let handler = VNImageRequestHandler(cgImage: prev, options: [:])
do {
    try handler.perform([req])
    guard let obs = req.results?.first as? VNImageTranslationAlignmentObservation else {
        emit("{\"ok\":false,\"reason\":\"no-observation\"}")
        exit(0)
    }
    let t = obs.alignmentTransform
    // alignmentTransform 把 prev 映射到 next：next 相对 prev 往下滚了 dy 像素
    let dy = t.ty
    let conf = obs.confidence
    emit("{\"ok\":true,\"dy\":\(dy),\"dx\":\(t.tx),\"confidence\":\(conf),\"w\":\(prev.width),\"h\":\(prev.height)}")
} catch {
    emit("{\"ok\":false,\"reason\":\"\(error.localizedDescription)\"}")
    exit(4)
}
