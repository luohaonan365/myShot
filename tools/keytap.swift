// keytap — 输入监控 TCC spike（listen-only，不拦截事件）
// 用法:
//   keytap --preflight [--out <path>]
//   keytap --request [--out <path>]
//   keytap --listen [--duration <秒>] [--out <path>]
// 说明: 只监听，不修改事件；不写 TCC 数据库；退出即移除 tap。
//       不给 --duration 时一直监听，直到进程被 kill（录制期间用）。
import Cocoa
import CoreGraphics

var logHandle: FileHandle?
var tapCount = 0
func emit(_ s: String) {
    print(s)
    if let h = logHandle {
        h.write((s + "\n").data(using: .utf8)!)
    }
    fflush(stdout)
}

func hasAccess() -> Bool {
    return CGPreflightListenEventAccess()
}

func requestAccess() -> Bool {
    if hasAccess() { return true }
    return CGRequestListenEventAccess()
}

func runListen(duration: Double?) -> Int32 {
    guard hasAccess() else {
        emit("listen: preflight=0 (no ListenEvent permission)")
        return 3
    }
    let mask: CGEventMask =
        (1 << CGEventType.keyDown.rawValue) |
        (1 << CGEventType.keyUp.rawValue) |
        (1 << CGEventType.flagsChanged.rawValue)
    guard let tap = CGEvent.tapCreate(
        tap: .cgSessionEventTap,
        place: .headInsertEventTap,
        options: .listenOnly,
        eventsOfInterest: mask,
        callback: { _, type, event, _ in
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                emit("listen: tap disabled type=\(type.rawValue)")
                return Unmanaged.passUnretained(event)
            }
            tapCount += 1
            let keycode = event.getIntegerValueField(.keyboardEventKeycode)
            let flags = event.flags.rawValue
            let repeatFlag = event.getIntegerValueField(.keyboardEventAutorepeat)
            let kind = type == .keyDown ? "D" : (type == .keyUp ? "U" : "F")
            emit("\(kind) \(keycode) \(flags) repeat=\(repeatFlag)")
            return Unmanaged.passUnretained(event)
        },
        userInfo: nil
    ) else {
        emit("listen: tapCreate failed preflight=\(hasAccess() ? 1 : 0)")
        return 2
    }
    guard let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0) else {
        emit("listen: CFMachPortCreateRunLoopSource failed")
        return 2
    }
    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
    CGEvent.tapEnable(tap: tap, enable: true)
    emit("listen: ready preflight=\(hasAccess() ? 1 : 0)")
    if let d = duration {
        RunLoop.current.run(until: Date().addingTimeInterval(d))
    } else {
        RunLoop.current.run()
    }
    CGEvent.tapEnable(tap: tap, enable: false)
    emit("listen: done count=\(tapCount)")
    return 0
}

let args = CommandLine.arguments
if let i = args.firstIndex(of: "--out"), i + 1 < args.count {
    let path = args[i + 1]
    FileManager.default.createFile(atPath: path, contents: nil)
    logHandle = FileHandle(forWritingAtPath: path)
}
let hasPreflight = args.contains("--preflight")
let hasRequest = args.contains("--request")
let hasListen = args.contains("--listen")

if hasPreflight && !hasRequest && !hasListen {
    emit("preflight=\(hasAccess() ? 1 : 0)")
    exit(0)
}
if hasRequest {
    let before = hasAccess()
    emit("request: before=\(before ? 1 : 0)")
    let after = requestAccess()
    emit("request: after=\(after ? 1 : 0)")
    if args.contains("--wait") {
        let deadline = Date().addingTimeInterval(60)
        while Date() < deadline {
            if hasAccess() {
                emit("request: granted")
                exit(0)
            }
            RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        }
        emit("request: timeout")
        exit(5)
    }
    exit(after ? 0 : 4)
}
if hasListen {
    // 录制期间不给 --duration：一直监听，主进程停止录制时 kill 本进程
    if let i = args.firstIndex(of: "--duration"), i + 1 < args.count, let d = Double(args[i + 1]) {
        exit(runListen(duration: max(0.5, d)))
    }
    exit(runListen(duration: nil))
}
emit("usage: keytap --preflight | --request | --listen [--duration <秒>]")
exit(2)
