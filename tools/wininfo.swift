// wininfo —— 列出当前屏幕上所有普通窗口的位置（供"光标下窗口截图"用）
// 编译：swiftc -O tools/wininfo.swift -o bin/wininfo
//
// 为什么需要它：Electron 的 desktopCapturer 只能拿到窗口缩略图，拿不到窗口 bounds，
// 所以没法做 通用视觉规范 那种"按住 ⌥Z 光标移到哪个窗口就高亮哪个"。
// CGWindowListCopyWindowInfo 在 macOS 15+ 仍然可用（只有 CGWindowListCreateImage 被屏蔽），
// 用它拿 id/bounds，再和 desktopCapturer 的 source.id（window:<CGWindowID>）对上。
import Foundation
import CoreGraphics

func jsonEscape(_ s: String) -> String {
    var out = ""
    for ch in s.unicodeScalars {
        switch ch {
        case "\"": out += "\\\""
        case "\\": out += "\\\\"
        case "\n": out += "\\n"
        case "\r": out += "\\r"
        case "\t": out += "\\t"
        default:
            if ch.value < 0x20 { out += String(format: "\\u%04x", ch.value) }
            else { out += String(ch) }
        }
    }
    return out
}

let opts = CGWindowListOption(arrayLiteral: .optionOnScreenOnly, .excludeDesktopElements)
guard let raw = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
    print("[]")
    exit(0)
}

// 第一个参数是调用方（Electron 主进程）的 pid，用于把自己家的遮罩窗口排除掉
let selfPid: Int = {
    if CommandLine.arguments.count > 1, let v = Int(CommandLine.arguments[1]) { return v }
    return Int(ProcessInfo.processInfo.processIdentifier)
}()
var items: [String] = []

for w in raw {
    guard let layer = w[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
    guard let num = w[kCGWindowNumber as String] as? Int else { continue }
    let pid = (w[kCGWindowOwnerPID as String] as? Int) ?? 0
    if pid == Int(selfPid) { continue }
    let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
    let name = (w[kCGWindowName as String] as? String) ?? ""
    // 菜单栏 / 悬浮小窗都跳过：宽高过小的没有截取价值
    guard let b = w[kCGWindowBounds as String] as? [String: Any] else { continue }
    let x = (b["X"] as? Double) ?? 0
    let y = (b["Y"] as? Double) ?? 0
    let wd = (b["Width"] as? Double) ?? 0
    let ht = (b["Height"] as? Double) ?? 0
    if wd < 40 || ht < 40 { continue }
    // alpha = 0 的窗口（已隐藏）不要
    let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
    if alpha <= 0.01 { continue }

    items.append("{\"id\":\(num),\"pid\":\(pid),\"x\":\(Int(x)),\"y\":\(Int(y)),\"w\":\(Int(wd)),\"h\":\(Int(ht)),\"owner\":\"\(jsonEscape(owner))\",\"name\":\"\(jsonEscape(name))\"}")
}

// 顺序就是前到后（CGWindowList 从前到后返回），调用方取第一个命中的即可
print("[" + items.joined(separator: ",") + "]")
