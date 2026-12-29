// grab — 快速抓取整块显示器画面，输出原始 RGBA（top-down）。
// 用法:
//   grab <displayID> [out.raw|-]   一次性抓屏（"-" 省略时写 stdout，元信息 JSON 写 stderr）
//   grab --server                  常驻模式：从 stdin 逐行读 displayID，逐帧写
//                                  "GHS1 <w> <h> <bytes>\n" + 原始像素 到 stdout
//   grab --mouse-stream            鼠标按键流：每 10ms 轮询左右键，只在变化时写
//                                  "L1/L0/R1/R0\n" 到 stdout（供录制器画点击涟漪）
// 说明: CGDisplayCreateImage 冷启动约 140ms，之后 20–25ms（实测 macOS 27 / 3360×2100）。
//       常驻模式省掉每次 ~90ms 的进程启动，是触发延迟的关键优化。
import Cocoa
import CoreGraphics
import Accelerate

/// 抓一块屏。返回原始指针而不是 Data —— Data(bytes:count:) 会再拷一份 28MB（实测 ~30ms），
/// 常驻模式每帧都拷一次很浪费，所以直接拿 CGContext 的缓冲区写出去。
var ctxHolders: [CGContext] = []

func captureRaw(_ did: UInt32) -> (w: Int, h: Int, bytes: Int, ptr: UnsafeMutableRawPointer)? {
    guard let img = CGDisplayCreateImage(CGDirectDisplayID(did)) else { return nil }
    let w = img.width, h = img.height
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                              space: cs,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue),
          let data = ctx.data else {
        return nil
    }
    // 位图上下文的第一行就是图像顶部（实测：加翻转会得到上下颠倒的图）
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: CGFloat(w), height: CGFloat(h)))
    ctxHolders = [ctx]                 // 持有 context，保证缓冲区在写出前不被释放
    return (w, h, w * h * 4, data)
}


/// 直接拿 CGImage 的原始像素（display 色域，内存里是 BGRA），只做一次通道重排就写出去。
/// 省掉 CGContext.draw 的那次颜色转换（DeviceRGB 实测 65–85ms）。像素值本身是 P3 空间的，
/// 所以渲染侧必须按 display-p3 解释（见 overlay.js 的 fileBitmapToCanvas）。
var outBuf: UnsafeMutableRawPointer?
var outLen = 0

func captureRawP3(_ did: UInt32) -> (w: Int, h: Int, bytes: Int, ptr: UnsafeMutableRawPointer)? {
    guard let img = CGDisplayCreateImage(CGDirectDisplayID(did)) else { return nil }
    let w = img.width, h = img.height
    let bytes = w * h * 4
    guard let provider = img.dataProvider, let cf = provider.data else { return nil }
    guard let src = CFDataGetBytePtr(cf) else { return nil }
    if outBuf == nil || outLen != bytes {
        outBuf = malloc(bytes)
        outLen = bytes
    }
    guard let dst = outBuf else { return nil }
    var sb = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: src),
                           height: vImagePixelCount(h), width: vImagePixelCount(w),
                           rowBytes: img.bytesPerRow)
    var db = vImage_Buffer(data: dst, height: vImagePixelCount(h), width: vImagePixelCount(w),
                           rowBytes: w * 4)
    // BGRA -> RGBA
    vImagePermuteChannels_ARGB8888(&sb, &db, [2, 1, 0, 3], 0)
    return (w, h, bytes, dst)
}

/// 直接写 fd，绕开 FileHandle/Data 的一次拷贝
func writeAll(_ fd: Int32, _ ptr: UnsafeRawPointer, _ n: Int) {
    var off = 0
    while off < n {
        let k = write(fd, ptr + off, n - off)
        if k <= 0 { return }
        off += k
    }
}

let args = CommandLine.arguments
let debugTiming = ProcessInfo.processInfo.environment["GRAB_DEBUG"] != nil

// ---------- 鼠标按键流 ----------
// 不抓屏、不申请任何新权限；录制器只拿它做「按下/松开」边沿。
// 10ms 轮询足以覆盖 <40ms 的快速单击，又不会让常驻 CPU 明显上升。
if args.count >= 2 && args[1] == "--mouse-stream" {
    setvbuf(stdout, nil, _IONBF, 0)
    let out = FileHandle.standardOutput
    var left = false
    var right = false
    func emit(_ s: String) {
        out.write((s + "\n").data(using: .utf8)!)
    }
    while true {
        let l = CGEventSource.buttonState(.combinedSessionState, button: .left)
        let r = CGEventSource.buttonState(.combinedSessionState, button: .right)
        if l != left { left = l; emit(l ? "L1" : "L0") }
        if r != right { right = r; emit(r ? "R1" : "R0") }
        Thread.sleep(forTimeInterval: 0.01)
    }
}

// ---------- 常驻模式 ----------
if args.count >= 2 && args[1] == "--server" {
    // 关掉 stdout 缓冲，避免 28MB 数据被吞在缓冲区里等下一次 flush
    setvbuf(stdout, nil, _IONBF, 0)
    let out = FileHandle.standardOutput
    let framePath = (ProcessInfo.processInfo.environment["GRAB_FRAME"] ?? (NSTemporaryDirectory() + "myshot_frame_\(getpid()).raw"))
    while let line = readLine() {
        let ts = Date()
        let t = line.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { continue }
        guard let did = UInt32(t), let c = captureRawP3(did) else {
            out.write("ERR\n".data(using: .utf8)!)
            continue
        }
        let tCap = Int(Date().timeIntervalSince(ts) * 1000)
        // 写文件而不是走管道：Electron 主进程读 28MB 管道实测要 ~105ms（普通 node 只要 13ms），
        // 而写文件 ~20ms + 渲染进程直接读文件，快一倍多
        let path = framePath
        let fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
        if fd >= 0 { writeAll(fd, c.ptr, c.bytes); close(fd) }
        let header = "GHS1 \(c.w) \(c.h) \(c.bytes) \(path) p3\n".data(using: .utf8)!
        out.write(header)
        if debugTiming {
            FileHandle.standardError.write("{\"capture\":\(tCap),\"write\":\(Int(Date().timeIntervalSince(ts) * 1000))}\n".data(using: .utf8)!)
        }
    }
    exit(0)
}

// ---------- 一次性模式 ----------
guard args.count >= 2, let did = UInt32(args[1]) else {
    FileHandle.standardError.write("usage: grab <displayID> [out.raw|-] | grab --server\n".data(using: .utf8)!)
    exit(2)
}
let outPath = args.count >= 3 ? args[2] : "-"
let toStdout = (outPath == "-")
let t0 = Date()
guard let c = captureRaw(did) else {
    print("{\"error\":\"CGDisplayCreateImage returned nil (权限不足?)\"}")
    exit(1)
}
let bytes = c.bytes
if toStdout {
    writeAll(1, c.ptr, c.bytes)
    let ms = Int(Date().timeIntervalSince(t0) * 1000)
    FileHandle.standardError.write("{\"w\":\(c.w),\"h\":\(c.h),\"bytes\":\(bytes),\"ms\":\(ms),\"rgba\":1}\n".data(using: .utf8)!)
} else {
    let fd = open(outPath, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
    if fd >= 0 { writeAll(fd, c.ptr, c.bytes); close(fd) }
    let ms = Int(Date().timeIntervalSince(t0) * 1000)
    print("{\"w\":\(c.w),\"h\":\(c.h),\"bytes\":\(bytes),\"ms\":\(ms),\"rgba\":1,\"file\":\"\(outPath)\"}")
}
