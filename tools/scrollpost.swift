// scrollpost —— 向指定坐标投递滚轮事件（对应 通用视觉规范 的「自动滚轮」）
// 编译：swiftc -O tools/scrollpost.swift -o bin/scrollpost
//
// 为什么要自己发事件：长截图靠"滚动一屏 → 抓一帧 → 拼接"，
// 手动滚动完全依赖用户节奏，容易滚过头或滚太少；由程序按固定步长发事件，
// 每次都能在画面静止后抓帧，拼接成功率最高。通用视觉规范 的自动滚轮就是这个原理。
//
// 注意：投递 CGEvent 需要「辅助功能」授权，没授权系统会静默丢弃事件。
import Foundation
import CoreGraphics
import ApplicationServices

func emit(_ s: String) { print(s); fflush(stdout) }

let args = CommandLine.arguments
guard args.count >= 6 else {
    emit("{\"error\":\"usage: scrollpost <x> <y> <deltaLines> <count> <intervalMs>\"}")
    exit(2)
}
let x = Double(args[1]) ?? 0
let y = Double(args[2]) ?? 0
let delta = Int32(args[3]) ?? -3
let count = max(1, Int(args[4]) ?? 1)
let intervalMs = max(80, Int(args[5]) ?? 600)

// 没授权就直接告诉调用方，别让用户以为"点了没反应"
let trusted = AXIsProcessTrusted()
emit("{\"trusted\":\(trusted)}")
if !trusted { exit(3) }

let pt = CGPoint(x: x, y: y)
// 先把光标移到目标点，保证滚轮事件落在要截的窗口上
if let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: pt, mouseButton: .left) {
    move.post(tap: .cghidEventTap)
}
usleep(60_000)

for i in 0..<count {
    if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: delta, wheel2: 0, wheel3: 0) {
        ev.location = pt
        ev.post(tap: .cghidEventTap)
    }
    emit("{\"step\":\(i + 1)}")
    if i < count - 1 { usleep(UInt32(intervalMs) * 1000) }
}
