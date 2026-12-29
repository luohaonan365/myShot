'use strict';
/**
 * myShot —— 主进程
 * 职责：托盘 / 全局快捷键 / 屏幕采集 / 遮罩窗口调度 / 贴图浮窗 / 贴图库 / 偏好设置 / OCR / 取色
 */
const {
  app, BrowserWindow, ipcMain, globalShortcut, screen, desktopCapturer,
  clipboard, nativeImage, Tray, Menu, shell, dialog, session, Notification, systemPreferences,
  protocol, net
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { Readable } = require('stream');
const { execFile, spawn } = require('child_process');
const { Settings, defaults } = require('./core/settings');
const { formatKey } = require('./core/keymap');

const isDev = process.argv.includes('--dev');
// 摄像头自检用 Chromium 的假摄像头，避免依赖真机权限与硬件；正常启动不受影响
if (process.argv.includes('--probe-camera')) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
const ROOT = __dirname;
const HTML = (n) => path.join(ROOT, 'windows', n);

// 数据目录写死，保证「npm start 源码运行」与「双击 .app 运行」共用同一份偏好设置和贴图库
const DATA_DIR = path.join(app.getPath('appData'), 'myshot');
try {
  app.setPath('userData', DATA_DIR);
} catch (_) { /* 忽略 */ }

// 菜单栏应用（LSUIElement）没有可激活的主窗口，弹框前必须抢一次焦点，
// 否则对话框会出现在最底层、看起来像"没反应"
function alert(opts, win) {
  try { app.focus({ steal: true }); } catch (_) {}
  return win && !win.isDestroyed()
    ? dialog.showMessageBox(win, opts)
    : dialog.showMessageBox(opts);
}

// 菜单栏应用（LSUIElement）没有常规激活流程，普通 show() 会把窗口留在后面，
// 必须再抢一次焦点，用户点了菜单才不会「什么都没发生」
function presentWin(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  try { app.focus({ steal: true }); } catch (_) {}
  win.focus();
}

let settings = null;
let tray = null;
let trayHidden = false;
let overlayWins = new Map();   // displayId -> BrowserWindow
let pinWins = new Set();       // 贴图窗口
let prefsWin = null;
let libraryWin = null;
let ocrWin = null;
let countdownWin = null;
let captureSession = null;     // 当前采集会话
let lastSavedPath = null;
let lastVideoPath = null;      // 最近一次录屏（GIF 导出的源）
const shortcutErrors = [];

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 运行日志：出问题时用户能直接把这份文件发回来，不用靠猜 */
let LOG_FILE = null;
function logLine(...args) {
  const text = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  try { console.log(text); } catch (_) {}
  try {
    if (!LOG_FILE) LOG_FILE = path.join(app.getPath('userData'), 'app.log');
    try { if (fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.1'); } catch (_) {}
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${text}\n`);
  } catch (_) {}
}

function stamp() {
  const d = new Date();
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${p(d.getMilliseconds(), 3)}`;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function permissionHint() {
  const st = screenAccessStatus();
  const denied = st === 'denied';
  alert({
    type: 'warning',
    title: '需要屏幕录制权限',
    message: denied ? '系统当前拒绝「myShot」录制屏幕' : '「myShot」还没有屏幕录制权限',
    detail: denied
      ? '如果系统设置里「myShot」的开关已经是开的，说明那条记录对应的是旧版本：\n'
        + '先在列表里选中它、点「−」删掉，再回到本应用重开一次，让系统重新询问。\n\n'
        + '开关打开后必须退出本应用（菜单栏 › 退出）再重新打开才会生效。'
      : '点下面的「打开系统设置」，在「隐私与安全性 › 屏幕录制」里勾选「myShot」，\n然后退出本应用再重新打开。',
    buttons: ['打开系统设置', '稍后'],
    defaultId: 0,
    cancelId: 1
  }).then((r) => {
    if (r.response === 0) openScreenRecordingSettings();
  });
}

function openScreenRecordingSettings() {
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
}

/* ------------------------------------------------------------------ */
/* 屏幕采集                                                            */
/* ------------------------------------------------------------------ */
/* 屏幕录制权限状态。macOS 15+ 在没授权时 desktopCapturer 会一直挂着不返回，
   所以不能只靠「抓到空图」来判断，必须先用系统接口问一次 */
function screenAccessStatus() {
  try {
    if (process.platform !== 'darwin') return 'granted';
    return systemPreferences.getMediaAccessStatus('screen');
  } catch (_) {
    return 'unknown';
  }
}

/* 用系统自带的 screencapture 抓一块屏幕区域。
   为什么不用 desktopCapturer：本机实测它只在启动后第一次调用成功，
   之后每次都挂死（4s 超时），长截图每 500ms 要抓一帧，等于一帧都拿不到。
   screencapture 是独立进程，单次约 150ms，稳定且不需要额外授权（沿用应用自身的屏幕录制权限）。 */
function scCapture(rect, opts = {}) {
  return new Promise((resolve) => {
    const out = path.join(os.tmpdir(), `myshot_sc_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.png`);
    const args = ['-x', '-R', `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.w)},${Math.round(rect.h)}`, out];
    if (settings.get().captureCursor) args.unshift('-C');
    execFile('/usr/sbin/screencapture', args, { timeout: 4000 }, (err, _o, errOut) => {
      if (err) {
        logLine('[capture] screencapture 失败', err.code || '', String(errOut || err.message || '').slice(0, 120));
        fs.unlink(out, () => {});
        return resolve(null);
      }
      try {
        const img = nativeImage.createFromPath(out);
        const size = img.getSize();
        if (!size.width) { fs.unlink(out, () => {}); return resolve(null); }
        const dataURL = img.toDataURL();
        const shot = { dataURL, width: size.width, height: size.height };
        // dataURL 已在内存里，磁盘副本默认立刻删掉（否则每次截图泄漏一张全屏 PNG）；
        // 只有长截图需要拿文件给 Vision 做位移旁证，才用 keepFile 保留。
        if (opts.keepFile) shot.file = out;
        else fs.unlink(out, () => {});
        resolve(shot);
      } catch (_) {
        fs.unlink(out, () => {});
        resolve(null);
      }
    });
  });
}

/* 快路径：desktopCapturer 直接给原始 BGRA 像素（实测 ~300ms），
   比 screencapture 起进程 + PNG 编码（~700ms）快一倍多，且渲染进程不用解码 PNG。
   任何一步不满足（没权限 / 超时 / 尺寸异常）就返回 null，交给 screencapture 兜底。 */
/* 最快路径：bin/grab（CGDisplayCreateImage，实测冷 140ms / 热 20–25ms，含写 28MB 原始 BGRA 约 170ms）
   比 desktopCapturer（~370ms）快一倍，且帧就是「按下热键那一刻」的画面。
   失败（没编译 / 没权限 / 尺寸异常）返回 null，交给后续兜底。 */
/* 单屏：bin/grab 把原始 BGRA 写 stdout（28MB），元信息写 stderr。
   用 spawn 自己收 Buffer —— execFile 在 Electron 里对二进制 stdout 不可靠。 */
// 常驻抓屏服务：避免每次截图都付 ~90ms 的进程启动
let grabProc = null;
let grabChain = Promise.resolve();
// 抓屏帧文件：常驻抓屏进程把 28MB 原始像素写到这里，渲染进程用自定义协议直接读，
// 避免 28MB 走 IPC（实测 Electron 里读 28MB 管道要 ~105ms，读文件只要 ~25ms）
function grabFramePath() {
  return path.join(os.tmpdir(), `myshot_frame_${process.pid}.raw`);
}

function isFrameFile(p) {
  try {
    const abs = path.resolve(p);
    return abs === path.resolve(grabFramePath())
      && path.basename(abs).startsWith('myshot_frame_')
      && abs.startsWith(path.resolve(os.tmpdir()));
  } catch (_) { return false; }
}

function registerFrameProtocol() {
  try {
    protocol.handle('myshot-raw', async (req) => {
      try {
        const u = new URL(req.url);
        const p = decodeURIComponent(u.searchParams.get('p') || '');
        if (process.env.GRAB_DEBUG) logLine('[frame] req ok=' + isFrameFile(p));
        if (!isFrameFile(p)) return new Response('forbidden', { status: 403 });
        // 流式返回：不先在主进程整块读 28MB，边读边发给渲染进程
        const st = fs.statSync(p);
        const rs = fs.createReadStream(p, { highWaterMark: 1 << 20 });
        return new Response(Readable.toWeb(rs), {
          status: 200,
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(st.size),
            'access-control-allow-origin': '*',
            'cache-control': 'no-store'
          }
        });
      } catch (e) {
        return new Response('error', { status: 500 });
      }
    });
  } catch (e) {
    logLine('[capture] 注册帧协议失败', String((e && e.message) || e));
  }
}

function grabServer() {
  if (grabProc && !grabProc.killed && grabProc.stdin && grabProc.stdin.writable) return grabProc;
  const bin = path.join(ROOT, '..', 'bin', 'grab');
  if (!fs.existsSync(bin)) return null;
  try {
    grabProc = spawn(bin, ['--server'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, GRAB_FRAME: grabFramePath() }
    });
  } catch (_) { return null; }
  const p = grabProc;
  p.on('error', () => { if (grabProc === p) grabProc = null; });
  p.on('exit', () => { if (grabProc === p) grabProc = null; });
  p.stdin.on('error', () => { if (grabProc === p) grabProc = null; });
  return p;
}

function runGrabServer(displayId) {
  return new Promise((resolve) => {
    const p = grabServer();
    if (!p) { resolve(null); return; }
    let settled = false, headBuf = Buffer.alloc(0);
    const tReq = Date.now();
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      p.stdout.removeListener('data', onData);
      // 失败时管道里可能还残留半帧数据，直接杀掉重启，避免下一次请求串包
      if (!v && grabProc === p) { grabProc = null; try { p.kill('SIGKILL'); } catch (_) {} }
      resolve(v);
    };
    const timer = setTimeout(() => done(null), 3000);
    const onData = (chunk) => {
      headBuf = Buffer.concat([headBuf, chunk]);
      const nl = headBuf.indexOf(10);
      if (nl < 0) { if (headBuf.length > 512) done(null); return; }
      const head = headBuf.slice(0, nl).toString().trim();
      if (head === 'ERR' || head.slice(0, 4) !== 'GHS1') { done(null); return; }
      const parts = head.split(' ');
      const w = Number(parts[1]), h = Number(parts[2]), bytes = Number(parts[3]);
      const file = parts[4] || '';
      const p3 = parts[5] === 'p3';
      if (!w || w <= 4 || !file || !fs.existsSync(file)) { done(null); return; }
      if (process.env.GRAB_DEBUG) logLine('[grabdbg] header', Date.now() - tReq, 'ms');
      done({ id: displayId, file, p3, meta: { w, h, bytes } });
    };
    p.stdout.on('data', onData);
    try { p.stdin.write(String(displayId) + '\n'); } catch (_) { done(null); }
  });
}

// 串行化：常驻服务是单线程的，并发请求会串包
function grabDisplaysNativeServer(displays) {
  const run = async () => {
    const out = [];
    for (const d of displays) out.push(await runGrabServer(d.id));
    return out;
  };
  const p = grabChain.then(run, run);
  grabChain = p.then(() => {}, () => {});
  return p;
}

function stopGrabServer() {
  const p = grabProc;
  grabProc = null;
  if (!p) return;
  try { p.stdin.end(); } catch (_) {}
  try { p.kill(); } catch (_) {}
}

function runGrab(bin, displayId) {
  return new Promise((resolve) => {
    const p = spawn(bin, [String(displayId)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let total = 0, errText = '';
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} resolve(null); }, 4000);
    p.stdout.on('data', (c) => { chunks.push(c); total += c.length; });
    p.stderr.on('data', (c) => { errText += c.toString(); });
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) { logLine('[capture] grab 退出码', code, errText.slice(0, 120)); resolve(null); return; }
      let meta = null;
      try { meta = JSON.parse(errText.trim().split('\n').pop()); } catch (_) {}
      if (!meta || !meta.w || meta.w <= 4 || total !== meta.w * meta.h * 4) { resolve(null); return; }
      resolve({ id: displayId, buf: Buffer.concat(chunks, total), meta });
    });
  });
}

async function grabDisplaysNative(displays) {
  const bin = path.join(ROOT, '..', 'bin', 'grab');
  if (!fs.existsSync(bin)) return null;
  try {
    // 优先常驻服务（省 ~90ms 进程启动），失败再退回一次性进程
    let done = await grabDisplaysNativeServer(displays);
    if (!done || done.some((r) => !r)) done = await Promise.all(displays.map((d) => runGrab(bin, d.id)));
    const map = new Map();
    for (const r of done) {
      if (!r) continue;
      map.set(r.id, {
        bitmap: r.file
          ? { file: r.file, width: r.meta.w, height: r.meta.h, rgba: true, p3: !!r.p3 }
          : { buffer: r.buf, width: r.meta.w, height: r.meta.h, rgba: true },
        width: r.meta.w, height: r.meta.h
      });
    }
    return map.size ? map : null;
  } catch (e) {
    logLine('[capture] grab 快路径失败', String((e && e.message) || e));
    return null;
  }
}

async function grabDisplaysRaw(displays) {
  let maxW = 0, maxH = 0;
  for (const d of displays) {
    maxW = Math.max(maxW, Math.round(d.bounds.width * d.scaleFactor));
    maxH = Math.max(maxH, Math.round(d.bounds.height * d.scaleFactor));
  }
  if (!maxW || !maxH) return null;
  try {
    const sources = await Promise.race([
      desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: maxW, height: maxH },
        fetchWindowIcons: false
      }),
      new Promise((r) => setTimeout(() => r(null), 3000))
    ]);
    if (!sources || !sources.length) return null;
    // 冷启动时第一次拿到的缩略图可能是 0x0，重试一次就正常（管道已点亮）
    if (sources.every((s) => s.thumbnail.getSize().width <= 4)) {
      const again = await Promise.race([
        desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: maxW, height: maxH }, fetchWindowIcons: false }),
        new Promise((r) => setTimeout(() => r(null), 3000))
      ]);
      if (again && again.length) sources.length = 0, sources.push(...again);
    }
    const map = new Map();
    for (const d of displays) {
      const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
      if (!src) continue;
      const size = src.thumbnail.getSize();
      if (size.width <= 4 || size.height <= 4) continue;
      map.set(d.id, {
        bitmap: { buffer: src.thumbnail.toBitmap(), width: size.width, height: size.height },
        width: size.width,
        height: size.height
      });
    }
    return map.size ? map : null;
  } catch (e) {
    logLine('[capture] desktopCapturer 快路径失败', String((e && e.message) || e));
    return null;
  }
}

async function grabDisplays(opts = {}) {
  const displays = opts.displays || screen.getAllDisplays();
  if (!opts.legacy) {
    const t0 = Date.now();
    const nat = await grabDisplaysNative(displays);
    if (nat) {
      logLine('[capture] grab native ok', Date.now() - t0, 'ms', nat.size + '屏');
      return { displays, map: nat, empty: false, fast: true };
    }
    const raw = await grabDisplaysRaw(displays);
    if (raw) {
      logLine('[capture] desktopCapturer raw ok', Date.now() - t0, 'ms', raw.size + '屏');
      return { displays, map: raw, empty: false, fast: true };
    }
  }
  // 请求尺寸取所有屏物理像素的最大值，desktopCapturer 会按各屏真实分辨率返回
  let maxW = 0, maxH = 0;
  for (const d of displays) {
    maxW = Math.max(maxW, Math.round(d.bounds.width * d.scaleFactor));
    maxH = Math.max(maxH, Math.round(d.bounds.height * d.scaleFactor));
  }
  // 首选 screencapture（稳定）；拿不到再退回 desktopCapturer
  const map = new Map();
  let empty = true;
  for (const d of displays) {
    const shot = await scCapture({ x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height });
    if (shot) {
      map.set(d.id, shot);
      empty = false;
      logLine('[capture] screencapture ok', d.bounds.width + 'x' + d.bounds.height, '->', shot.width + 'x' + shot.height);
    }
  }
  if (!empty) return { displays, map, empty: false };

  // 兜底：desktopCapturer
  const sources = await Promise.race([
    desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: maxW || 1920, height: maxH || 1080 },
      fetchWindowIcons: false
    }),
    new Promise((resolve) => setTimeout(() => {
      logLine('[capture] desktopCapturer 超时（多半是没给屏幕录制权限）');
      resolve([]);
    }, 4000))
  ]);
  for (const d of displays) {
    let src = sources.find((s) => String(s.display_id) === String(d.id));
    if (!src) src = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
    if (!src) continue;
    const img = src.thumbnail;
    const size = img.getSize();
    if (size.width > 4) empty = false;
    map.set(d.id, {
      dataURL: img.toDataURL(),
      width: size.width,
      height: size.height
    });
  }
  return { displays, map, empty };
}

/* ------------------------------------------------------------------ */
/* 遮罩窗口                                                            */
/* ------------------------------------------------------------------ */
const hiddenByCapture = [];

function hideOwnWindows() {
  hiddenByCapture.length = 0;
  const list = [prefsWin, libraryWin, ocrWin, ...pinWins];
  for (const w of list) {
    if (w && !w.isDestroyed() && w.isVisible()) {
      w.hide();
      hiddenByCapture.push(w);
    }
  }
  return hiddenByCapture.length > 0;
}

function restoreOwnWindows() {
  for (const w of hiddenByCapture) {
    if (w && !w.isDestroyed()) w.showInactive();
  }
  hiddenByCapture.length = 0;
}

function closeOverlays() {
  // 长截图退出时必须把四周边框一起清掉；只 hide 遮罩会留下 scrollFrameWins。
  clearScrollFrames(); stopScrollMonitor();
  for (const [id, win] of overlayWins) {
    if (win.isDestroyed()) continue;
    // scroll.html 不能进普通截图的预热池：下一次 createOverlayShell() 会给它发
    // overlay:init，而它只监听 scroll:init，用户看到的就是灰蒙版无法选区。
    if (win.__scrollOverlay) { win.destroy(); continue; }
    // 回收成预热窗口：下次截图直接复用，省掉建窗 + 加载页面的 ~100ms
    const display = screen.getAllDisplays().find((d) => String(d.id) === String(id));
    if (display) {
      win.hide();
      win.__warm = true;
      warmShells.set(display.id, win);
    } else {
      win.destroy();
    }
  }
  overlayWins.clear();
  closeScrollHud();
  restoreOwnWindows();
}

/* 长截图的取景框：透明窗口 + 内容保护，采集时不会把自己拍进去 */
function createScrollOverlay(display, opts) {
  const b = display.bounds;
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    frame: false, transparent: true, backgroundColor: '#00000000',
    hasShadow: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, show: false, enableLargerThanScreen: true,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
    }
  });
  win.__scrollOverlay = true;
  win.setAlwaysOnTop(true, 'screen-saver');
  // 实验：暂时关掉内容保护，验证它是不是导致底层页面不被重绘/不被采集的原因
  if (!process.argv.includes('--no-protect')) win.setContentProtection(true);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setMenu(null);
  win.loadFile(HTML('scroll.html'));
  win.webContents.once('did-finish-load', async () => {
    if (win.isDestroyed()) return;
    const { src } = await pickScreenSource(display.id);
    if (win.isDestroyed()) return;
    createStreamGrabber(display, src ? src.id : null);
    ensureScrollMonitor();
    const preset = (opts && opts.presetSel
      && (opts.displayId == null || String(opts.displayId) === String(display.id)))
      ? opts.presetSel : null;
    win.webContents.send('scroll:init', {
      displayId: display.id,
      presetSel: preset,
      bounds: b,
      scaleFactor: display.scaleFactor,
      interval: settings.get().scroll.interval,
      settings: settings.get(),
      sourceId: src ? src.id : null,
      screenPx: {
        w: Math.round(b.width * display.scaleFactor),
        h: Math.round(b.height * display.scaleFactor)
      }
    });
    win.showInactive();
    win.focus();
  });
  overlayWins.set(display.id, win);
  win.on('closed', () => {
    overlayWins.delete(display.id);
    clearScrollFrames();
    if (overlayWins.size === 0) { captureSession = null; closeScrollHud(); closeStreamGrabber(); }
  });
  return win;
}

/* 建窗 + 加载 overlay.html（不含截图内容）：可以先于抓屏开始，和采集并行跑 */
function overlayPayload(display, mode, opts, shot) {
  return {
    displayId: display.id,
    bounds: display.bounds,
    scaleFactor: display.scaleFactor,
    shot: shot || null,
    mode,
    opts: opts || {},
    settings: settings.get(),
    multi: overlayWins.size > 1,
    isPrimary: display.id === screen.getPrimaryDisplay().id
  };
}

function makeOverlayWindow(display) {
  const b = display.bounds;
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    enableLargerThanScreen: true,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setMenu(null);
  win.loadFile(HTML('overlay.html'));
  win.__tWin = Date.now();
  return win;
}

/* 预热池：建窗 + 加载页面是 ~100ms 的固定开销，空闲时先做好，截图时直接复用
   （实测把「触发→可交互」从 162ms 压到 ~70ms）。窗口隐藏时不会被截进图里。 */
const warmShells = new Map();          // displayId -> win

function warmOverlay(display) {
  const old = warmShells.get(display.id);
  if (old && !old.isDestroyed()) return old;
  const win = makeOverlayWindow(display);
  win.__warm = true;
  warmShells.set(display.id, win);
  win.on('closed', () => {
    if (warmShells.get(display.id) === win) warmShells.delete(display.id);
  });
  return win;
}

function createOverlayShell(display, mode, opts) {
  // 有预热好的窗口就直接用，省掉建窗 + 加载页面的 ~100ms
  let win = warmShells.get(display.id);
  // 防御：旧版本或异常路径可能把 scroll.html 误放进预热池，绝不能拿它顶普通截图。
  if (win && !win.isDestroyed() && win.__scrollOverlay) {
    warmShells.delete(display.id);
    win.destroy();
    win = null;
  }
  if (win && !win.isDestroyed()) {
    warmShells.delete(display.id);
    win.__warm = false;
    win.__tWin = Date.now();          // 复用窗口：建窗→可见 从复用这一刻起算
    try { win.setBounds(display.bounds); } catch (_) {}
  } else {
    win = makeOverlayWindow(display);
  }
  overlayWins.set(display.id, win);
  // 实时态：页面一加载就把遮罩画出来并显示（暗化 + 选区 UI），
  // 底图随后由 overlay:shot 补上 —— 用户不用等抓屏那 ~330ms
  const liveShow = () => {
    if (win.isDestroyed()) return;
    if (captureT0) logLine('[perf] 阶段 页面就绪', Date.now() - captureT0, 'ms');
    win.__reveal = () => {
      if (win.isDestroyed() || win.isVisible()) return;
      logLine('[perf] 遮罩 建窗→可见', Date.now() - (win.__tWin || Date.now()), 'ms');
      if (captureT0) logLine('[perf] 阶段 显示(触发→可交互)', Date.now() - captureT0, 'ms');
      // 必须把应用激活：本应用是 LSUIElement（隐藏 Dock 图标），只 showInactive 的话
      // 窗口拿不到键盘焦点，ESC / ⌘C / ⌘S / 数字比例会全部投递给前台那个应用，
      // 用户看到的就是"截图界面冻住、画面像残影"
      win.show();
      win.setAlwaysOnTop(true, 'screen-saver');
      setTimeout(() => {
        if (win.isDestroyed()) return;
        try { app.focus({ steal: true }); } catch (_) {}
        win.focus();
      }, 30);
    };
    win.__freezeFirst = settings.get().capture.freezeFirst !== false;
    win.webContents.send('overlay:init', overlayPayload(display, mode, opts, null));
    // 兜底：万一底图始终没到（抓屏失败），1.2s 后也把实时态显示出来
    setTimeout(() => { if (!win.isDestroyed()) { try { win.__reveal(); } catch (_) {} } }, 1200);
  };
  // 预热窗口的页面早就加载完了，did-finish-load 不会再触发
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', liveShow);
  else liveShow();
  win.on('closed', () => {
    overlayWins.delete(display.id);
    if (overlayWins.size === 0) captureSession = null;
  });
  return win;
}

/* 把截图与模式交给已经建好的遮罩窗口，等它加载完再显示 */
function attachOverlayInit(win, display, shot, mode, opts) {
  if (!win || win.isDestroyed()) return win;
  const payload = { shot, imgAt: (shot && shot.imgAt) || { x: 0, y: 0 } };
  const send = () => {
    if (win.isDestroyed()) return;
    win.__shotReady = true;          // 底图已发出：渲染进程画完会再 ack 一次，届时才显示
    if (captureT0) logLine('[perf] 抓屏→发图', Date.now() - captureT0, 'ms');
    win.webContents.send('overlay:shot', payload);
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
  return win;
}

function createOverlayWindow(display, shot, mode, opts) {
  return attachOverlayInit(createOverlayShell(display, mode, opts), display, shot, mode, opts);
}

let captureT0 = 0;

async function startCapture(mode = 'area', opts = {}) {
  const tStart = Date.now();
  captureT0 = tStart;
  logLine('[capture] request', mode);
  if (captureSession) {
    const age = Date.now() - (captureSession.startedAt || 0);
    if (age < 30000) { logLine('[capture] 忽略：上一轮采集还没结束', age + 'ms'); return; }
    logLine('[capture] 上一轮采集已卡住', age + 'ms，强制重置');
    captureSession = null;
    closeOverlays();
  }
  closeOverlays();
  const hadVisible = hideOwnWindows();
  // 只有真的藏了窗口才等一帧合成，否则白白多 120ms 延迟
  if (hadVisible) await sleep(120);

  const access = screenAccessStatus();
  logLine('[capture] 屏幕录制权限 =', access);
  // 注意：即使这里不是 granted 也不能直接 return —— macOS 只有在真正调用
  // 抓屏接口时才会弹系统授权框，提前 return 会让它永远没有机会被授权。

  // 窗口截图要先知道每个窗口在哪，提前跑一次 wininfo，第一次悬停才不会卡
  if (mode === 'window') listWindowBounds();

  // 建窗 + 加载页面（~270ms）和抓屏（~330ms）互不依赖，并行跑能把等待时间砍掉一半
  const preDisplays = mode === 'scroll' ? [] : screen.getAllDisplays();
  // 抓屏和建窗互不依赖：先把抓屏发出去（它是最长的一段），再去建窗，
  // 这样建窗的 ~60ms 不再串在抓屏前面（实测省 40–70ms）
  const tShell0 = Date.now();
  const grabP = grabDisplays(preDisplays.length ? { displays: preDisplays } : {});
  const shells = new Map();
  for (const d of preDisplays) shells.set(d.id, createOverlayShell(d, mode, opts));
  if (captureT0) logLine('[perf] 阶段 建窗', Date.now() - tShell0, 'ms');

  const { displays, map, empty } = await grabP;
  if (captureT0) logLine('[perf] 阶段 抓屏', Date.now() - captureT0, 'ms');
  logLine('[capture] grab', 'displays=' + displays.length, 'empty=' + empty);
  if (empty) {
    for (const w of shells.values()) if (!w.isDestroyed()) w.destroy();
    logLine('[capture] 抓屏为空：缺屏幕录制权限');
    permissionHint();
    return;
  }
  captureSession = { mode, opts, startedAt: Date.now() };
  for (const d of displays) {
    const shot = map.get(d.id);
    if (!shot) continue;
    if (mode === 'scroll') createScrollOverlay(d, opts);
    else if (shells.has(d.id)) attachOverlayInit(shells.get(d.id), d, shot, mode, opts);
    else createOverlayWindow(d, shot, mode, opts);
  }
  logLine('[capture] 遮罩就绪耗时', Date.now() - tStart, 'ms');
  if (settings.get().playSound) shell.beep();
}

/* 越界抓屏的统一判据：screencapture 对越界矩形会静默裁剪，
   返回的帧尺寸不再等于「请求区域 × 缩放」；流式取帧同判据。 */
const REGION_OUT_OF_BOUNDS = '选区超出屏幕范围，已停止采集';
function regionOutside(rect, bounds) {
  if (!rect || !bounds) return true;
  const x = Math.round(Number(rect.x)), y = Math.round(Number(rect.y));
  const w = Math.round(Number(rect.w)), h = Math.round(Number(rect.h));
  if (![x, y, w, h].every(Number.isFinite) || w < 1 || h < 1) return true;
  return x < 0 || y < 0
    || x + w > Math.round(bounds.width)
    || y + h > Math.round(bounds.height);
}

/* 抓取单屏的指定区域（逻辑点 → 物理像素），用于长截图的逐帧采集。
   forceFallback 只给 --probe-region 用：跳过 screencapture，直接验证 desktopCapturer 兜底。 */
async function captureRegion({ displayId, x, y, w, h, keepFile, forceFallback }) {
  const displays = screen.getAllDisplays();
  const d = displays.find((v) => String(v.id) === String(displayId)) || screen.getPrimaryDisplay();
  const reqW = Math.round(Number(w));
  const reqH = Math.round(Number(h));
  const expectedW = Math.round(reqW * d.scaleFactor);
  const expectedH = Math.round(reqH * d.scaleFactor);

  // 首选 screencapture：长截图每秒要抓好几帧，desktopCapturer 会挂死
  const shot = forceFallback ? null : await scCapture(
    { x: d.bounds.x + x, y: d.bounds.y + y, w: reqW, h: reqH },
    { keepFile: !!keepFile }
  );
  if (shot) {
    // screencapture 越界时不会报错，只会把矩形裁到屏幕内；尺寸不符就拒绝这一帧。
    if (shot.width !== expectedW || shot.height !== expectedH) {
      if (shot.file) { try { fs.unlinkSync(shot.file); } catch (_) {} }
      logLine('[capture] region size mismatch', JSON.stringify({
        displayId: d.id, x, y, w: reqW, h: reqH,
        expectedW, expectedH, actualW: shot.width, actualH: shot.height
      }));
      throw new Error(REGION_OUT_OF_BOUNDS);
    }
    return { ...shot, scale: d.scaleFactor };
  }

  if (regionOutside({ x, y, w: reqW, h: reqH }, d.bounds)) {
    logLine('[capture] region outside display', JSON.stringify({
      displayId: d.id, x, y, w: reqW, h: reqH
    }));
    throw new Error(REGION_OUT_OF_BOUNDS);
  }

  const sw = Math.round(d.bounds.width * d.scaleFactor);
  const sh = Math.round(d.bounds.height * d.scaleFactor);
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: sw, height: sh },
    fetchWindowIcons: false
  });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
  if (!src) return null;
  const img = src.thumbnail;
  const size = img.getSize();
  if (size.width < 4) return null;
  const k = size.width / d.bounds.width;          // 实际物理/CSS 比
  const wantX = Math.round(x * k);
  const wantY = Math.round(y * k);
  const wantW = Math.round(reqW * k);
  const wantH = Math.round(reqH * k);
  if (wantX < 0 || wantY < 0 || wantW < 1 || wantH < 1
      || wantX + wantW > size.width || wantY + wantH > size.height) {
    logLine('[capture] fallback region outside display', JSON.stringify({
      displayId: d.id, x, y, w: reqW, h: reqH,
      size: { width: size.width, height: size.height }
    }));
    throw new Error(REGION_OUT_OF_BOUNDS);
  }
  const cropped = img.crop({ x: wantX, y: wantY, width: wantW, height: wantH });
  const csz = cropped.getSize();
  if (csz.width !== wantW || csz.height !== wantH) {
    logLine('[capture] fallback size mismatch', JSON.stringify({
      displayId: d.id, x, y, w: reqW, h: reqH,
      expectedW: wantW, expectedH: wantH, actualW: csz.width, actualH: csz.height
    }));
    throw new Error(REGION_OUT_OF_BOUNDS);
  }
  return { dataURL: cropped.toDataURL(), width: csz.width, height: csz.height, scale: k };
}

/* 屏幕中央的大号倒计时：延时截图和延时录屏共用 */
async function runCountdown(seconds) {
  if (countdownWin) return false;              // 已经在倒计时，忽略重复触发
  const d = screen.getPrimaryDisplay().workArea;
  const w = 220, h = 120;
  const win = new BrowserWindow({
    x: Math.round(d.x + d.width / 2 - w / 2),
    y: Math.round(d.y + d.height / 2 - h / 2),
    width: w, height: h,
    frame: false, transparent: true, hasShadow: false,
    resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: true,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true }
  });
  countdownWin = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);              // 倒计时自身不要被拍进截图
  win.loadFile(HTML('countdown.html'));
  win.webContents.once('did-finish-load', () => {
    if (!win.isDestroyed()) win.webContents.send('countdown:init', { seconds });
  });
  const tick = setInterval(() => {
    if (!win.isDestroyed()) win.webContents.send('countdown:tick', {});
  }, 1000);
  await sleep(seconds * 1000);
  clearInterval(tick);
  if (!win.isDestroyed()) win.destroy();
  if (countdownWin === win) countdownWin = null;
  return true;
}

async function startDelayedCapture(seconds) {
  if (!(await runCountdown(seconds))) return false;
  startCapture('area', {});
}

/* ------------------------------------------------------------------ */
/* 输出：保存 / 复制                                                   */
/* ------------------------------------------------------------------ */
function dataURLToNative(dataURL) {
  return nativeImage.createFromDataURL(dataURL);
}

function encodeForFormat(dataURL, format, quality) {
  const img = dataURLToNative(dataURL);
  if (format === 'jpg' || format === 'jpeg') {
    return { buf: img.toJPEG(Math.round((quality || 0.9) * 100)), ext: 'jpg' };
  }
  return { buf: img.toPNG(), ext: 'png' };
}

async function doSave(dataURL, { as = false, dir = null } = {}) {
  const s = settings.get();
  const format = s.format === 'tiff' ? 'png' : s.format;
  const { buf, ext } = encodeForFormat(dataURL, format, s.quality);
  let target;
  if (as) {
    try { app.focus({ steal: true }); } catch (_) {}
    const r = await dialog.showSaveDialog({
      title: '保存截图',
      defaultPath: path.join(s.saveDir, `myShot_${stamp()}.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  } else {
    const folder = ensureDir(dir || s.saveDir);
    target = path.join(folder, `myShot_${stamp()}.${ext}`);
  }
  // 原子写：先写临时文件再 rename，避免写一半崩溃把原文件写坏
  const tmpTarget = target + '.part';
  fs.writeFileSync(tmpTarget, buf);
  fs.renameSync(tmpTarget, target);

  if (ext === 'png' && s.format === 'tiff') {
    // TIFF 通过系统 sips 转码，避免额外依赖
    const tiffPath = target.replace(/\.png$/i, '.tiff');
    const ok = await new Promise((res) => {
      execFile('sips', ['-s', 'format', 'tiff', target, '--out', tiffPath], (err) => res(!err));
    });
    if (ok && fs.existsSync(tiffPath) && fs.statSync(tiffPath).size > 0) {
      try { fs.unlinkSync(target); } catch (_) {}
      target = tiffPath;
    } else {
      logLine('[save] sips 转 tiff 失败，保留 png');
    }
  }

  lastSavedPath = target;
  if (s.copyAfterSave) clipboard.writeImage(dataURLToNative(dataURL));
  return target;
}

async function copyToClipboard(dataURL) {
  clipboard.writeImage(dataURLToNative(dataURL));
  if (settings.get().playSound) shell.beep();
  return true;
}

async function saveToLibrary(dataURL) {
  const dir = ensureDir(path.join(app.getPath('userData'), 'library'));
  const file = path.join(dir, `pin_${stamp()}.png`);
  fs.writeFileSync(file, dataURLToNative(dataURL).toPNG());
  return file;
}

function openWithApp(file) {
  const s = settings.get();
  if (s.appPath && fs.existsSync(s.appPath)) {
    execFile('open', ['-a', s.appPath, file], () => {});
  } else {
    shell.showItemInFolder(file);
  }
}

/* ------------------------------------------------------------------ */
/* 贴图窗口                                                            */
/* ------------------------------------------------------------------ */
function createPinWindow(dataURL, size, opts = {}) {
  const s = settings.get();
  const w = Math.max(60, Math.round((size && size.w) || 320));
  const h = Math.max(40, Math.round((size && size.h) || 200));
  const pin = { ...s.pin, ...opts };
  const win = new BrowserWindow({
    width: w, height: h,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.setAlwaysOnTop(true, 'floating');
  // 固定单个桌面：跟随当前 Space，不跨桌面显示
  win.setVisibleOnAllWorkspaces(!pin.singleDesktop, { visibleOnFullScreen: true });
  win.loadFile(HTML('pin.html'));
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('pin:init', { dataURL, pin });
    win.showInactive();
  });
  if (pin.defaultTransparency > 0) {
    // 语义是「透明度百分比」，钳到 90% 以内，避免贴图直接隐身且找不到入口调回来
    const t = Math.min(90, Math.max(0, Number(pin.defaultTransparency) || 0));
    win.setOpacity(1 - t / 100);
  }
  pinWins.add(win);
  win.on('closed', () => pinWins.delete(win));
  return win;
}

function togglePins() {
  if (!pinWins.size) return;
  const anyVisible = [...pinWins].some((w) => !w.isDestroyed() && w.isVisible());
  for (const w of pinWins) {
    if (w.isDestroyed()) continue;
    if (anyVisible) w.hide(); else w.showInactive();
  }
}

/* ------------------------------------------------------------------ */
/* 窗口截图（窗口枚举 + 隐藏渲染器采集）                                */
/* ------------------------------------------------------------------ */
async function listWindows() {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 480, height: 300 },
    fetchWindowIcons: true
  });
  return sources
    .filter((s) => s.name && !/^myShot/i.test(s.name))
    .map((s) => ({
      id: s.id,
      name: s.name,
      thumbnail: s.thumbnail.toDataURL(),
      icon: s.appIcon ? s.appIcon.toDataURL() : null
    }));
}

// 用 bin/wininfo（CGWindowListCopyWindowInfo）拿窗口真实 bounds。
// Electron 自己拿不到窗口位置，这是「光标下窗口高亮」唯一可行的路子。
const WININFO_BIN = path.join(ROOT, '..', 'bin', 'wininfo');
let winInfoCache = { at: 0, list: [] };

function listWindowBounds() {
  return new Promise((resolve) => {
    const now = Date.now();
    if (now - winInfoCache.at < 70) return resolve(winInfoCache.list);
    execFile(WININFO_BIN, [String(process.pid)], { maxBuffer: 4 * 1024 * 1024, timeout: 1500 }, (err, stdout) => {
      if (err) return resolve(winInfoCache.list);
      let list = [];
      try { list = JSON.parse(stdout) || []; } catch (_) { list = []; }
      winInfoCache = { at: Date.now(), list };
      resolve(list);
    });
  });
}

// 窗口采集走新版 getDisplayMedia + setDisplayMediaRequestHandler。
// 老的 getUserMedia({mandatory:{chromeMediaSource:'desktop'}}) 在 Electron 33 上
// 采某些窗口会直接把渲染进程打崩（Check failed: false / SIGTRAP），不要再用了。
let pendingWindowSource = null;
let mediaHandlerInstalled = false;

function installDisplayMediaHandler() {
  if (mediaHandlerInstalled) return;
  mediaHandlerInstalled = true;
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const want = pendingWindowSource;
    try {
      const sources = await desktopCapturer.getSources({
        types: ['window', 'screen'],
        thumbnailSize: { width: 0, height: 0 }
      });
      // macOS 上 Electron 的 source id 形如 window:65468:0，多一个尾巴，
      // 所以不能只用 === 比，得按前缀认
      const pick = sources.find((s) => s.id === want || s.id.startsWith(want + ':')) || sources[0];
      if (pick) callback({ video: pick });
      else callback({});
    } catch (_) {
      callback({});
    }
  }, { useSystemPicker: false });
}

function captureWindowSource(sourceId) {
  // 串行化：display media handler 是 session 级全局的，靠 pendingWindowSource 传参，
  // 并发采集会互相串台，所以这里排队，一次只采一个窗口。
  const run = () => new Promise((resolve) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(ROOT, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        offscreen: false
      }
    });
    installDisplayMediaHandler();
    pendingWindowSource = sourceId;
    let settled = false;
    let timer = null;
    const cleanup = () => {
      ipcMain.removeListener('grabber:result', onResult);
      if (timer) { clearTimeout(timer); timer = null; }
      if (!win.isDestroyed()) win.destroy();
    };
    const done = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };
    const onResult = (_e, payload) => done(payload);
    ipcMain.once('grabber:result', onResult);
    timer = setTimeout(() => {
      logLine('[capture] 窗口采集超时', sourceId);
      done(null);
    }, 8000);
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.webContents.send('grabber:init', { sourceId });
    });
    win.loadFile(HTML('grabber.html'));
  });
  const p = windowCaptureChain.then(run, run);
  windowCaptureChain = p.then(() => {}, () => {});
  return p;
}
let windowCaptureChain = Promise.resolve();

/* ------------------------------------------------------------------ */
/* OCR / 取色 / 翻译                                                   */
/* ------------------------------------------------------------------ */
function ocrBinary() {
  const local = path.join(ROOT, '..', 'bin', 'ocr');
  if (fs.existsSync(local)) return local;
  return null;
}

async function runOCR(dataURL, opts = {}) {
  const bin = ocrBinary();
  // 先判组件是否存在再落盘，避免 bin 缺失时留下一个永久的临时 PNG
  if (!bin) return { ok: false, text: '', error: 'OCR 组件未编译（见 README）' };
  const tmp = path.join(os.tmpdir(), `myshot_ocr_${Date.now()}.png`);
  fs.writeFileSync(tmp, dataURLToNative(dataURL).toPNG());
  const qrFirst = opts.qrFirst !== undefined ? opts.qrFirst : settings.get().ocr.qrFirst;
  const args = qrFirst ? [tmp, '--qr'] : [tmp];
  return new Promise((resolve) => {
    execFile(bin, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      try { fs.unlinkSync(tmp); } catch (_) {}
      if (err) return resolve({ ok: false, text: '', error: String(err.message || err) });
      const raw = String(stdout || '').trim();
      if (raw.startsWith('QR:')) {
        return resolve({ ok: true, qr: raw.slice(3).trim(), text: raw.slice(3).trim() });
      }
      resolve({ ok: true, text: raw });
    });
  });
}

function openOCRWindow(text, dataURL) {
  if (ocrWin && !ocrWin.isDestroyed()) ocrWin.destroy();
  ocrWin = new BrowserWindow({
    width: 560, height: 440,
    title: 'OCR 识别结果',
    resizable: true,
    minimizable: true,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  ocrWin.setMenu(null);
  ocrWin.loadFile(HTML('ocr.html'));
  ocrWin.webContents.once('did-finish-load', () => {
    ocrWin.webContents.send('ocr:init', { text, dataURL });
  });
  ocrWin.on('closed', () => { ocrWin = null; });
}

/* ------------------------------------------------------------------ */
/* 长截图 HUD                                                          */
/* ------------------------------------------------------------------ */
let scrollHud = null;

function createScrollHud(info = {}) {
  closeScrollHud();
  const d = (info.displayId && screen.getAllDisplays().find((v) => String(v.id) === String(info.displayId)))
    || screen.getPrimaryDisplay();
  const w = 268, h = 104;
  const x = Math.round(d.workArea.x + d.workArea.width - w - 20);
  const y = Math.round(d.workArea.y + 20);
  scrollHud = new BrowserWindow({
    x, y, width: w, height: h,
    frame: false, transparent: true, hasShadow: false,
    resizable: false, movable: true, skipTaskbar: true, alwaysOnTop: true, show: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, backgroundThrottling: false }
  });
  scrollHud.setAlwaysOnTop(true, 'screen-saver');
  if (!process.argv.includes('--no-protect')) scrollHud.setContentProtection(true);   // 自身不进采集画面
  scrollHud.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  scrollHud.loadFile(HTML('scroll-hud.html'));
  scrollHud.webContents.once('did-finish-load', () => {
    if (!scrollHud || scrollHud.isDestroyed()) return;
    scrollHud.webContents.send('hud:init', info);
    scrollHud.showInactive();
  });
  scrollHud.on('closed', () => { scrollHud = null; });
}

let scrollPreviewWin = null;

function closeScrollPreview() {
  if (scrollPreviewWin && !scrollPreviewWin.isDestroyed()) scrollPreviewWin.destroy();
  scrollPreviewWin = null;
}

/* 长截图实时预览：贴在选区右侧（放不下就放左侧），高度跟随选区 */
function createScrollPreview(owner, info = {}) {
  closeScrollPreview();
  if (!owner || owner.isDestroyed()) return;
  const b = owner.getBounds();
  const sel = info.sel;
  // 取景框窗口会被 park 到屏幕外（x=-6000），所以用「显示器原点 + 选区内坐标」算真实位置
  const d = (info.displayId && screen.getAllDisplays().find((v) => String(v.id) === String(info.displayId)))
    || screen.getDisplayMatching(b);
  const gx = d.bounds.x + (sel ? sel.x : 0);
  const gy = d.bounds.y + (sel ? sel.y : 0);
  const gw = sel ? sel.w : d.bounds.width;
  const gh = sel ? sel.h : d.bounds.height;
  const wa = d.workArea;
  const W = 232;
  const H = Math.round(Math.max(220, Math.min(660, gh)));
  let x = gx + gw + 14;
  if (x + W > wa.x + wa.width) x = gx - W - 14;
  if (x < wa.x + 4) x = wa.x + 4;
  const y = Math.min(Math.max(gy, wa.y + 6), wa.y + wa.height - H - 6);
  logLine('[preview] 位置', `${Math.round(x)},${Math.round(y)} ${W}x${H}（选区 ${Math.round(gw)}x${Math.round(gh)}）`);
  scrollPreviewWin = new BrowserWindow({
    x: Math.round(x), y: Math.round(y), width: W, height: H,
    frame: false, transparent: true, hasShadow: false, resizable: false,
    movable: true, skipTaskbar: true, alwaysOnTop: true, show: false, focusable: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
    }
  });
  scrollPreviewWin.setAlwaysOnTop(true, 'screen-saver');
  if (!process.argv.includes('--no-protect')) scrollPreviewWin.setContentProtection(true);   // 自身不进采集画面
  scrollPreviewWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  scrollPreviewWin.loadFile(HTML('scroll-preview.html'));
  scrollPreviewWin.webContents.once('did-finish-load', () => {
    if (!scrollPreviewWin || scrollPreviewWin.isDestroyed()) return;
    scrollPreviewWin.webContents.send('preview:init', { w: Math.round(gw), h: Math.round(gh) });
    scrollPreviewWin.showInactive();     // 不抢目标 App 焦点
    scrollPreviewWin.setAlwaysOnTop(true, 'screen-saver');
    scrollPreviewWin.moveTop();
    setTimeout(() => {
      if (scrollPreviewWin && !scrollPreviewWin.isDestroyed()) scrollPreviewWin.moveTop();
    }, 400);
  });
  scrollPreviewWin.on('closed', () => { scrollPreviewWin = null; });
}

let lastHudLog = 0;
function updateScrollHud(data) {
  if (scrollHud && !scrollHud.isDestroyed()) scrollHud.webContents.send('hud:update', data);
  const now = Date.now();
  if (now - lastHudLog > 1500) {
    lastHudLog = now;
    logLine('[scroll] hud', `frames=${data.frames || 0}`, `h=${Math.round(data.height || 0)}`,
      `gain=${data.gain || 0}`, `skip=${data.skipped || 0}`, data.note ? '| ' + data.note : '');
  }
}

function closeScrollHud() {
  if (scrollHud && !scrollHud.isDestroyed()) scrollHud.destroy();
  scrollHud = null;
  closeScrollPreview();
}

/* ------------------------------------------------------------------ */
/* 录屏 / 录音                                                         */
/* ------------------------------------------------------------------ */
let recordWin = null;
let recordBar = null;
let recordAnnoWin = null;
let recordStream = null;
let recordFile = null;
let recordState = 'idle';           // idle | starting | recording | paused | stopping
let recordStartedAt = 0;
let recordCursorTimer = null;
let recordStopTimer = null;
let recordStreamPaused = false;
let recordChunkPending = 0;
let lastRecordMeta = null;
let recordDisplay = null;
let recordMode = 'video';           // video | audio
let recordMouseProc = null;         // bin/grab --mouse-stream（录制期间临时进程）
let recordMouseLeft = false;
let recordMouseRight = false;
let gifJob = null;                  // 当前 GIF 导出任务
let gifWin = null;                  // GIF 导出进度窗
let recordRegion = null;            // 当前录制区域（display 坐标）
let recordCameraEnabled = false;    // 本次录制是否开启摄像头浮层
let keyDisplayEnabled = false;      // 本次录制是否开启按键浮层
let keyOverlayWin = null;
let keyOverlayReady = false;
let keyTapProc = null;
let keyTapBuf = '';
let keyDisplayKeys = [];            // [{id,text,timer}]
let keyDisplaySeq = 0;
let keyDisplayEpoch = 0;             // 每次停止 +1，防止异步启动在停止后“复活”
let keyPermissionWin = null;
let keyPermissionPromise = null;
let keyPermissionResolve = null;
let keyPermissionPoll = null;
let keyPermissionOpenedAt = 0;

function cameraConfig() {
  const c = (settings.get().record || {}).camera || {};
  const size = Math.max(0.08, Math.min(0.45, Number(c.size) || 0.22));
  return {
    enabled: c.enabled === true,
    size,
    corner: c.corner === 'rounded' ? 'rounded' : 'circle',
    mirror: c.mirror !== false,
    deviceId: typeof c.deviceId === 'string' ? c.deviceId : ''
  };
}

function recordBarState() {
  if (recordBar && !recordBar.isDestroyed()) {
    recordBar.webContents.send('bar:state', {
      state: recordState, mode: recordMode,
      keys: keyDisplayEnabled, camera: recordCameraEnabled
    });
  }
}

function stopRecordMouseStream() {
  const p = recordMouseProc;
  recordMouseProc = null;
  recordMouseLeft = false;
  recordMouseRight = false;
  if (p && !p.killed) { try { p.kill(); } catch (_) {} }
}

function startRecordMouseStream() {
  stopRecordMouseStream();
  const bin = path.join(ROOT, '..', 'bin', 'grab');
  if (!fs.existsSync(bin)) {
    logLine('[record] mouse stream 不可用：bin/grab 缺失，继续无涟漪');
    return;
  }
  let p;
  try {
    p = spawn(bin, ['--mouse-stream'], { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    logLine('[record] mouse stream 启动失败，继续无涟漪', String((e && e.message) || e));
    return;
  }
  recordMouseProc = p;
  let buf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line === 'L1') recordMouseLeft = true;
      else if (line === 'L0') recordMouseLeft = false;
      else if (line === 'R1') recordMouseRight = true;
      else if (line === 'R0') recordMouseRight = false;
    }
  });
  p.on('error', (e) => {
    if (recordMouseProc === p) recordMouseProc = null;
    recordMouseLeft = false;
    recordMouseRight = false;
    logLine('[record] mouse stream 启动失败，继续无涟漪', String((e && e.message) || e));
  });
  p.on('exit', (code, sig) => {
    if (recordMouseProc === p) {
      recordMouseProc = null;
      recordMouseLeft = false;
      recordMouseRight = false;
    }
    if (recordState !== 'idle') {
      logLine('[record] mouse stream 已退出，继续无涟漪', `code=${code}`, `signal=${sig}`);
    }
  });
}

function keytapBin() {
  return path.join(ROOT, '..', 'bin', 'keytap');
}

/* 输入监控授权：keytap --preflight 只读检查，不会弹系统框 */
function runKeytapPreflight() {
  return new Promise((resolve) => {
    const bin = keytapBin();
    if (!fs.existsSync(bin)) { resolve(false); return; }
    let done = false;
    let timer = null;
    const finish = (v) => {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      resolve(!!v);
    };
    let p;
    try {
      p = spawn(bin, ['--preflight'], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (_) { finish(false); return; }
    let out = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (c) => { out += c; });
    p.on('error', () => finish(false));
    p.on('exit', () => finish(/preflight=1/.test(out)));
    timer = setTimeout(() => {
      try { p.kill(); } catch (_) {}
      finish(false);
    }, 2500);
  });
}

function keyPermissionAppPath() {
  try {
    const exe = app.getPath('exe');
    return path.resolve(path.dirname(exe), '../..');
  } catch (_) {
    return '/Applications/myShot.app';
  }
}

function sendKeyPermissionStatus(payload) {
  if (keyPermissionWin && !keyPermissionWin.isDestroyed()) {
    keyPermissionWin.webContents.send('keypermission:status', payload || {});
  }
}

function finishKeyPermission(granted) {
  if (keyPermissionPoll) { clearInterval(keyPermissionPoll); keyPermissionPoll = null; }
  const win = keyPermissionWin;
  const resolve = keyPermissionResolve;
  keyPermissionResolve = null;
  if (win && !win.isDestroyed()) {
    sendKeyPermissionStatus({ granted: !!granted, checking: false, slow: false });
    setTimeout(() => {
      if (!win.isDestroyed()) win.close();
    }, granted ? 700 : 0);
  }
  if (resolve) resolve(!!granted);
}

function startKeyPermissionPoll() {
  if (keyPermissionPoll) clearInterval(keyPermissionPoll);
  keyPermissionPoll = setInterval(async () => {
    if (!keyPermissionWin || keyPermissionWin.isDestroyed()) return;
    if (await runKeytapPreflight()) {
      finishKeyPermission(true);
      return;
    }
    sendKeyPermissionStatus({
      granted: false,
      checking: false,
      slow: Date.now() - keyPermissionOpenedAt > 8000
    });
  }, 1200);
}

function openKeyPermission() {
  if (keyPermissionPromise) {
    if (keyPermissionWin && !keyPermissionWin.isDestroyed()) presentWin(keyPermissionWin);
    return keyPermissionPromise;
  }
  keyPermissionOpenedAt = Date.now();
  keyPermissionPromise = new Promise((resolve) => {
    keyPermissionResolve = resolve;
    const win = new BrowserWindow({
      width: 580, height: 520, resizable: false, minimizable: false, maximizable: false,
      show: false, title: '开启按键显示', alwaysOnTop: true,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true }
    });
    keyPermissionWin = win;
    win.setMenuBarVisibility(false);
    win.loadFile(HTML('key-permission.html'));
    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) return;
      win.webContents.send('keypermission:init', { appPath: keyPermissionAppPath() });
      presentWin(win);
      startKeyPermissionPoll();
      keyCheckNow();
    });
    win.on('closed', () => {
      if (keyPermissionWin === win) keyPermissionWin = null;
      if (keyPermissionPoll) { clearInterval(keyPermissionPoll); keyPermissionPoll = null; }
      const pending = keyPermissionResolve;
      keyPermissionResolve = null;
      keyPermissionPromise = null;
      if (pending) pending(false);
    });
  });
  return keyPermissionPromise;
}

async function keyCheckNow() {
  const win = keyPermissionWin;
  if (!win || win.isDestroyed()) return runKeytapPreflight();
  sendKeyPermissionStatus({ granted: false, checking: true, slow: false });
  const ok = await runKeytapPreflight();
  if (ok) { finishKeyPermission(true); return true; }
  sendKeyPermissionStatus({
    granted: false,
    checking: false,
    slow: Date.now() - keyPermissionOpenedAt > 8000
  });
  return false;
}

async function ensureKeyAccess() {
  if (await runKeytapPreflight()) return true;
  return openKeyPermission();
}

function openInputMonitoringSettings() {
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent');
}

function restartMyShot() {
  try { app.relaunch(); } catch (_) {}
  app.isQuiting = true;
  app.exit(0);
}

function keyOverlayBounds() {
  const d = recordDisplay || screen.getPrimaryDisplay();
  const r = recordRegion || { x: 0, y: 0, w: d.bounds.width, h: d.bounds.height };
  const s = settings.get().record || {};
  const size = Math.max(28, Math.min(96, Number(s.keySize) || 60));
  const max = Math.max(1, Math.min(6, Number(s.keyMax) || 3));
  // 键帽宽度随文字伸展（如 Space / PageDown），按 1.9 倍预留，避免最后一枚被窗口裁掉
  const need = max * size * 1.9 + Math.max(0, max - 1) * 8 + 20;
  const w = Math.min(Math.max(200, d.bounds.width - 20), need);
  const h = size + 20;
  let x = d.bounds.x + r.x + 10;
  let y = d.bounds.y + r.y + r.h - h - 10;
  x = Math.max(d.bounds.x, Math.min(x, d.bounds.x + d.bounds.width - w));
  y = Math.max(d.bounds.y, Math.min(y, d.bounds.y + d.bounds.height - h));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

function createKeyOverlayWindow() {
  if (keyOverlayWin && !keyOverlayWin.isDestroyed()) return keyOverlayWin;
  const b = keyOverlayBounds();
  keyOverlayWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
    skipTaskbar: true, alwaysOnTop: true, focusable: false, show: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, backgroundThrottling: false }
  });
  keyOverlayWin.setAlwaysOnTop(true, 'screen-saver');
  keyOverlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  keyOverlayWin.setIgnoreMouseEvents(true, { forward: true });
  // 不调用 setContentProtection：浮层必须被录进画面
  keyOverlayWin.loadFile(HTML('keyoverlay.html'));
  keyOverlayWin.webContents.once('did-finish-load', () => {
    if (!keyOverlayWin || keyOverlayWin.isDestroyed()) return;
    keyOverlayReady = true;
    sendKeyOverlayUpdate();
    if (recordState === 'recording') keyOverlayWin.showInactive();
  });
  keyOverlayWin.on('closed', () => {
    keyOverlayWin = null;
    keyOverlayReady = false;
  });
  return keyOverlayWin;
}

function sendKeyOverlayUpdate() {
  if (!keyOverlayReady || !keyOverlayWin || keyOverlayWin.isDestroyed()) return;
  const s = settings.get().record || {};
  keyOverlayWin.webContents.send('keyoverlay:update', {
    keys: keyDisplayKeys.map((k) => ({ id: k.id, text: k.text })),
    size: Math.max(28, Math.min(96, Number(s.keySize) || 60))
  });
}

function showKeyOverlay() {
  if (keyOverlayWin && !keyOverlayWin.isDestroyed()) keyOverlayWin.showInactive();
}

function hideKeyOverlay() {
  if (keyOverlayWin && !keyOverlayWin.isDestroyed()) keyOverlayWin.hide();
}

function clearKeyDisplay() {
  for (const k of keyDisplayKeys) clearTimeout(k.timer);
  keyDisplayKeys = [];
  sendKeyOverlayUpdate();
}

function stopKeyDisplay() {
  keyDisplayEpoch += 1;
  clearKeyDisplay();
  const p = keyTapProc;
  keyTapProc = null;
  if (p && !p.killed) { try { p.kill(); } catch (_) {} }
  if (keyOverlayWin && !keyOverlayWin.isDestroyed()) keyOverlayWin.destroy();
  keyOverlayWin = null;
  keyOverlayReady = false;
  keyDisplayEnabled = false;
  recordBarState();
}

function pushKeyDisplay(keycode, flags, repeat) {
  if (recordState !== 'recording') return;
  const s = settings.get().record || {};
  if (s.keyNoRepeat && repeat) return;
  const f = formatKey(keycode, flags);
  if (!f) return;
  if (s.keyOnlyShortcuts && !f.shortcut) return;
  const max = Math.max(1, Math.min(6, Number(s.keyMax) || 3));
  const delayMs = Math.max(0.3, Math.min(10, Number(s.keyDelay) || 1.5)) * 1000;
  const existing = keyDisplayKeys.find((k) => k.text === f.text);
  if (existing) {
    clearTimeout(existing.timer);
    keyDisplayKeys = keyDisplayKeys.filter((k) => k !== existing);
  }
  const item = { id: ++keyDisplaySeq, text: f.text, timer: null };
  item.timer = setTimeout(() => {
    keyDisplayKeys = keyDisplayKeys.filter((k) => k !== item);
    sendKeyOverlayUpdate();
  }, delayMs);
  keyDisplayKeys.unshift(item);
  while (keyDisplayKeys.length > max) {
    const drop = keyDisplayKeys.pop();
    clearTimeout(drop.timer);
  }
  sendKeyOverlayUpdate();
}

function onKeyTapLine(line) {
  if (process.env.KEYS_LIVE) logLine('[keysrec] raw', line);
  const m = /^([DUF])\s+(\d+)\s+(\d+)(?:\s+repeat=(\d+))?\s*$/.exec(line);
  if (!m || m[1] !== 'D') return;
  pushKeyDisplay(Number(m[2]), Number(m[3]), m[4] === '1');
}

async function startKeyDisplay() {
  if (recordMode !== 'video' || !recordWin || recordWin.isDestroyed()) return false;
  if (keyTapProc) { keyDisplayEnabled = true; recordBarState(); return true; }
  if (!keyDisplayEnabled) return false;
  const epoch = keyDisplayEpoch;
  const ok = await runKeytapPreflight();
  // 等待 preflight 期间用户可能关掉开关或结束录制，别让浮层“复活”
  if (epoch !== keyDisplayEpoch || !keyDisplayEnabled || recordState === 'idle') return false;
  if (!ok) {
    keyDisplayEnabled = false;
    recordBarState();
    logLine('[keys] 未授权输入监控，按键浮层未启动');
    try {
      new Notification({
        title: '按键浮层未开启',
        body: '需要在 系统设置 › 隐私与安全性 › 输入监控 中允许 myShot。录制不受影响。'
      }).show();
    } catch (_) {}
    return false;
  }
  const bin = keytapBin();
  if (!fs.existsSync(bin)) {
    keyDisplayEnabled = false;
    recordBarState();
    logLine('[keys] bin/keytap 缺失，按键浮层未启动');
    return false;
  }
  createKeyOverlayWindow();
  let p;
  try {
    p = spawn(bin, ['--listen'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    keyDisplayEnabled = false;
    recordBarState();
    logLine('[keys] keytap 启动失败', String((e && e.message) || e));
    return false;
  }
  if (epoch !== keyDisplayEpoch) {
    try { p.kill(); } catch (_) {}
    return false;
  }
  keyTapProc = p;
  keyTapBuf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (chunk) => {
    keyTapBuf += chunk;
    let nl;
    while ((nl = keyTapBuf.indexOf('\n')) >= 0) {
      const line = keyTapBuf.slice(0, nl).trim();
      keyTapBuf = keyTapBuf.slice(nl + 1);
      if (line) onKeyTapLine(line);
    }
  });
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', (d) => {
    const t = String(d).trim();
    if (t) logLine('[keys]', t);
  });
  p.on('error', (e) => {
    if (keyTapProc === p) keyTapProc = null;
    logLine('[keys] keytap 启动失败', String((e && e.message) || e));
    stopKeyDisplay();
  });
  p.on('exit', (code, sig) => {
    const expected = keyTapProc !== p;
    if (keyTapProc === p) keyTapProc = null;
    if (!expected && recordState !== 'idle') {
      logLine('[keys] keytap 已退出', 'code=' + code, 'signal=' + sig);
      stopKeyDisplay();
    }
  });
  keyDisplayEnabled = true;
  recordBarState();
  logLine('[keys] 按键浮层已启动');
  return true;
}

async function toggleRecordKeys() {
  if (!recordWin || recordWin.isDestroyed()) return false;
  if (keyDisplayEnabled) { stopKeyDisplay(); return false; }
  const ok = await ensureKeyAccess();
  if (!ok) {
    logLine('[keys] 用户取消授权，按键浮层未开启');
    return false;
  }
  // 授权期间录制可能已经结束，别再起浮层
  if (!recordWin || recordWin.isDestroyed()) return false;
  keyDisplayEnabled = true;
  const started = await startKeyDisplay();
  if (!started) {
    keyDisplayEnabled = false;
    recordBarState();
  }
  return keyDisplayEnabled;
}

function toggleRecordCamera() {
  if (!recordWin || recordWin.isDestroyed() || recordMode !== 'video') return false;
  const next = !recordCameraEnabled;
  recordCameraEnabled = next;
  const cam = { ...cameraConfig(), enabled: next };
  recordWin.webContents.send('recorder:camera', { enabled: next, camera: cam });
  recordBarState();
  logLine('[camera] 录制中切换', next ? '开' : '关');
  return next;
}

function createRecordBar() {
  if (recordBar && !recordBar.isDestroyed()) return;
  const d = screen.getPrimaryDisplay();
  const w = 302, h = 56;
  recordBar = new BrowserWindow({
    x: Math.round(d.workArea.x + d.workArea.width / 2 - w / 2),
    y: Math.round(d.workArea.y + 12),
    width: w, height: h,
    frame: false, transparent: true, hasShadow: false, resizable: false,
    movable: true, skipTaskbar: true, alwaysOnTop: true, show: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, backgroundThrottling: false }
  });
  recordBar.setAlwaysOnTop(true, 'screen-saver');
  recordBar.setContentProtection(true);
  recordBar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  recordBar.loadFile(HTML('record-bar.html'));
  recordBar.webContents.once('did-finish-load', () => {
    if (!recordBar || recordBar.isDestroyed()) return;
    recordBar.webContents.send('bar:init', {
      state: recordState, mode: recordMode,
      keys: keyDisplayEnabled, camera: recordCameraEnabled
    });
    recordBar.showInactive();
  });
  recordBar.on('closed', () => {
    recordBar = null;
    if (recordWin) cancelRecording();     // 关掉控制条视为取消，避免后台一直录
  });
}

async function pickScreenSource(displayId) {
  const d = screen.getAllDisplays().find((v) => String(v.id) === String(displayId)) || screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 16, height: 16 }
  });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
  return { src, display: d };
}

async function startRecording(opts = {}) {
  if (recordWin || recordState !== 'idle') return false;
  stopRecordMouseStream();
  const s = settings.get();
  recordMode = opts.mode === 'audio' ? 'audio' : 'video';
  keyDisplayEnabled = recordMode === 'video' && s.record.showKeys === true;
  const camCfg = cameraConfig();
  recordCameraEnabled = recordMode === 'video' && camCfg.enabled;
  recordRegion = null;
  // 先让控制条以「准备中」出现（~150ms），别让用户对着静止屏幕等 getDisplayMedia 起流
  recordState = 'starting';
  createRecordBar();
  recordBarState();
  // 录制窗口的加载（~150ms）和找屏幕源（~300ms）互不依赖，并行跑省掉一段等待
  const pendingWin = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  const pendingLoad = pendingWin.loadFile(HTML('recorder.html'));
  // 延时开录：窗口加载正好和倒计时并行，用户有时间切到要录的界面
  const delay = Math.min(30, Math.max(0, Number(s.record.delay) || 0));
  if (delay > 0) await runCountdown(delay);
  const { src, display } = await pickScreenSource(opts.displayId);
  if (!src) {
    if (!pendingWin.isDestroyed()) pendingWin.destroy();
    recordState = 'idle';
    keyDisplayEnabled = false;
    recordCameraEnabled = false;
    recordRegion = null;
    if (recordBar && !recordBar.isDestroyed()) recordBar.destroy();
    recordBar = null;
    permissionHint();
    return false;
  }

  const dir = ensureDir(path.join(s.saveDir, recordMode === 'audio' ? 'recordings' : 'recordings'));
  const ext = recordMode === 'audio' ? 'wav' : 'webm';
  recordFile = path.join(dir, `myShot_${recordMode === 'audio' ? 'Audio' : 'Record'}_${stamp()}.${ext}`);
  recordStream = fs.createWriteStream(recordFile);
  recordStreamPaused = false;
  recordChunkPending = 0;
  recordStream.on('drain', () => {
    recordChunkPending = 0;
    if (!recordStreamPaused) return;
    recordStreamPaused = false;
    if (recordWin && !recordWin.isDestroyed()) recordWin.webContents.send('recorder:backpressure', { paused: false });
  });

  recordWin = pendingWin;
  await pendingLoad;

  // 渲染进程崩溃/窗口被意外关闭时也要收尾，否则 recordWin 永久非空 → 再也开不了录
  const thisWin = recordWin;
  const abortRecording = () => {
    if (recordWin !== thisWin) return;
    recordWin = null;
    if (recordState !== 'idle') {
      logLine('[record] 录制窗口异常退出，强制收尾');
      finishRecording(false);
    }
  };
  thisWin.on('closed', abortRecording);
  thisWin.webContents.on('render-process-gone', abortRecording);

  const region = opts.region || { x: 0, y: 0, w: display.bounds.width, h: display.bounds.height };
  recordRegion = region;
  recordState = 'starting';
  recordWin.webContents.send('recorder:init', {
    mode: recordMode,
    sourceId: src.id,
    region,
    displayBounds: display.bounds,
    scaleFactor: display.scaleFactor,
    fps: s.record.fps,
    bitrate: s.record.bitrate,
    quality: s.record.quality,
    scale: s.record.scale,
    mic: s.record.mic,
    systemAudio: !!s.record.systemAudio,
    showCursor: s.record.showCursor !== false,
    showClick: s.record.showClick !== false,
    camera: { ...camCfg, enabled: recordCameraEnabled }
  });
  recordDisplay = display;
  recordBarState();

  // 鼠标按键流：和光标采样分开，8–16ms 才能抓到 <40ms 的快速单击；
  // helper 起不来/被 kill 时只是没有涟漪，录制照常继续。
  if (recordMode === 'video') startRecordMouseStream();

  // 光标位置采样：供录制器把光标高亮"烧"进画面；12ms 同时覆盖点击边沿
  if (recordCursorTimer) clearInterval(recordCursorTimer);
  recordCursorTimer = setInterval(() => {
    if (!recordWin || recordWin.isDestroyed()) return;
    if (recordState !== 'recording' || !recordDisplay) return;
    try {
      const pt = screen.getCursorScreenPoint();
      const down = recordMouseLeft || recordMouseRight;
      recordWin.webContents.send('recorder:cursor', {
        x: pt.x - recordDisplay.bounds.x,
        y: pt.y - recordDisplay.bounds.y,
        down,
        button: recordMouseRight ? 1 : 0
      });
    } catch (_) {}
  }, 12);
  return true;
}

function finishRecording(discard = false) {
  const file = recordFile;
  const mode = recordMode;
  if (recordStopTimer) { clearTimeout(recordStopTimer); recordStopTimer = null; }
  // 先把引用摘掉再 destroy：destroy 会同步触发 'closed' → abortRecording，
  // 那时若 recordWin 还指向同一个窗口，就会递归再收尾一次（重复转码 + 重复入库）
  const closingWin = recordWin;
  recordWin = null;
  if (closingWin && !closingWin.isDestroyed()) closingWin.destroy();
  if (recordBar && !recordBar.isDestroyed()) recordBar.destroy();
  recordBar = null;
  if (recordAnnoWin && !recordAnnoWin.isDestroyed()) recordAnnoWin.destroy();
  recordAnnoWin = null;
  recordState = 'idle';

  if (recordCursorTimer) { clearInterval(recordCursorTimer); recordCursorTimer = null; }
  stopRecordMouseStream();
  stopKeyDisplay();
  recordCameraEnabled = false;
  recordRegion = null;
  const stream = recordStream;
  recordStream = null;
  const done = () => finalizeRecording(file, mode, discard);
  if (stream) {
    try { stream.end(done); } catch (_) { done(); }
  } else {
    done();
  }
}

const FFMPEG_BIN = path.join(ROOT, '..', 'bin', 'ffmpeg');

/* 录屏落盘后转 mp4：webm 微信/QuickTime 都不认，统一转成 mp4 */
function transcodeToMp4(webm) {
  return new Promise((resolve) => {
    if (!fs.existsSync(FFMPEG_BIN)) return resolve(null);
    const out = webm.replace(/\.webm$/i, '.mp4');
    const args = [
      '-y', '-loglevel', 'error', '-i', webm,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-c:a', 'aac', '-b:a', '128k',
      out
    ];
    execFile(FFMPEG_BIN, args, { timeout: 10 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 }, (err) => {
      if (err) { console.warn('[mp4] transcode failed', err.message); return resolve(null); }
      let sz = 0;
      try { sz = fs.statSync(out).size; } catch (_) {}
      resolve(sz > 1024 ? out : null);
    });
  });
}

/* GIF 导出：录后单遍 palettegen/paletteuse，不重录、不改源文件 */
function gifOutputPath(src) {
  const base = src.replace(/\.[^.\\/]+$/, '');
  let out = base + '.gif';
  let i = 1;
  while (fs.existsSync(out)) out = `${base}-${i++}.gif`;
  return out;
}

/* 用 ffmpeg -i 的 stderr 读时长（不引入 ffprobe） */
function mediaDuration(src) {
  return new Promise((resolve) => {
    if (!fs.existsSync(FFMPEG_BIN)) return resolve(0);
    let p;
    try {
      p = spawn(FFMPEG_BIN, ['-hide_banner', '-i', src], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (_) { return resolve(0); }
    let err = '';
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, 5000);
    p.stderr.on('data', (buf) => {
      err += buf.toString();
      if (err.length > 20000) err = err.slice(-20000);
    });
    p.on('error', () => { clearTimeout(timer); resolve(0); });
    p.on('close', () => {
      clearTimeout(timer);
      const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      resolve(m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0);
    });
  });
}

function gifProgressHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;height:100%;background:#1c1c1e;color:#f5f5f7;font:13px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;user-select:none}
    .wrap{padding:16px 18px}
    .title{font-weight:600;font-size:13px}
    .sub{color:#98989d;font-size:12px;margin-top:2px;height:16px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .track{height:8px;background:#3a3a3c;border-radius:4px;overflow:hidden;margin:12px 0 9px}
    .bar{height:100%;width:0;background:#0a84ff;border-radius:4px;transition:width .15s ease}
    .row{display:flex;align-items:center;justify-content:space-between}
    #pct{color:#98989d;font-variant-numeric:tabular-nums}
    button{font:inherit;padding:4px 12px;border-radius:6px;border:1px solid #48484a;background:#2c2c2e;color:#f5f5f7;cursor:pointer}
    button:hover{background:#3a3a3c}
  </style></head><body><div class="wrap">
    <div class="title">正在导出 GIF</div>
    <div class="sub" id="sub">准备中…</div>
    <div class="track"><div class="bar" id="bar"></div></div>
    <div class="row"><span id="pct">0%</span><button id="cancel">取消</button></div>
  </div><script>
    document.getElementById('cancel').onclick = () => {
      try { window.api.gifCancel(); } catch (_) { window.close(); }
    };
  </script></body></html>`;
}

function createGifProgressWindow() {
  closeGifProgress();
  const d = screen.getPrimaryDisplay();
  const w = 360, h = 132;
  const win = new BrowserWindow({
    x: Math.round(d.workArea.x + d.workArea.width / 2 - w / 2),
    y: Math.round(d.workArea.y + d.workArea.height / 2 - h / 2),
    width: w, height: h,
    frame: false, transparent: false, resizable: false, minimizable: false,
    maximizable: false, skipTaskbar: true, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
    }
  });
  gifWin = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(gifProgressHtml()));
  win.once('ready-to-show', () => { if (!win.isDestroyed()) { win.show(); try { app.focus({ steal: true }); } catch (_) {} } });
  win.on('closed', () => {
    if (gifWin === win) gifWin = null;
    if (gifJob && !gifJob.done && !gifJob.canceled) cancelGifExport();
  });
  return win;
}

function setGifProgress(pct, label) {
  const n = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  if (!gifWin || gifWin.isDestroyed()) return;
  const js = `(() => {
    const b = document.getElementById('bar'); if (b) b.style.width = '${n}%';
    const p = document.getElementById('pct'); if (p) p.textContent = '${n}%';
    const s = document.getElementById('sub'); if (s) s.textContent = ${JSON.stringify(String(label || ''))};
  })()`;
  gifWin.webContents.executeJavaScript(js).catch(() => {});
}

function closeGifProgress() {
  const w = gifWin;
  gifWin = null;
  if (w && !w.isDestroyed()) w.destroy();
}

function cancelGifExport() {
  if (!gifJob || gifJob.done) return false;
  gifJob.canceled = true;
  setGifProgress(0, '正在取消…');
  try { gifJob.child.kill('SIGTERM'); } catch (_) {}
  setTimeout(() => {
    if (gifJob && gifJob.child && !gifJob.done) {
      try { gifJob.child.kill('SIGKILL'); } catch (_) {}
    }
  }, 1500);
  return true;
}

function exportGif(src, opts = {}) {
  const silent = !!opts.silent;
  return new Promise((resolve) => {
    if (gifJob) {
      if (!silent) alert({ type: 'info', title: 'GIF 导出', message: '正在导出，请稍候', detail: '等当前任务完成或取消后再试。' });
      return resolve({ ok: false, error: 'busy' });
    }
    if (!src || !fs.existsSync(src)) {
      if (!silent) alert({ type: 'warning', title: 'GIF 导出', message: '找不到要导出的视频', detail: '先录一段视频，再点「导出为 GIF…」。' });
      return resolve({ ok: false, error: 'missing-source' });
    }
    if (!fs.existsSync(FFMPEG_BIN)) {
      if (!silent) alert({ type: 'error', title: 'GIF 导出失败', message: '缺少内置 ffmpeg', detail: '请重新构建/安装 myShot，确认 bin/ffmpeg 存在。' });
      return resolve({ ok: false, error: 'missing-ffmpeg' });
    }
    const out = opts.out || gifOutputPath(src);
    const started = Date.now();
    if (!silent) {
      createGifProgressWindow();
      setGifProgress(0, '准备中…');
    }
    // 先占住任务：用户在「准备中」阶段点取消/关窗时也能停下
    gifJob = { child: null, out, src, started, duration: 0, canceled: false, done: false, silent };
    mediaDuration(src).then((duration) => {
      if (!gifJob || gifJob.canceled) {
        gifJob = null;
        closeGifProgress();
        return resolve({ ok: false, error: 'cancelled' });
      }
      gifJob.duration = duration;
      const filter = 'fps=10,scale=1280:-2:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer:bayer_scale=3';
      const args = [
        '-y', '-hide_banner', '-loglevel', 'error', '-i', src,
        '-lavfi', filter, '-loop', '0', '-an', '-progress', 'pipe:1', out
      ];
      let child;
      try {
        child = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        if (gifJob) { gifJob.done = true; gifJob = null; }
        if (!silent) { closeGifProgress(); alert({ type: 'error', title: 'GIF 导出失败', message: '无法启动 ffmpeg', detail: String(e.message || e) }); }
        return resolve({ ok: false, error: String(e.message || e) });
      }
      gifJob.child = child;
      let err = '';
      let lastPct = 0;
      child.stdout.on('data', (buf) => {
        const lines = buf.toString().split(/\r?\n/);
        for (const line of lines) {
          const m = /^(?:out_time_us|out_time_ms)=(\d+)/.exec(line.trim());
          if (!m) continue;
          const sec = Number(m[1]) / 1e6;
          const pct = duration > 0 ? Math.min(99, Math.round(sec / duration * 100)) : Math.min(99, lastPct + 1);
          if (pct > lastPct) {
            lastPct = pct;
            if (!silent) setGifProgress(pct, '正在编码…');
          }
        }
      });
      child.stderr.on('data', (buf) => {
        err += buf.toString();
        if (err.length > 20000) err = err.slice(-20000);
      });
      child.on('error', (e) => {
        if (gifJob && gifJob.child === child) gifJob.done = true;
        if (!silent) { closeGifProgress(); alert({ type: 'error', title: 'GIF 导出失败', message: 'ffmpeg 启动失败', detail: String(e.message || e) }); }
        gifJob = null;
        resolve({ ok: false, error: String(e.message || e) });
      });
      child.on('close', (code) => {
        const job = gifJob;
        if (!job || job.child !== child) return resolve({ ok: false, error: 'cancelled' });
        const canceled = job.canceled;
        job.done = true;
        let size = 0;
        try { size = fs.statSync(out).size; } catch (_) {}
        if (canceled || code !== 0 || size < 1024) {
          try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch (_) {}
          if (!silent) {
            closeGifProgress();
            if (!canceled) alert({ type: 'error', title: 'GIF 导出失败', message: 'ffmpeg 没有生成有效 GIF', detail: (err.trim() || ('退出码 ' + code)).slice(-1200) });
          }
          gifJob = null;
          return resolve({ ok: false, error: canceled ? 'cancelled' : (err.trim() || ('ffmpeg exit ' + code)) });
        }
        gifJob = null;
        if (!silent) {
          setGifProgress(100, '完成');
          setTimeout(() => closeGifProgress(), 350);
          try {
            new Notification({
              title: 'GIF 已导出',
              body: path.basename(out) + ' · ' + (size / 1048576).toFixed(1) + ' MB'
            }).show();
          } catch (_) {}
          shell.showItemInFolder(out);
        }
        resolve({ ok: true, out, size, ms: Date.now() - started, duration });
      });
    });
  });
}

function exportLastGif() {
  if (gifJob) {
    alert({ type: 'info', title: 'GIF 导出', message: '正在导出，请稍候', detail: '等当前任务完成或取消后再试。' });
    return;
  }
  const src = lastVideoPath;
  if (!src || !fs.existsSync(src)) {
    alert({ type: 'info', title: 'GIF 导出', message: '还没有可导出的录屏', detail: '先录一段视频，再点「导出为 GIF…」。' });
    return;
  }
  exportGif(src);
}

async function finalizeVideo(file) {
  const keepWebm = settings.get().record && settings.get().record.keepWebm;
  const mp4 = await transcodeToMp4(file);
  if (!mp4) {
    lastSavedPath = file;
    lastVideoPath = file;
    refreshTrayMenu();
    shell.showItemInFolder(file);
    return file;
  }
  lastSavedPath = mp4;
  lastVideoPath = mp4;
  refreshTrayMenu();
  if (!keepWebm) { try { fs.unlinkSync(file); } catch (_) {} }
  try {
    new Notification({
      title: '录屏已保存',
      body: path.basename(mp4) + '（MP4，可直接发微信）'
    }).show();
  } catch (_) {}
  if (settings.get().record && settings.get().record.autoOpen) {
    shell.openPath(mp4);                     // 录制结束后自动打开成片
  } else {
    shell.showItemInFolder(mp4);
  }
  return mp4;
}

function finalizeRecording(file, mode, discard) {
  recordFile = null;
  if (!file) return null;

  // 录音是流式写入的 WAV，收尾时回填 RIFF/data 长度
  if (mode === 'audio') {
    try {
      const size = fs.statSync(file).size;
      const fd = fs.openSync(file, 'r+');
      // 不假定头一定是 44 字节：按 chunk 结构找 data 段，找不到再退回 44
      const head = Buffer.alloc(Math.min(256, size));
      fs.readSync(fd, head, 0, head.length, 0);
      const dataIdx = head.indexOf(Buffer.from('data'));
      const dataOffset = dataIdx >= 0 ? dataIdx + 8 : 44;
      const dataLen = Math.max(0, size - dataOffset);
      const b = Buffer.alloc(4);
      b.writeUInt32LE(36 + dataLen, 0);
      fs.writeSync(fd, b, 0, 4, 4);
      if (dataIdx >= 0) {
        b.writeUInt32LE(dataLen, 0);
        fs.writeSync(fd, b, 0, 4, dataIdx + 4);
      }
      fs.closeSync(fd);
    } catch (e) {
      console.warn('[record] wav header patch failed', e.message);
    }
  }

  let size = 0;
  try { size = fs.statSync(file).size; } catch (_) {}
  if (discard || size < 1024) {
    try { fs.unlinkSync(file); } catch (_) {}
    return null;
  }
  // 视频默认转 mp4（渲染进程录的是 webm，系统里没有能直接播/发的）
  if (mode === 'video' && settings.get() && settings.get().record
      && settings.get().record.convertMp4 !== false) {
    finalizeVideo(file);       // 后台转码，转完再提示 + 定位
    return file;
  }
  lastSavedPath = file;
  if (mode === 'video') { lastVideoPath = file; refreshTrayMenu(); }
  shell.showItemInFolder(file);
  return file;
}

function stopRecording() {
  if (!recordWin || recordWin.isDestroyed()) return false;
  if (recordStartedAt) {
    console.log('[record] captured', ((Date.now() - recordStartedAt) / 1000).toFixed(2) + 's');
    recordStartedAt = 0;
  }
  recordState = 'stopping';
  recordBarState();
  recordWin.webContents.send('recorder:stop');
  // 兜底：渲染进程崩溃/不响应时不能永远卡在 stopping，否则之后再也开不了录
  if (recordStopTimer) clearTimeout(recordStopTimer);
  recordStopTimer = setTimeout(() => {
    recordStopTimer = null;
    if (recordState === 'stopping') {
      logLine('[record] stop 超时，强制收尾');
      finishRecording(false);
    }
  }, 5000);
  return true;
}

function cancelRecording() {
  if (!recordWin || recordWin.isDestroyed()) return false;
  recordWin.webContents.send('recorder:cancel');
  setTimeout(() => finishRecording(true), 220);
  return true;
}

function toggleRecordPause() {
  if (!recordWin || recordWin.isDestroyed()) return false;
  if (recordState === 'recording') {
    recordWin.webContents.send('recorder:pause');
    recordState = 'paused';
    clearKeyDisplay();
    hideKeyOverlay();
  } else if (recordState === 'paused') {
    recordWin.webContents.send('recorder:resume');
    recordState = 'recording';
    showKeyOverlay();
  } else {
    return false;
  }
  recordBarState();
  return true;
}

function toggleRecordAnnotate() {
  if (recordAnnoWin && !recordAnnoWin.isDestroyed()) {
    recordAnnoWin.destroy();
    recordAnnoWin = null;
    return false;
  }
  const d = screen.getPrimaryDisplay();
  recordAnnoWin = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    frame: false, transparent: true, hasShadow: false, resizable: false, movable: false,
    skipTaskbar: true, alwaysOnTop: true, show: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true }
  });
  recordAnnoWin.setAlwaysOnTop(true, 'screen-saver');
  recordAnnoWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  recordAnnoWin.loadFile(HTML('record-annotate.html'));
  recordAnnoWin.webContents.once('did-finish-load', () => {
    if (!recordAnnoWin || recordAnnoWin.isDestroyed()) return;
    recordAnnoWin.webContents.send('recanno:init', { settings: settings.get() });
    recordAnnoWin.showInactive();
  });
  recordAnnoWin.on('closed', () => { recordAnnoWin = null; });
  return true;
}

/* ------------------------------------------------------------------ */
/* 结果处理                                                            */
/* ------------------------------------------------------------------ */
async function handleOverlayAction(payload) {
  const { action } = payload || {};
  const dataURL = payload && payload.dataURL;
  const tAct = Date.now();
  try {
    const r = await handleOverlayActionInner(payload);
    if (action === 'copy' || action === 'save' || action === 'saveAs' || action === 'saveAndCopy') {
      logLine('[perf] 阶段 出图', action, Date.now() - tAct, 'ms');
    }
    return r;
  } catch (e) {
    logLine('[overlay] action 失败', action, String((e && e.message) || e));
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function handleOverlayActionInner(payload) {
  const { action } = payload || {};
  const dataURL = payload && payload.dataURL;

  if (action === 'cancel') {
    closeOverlays();
    captureSession = null;
    return { ok: true };
  }

  // 从标注工具条的「长截图」按钮进入：沿用当前选区，直接开始滚动采集
  if (action === 'scroll') {
    const sel = payload && payload.sel;
    const displayId = payload && payload.displayId;
    closeOverlays();
    captureSession = null;
    if (!sel || !(sel.w > 2) || !(sel.h > 2)) return { ok: false, error: 'selection too small' };
    setTimeout(() => {
      startCapture('scroll', { presetSel: { x: sel.x, y: sel.y, w: sel.w, h: sel.h }, displayId });
    }, 140);
    return { ok: true };
  }

  if (action === 'copy') {
    await copyToClipboard(dataURL);
    closeOverlays();
    saveHistoryMeta(payload);
    captureSession = null;
    return { ok: true };
  }

  if (action === 'save' || action === 'saveAs') {
    const file = await doSave(dataURL, { as: action === 'saveAs' });
    if (!file) return { ok: false, canceled: true }; // 用户取消保存：保留选区，允许继续编辑
    if (settings.get().saveMethod === 'app') openWithApp(file);
    closeOverlays();
    saveHistoryMeta(payload);
    captureSession = null;
    return { ok: true, file };
  }

  if (action === 'saveAndCopy') {
    await copyToClipboard(dataURL);
    const file = await doSave(dataURL);
    closeOverlays();
    captureSession = null;
    return { ok: true, file };
  }

  if (action === 'pin') {
    clipboard.writeImage(dataURLToNative(dataURL));
    createPinWindow(dataURL, payload.size);
    saveToLibrary(dataURL);
    closeOverlays();
    captureSession = null;
    return { ok: true };
  }

  if (action === 'ocr') {
    closeOverlays();
    const r = await runOCR(dataURL);
    openOCRWindow(r.text || (r.ok ? '（未识别到文字）' : `识别失败：${r.error}`), dataURL);
    captureSession = null;
    return r;
  }

  if (action === 'translate') {
    closeOverlays();
    const r = await runOCR(dataURL);
    const text = (r.text || '').trim();
    if (!text) { openOCRWindow('（未识别到文字，无法翻译）', dataURL); captureSession = null; return r; }
    // 与 translate:text 保持一致：走必应（Google 翻译国内打不开）
    const url = 'https://cn.bing.com/translator?text=' + encodeURIComponent(text) + '&from=auto&to=zh-Hans';
    shell.openExternal(url);
    captureSession = null;
    return { ok: true, text };
  }

  if (action === 'scrollDone') {
    const m = settings.get().saveMethod;
    let file = null;
    if (m === 'clipboard') {
      await copyToClipboard(dataURL);
    } else {
      file = await doSave(dataURL);
    }
    // 长截图几乎总是拿去粘贴（聊天窗口/文档），所以不管设置如何都复制一份，
    // 否则用户按 ⌘V 拿到的还是上一张普通截图
    if (m !== 'clipboard') await copyToClipboard(dataURL);

    const frames = payload.frames || 0;
    const dims = `${payload.w}×${payload.h}`;
    logLine('[scroll] 完成', 'frames=' + frames, dims, file || '(仅剪贴板)');
    try {
      new Notification({
        title: frames > 1 ? `长截图已保存 · ${frames} 帧` : '长截图只拼到 1 帧',
        body: (frames > 1 ? `${dims} · 已复制到剪贴板\n` : '没有滚动到新内容，输出的是选区本身\n')
          + (file ? path.basename(file) : '已复制到剪贴板')
      }).show();
    } catch (_) {}
    if (file) lastSavedPath = file;
    closeOverlays();
    captureSession = null;
    return { ok: true, file };
  }

  if (action === 'reveal' && lastSavedPath) {
    shell.showItemInFolder(lastSavedPath);
    return { ok: true };
  }

  return { ok: false };
}

// 简易历史记录（仅记录元信息，图片本身保存在磁盘）
function saveHistoryMeta(payload) {
  try {
    const f = path.join(app.getPath('userData'), 'history.json');
    let arr = [];
    try { arr = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
    arr.unshift({ at: Date.now(), w: payload.w, h: payload.h, action: payload.action });
    fs.writeFileSync(f, JSON.stringify(arr.slice(0, 300), null, 2));
  } catch (_) {}
}

/* ------------------------------------------------------------------ */
/* 贴图库                                                              */
/* ------------------------------------------------------------------ */
/* 渲染进程传来的路径只允许落在「贴图库」和「保存目录」里。
   否则任何被注入的页面都能通过 library:delete / shell:reveal 动任意文件。 */
function isInsideDir(parent, child) {
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function isAllowedUserPath(p) {
  if (!p || typeof p !== 'string') return false;
  const abs = path.resolve(p);
  const libDir = path.join(app.getPath('userData'), 'library');
  if (abs === libDir || isInsideDir(libDir, abs)) return true;
  const saveDir = path.resolve(settings.get().saveDir || '');
  if (saveDir && (abs === saveDir || isInsideDir(saveDir, abs))) return true;
  return false;
}

function listLibrary() {
  const dir = path.join(app.getPath('userData'), 'library');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /\.(png|jpg|jpeg)$/i.test(f))
    .map((f) => {
      const p = path.join(dir, f);
      try {
        const st = fs.statSync(p);
        return { name: f, path: p, size: st.size, at: st.mtimeMs };
      } catch (_) {
        return null;                 // readdir 与 stat 之间文件被删，跳过即可，别让整个列表失败
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.at - a.at);
}

/* 菜单里「标注」是独立入口：直接对最近一张截图做标注，不再重新截屏。
   这里复用遮罩窗口的 annotate 流程（mode='full' 会把整张图当作选区）。 */
function latestShotPath() {
  if (lastSavedPath && fs.existsSync(lastSavedPath)) return lastSavedPath;
  try {
    const dir = settings.get().saveDir;
    const files = fs.readdirSync(dir).filter((f) => /^myShot_.*\.png$/i.test(f)).sort();
    return files.length ? path.join(dir, files[files.length - 1]) : null;
  } catch (_) { return null; }
}

async function annotateLast() {
  const p = latestShotPath();
  if (!p) {
    dialog.showMessageBox({ message: '还没有可标注的截图', detail: '先截一张图，或用「贴图 › 剪切板图片贴图」。' });
    return false;
  }
  const img = nativeImage.createFromPath(p);
  if (img.isEmpty()) return false;
  const size = img.getSize();
  const disp = screen.getPrimaryDisplay();
  const dpr = disp.scaleFactor || 2;
  // 窗口要按图片长宽比缩到屏幕里，否则 canvas 会被拉成屏幕比例，图就变形了
  const availW = disp.workAreaSize.width - 40;
  const availH = disp.workAreaSize.height - 60;
  const k = Math.min(1, availW / (size.width / dpr), availH / (size.height / dpr));
  const w = Math.max(200, Math.round((size.width / dpr) * k));
  const h = Math.max(120, Math.round((size.height / dpr) * k));
  const win = new BrowserWindow({
    x: Math.round(disp.workArea.x + (disp.workAreaSize.width - w) / 2),
    y: Math.round(disp.workArea.y + (disp.workAreaSize.height - h) / 2),
    width: w, height: h, frame: false, transparent: true, hasShadow: true,
    resizable: false, minimizable: false, maximizable: false,
    skipTaskbar: true, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  overlayWins.set(win.id, win);
  win.on('closed', () => overlayWins.delete(win.id));
  win.loadFile(path.join(__dirname, 'windows', 'overlay.html'));
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return;
    win.webContents.send('overlay:init', {
      settings: settings.get(), mode: 'full', displayId: disp.id,
      shot: { dataURL: img.toDataURL(), width: size.width, height: size.height },
      multi: false, isPrimary: true, opts: { fromFile: p }
    });
    win.show();
  });
  return true;
}

function openLibraryWindow() {
  if (libraryWin && !libraryWin.isDestroyed()) { presentWin(libraryWin); return; }
  libraryWin = new BrowserWindow({
    width: 860, height: 580,
    title: '贴图库',
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  libraryWin.setMenu(null);
  libraryWin.loadFile(HTML('library.html'));
  libraryWin.once('ready-to-show', () => presentWin(libraryWin));
  libraryWin.on('closed', () => { libraryWin = null; });
}

/* ------------------------------------------------------------------ */
/* 偏好设置窗口                                                        */
/* ------------------------------------------------------------------ */
function openPrefs(tab) {
  if (prefsWin && !prefsWin.isDestroyed()) {
    presentWin(prefsWin);
    if (tab) prefsWin.webContents.send('prefs:tab', tab);
    return;
  }
  prefsWin = new BrowserWindow({
    width: 780, height: 580,
    title: 'myShot 偏好设置',
    resizable: false,
    minimizable: true,
    maximizable: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  prefsWin.setMenu(null);
  prefsWin.loadFile(HTML('prefs.html'));
  prefsWin.webContents.once('did-finish-load', () => {
    prefsWin.webContents.send('prefs:init', { settings: settings.get(), errors: shortcutErrors });
    if (tab) prefsWin.webContents.send('prefs:tab', tab);
  });
  prefsWin.once('ready-to-show', () => presentWin(prefsWin));
  prefsWin.on('closed', () => { prefsWin = null; });
}

/* ------------------------------------------------------------------ */
/* 快捷键 / 托盘                                                       */
/* ------------------------------------------------------------------ */
function registerShortcuts() {
  globalShortcut.unregisterAll();
  shortcutErrors.length = 0;
  const hk = settings.get().hotkeys;
  const map = {
    area: () => startCapture('area'),
    quick: () => startCapture('lastArea'),
    win: () => startCapture('window'),
    lastArea: () => startCapture('lastArea'),
    preset: () => startCapture('preset'),
    delay: () => startDelayedCapture(settings.get().delaySeconds),
    shell: () => startCapture('shell'),
    ocr: () => startCapture('area', { then: 'ocr' }),
    translate: () => startCapture('area', { then: 'translate' }),
    record: () => toggleRecording(),
    pause: () => toggleRecordPause(),
    audio: () => startRecording({ mode: 'audio' }),
    annotateRecord: () => toggleRecordAnnotate(),
    togglePins: () => togglePins(),
    pinLibrary: () => openLibraryWindow(),
    pastePin: () => pasteAsPin()
  };
  for (const [key, fn] of Object.entries(map)) {
    const acc = hk[key];
    if (!acc) continue;
    try {
      const ok = globalShortcut.register(acc, fn);
      logLine('[hotkey]', key, acc, ok ? 'ok' : 'FAILED(被其它应用占用)');
      if (!ok) shortcutErrors.push({ key, acc });
    } catch (e) {
      shortcutErrors.push({ key, acc });
    }
  }
}

function applyAutoLaunch(enabled) {
  try {
    if (process.platform !== 'darwin') return;
    // 源码态（未打包）没有可注册的 bundle，调用只会得到 "Operation not permitted"
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: !!enabled, openAsHidden: true });
  } catch (e) {
    console.warn('[autoLaunch]', e.message);
  }
}

function toggleRecording() {
  if (recordWin && !recordWin.isDestroyed()) { stopRecording(); return true; }
  startRecording({});
  return true;
}

async function pasteAsPin() {
  const img = clipboard.readImage();
  if (img.isEmpty()) {
    alert({ type: 'info', message: '剪切板里没有图片', detail: '请先复制一张图片或屏幕截图。' });
    return;
  }
  const dpr = (screen.getPrimaryDisplay().scaleFactor || 1);
  const sz = img.getSize();
  createPinWindow(img.toDataURL(), { w: Math.round(sz.width / dpr), h: Math.round(sz.height / dpr) });
}

/* 菜单结构：一级是功能类目，具体动作收进二级，避免一屏二十多项平铺。 */
function trayMenuTemplate() {
  const hk = settings.get().hotkeys || {};
  const acc = (k, def) => String(hk[k] || def || '').trim() || undefined;
  return [
    {
      label: '截图',
      submenu: [
        { label: '区域截图', accelerator: acc('area', 'Alt+A'), click: () => startCapture('area') },
        { label: '窗口截图', accelerator: acc('win', 'Alt+Z'), click: () => startCapture('window') },
        { label: '全屏截图', click: () => startCapture('full') },
        { label: '上次区域', accelerator: acc('lastArea', 'Alt+X'), click: () => startCapture('lastArea') },
        { label: '预设尺寸截图', accelerator: acc('preset', 'Alt+G'), click: () => startCapture('preset') },
        { label: '延时截图', accelerator: acc('delay', 'Alt+D'), click: () => startDelayedCapture(settings.get().delaySeconds) },
        { type: 'separator' },
        { label: '长截图（滚动拼接）', click: () => startCapture('scroll') },
        { label: '带壳截图', accelerator: acc('shell', 'Alt+R'), click: () => startCapture('shell') }
      ]
    },
    { label: '标注', click: () => annotateLast() },
    {
      label: '贴图',
      submenu: [
        { label: '剪切板图片贴图', accelerator: acc('pastePin', 'Alt+S'), click: () => pasteAsPin() },
        { label: '贴图库', accelerator: acc('pinLibrary', 'Alt+F'), click: () => openLibraryWindow() },
        { label: '隐藏/显示全部贴图', accelerator: acc('togglePins', 'Alt+H'), click: () => togglePins() }
      ]
    },
    { label: '取色', click: () => startCapture('pick') },
    {
      label: '录屏',
      submenu: [
        { label: '开始/停止录屏', accelerator: acc('record', 'Alt+W'), click: () => toggleRecording() },
        { label: '区域录屏', click: () => startCapture('recordArea') },
        { label: '暂停/继续录屏', accelerator: acc('pause', 'Alt+P'), click: () => toggleRecordPause() },
        { label: '录制标注', click: () => toggleRecordAnnotate() },
        { type: 'separator' },
        { label: '导出为 GIF…', enabled: !!(lastVideoPath && fs.existsSync(lastVideoPath)), click: () => exportLastGif() }
      ]
    },
    { label: '录音', accelerator: acc('audio', 'Alt+E'), click: () => startRecording({ mode: 'audio' }) },
    { label: 'OCR', accelerator: acc('ocr', 'Alt+O'), click: () => startCapture('area', { then: 'ocr' }) },
    { label: '截图翻译', accelerator: acc('translate', 'Alt+T'), click: () => startCapture('area', { then: 'translate' }) },
    { type: 'separator' },
    { label: '通用设置…', accelerator: 'Cmd+,', click: () => openPrefs() },
    { label: '打开保存目录', click: () => shell.openPath(settings.get().saveDir) },
    { label: '学习教程', click: () => shell.openPath(path.join(ROOT, 'QUICKSTART.md')) },
    { type: 'separator' },
    {
      label: '诊断',
      submenu: [
        { label: '检查屏幕录制权限…', click: () => checkPermissionManually() },
        { label: '抓屏自检（连抓 5 次）…', click: () => runCaptureSelfTest() },
        { label: '重置屏幕录制授权…', click: () => resetScreenPermission() },
        { label: '显示最近保存的截图', click: () => { if (lastSavedPath) shell.showItemInFolder(lastSavedPath); } }
      ]
    },
    { label: '关于 myShot', click: () => showAbout() },
    { type: 'separator' },
    { label: '退出 myShot', accelerator: 'Cmd+Q', click: () => { app.isQuiting = true; app.quit(); } }
  ];
}

function buildTray() {
  const iconPath = path.join(ROOT, 'assets', 'trayTemplate.png');
  let img = nativeImage.createFromPath(iconPath);
  if (!img.isEmpty()) {
    // trayTemplate.png 带 @2x 时逻辑尺寸已经是 18pt，再 resize 会把高清图缩糊
    if (img.getSize().width > 22) img = img.resize({ width: 18, height: 18 });
    img.setTemplateImage(true);
  }
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('myShot');
  applyTrayMenu();
}

/* 菜单头（版本号 / 权限告警 / 快捷键告警）：buildTray 与 refreshTrayMenu 共用 */
function trayHeadTemplate() {
  const head = [
    { label: `myShot  ${app.getVersion()}`, enabled: false },
    { type: 'separator' }
  ];
  const perm = screenAccessStatus();
  if (perm !== 'granted') {
    head.unshift({
      label: perm === 'denied' ? '⚠ 屏幕录制权限被拒绝，点此修复' : '⚠ 尚未授予屏幕录制权限，点此授权',
      click: () => permissionHint()
    });
    head.splice(1, 0, { type: 'separator' });
  }
  if (shortcutErrors.length) {
    head.unshift({
      label: `⚠ ${shortcutErrors.length} 个快捷键被占用，点此处理`,
      click: () => openPrefs('keys')
    });
    head.splice(1, 0, { type: 'separator' });
  }
  return head;
}

function applyTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate([...trayHeadTemplate(), ...trayMenuTemplate()]));
}

/* 录屏完成后刷新菜单，让「导出为 GIF…」从禁用变为可用 */
function refreshTrayMenu() {
  applyTrayMenu();
}

/* 启动时静默试抓一次：既能把系统「屏幕录制」授权弹窗提前拉出来，
   也能在权限没给时主动引导，而不是等用户截了一张黑图才发现 */
async function warmupCapturePermission() {
  try {
    const st = screenAccessStatus();
    logLine('[permission] 屏幕录制权限 =', st);
    // 无论当前是什么状态都抓一次：这是唯一能让系统把授权弹窗弹出来的办法
    const r = await grabDisplays();
    logLine('[permission] 预热抓屏 empty=' + r.empty);
    if (!r.empty) {
      settings.set({ permissionAsked: true, permissionOk: true });
      return;
    }
    settings.set({ permissionAsked: true, permissionOk: false });
    permissionHint();
  } catch (e) {
    console.warn('[permission] warmup', e.message);
  }
}

/* 连抓 5 次：验证"只有第一次能抓"这类问题是否还存在 */
async function runCaptureSelfTest() {
  const results = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const shot = await scCapture({ x: 0, y: 0, w: 200, h: 150 });
    const ms = Date.now() - t0;
    results.push(shot ? `${i + 1}: ok ${shot.width}x${shot.height} ${ms}ms` : `${i + 1}: FAIL ${ms}ms`);
    await sleep(120);
  }
  logLine('[selftest] 抓屏 5 次：' + results.join(' | '));
  const okCount = results.filter((r) => r.includes('ok')).length;
  alert({
    type: okCount === 5 ? 'info' : 'warning',
    title: '抓屏自检',
    message: okCount === 5 ? '连续抓屏 5 次全部成功' : `5 次里只有 ${okCount} 次成功`,
    detail: results.join('\n') + '\n\n完整日志：\n' + LOG_FILE,
    buttons: ['好']
  });
}

/* 授权状态和系统设置里的开关对不上时（重建签名后常见），
   把这条记录清掉重新授权，比让用户反复勾选有效 */
function currentBundleId() {
  try {
    if (app.isPackaged) {
      const plist = path.join(process.resourcesPath, '..', 'Info.plist');
      const m = fs.readFileSync(plist, 'utf8').match(/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/);
      if (m && m[1]) return m[1];
    }
  } catch (_) {}
  // 源码态（npm start）跑的是 Electron.app，bundle id 不是 cn.myshot.app
  return process.platform === 'darwin' ? 'com.github.Electron' : null;
}

function resetScreenPermission() {
  const bundleId = currentBundleId();
  if (!bundleId) { alert({ type: 'info', title: '重置屏幕录制授权', message: '当前平台不支持', buttons: ['好'] }); return; }
  alert({
    type: 'warning',
    title: '重置屏幕录制授权',
    message: '会删除本应用在「屏幕录制」里的授权记录',
    detail: '重置后应用会自动退出。下次打开时系统会重新询问授权，勾选后即可正常截图。',
    buttons: ['重置并退出', '取消'],
    defaultId: 0,
    cancelId: 1
  }).then((r) => {
    if (r.response !== 0) return;
    execFile('tccutil', ['reset', 'ScreenCapture', bundleId], (err) => {
      logLine('[permission] 已重置屏幕录制授权', bundleId, err ? err.message : 'ok');
      app.isQuiting = true;
      app.quit();
    });
  });
}

function checkPermissionManually() {
  grabDisplays().then((r) => {
    if (r.empty) {
      settings.set({ permissionOk: false });
      permissionHint();
    } else {
      settings.set({ permissionOk: true });
      alert({ type: 'info', message: '屏幕录制权限正常', detail: '已经能正常抓取屏幕内容，可以直接截图。' });
    }
  }).catch(() => permissionHint());
}

function showAbout() {
  alert({
    type: 'info',
    title: '关于',
    message: 'myShot',
    detail: `版本 ${app.getVersion()}\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}\n\n菜单栏截图工具：区域/窗口/长截图/带壳截图、内联标注、贴图、OCR、取色、录屏录音。`,
    buttons: ['好']
  });
}


function rebuildTray() {
  if (settings.get().hideMenuBarIcon) {
    if (tray) { tray.destroy(); tray = null; }
    trayHidden = true;
  } else if (!tray) {
    buildTray();
    trayHidden = false;
  }
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */
function wireIPC() {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => {
    const d = settings.set(patch);
    if (patch && patch.hotkeys) registerShortcuts();
    if (patch && ('hideMenuBarIcon' in patch)) rebuildTray();
    if (patch && ('autoLaunch' in patch)) applyAutoLaunch(d.autoLaunch);
    return d;
  });
  ipcMain.handle('settings:reset', () => {
    const d = settings.reset();
    registerShortcuts();
    rebuildTray();
    return d;
  });
  // 只重置快捷键，其余偏好（保存目录、录屏参数、贴图样式…）原样保留
  ipcMain.handle('settings:resetHotkeys', () => {
    const def = defaults().hotkeys || {};
    settings.set({ hotkeys: JSON.parse(JSON.stringify(def)) });
    registerShortcuts();
    rebuildTray();
    return settings.get();
  });
  ipcMain.handle('shortcut:errors', () => shortcutErrors);

  ipcMain.handle('capture:start', (_e, mode) => { startCapture(mode || 'area'); return true; });
  ipcMain.handle('capture:delay', (_e, sec) => { startDelayedCapture(sec || settings.get().delaySeconds); return true; });
  ipcMain.handle('overlay:action', async (_e, payload) => handleOverlayAction(payload));
  // 遮罩首帧画好后由渲染进程通知显示，避免 show 在黑底上先闪一帧
  ipcMain.on('overlay:ready', (e, info) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || typeof win.__reveal !== 'function') return;
    // 冻结优先：实时态的首帧回执不显示遮罩，等底图画完（__shotReady 后再回执）才显示，
    // 这样「看到的第一眼」就是最终会截到的那一帧，不会出现画面先实时、再往回跳的情况
    // 注意：__shotReady 只表示底图「已发出」，此时实时态那次 rAF 回执仍会到达；
    // 用 info.live 区分，只有「底图画完」那次回执才允许显示，否则会先露出实时画面再跳一下
    if (win.__freezeFirst !== false && (!win.__shotReady || (info && info.live))) {
      win.__liveAck = true;
      return;
    }
    if (win.__tInit) console.log('[perf] init→首帧回执', Date.now() - win.__tInit, 'ms');
    if (captureT0) logLine('[perf] 阶段 画完', Date.now() - captureT0, 'ms',
      info ? `(渲染 解码${info.decode} 绘制${info.render} rAF${info.raf}` + (info.ft ? ` ft${JSON.stringify(info.ft)}` : '') + ')' : '');
    win.__reveal();
  });

  ipcMain.handle('windows:list', () => listWindows());
  // 坐标换成「相对当前遮罩窗口」，渲染层直接就能画
  ipcMain.handle('windows:bounds', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return [];
    const b = win.getBounds();
    const list = await listWindowBounds();
    return list.map((w) => ({
      id: `window:${w.id}`,
      name: w.name || w.owner || '',
      owner: w.owner || '',
      x: w.x - b.x, y: w.y - b.y, w: w.w, h: w.h
    }));
  });
  ipcMain.handle('windows:capture', async (_e, id) => {
    const r = await captureWindowSource(id);
    return r;
  });

  ipcMain.handle('pin:create', (_e, p) => {
    const { dataURL, size } = p || {};
    if (!dataURL) return false;
    createPinWindow(dataURL, size, p.pin);
    return true;
  });
  ipcMain.handle('pin:close', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.close();
    return true;
  });
  ipcMain.handle('pin:resize', (e, { w, h }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return false;
    const b = win.getBounds();
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const nw = Math.max(40, Math.round(w)), nh = Math.max(30, Math.round(h));
    win.setBounds({ x: Math.round(cx - nw / 2), y: Math.round(cy - nh / 2), width: nw, height: nh });
    return true;
  });
  ipcMain.handle('pin:opacity', (e, v) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) win.setOpacity(Math.min(1, Math.max(0.15, v)));
    return true;
  });
  ipcMain.handle('pin:library', (_e, dataURL) => {
    if (!dataURL) return false;
    saveToLibrary(dataURL);
    return true;
  });
  ipcMain.handle('pin:shadow', (e, flag) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win) win.setHasShadow(!!flag);
    return true;
  });
  ipcMain.handle('pin:toggleVisible', () => { togglePins(); return true; });
  ipcMain.handle('pin:closeAll', () => {
    for (const w of [...pinWins]) {
      if (!w.isDestroyed()) w.destroy();
    }
    pinWins.clear();
    return true;
  });
  ipcMain.handle('pin:allSpaces', (e, flag) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && !w.isDestroyed()) w.setVisibleOnAllWorkspaces(!!flag, { visibleOnFullScreen: true });
    return true;
  });

  ipcMain.handle('library:list', () => listLibrary());
  ipcMain.handle('library:open', () => { openLibraryWindow(); return true; });
  ipcMain.handle('library:delete', async (_e, p) => {
    if (!isAllowedUserPath(p)) return false;
    // 移到废纸篓而不是直接删，误点了还能捞回来
    try { await shell.trashItem(p); return true; } catch (_) {
      try { fs.unlinkSync(p); return true; } catch (_) { return false; }
    }
  });
  ipcMain.handle('library:pin', (_e, p) => {
    if (!isAllowedUserPath(p)) return false;
    const img = nativeImage.createFromPath(p);
    if (img.isEmpty()) return false;
    const dpr = (screen.getPrimaryDisplay().scaleFactor || 1);
  const sz = img.getSize();
  createPinWindow(img.toDataURL(), { w: Math.round(sz.width / dpr), h: Math.round(sz.height / dpr) });
    return true;
  });
  ipcMain.handle('library:copy', (_e, p) => {
    if (!isAllowedUserPath(p)) return false;
    const img = nativeImage.createFromPath(p);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  });
  ipcMain.handle('library:dataurl', (_e, p) => {
    if (!isAllowedUserPath(p)) return null;
    const img = nativeImage.createFromPath(p);
    return img.isEmpty() ? null : img.toDataURL();
  });
  ipcMain.handle('shell:reveal', (_e, p) => {
    if (!isAllowedUserPath(p)) return false;
    shell.showItemInFolder(p);
    return true;
  });

  ipcMain.handle('prefs:open', (_e, tab) => { openPrefs(tab); return true; });

  // 帧文件直读（用于对比自定义协议与 IPC 两条取帧路径的耗时）
  ipcMain.handle('shot:frame', (_e, p) => {
    try {
      if (!isFrameFile(p)) return null;
      return fs.readFileSync(p);
    } catch (_) { return null; }
  });

  ipcMain.handle('ocr:run', async (_e, dataURL) => runOCR(dataURL));
  ipcMain.handle('ocr:copy', (_e, text) => { clipboard.writeText(text || ''); return true; });
  ipcMain.handle('translate:text', (_e, text) => {
    const t = String(text || '').slice(0, 1800);
    // Google 翻译在国内打不开，改用必应翻译（国内可直连，支持 ?text= 预填）
    shell.openExternal('https://cn.bing.com/translator?text=' + encodeURIComponent(t) + '&from=auto&to=zh-Hans');
    return true;
  });

  ipcMain.handle('capture:region', (_e, rect) => captureRegion(rect || {}));
  ipcMain.handle('scroll:stream-frame', async (_e, rect) => {
    const f = await captureScStreamFrame(rect || {});
    return f ? { ...f, dir: scrollDirectionAt(f.capturedAt) } : null;
  });
  ipcMain.handle('scroll:stream-frames', async (_e, rect) => {
    const frames = await captureScStreamBatch(rect || {});
    const dirs = scrollDirectionAtMany(frames.map((f) => f.capturedAt));
    return frames.map((f, i) => ({ ...f, dir: dirs[i] }));
  });
  ipcMain.handle('scroll:step', (_e, p) => postScrollStep(p.x, p.y, p.delta || -3));
  ipcMain.handle('scroll:frame', async (_e, r) => {
    const d = (r && r.displayId && screen.getAllDisplays().find((v) => String(v.id) === String(r.displayId)))
      || screen.getPrimaryDisplay();
    const f = await grabStreamFrame(r, d.bounds);
    if (process.env.MYSHOT_SCROLL_DEBUG) {
      logLine('[scroll:frame]', JSON.stringify({
        r, x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height,
        ready: streamReady, outside: regionOutside(r, d.bounds), ok: !!f,
        got: f ? [f.w, f.h, Math.round((f.t || 0) * 1000) / 1000] : null
      }));
    }
    return f ? { dataURL: f.dataURL, width: f.w, height: f.h, t: f.t, dir: scrollDirectionAt(f.capturedAt) } : null;
  });
  ipcMain.handle('scroll:offset', (_e, p) => new Promise((resolve) => {
    const bin = path.join(ROOT, '..', 'bin', 'stitchoffset');
    if (!fs.existsSync(bin) || !p || !p.a || !p.b) return resolve(null);
    execFile(bin, [p.a, p.b], { timeout: 3000 }, (err, stdout) => {
      // 上一帧的临时文件已经用完，立刻删掉，别等整个会话结束
      if (p.a && p.a !== p.b) fs.unlink(p.a, () => {});
      if (err) return resolve(null);
      try {
        const r = JSON.parse(String(stdout).trim().split('\n').pop());
        logLine('[scroll] offset', JSON.stringify(r));
        resolve(r && r.ok ? r : null);
      } catch (_) { resolve(null); }
    });
  }));
  // 收尾时清掉本会话产生的临时抓屏文件（只删自己进程的，别误伤并行实例）
  ipcMain.handle('scroll:cleanup', () => {
    stopScStream();
    try {
      const prefix = `myshot_sc_${process.pid}_`;
      for (const f of fs.readdirSync(os.tmpdir())) {
        if (f.startsWith(prefix)) { try { fs.unlinkSync(path.join(os.tmpdir(), f)); } catch (_) {} }
      }
    } catch (_) {}
    return true;
  });
  ipcMain.handle('scroll:auto', (_e, steps) => {
    // 从 HUD 点「自动滚轮」时，把请求转给遮罩渲染层，由它驱动 滚动→抓帧 的节奏
    for (const w of overlayWins.values()) {
      if (!w.isDestroyed()) w.webContents.send('scroll:auto', { steps: steps || 12 });
    }
    return true;
  });
  ipcMain.handle('scroll:park', (e, rect) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return parkScrollOverlay(win, rect);
  });
  ipcMain.handle('win:ignoreMouse', (e, flag) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.setIgnoreMouseEvents(!!flag, { forward: true });
    return true;
  });

  // 长截图：取景框 ↔ HUD
  let scrollOwnerWc = null;
  ipcMain.handle('scroll:hud', (e, info) => {
    scrollOwnerWc = e.sender;
    createScrollHud(info || {});
    createScrollPreview(BrowserWindow.fromWebContents(e.sender), info || {});
    return true;
  });
  ipcMain.handle('scroll:update', (_e, data) => { updateScrollHud(data || {}); return true; });
  ipcMain.on('scroll:preview', (_e, d) => {
    if (!scrollPreviewWin || scrollPreviewWin.isDestroyed()) return;
    scrollPreviewWin.webContents.send('preview:update', d || {});
    // 面板高度跟着长图走：整图越拼越长，面板长到 660pt 为止，之后靠缩放把整图塞进去
    if (d && d.th) {
      const H = Math.round(Math.min(660, Math.max(150, d.th / 2 + 38)));
      const cur = scrollPreviewWin.getBounds();
      if (Math.abs(cur.height - H) >= 4) {
        const wa = screen.getDisplayMatching(cur).workArea;
        let y = cur.y;
        if (y + H > wa.y + wa.height - 6) y = Math.max(wa.y + 6, wa.y + wa.height - H - 6);
        scrollPreviewWin.setBounds({ x: cur.x, y: Math.round(y), width: cur.width, height: H });
      }
    }
  });
  // HUD 按内容自适应高度，锚点保持在右上角
  ipcMain.handle('hud:resize', (e, h) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return false;
    const b = win.getBounds();
    const nh = Math.max(60, Math.min(200, Math.round(h)));
    if (Math.abs(b.height - nh) < 1) return true;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: nh });
    return true;
  });
  ipcMain.handle('scroll:hudFinish', () => {
    if (scrollOwnerWc && !scrollOwnerWc.isDestroyed()) scrollOwnerWc.send('scroll:finish-request');
    else closeOverlays();
    return true;
  });
  ipcMain.handle('scroll:hudCancel', () => {
    if (scrollOwnerWc && !scrollOwnerWc.isDestroyed()) scrollOwnerWc.send('scroll:cancel-request');
    else closeOverlays();
    return true;
  });

  // 录屏 / 录音
  ipcMain.handle('record:start', (_e, opts) => startRecording(opts || {}));
  ipcMain.handle('record:stop', () => stopRecording());
  ipcMain.handle('record:pause', () => toggleRecordPause());
  ipcMain.handle('record:cancel', () => cancelRecording());
  ipcMain.handle('record:annotate', () => toggleRecordAnnotate());
  ipcMain.handle('record:toggleKeys', () => toggleRecordKeys());
  ipcMain.handle('record:toggleCamera', () => toggleRecordCamera());
  ipcMain.handle('record:state', () => ({
    state: recordState, mode: recordMode, file: recordFile,
    keys: keyDisplayEnabled, camera: recordCameraEnabled
  }));
  ipcMain.handle('key:ensureAccess', () => ensureKeyAccess());
  ipcMain.handle('key:check', () => keyCheckNow());
  ipcMain.handle('key:openSettings', () => { openInputMonitoringSettings(); return true; });
  ipcMain.handle('key:permissionCancel', () => { finishKeyPermission(false); return false; });
  ipcMain.handle('key:restartApp', () => { restartMyShot(); return true; });
  ipcMain.on('keyoverlay:ready', () => {
    keyOverlayReady = true;
    sendKeyOverlayUpdate();
  });
  ipcMain.on('gif:cancel', () => cancelGifExport());
  ipcMain.on('record:chunk', (_e, buf) => {
    if (!recordStream) return;
    try {
      const ok = recordStream.write(Buffer.from(buf));
      // 背压：连续多次写不进时让渲染侧暂停 MediaRecorder，drain 后再恢复，
      // 否则长录制 + 慢盘会把分片全堆在 Node 的写缓冲里
      recordChunkPending = ok ? 0 : recordChunkPending + 1;
      if (!ok && recordChunkPending >= 3 && !recordStreamPaused) {
        recordStreamPaused = true;
        if (recordWin && !recordWin.isDestroyed()) recordWin.webContents.send('recorder:backpressure', { paused: true });
      }
    } catch (e) { console.warn('[record] write', e.message); }
  });
  ipcMain.on('recorder:event', (_e, payload) => {
    const p = payload || {};
    if (p.type === 'meta') { lastRecordMeta = p.width + 'x' + p.height + ' ' + p.fps + 'fps'; console.log('[record] canvas', lastRecordMeta); }
    else if (p.type === 'started') {
      recordState = 'recording';
      recordStartedAt = Date.now();
      console.log('[record] started');
      recordBarState();
      if (keyDisplayEnabled) startKeyDisplay();
    }
    else if (p.type === 'paused') {
      recordState = 'paused';
      recordBarState();
      clearKeyDisplay();
      hideKeyOverlay();
    }
    else if (p.type === 'resumed') {
      recordState = 'recording';
      recordBarState();
      showKeyOverlay();
    }
    else if (p.type === 'camera') {
      recordCameraEnabled = p.enabled === true;
      recordBarState();
      if (p.error) {
        logLine('[camera] 摄像头不可用，继续录制：', p.error);
        try {
          new Notification({
            title: '摄像头未开启',
            body: '没有获得摄像头权限或没有可用摄像头，录制继续。'
          }).show();
        } catch (_) {}
      }
      else logLine('[camera] 摄像头浮层', recordCameraEnabled ? '已开启' : '已关闭');
    }
    else if (p.type === 'done') { recordState = 'stopping'; finishRecording(false); }
    else if (p.type === 'audio') {
      const names = p.sources || [];
      const noLoop = names.includes('未找到虚拟声卡');
      console.log('[record] audio sources =', names.filter((x) => x !== '未找到虚拟声卡').join(' + ') || '无',
        noLoop ? '| 未找到虚拟声卡（已提示用户）' : '');
      if (noLoop) {
        try {
          new Notification({
            title: '没有找到虚拟声卡',
            body: '系统声音需要先安装 BlackHole（免费）。这次只录制了麦克风。'
          }).show();
        } catch (_) {}
      }
    }
    else if (p.type === 'error') {
      alert({ type: 'error', message: '录制失败', detail: String(p.message || '未知错误') });
      finishRecording(true);
    }
  });

  ipcMain.handle('util:saveDataURL', async (_e, { dataURL, as }) => doSave(dataURL, { as }));
  ipcMain.handle('util:copyDataURL', async (_e, dataURL) => copyToClipboard(dataURL));
  ipcMain.handle('util:pickDir', async () => {
    try { app.focus({ steal: true }); } catch (_) {}
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'], buttonLabel: '选择' });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('util:pickApp', async () => {
    try { app.focus({ steal: true }); } catch (_) {}
    const r = await dialog.showOpenDialog({ properties: ['openFile'], defaultPath: '/Applications', buttonLabel: '选择' });
    if (r.canceled) return null;
    return r.filePaths[0];
  });
  ipcMain.handle('app:version', () => ({ app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome }));
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
let prefsSnapshot = null;
app.on('will-quit', () => {
  try { fs.unlinkSync(grabFramePath()); } catch (_) {}
  if (!prefsSnapshot || !settings) return;
  try { settings.data = prefsSnapshot; settings.save(); } catch (_) {}
});

// 自检进程不参与单实例互斥，否则应用正开着时探针会静默退出
const PROBE_MODE = process.argv.some((a) => a.startsWith('--probe'));
// 自定义协议必须在 app ready 之前登记
try {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'myshot-raw', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
  ]);
} catch (_) {}
const gotLock = PROBE_MODE ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => openPrefs());
  app.whenReady().then(async () => {
    if (app.dock) app.dock.hide();
    registerFrameProtocol();
    settings = new Settings(app.getPath('userData'));
    // 自检会临时改 saveDir / record 等配置，退出时整体回滚，绝不污染用户设置
    if (process.argv.some((a) => a.startsWith('--probe'))) {
      prefsSnapshot = JSON.parse(JSON.stringify(settings.get()));
    }
    const probing = process.argv.some((a) => a.startsWith('--probe'));
    logLine('[perf] 启动 设置就绪', Math.round(process.uptime() * 1000), 'ms');
    wireIPC();
    registerShortcuts();
    logLine('[perf] 启动 热键就绪', Math.round(process.uptime() * 1000), 'ms');
    buildTray();
    logLine('[perf] 启动 托盘就绪', Math.round(process.uptime() * 1000), 'ms');
    // 登录项状态以设置为准：系统里被外部改过也能在启动时纠正回来
    if (!probing) applyAutoLaunch(settings.get().autoLaunch);
    if (!probing) {
      // 第一次 desktopCapturer 调用是冷的（缩略图 0x0、多花 ~300ms），启动后空闲时先点亮管道
      setTimeout(() => {
        desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 16, height: 16 }, fetchWindowIcons: false })
          .catch(() => {});
      }, 1500);
    }
    if (shortcutErrors.length && !probing) {
      const accs = shortcutErrors.map((e) => e.acc).join('  ');
      alert({
        type: 'warning',
        title: '部分快捷键注册失败',
        message: `${shortcutErrors.length} 个全局快捷键已被其它应用占用`,
        detail: `被占用的组合键：${accs}\n\n最常见原因：这些组合键已被其他应用占用。退出占用应用后重启本应用，或在偏好设置里改用其它组合键。`,
        buttons: ['修改快捷键', '知道了'],
        defaultId: 0,
        cancelId: 1
      }).then((r) => { if (r.response === 0) openPrefs('keys'); });
    }
    if (!probing) setTimeout(() => { warmupCapturePermission(); }, 1500);
    // 预热遮罩窗口：建窗 + 加载页面 ~100ms，空闲时先做好，截图时直接复用
    if (!probing) {
      setTimeout(() => {
        for (const d of screen.getAllDisplays()) {
          try { warmOverlay(d); } catch (e) { logLine('[warm] 预热失败', e && e.message); }
        }
        logLine('[warm] 遮罩预热完成', warmShells.size, '屏');
      }, 900);
    }
    screen.on('display-metrics-changed', () => {});
    if (isDev) openPrefs();
    if (process.argv.some((a) => a.startsWith('--probe'))) {
      app.on('web-contents-created', (_e, wc) => {
        wc.on('console-message', (_ev, level, message, line, src) => {
          if (level >= 2 || /error|fail|\[scroll\]/i.test(message)) {
            console.log('[renderer]', wc.getURL().split('/').pop(), message, `(${src}:${line})`);
          }
        });
        wc.on('render-process-gone', (_ev, d) => console.log('[renderer-gone]', d.reason));
      });
    }
    if (process.argv.includes('--probe')) runProbe();
    if (process.argv.includes('--probe-shot')) runShotProbe();
    if (process.argv.includes('--probe-live')) runLiveProbe();
    if (process.argv.includes('--probe-window')) runWindowProbe();
    if (process.argv.includes('--probe-scroll')) runScrollProbe();
    if (process.argv.includes('--probe-match')) runMatchProbe();
    if (process.argv.includes('--probe-pair')) runPairProbe();
    if (process.argv.includes('--probe-shell')) runShellProbe();
    if (process.argv.includes('--probe-edit')) runEditProbe();
    if (process.argv.includes('--probe-prefs')) runPrefsProbe();
    if (process.argv.includes('--probe-trigger')) runTriggerProbe();
    if (process.argv.includes('--probe-record-start')) runRecordStartProbe();
    if (process.argv.includes('--probe-bitmap')) runBitmapProbe();
    if (process.argv.includes('--probe-dc')) runDcProbe();
    if (process.argv.includes('--probe-stream-fresh')) runStreamFreshProbe();
    if (process.argv.includes('--probe-stream-perf')) runStreamPerfProbe();
    if (process.argv.includes('--probe-perf')) runPerfProbe();
    if (process.argv.includes('--probe-region')) runRegionProbe();
    if (process.argv.includes('--probe-gif')) runGifProbe();
    if (process.argv.includes('--probe-feel')) runFeelProbe();
    if (process.argv.includes('--probe-panels')) runPanelsProbe();
    if (process.argv.includes('--probe-liveframe')) runLiveFrameProbe();
    if (process.argv.includes('--probe-streamframe')) runStreamFrameProbe();
    if (process.argv.includes('--probe-scroll2')) runScrollProbe2();
    if (process.argv.includes('--probe-scroll3')) runScrollProbe3();
    if (process.argv.includes('--probe-scroll-reverse')) runScrollReverseProbe();
    if (process.argv.includes('--probe-scroll-fast')) runScrollFastProbe();
    if (process.argv.includes('--probe-scroll-real-reverse')) runScrollRealReverseProbe();
    if (process.argv.includes('--probe-scroll-lifecycle')) runScrollLifecycleProbe();
    if (process.argv.includes('--probe-frameq')) runFrameQualityProbe();
    if (process.argv.includes('--probe-ghost')) runGhostProbe();
    if (process.argv.includes('--probe-menu')) runMenuProbe();
    if (process.argv.includes('--probe-annotate')) runAnnotateProbe();
    if (process.argv.includes('--probe-pin-buttons')) runPinButtonsProbe();
    if (process.argv.includes('--probe-keys')) runKeysProbe();
    if (process.argv.includes('--probe-keys-record')) runKeysRecordProbe();
    if (process.argv.includes('--probe-border')) runBorderProbe();
  if (process.argv.includes('--probe-cross')) runCrossProbe();
    if (process.argv.includes('--probe-opacity')) runOpacityProbe();
    if (process.argv.includes('--probe-mosaic')) runMosaicProbe();
    if (process.argv.includes('--probe-warm')) runWarmProbe();
    if (process.argv.includes('--probe-drag')) runDragProbe();
    if (process.argv.includes('--probe-recarea')) runRecordAreaProbe();
    if (process.argv.includes('--probe-record')) runRecordProbe();
    if (process.argv.includes('--probe-camera')) runCameraProbe();
  });
}

/* 区域录屏自检：遮罩选区 → 开录 → 停止 */
async function runRecordAreaProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const oldDir = settings.get().saveDir;
  settings.set({ saveDir: out });

  startCapture('recordArea');
  await sleep(1400);
  const ov = [...overlayWins.values()][0];
  if (!ov) { console.log('[recarea] no overlay'); app.quit(); return; }
  try {
    const r = await ov.webContents.executeJavaScript('window.__probe.dragSelect(240, 180, 900, 620)');
    console.log('[recarea] drag', JSON.stringify(r));
  } catch (e) {
    console.log('[recarea] drag failed', String(e.message || e));
  }
  // 等真正开录（音频探测可能占用一点时间），再录满 2 秒
  for (let i = 0; i < 40 && recordState !== 'recording'; i++) await sleep(100);
  await sleep(2100);
  console.log('[recarea] state =', recordState, 'canvas =', lastRecordMeta || 'n/a');
  stopRecording();
  await sleep(1600);
  const dir = path.join(out, 'recordings');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.webm')).sort() : [];
  if (files.length) {
    const f = path.join(dir, files[files.length - 1]);
    console.log('[recarea] file', fs.statSync(f).size, 'bytes');
  } else {
    console.log('[recarea] no file');
  }
  settings.set({ saveDir: oldDir });
  setTimeout(() => { app.quit(); }, 300);
}

/* 隔离测试：不套任何遮罩，直接看「滚动后的窗口」能不能被 captureRegion 抓到变化 */
async function runScrollProbe3() {
  const d = screen.getPrimaryDisplay();
  const W = 620, H = 260, X = 220, Y = 160;
  const content = new BrowserWindow({ x: X, y: Y, width: W, height: H, show: true, frame: false, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } });
  const rows = Array.from({ length: 80 }, (_, i) =>
    `<div style="height:60px;display:flex;align-items:center;padding:0 16px;background:hsl(${(i * 37) % 360},55%,${45 + (i % 3) * 8}%);color:#fff;font:600 15px -apple-system">行 ${i + 1}</div>`
  ).join('');
  await content.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0">${rows}</body>`));
  await sleep(700);

  const rect = { displayId: d.id, x: X + 10, y: Y + 10, w: W - 20, h: H - 20 };
  const hashOf = async () => {
    const r = await captureRegion(rect);
    if (!r) return null;
    const bmp = nativeImage.createFromDataURL(r.dataURL).toBitmap();
    let h = 0;
    for (let i = 0; i < bmp.length; i += 97) h = (h * 31 + bmp[i]) >>> 0;
    return h;
  };
  const a = await hashOf();
  await content.webContents.executeJavaScript('window.scrollBy(0, 150)');
  await sleep(800);
  const b = await hashOf();
  console.log('[scroll3]', JSON.stringify({ a, b, changed: a !== b }));
  content.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 反向滚动回归探针：不依赖真实滚轮，直接向 scroll.html 的 __probe
   注入 A→B→C（下滚再回滚）合成帧，校验回滚帧没有改变拼接结果。 */
async function runScrollReverseProbe() {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
    }
  });
  await win.loadFile(HTML('scroll.html'));
  await sleep(300);
  const r = await win.webContents.executeJavaScript(
    '(async () => ({ basic: await window.__probe.reverseStitchTest(), deep: await window.__probe.reversePastStartTest(), resume: await window.__probe.reverseResumeStepTest() }))()');
  const basic = r && r.basic;
  const deep = r && r.deep;
  const resume = r && r.resume;
  const ok = !!(basic && basic.before.frames === 2 && basic.before.height === 880
    && basic.after.frames === 2 && basic.after.height === 880
    && basic.signed && basic.signed.delta < 0
    && deep && deep.before.frames === 5 && deep.before.height > 1300
    && deep.after.frames === deep.before.frames && deep.after.height === deep.before.height
    && resume && resume.after === resume.expected);
  console.log('[scroll-reverse]', JSON.stringify(r));
  console.log('[scroll-reverse]', ok ? 'PASS' : 'FAIL');
  win.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 真实页面反向滚动端到端探针：真实抓屏 + 真实滚动，不走合成帧。
   下滚 900px 后反向滚回起点并越过，校验拼接帧数与高度不再增长。 */
async function runScrollRealReverseProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const oldDir = settings.get().saveDir;
  settings.set({ saveDir: out, saveMethod: 'file' });

  const W = Number(process.env.REAL_W || 620), H = Number(process.env.REAL_H || 260), X = 220, Y = 160;
  const content = new BrowserWindow({ x: X, y: Y, width: W, height: H, show: true, frame: false, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } });
  let rows = Array.from({ length: 40 }, (_, i) =>
    `<section style="padding:14px 18px;border-bottom:1px solid #ddd;background:#fff;color:#222;font:13px/1.7 -apple-system">`
    + `<h2 style="font-size:16px;margin:0 0 8px">第 ${i + 1} 节 真实反向测试</h2>`
    + `<p>真实页面反向滚动测试正文，数字 ${i * 17 + 3}，英文 words and numbers 12345。</p>`
    + `<p>这一段用于制造足够的可滚动内容，验证反滚不会把旧内容拼到图尾。</p></section>`
  ).join('');
  if (process.env.SCROLL_CHATFILE) {
    try {
      const msgs = JSON.parse(fs.readFileSync(process.env.SCROLL_CHATFILE, 'utf8'));
      const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      rows = msgs.map((m, i) => `<section style="padding:14px 18px;border-bottom:1px solid #ddd;background:#fff;color:#222">`
        + `<div style="font:12px -apple-system;color:#888;margin-bottom:6px">#${i + 1}</div>`
        + `<pre style="white-space:pre-wrap;margin:0;font:13px/1.7 -apple-system">${esc(m.text)}</pre></section>`).join('');
    } catch (e) { console.log('[scroll2] chatfile failed', String(e)); }
  }
  await content.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0">${rows}</body>`));
  content.setAlwaysOnTop(true, 'screen-saver');
  content.moveTop();
  const upMode = process.env.REAL_SCROLL_UP === '1';
  if (upMode) {
    await content.webContents.executeJavaScript('window.scrollTo(0, document.body.scrollHeight); true');
    await sleep(800);
  }
  await sleep(600);

  startCapture('scroll');
  let ov = null;
  for (let i = 0; i < 60 && !ov; i++) {
    await sleep(100);
    ov = [...overlayWins.values()][0];
  }
  if (!ov) { console.log('[scroll-real-reverse] overlay missing'); content.destroy(); app.quit(); return; }
  await ov.webContents.executeJavaScript(`window.__probe.select(${X + 10}, ${Y + 10}, ${W - 20}, ${H - 20})`);
  await sleep(900);
  app.focus({ steal: true });
  content.focus();

  const step = Number(process.env.REAL_SCROLL_STEP || 150);
  const gap = Number(process.env.REAL_SCROLL_GAP || 450);
  const beforeSteps = Number(process.env.REAL_BEFORE_STEPS || 6);
  const wheelMode = process.env.REAL_WHEEL === '1';
  for (let i = 0; i < beforeSteps; i++) {
    if (wheelMode) {
      await postScrollStep(X + W / 2, Y + H / 2, upMode ? 3 : -3);
      console.log('[scroll-real-reverse] wheel', upMode ? 'up' : 'down');
    } else {
      const y = await content.webContents.executeJavaScript(`window.scrollBy(0, ${upMode ? -step : step}); window.scrollY`);
      console.log('[scroll-real-reverse] scrollY', y);
    }
    await sleep(gap);
  }
  const before = await ov.webContents.executeJavaScript('window.__probe.waitIdle()');
  for (let i = 0; i < 12; i++) {
    if (wheelMode) {
      await postScrollStep(X + W / 2, Y + H / 2, upMode ? -3 : 3);
      console.log('[scroll-real-reverse] wheel reverse', upMode ? 'down' : 'up');
    } else {
      const y = await content.webContents.executeJavaScript(`window.scrollBy(0, ${upMode ? '' : '-'}${step}); window.scrollY`);
      console.log('[scroll-real-reverse] reverseY', y);
    }
    await sleep(gap);
  }
  const afterReverse = await ov.webContents.executeJavaScript('window.__probe.waitIdle()');
  const afterSteps = Number(process.env.REAL_AFTER_STEPS || 0);
  for (let i = 0; i < afterSteps; i++) {
    if (wheelMode) {
      await postScrollStep(X + W / 2, Y + H / 2, -3);
      console.log('[scroll-real-reverse] wheel forward');
    } else {
      const y = await content.webContents.executeJavaScript(`window.scrollBy(0, ${step}); window.scrollY`);
      console.log('[scroll-real-reverse] forwardY', y);
    }
    await sleep(gap);
  }
  const after = await ov.webContents.executeJavaScript('window.__probe.waitIdle()');
  const ok = !!(before.frames >= 4 && before.height > 0
    && afterReverse.frames === before.frames && afterReverse.height === before.height
    && afterReverse.skipped >= before.skipped
    && (!afterSteps || (after.frames > before.frames && after.height > before.height)));
  console.log('[scroll-real-reverse]', JSON.stringify({ before: { frames: before.frames, height: before.height, skipped: before.skipped, ticks: before.ticks, lastTickMs: before.lastTickMs, lastStepDelta: before.lastStepDelta, fixedBottom: before.fixedBottom, selH: before.selH, history: before.history.slice(-8) }, afterReverse: { frames: afterReverse.frames, height: afterReverse.height, skipped: afterReverse.skipped, reverseMode: afterReverse.reverseMode, history: afterReverse.history.slice(-8) }, after: { frames: after.frames, height: after.height, skipped: after.skipped, ticks: after.ticks, lastTickMs: after.lastTickMs, lastStepDelta: after.lastStepDelta, pending: after.pending, reverseMode: after.reverseMode, history: after.history.slice(-10) }, warning: after.warning }));
  console.log('[scroll-real-reverse]', ok ? 'PASS' : 'FAIL');

  await ov.webContents.executeJavaScript('window.__probe.confirmFinish(); true').catch(() => {});
  await ov.webContents.executeJavaScript('window.__probe.finish && window.__probe.finish()').catch(() => {});
  await sleep(1800);
  const files = fs.readdirSync(out).filter((f) => f.startsWith('myShot_') && f.endsWith('.png')).sort();
  if (files.length) {
    const f = path.join(out, files[files.length - 1]);
    const img = nativeImage.createFromPath(f);
    console.log('[scroll-real-reverse] saved', files[files.length - 1], JSON.stringify(img.getSize()));
  }
  settings.set({ saveDir: oldDir });
  content.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 高速滚动回归探针：每 tick 都是新画面，不能让“等下一帧完全一样”把中间帧全丢掉。 */
async function runScrollFastProbe() {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
    }
  });
  await win.loadFile(HTML('scroll.html'));
  await sleep(300);
  const r = await win.webContents.executeJavaScript('window.__probe.fastScrollTest()');
  const ok = !!(r && r.frames >= 5 && r.height >= 1500 && !r.pending);
  console.log('[scroll-fast]', JSON.stringify(r));
  console.log('[scroll-fast]', ok ? 'PASS' : 'FAIL');
  win.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}


/* ScreenCaptureKit 高帧率取帧：助手进程按 seq 连续写文件，主进程按序消费。 */
let scStreamProc = null;
let scStreamInfo = null;
function stopScStream() {
  const p = scStreamProc;
  scStreamProc = null;
  scStreamInfo = null;
  if (p && !p.killed) { try { p.kill('SIGTERM'); } catch (_) {} }
}
function scStreamFrameFiles(info) {
  if (!info) return [];
  const dir = path.dirname(info.out);
  const prefix = path.basename(info.out) + '.';
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  return names
    .filter((f) => f.startsWith(prefix) && f.endsWith('.jpg'))
    .map((f) => {
      const seq = Number(f.slice(prefix.length, -4));
      return { f, seq };
    })
    .filter((x) => Number.isFinite(x.seq) && x.seq > (info.nextSeq || 0))
    .sort((a, b) => a.seq - b.seq);
}
async function captureScStreamFrames(args, limit) {
  const info = await ensureScStream(args || {});
  if (!info) return [];
  const files = scStreamFrameFiles(info).slice(0, Math.max(1, limit || 6));
  const out = [];
  for (const it of files) {
    try {
      const p = path.join(path.dirname(info.out), it.f);
      let capturedAt = 0;
      try { capturedAt = fs.statSync(p).mtimeMs / 1000; } catch (_) {}
      const buf = fs.readFileSync(p);
      if (buf.length > 100) {
        out.push({
          dataURL: 'data:image/jpeg;base64,' + buf.toString('base64'),
          width: info.w, height: info.h,
          t: it.seq / 1000, seq: it.seq, fast: true, capturedAt
        });
      }
      info.nextSeq = it.seq;
      try { fs.unlinkSync(p); } catch (_) {}
    } catch (_) {}
  }
  return out;
}
async function ensureScStream({ displayId, x, y, w, h }) {
  const displays = screen.getAllDisplays();
  const d = displays.find((v) => String(v.id) === String(displayId)) || screen.getPrimaryDisplay();
  const k = d.scaleFactor;
  const ss = Number(process.env.SCSTREAM_SCALE || k);
  const px = Number(x);
  const py = Number(y);
  const pw = Math.round(Number(w) * ss);
  const ph = Math.round(Number(h) * ss);
  const bin = path.join(ROOT, '..', 'bin', 'scstream');
  if (!fs.existsSync(bin)) return null;
  if (scStreamProc && scStreamInfo) {
    if (scStreamInfo.px === px && scStreamInfo.py === py && scStreamInfo.pw === pw && scStreamInfo.ph === ph) return scStreamInfo;
    stopScStream();
  }
  const out = path.join(os.tmpdir(), `myshot_scstream_${process.pid}_${Date.now()}.jpg`);
  try { fs.unlinkSync(out); } catch (_) {}
  const proc = spawn(bin, [String(d.id), String(x), String(y), String(w), String(h), String(pw), String(ph), out], { stdio: ['ignore', 'ignore', 'pipe'] });
  scStreamProc = proc;
  scStreamInfo = { out, px, py, pw, ph, w: pw, h: ph, startedAt: Date.now(), nextSeq: 0 };
  proc.stderr.on('data', (b) => { if (process.env.GRAB_DEBUG) logLine('[scstream]', String(b).trim()); });
  proc.on('exit', () => { if (scStreamProc === proc) { scStreamProc = null; scStreamInfo = null; } });
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 25));
    if (scStreamFrameFiles(scStreamInfo).length) return scStreamInfo;
    if (!scStreamProc) break;
  }
  stopScStream();
  return null;
}
async function captureScStreamFrame(args) {
  const frames = await captureScStreamFrames(args, 1);
  return frames[0] || null;
}
async function captureScStreamBatch(args) {
  return captureScStreamFrames(args, 8);
}

/* 常驻屏幕流取帧器：高速滚动时 screencapture 进程太慢，必须走常驻视频流 */
let streamGrabber = null;
let streamFrameWaiters = new Map();
let streamFrameSeq = 0;
let streamReady = false;

let scrollMonProc = null;
let scrollDirFile = null;
function ensureScrollMonitor() {
  if (scrollMonProc) return;
  const bin = path.join(ROOT, '..', 'bin', 'scrollmon');
  if (!fs.existsSync(bin)) return;
  const out = path.join(os.tmpdir(), `myshot_scrolldir_${process.pid}_${Date.now()}.log`);
  try { fs.unlinkSync(out); } catch (_) {}
  try {
    const p = spawn(bin, [out], { stdio: ['ignore', 'ignore', 'ignore'] });
    scrollMonProc = p; scrollDirFile = out;
    p.on('exit', () => { if (scrollMonProc === p) { scrollMonProc = null; scrollDirFile = null; } });
  } catch (_) { scrollMonProc = null; scrollDirFile = null; }
}
function stopScrollMonitor() {
  const p = scrollMonProc; scrollMonProc = null; scrollDirFile = null;
  if (p && !p.killed) { try { p.kill('SIGTERM'); } catch (_) {} }
}
function scrollDirectionAt(tSec) {
  if (!scrollDirFile) return 0;
  let text = '';
  try { text = fs.readFileSync(scrollDirFile, 'utf8'); } catch (_) { return 0; }
  const lines = text.trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const parts = lines[i].split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    const ts = Number(parts[0]);
    if (!Number.isFinite(ts) || ts > tSec) continue;
    return Math.sign(Number(parts[1]) || Number(parts[2]) || 0);
  }
  return 0;
}

function scrollDirectionLatest() {
  if (!scrollDirFile) return 0;
  let text = '';
  try { text = fs.readFileSync(scrollDirFile, 'utf8'); } catch (_) { return 0; }
  const lines = text.trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const parts = lines[i].split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;
    return Math.sign(Number(parts[1]) || Number(parts[2]) || 0);
  }
  return 0;
}

function scrollDirectionAtMany(times) {
  if (!scrollDirFile) return times.map(() => 0);
  let text = '';
  try { text = fs.readFileSync(scrollDirFile, 'utf8'); } catch (_) { return times.map(() => 0); }
  const lines = text.trim().split('\n');
  return times.map((tSec) => {
    for (let i = lines.length - 1; i >= 0; i--) {
      const parts = lines[i].split(/\s+/).filter(Boolean);
      if (parts.length < 2) continue;
      const ts = Number(parts[0]);
      if (!Number.isFinite(ts) || ts > tSec) continue;
      return Math.sign(Number(parts[1]) || Number(parts[2]) || 0);
    }
    return 0;
  });
}

function createStreamGrabber(display, sourceId) {
  if (streamGrabber && !streamGrabber.isDestroyed()) return;
  streamReady = false;
  pendingWindowSource = sourceId;
  installDisplayMediaHandler();
  const w = new BrowserWindow({
    show: false, webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true, backgroundThrottling: false
    }
  });
  streamGrabber = w;
  w.webContents.on('ipc-message', (_e, channel, payload) => {
    if (channel === 'streamgrabber:ready') {
      streamReady = !!payload;
      logLine('[stream] ready', JSON.stringify(payload));
    }
    if (channel === 'streamgrabber:frame') {
      const cb = streamFrameWaiters.get(payload.id);
      if (cb) { streamFrameWaiters.delete(payload.id); cb(payload); }
    }
  });
  w.loadFile(HTML('streamgrabber.html'));
  w.webContents.once('did-finish-load', () => {
    if (!w.isDestroyed()) w.webContents.send('streamgrabber:init', {});
  });
  w.on('closed', () => { streamGrabber = null; streamReady = false; });
}

function closeStreamGrabber() {
  streamFrameWaiters.clear();
  if (streamGrabber && !streamGrabber.isDestroyed()) streamGrabber.destroy();
  streamGrabber = null;
  streamReady = false;
}

function grabStreamFrame(rect, displayBounds) {
  return new Promise((resolve) => {
    // 流式取帧遇到越界矩形同样不能返回「尺寸对、内容缺」的帧；交给 captureRegion 抛错。
    if (regionOutside(rect, displayBounds)) return resolve(null);
    if (!streamGrabber || streamGrabber.isDestroyed() || !streamReady) return resolve(null);
    const id = ++streamFrameSeq;
    const requestedAt = Date.now() / 1000;
    const timer = setTimeout(() => {
      streamFrameWaiters.delete(id);
      resolve(null);
    }, 2500);
    streamFrameWaiters.set(id, (r) => {
      clearTimeout(timer);
      resolve(r.dataURL ? { ...r, capturedAt: requestedAt } : null);
    });
    streamGrabber.webContents.send('streamgrabber:request', {
      id, x: rect.x, y: rect.y, w: rect.w, h: rect.h,
      screenW: displayBounds.width, screenH: displayBounds.height
    });
  });
}

/* 长截图的「自动滚轮」：由程序按固定步长发滚轮事件，每步之间留时间抓帧。
   采用 CGEventCreateScrollWheelEvent，比让用户手动滚稳定得多。 */
const SCROLLPOST_BIN = path.join(ROOT, '..', 'bin', 'scrollpost');

function postScrollStep(x, y, delta) {
  return new Promise((resolve) => {
    if (!fs.existsSync(SCROLLPOST_BIN)) return resolve({ ok: false, reason: 'missing' });
    execFile(SCROLLPOST_BIN, [String(Math.round(x)), String(Math.round(y)), String(delta), '1', '120'],
      { timeout: 4000 }, (err, stdout) => {
        const out = String(stdout || '');
        if (out.includes('"trusted":false')) {
          logLine('[scroll] 自动滚轮被拒绝：缺辅助功能授权');
          return resolve({ ok: false, reason: 'no-accessibility' });
        }
        resolve({ ok: !err, reason: err ? String(err.message || err) : null });
      });
  });
}

/* 长截图：选区确认后把全屏遮罩挪走，只留 4 条细边框。
   原因：全屏 always-on-top 遮罩会把目标窗口"完全遮挡"，被遮挡的窗口不再重绘，
   抓屏拿到的每一帧都是同一张图，拼接自然接不上。 */
let scrollFrameWins = [];

function clearScrollFrames() {
  for (const w of scrollFrameWins) { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }
  scrollFrameWins = [];
}

function parkScrollOverlay(win, rect) {
  if (!win || win.isDestroyed() || !rect) return false;
  clearScrollFrames();
  const b = win.getBounds();
  const sx = b.x + Math.round(rect.x);
  const sy = b.y + Math.round(rect.y);
  const w = Math.max(8, Math.round(rect.w));
  const h = Math.max(8, Math.round(rect.h));
  const T = 2;

  const strip = (x, y, sw, sh) => {
    const s = new BrowserWindow({
      x, y, width: sw, height: sh,
      // macOS 无边框透明窗默认仍有系统圆角，2px 高的横条会被切掉大半截，四角永远接不上
      frame: false, transparent: true, hasShadow: false, roundedCorners: false,
      resizable: false, movable: false, skipTaskbar: true,
      focusable: false, show: false, acceptFirstMouse: false,
      webPreferences: { backgroundThrottling: false }
    });
    s.setAlwaysOnTop(true, 'screen-saver');
    s.setIgnoreMouseEvents(true);
    s.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    s.loadURL('data:text/html,' + encodeURIComponent(
      '<body style="margin:0;background:rgba(10,132,255,.95)"></body>'));
    s.once('ready-to-show', () => { if (!s.isDestroyed()) s.showInactive(); });
    return s;
  };

  // 边框放在选区之外：画在里面会被抓进每一帧，拼接后每道缝都有条蓝线
  const fx = sx - T; // 横条必须从左边框的外沿开始，否则左端缺一个 T×T 的角
  scrollFrameWins = [
    strip(fx, sy - T, w + T * 2, T),
    strip(fx, sy + h, w + T * 2, T),
    strip(fx, sy, T, h),
    strip(sx + w, sy, T, h)
  ];

  // 关键：把遮罩移到屏幕外，目标窗口不再被遮挡，才会继续重绘
  win.setBounds({ x: -6000, y: b.y, width: b.width, height: b.height });
  logLine('[scroll] 遮罩已移出屏幕，实际位置 =', JSON.stringify(win.getBounds()));
  return true;
}

/* 长截图端到端自检（可控内容）：自己造一个长页面，按固定步长滚动，核对帧数与总高度 */
async function runScrollProbe2() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const oldDir = settings.get().saveDir;
  settings.set({ saveDir: out, saveMethod: 'file' });

  const W = Number(process.env.SCROLL_W) || 620;
  const H = Number(process.env.SCROLL_H) || 260;
  const X = 220, Y = 160;
  const content = new BrowserWindow({ x: X, y: Y, width: W, height: H, show: true, frame: false, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } });
  let rows = Array.from({ length: 40 }, (_, i) =>
    `<section style="padding:14px 18px;border-bottom:1px solid #ddd;background:#fff;color:#222;font:13px/1.7 -apple-system">`
    + `<h2 style="font-size:16px;margin:0 0 8px">第 ${i + 1} 节 长截图文字场景</h2>`
    + `<p>这是一段用于复现真实长截图场景的正文。页面由大量重复的中文段落构成，`
    + `包含数字 ${i * 17 + 3}、英文 words and numbers 12345，以及常见的标点符号，用来模拟网页文章。</p>`
    + `<p>段落之间结构相似但内容略有不同，这类页面正是行指纹匹配最容易误判、`
    + `也是 Vision 平移配准需要正确处理的典型输入。</p></section>`
  ).join('');
  if (process.env.SCROLL_CHATFILE) {
    try {
      const msgs = JSON.parse(fs.readFileSync(process.env.SCROLL_CHATFILE, 'utf8'));
      const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      rows = msgs.map((m, i) => `<section style="padding:14px 18px;border-bottom:1px solid #ddd;background:#fff;color:#222">`
        + `<div style="font:12px -apple-system;color:#888;margin-bottom:6px">#${i + 1}</div>`
        + `<pre style="white-space:pre-wrap;margin:0;font:13px/1.7 -apple-system">${esc(m.text)}</pre></section>`).join('');
    } catch (e) { console.log('[scroll2] chatfile failed', String(e)); }
  }
  const fixedFooter = process.env.SCROLL_FIXED === '1'
    ? '<div style="position:fixed;left:0;right:0;bottom:0;height:50px;box-sizing:border-box;border-top:1px solid #ddd;background:rgba(250,250,250,.96);display:flex;align-items:center;justify-content:center;font:13px -apple-system;color:#666">消息输入框</div>'
    : '';
  await content.loadURL('data:text/html,' + encodeURIComponent(
    `<body style="margin:0">${rows}${fixedFooter}</body>`));
  console.log('[scroll2] dims', await content.webContents.executeJavaScript(
    'JSON.stringify({h:document.documentElement.scrollHeight,ch:document.documentElement.clientHeight,iw:innerWidth})'));
  if (process.env.SCROLL_START) {
    await content.webContents.executeJavaScript(`window.scrollTo(0, ${Number(process.env.SCROLL_START) || 0}); true`);
  }

  await sleep(600);
  startCapture('scroll');
  let ov = null;
  for (let i = 0; i < 60 && !ov; i++) {
    await sleep(100);
    ov = [...overlayWins.values()][0];
  }
  if (!ov) { console.log('[scroll2] overlay missing'); app.quit(); return; }
  await ov.webContents.executeJavaScript(`window.__probe.select(${X + 10}, ${Y + 10}, ${W - 20}, ${H - 20})`);
  await sleep(900);

  content.focus();
  const rawSteps = String(process.env.SCROLL_STEPS || '').split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0);
  let wheelMax = 0;
  if (process.env.SCROLL_WHEEL) {
    const px = Math.round(X + W / 2), py = Math.round(Y + H / 2);
    await content.webContents.executeJavaScript('window.__scrollMax = 0; window.__scrollMaxTimer = setInterval(() => { window.__scrollMax = Math.max(window.__scrollMax, window.scrollY); }, 5); true');
    const wheelTo = async (dir, target) => {
      for (let i = 0; i < 160; i++) {
        await postScrollStep(px, py, dir);
        await sleep(20);
        const y = await content.webContents.executeJavaScript('window.scrollY');
        wheelMax = Math.max(wheelMax, y);
        if ((dir < 0 && y >= target) || (dir > 0 && y <= target)) break;
      }
    };
    if (process.env.SCROLL_WHEEL === 'human') {
      if (process.env.SCROLL_BURST === '1') {
        const burst = (dir, ms) => new Promise((resolve) => {
          execFile('/tmp/scrollburst', [String(Math.round(px)), String(Math.round(py)), String(dir), String(Math.round(ms / 20)), '20'], { timeout: 30000 }, (err, stdout) => {
            if (err || String(stdout).includes('"trusted":false')) console.log('[scroll2] burst error', String(err || stdout));
            resolve();
          });
        });
        await burst(-1, 5800);
        wheelMax = Math.max(wheelMax, await content.webContents.executeJavaScript('window.scrollY'));
        console.log('[scroll2] human down1', await content.webContents.executeJavaScript('window.scrollY'));
        await burst(1, 3600);
        wheelMax = Math.max(wheelMax, await content.webContents.executeJavaScript('window.scrollY'));
        console.log('[scroll2] human up', await content.webContents.executeJavaScript('window.scrollY'));
        await burst(-1, 6700);
        wheelMax = Math.max(wheelMax, await content.webContents.executeJavaScript('window.scrollY'));
        console.log('[scroll2] human down2', await content.webContents.executeJavaScript('window.scrollY'));
        await sleep(Number(process.env.SCROLL_AFTER || 12000));
      } else {
      const wheelFor = async (dir, ms) => {
        const until = Date.now() + ms;
        while (Date.now() < until) {
          await postScrollStep(px, py, dir);
          await sleep(20);
          const y = await content.webContents.executeJavaScript('window.scrollY');
          wheelMax = Math.max(wheelMax, y);
        }
        return content.webContents.executeJavaScript('window.scrollY');
      };
      console.log('[scroll2] human down1', await wheelFor(-1, 5700));
      console.log('[scroll2] human up', await wheelFor(1, 3600));
      console.log('[scroll2] human down2', await wheelFor(-1, 6150));
      await sleep(Number(process.env.SCROLL_AFTER || 2500));
      }
    } else if (process.env.SCROLL_WHEEL === 'roundtrip') {
      await wheelTo(-6, 600);
      console.log('[scroll2] wheel down1', await content.webContents.executeJavaScript('window.scrollY'));
      await sleep(800);
      await wheelTo(6, 0);
      console.log('[scroll2] wheel up', await content.webContents.executeJavaScript('window.scrollY'));
      await sleep(800);
      await wheelTo(-6, 800);
      console.log('[scroll2] wheel down2', await content.webContents.executeJavaScript('window.scrollY'));
      await sleep(2500);
    } else if (process.env.SCROLL_WHEEL === 'stress') {
      for (const [dir, target] of [[-6, 400], [6, 100], [-6, 700], [6, 200], [-6, 900], [6, 0]]) {
        await wheelTo(dir, target);
        console.log('[scroll2] wheel stress', dir, await content.webContents.executeJavaScript('window.scrollY'));
      }
      await sleep(2500);
    } else {
      await wheelTo(-6, 600);
      console.log('[scroll2] wheel mid', await content.webContents.executeJavaScript('window.scrollY'));
      await sleep(500);
      const settledY = await content.webContents.executeJavaScript('window.scrollY');
      wheelMax = Math.max(wheelMax, settledY);
      console.log('[scroll2] wheel mid-settled', settledY);
      await wheelTo(6, 0);
      console.log('[scroll2] wheel done', await content.webContents.executeJavaScript('window.scrollY'));
      await sleep(2500);
    }
    wheelMax = await content.webContents.executeJavaScript('window.__scrollMax');
  } else if (process.env.SCROLL_SMOOTH === '1') {
    const total = Number(process.env.SCROLL_TOTAL || 1500);
    const step = Number(process.env.SCROLL_STEP || 2);
    const every = Number(process.env.SCROLL_EVERY || 24);
    const y = await content.webContents.executeJavaScript(`(async () => {
      let left = ${total};
      while (left > 0) {
        const d = Math.min(${step}, left);
        window.scrollBy(0, d);
        left -= d;
        await new Promise((r) => setTimeout(r, ${every}));
      }
      return window.scrollY;
    })()`);
    console.log('[scroll2] smooth scrollY =', y, 'total =', total, 'step =', step, 'every =', every);
    await sleep(2500);
  } else {
    for (let i = 0; i < 6; i++) {
      const step = rawSteps.length ? (rawSteps[Math.min(i, rawSteps.length - 1)] || 150) : Number(process.env.SCROLL_STEP || 150);
      const y = await content.webContents.executeJavaScript(`window.scrollBy(0, ${step}); window.scrollY`);
      console.log('[scroll2] scrollY =', y, 'step =', step);
      await sleep(Number(process.env.SCROLL_GAP || 2000));
    }
  }
  // The capture timer is timed in the overlay; wait for it to go idle before
  // reading state, otherwise a slow candidate scan leaves the last frames queued.
  await ov.webContents.executeJavaScript('window.__probe.waitIdle(20000)');
  const st = await ov.webContents.executeJavaScript('window.__probe.state()');
  console.log('[scroll2] state', JSON.stringify({ frames: st.frames, cssHeight: st.cssHeight, history: st.history.length, historyTail: st.history.slice(-8), reverseMode: st.reverseMode, reverseStreak: st.reverseStreak, lastMatch: st.match, lastStepDelta: st.lastStepDelta, lastFull: st.lastFull, fixedBottom: st.fixedBottom, fixedBottomChecked: st.fixedBottomChecked, selH: st.selH, skipped: st.skipped, ticks: st.ticks, lastTickMs: st.lastTickMs, warning: st.warning, docMatch: st.docMatch, fixedDiag: st.fixedDiag }));
  if (process.env.SCROLL_WHEEL) {
    const expected = st.selH + Math.round(wheelMax);
    console.log('[scroll2] wheel-check', JSON.stringify({ maxSeen: wheelMax, expected, cssHeight: st.cssHeight, ok: st.frames > 1 && Math.abs(st.cssHeight - expected) <= 2 }));
  }
  if (process.env.SCROLL_STATE_OUT) fs.writeFileSync(process.env.SCROLL_STATE_OUT, JSON.stringify(st));
  await ov.webContents.executeJavaScript('window.__probe.confirmFinish && window.__probe.confirmFinish(); true').catch(() => {});
  await ov.webContents.executeJavaScript('window.__probe.finish && window.__probe.finish()').catch(() => {});
  await sleep(1500);
  const files = fs.readdirSync(out).filter((f) => f.startsWith('myShot_') && f.endsWith('.png')).sort();
  if (files.length) {
    const f = path.join(out, files[files.length - 1]);
    const img = nativeImage.createFromPath(f);
    console.log('[scroll2] saved', files[files.length - 1], JSON.stringify(img.getSize()));
  }
  // 校验：文件是否落盘、剪贴板是否拿到了这张长图
  const clip = clipboard.readImage();
  const cs = clip.getSize();
  console.log('[scroll2] clipboard', cs.width + 'x' + cs.height);
  settings.set({ saveDir: oldDir });
  content.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 长截图退出生命周期：取景框必须清空，scroll.html 不能进普通截图预热池。 */

async function runScrollLifecycleProbe() {
  const d = screen.getPrimaryDisplay();
  const b = d.bounds;
  startCapture('scroll');
  await sleep(1800);
  const scrollWin = [...overlayWins.values()].find((w) => w && !w.isDestroyed() && w.__scrollOverlay);
  if (!scrollWin) { console.log('[scroll-lifecycle] scroll overlay missing'); app.quit(); return; }

  const selW = Math.min(600, Math.max(40, b.width - 160));
  const selH = Math.min(400, Math.max(40, b.height - 160));
  await scrollWin.webContents.executeJavaScript(
    `window.__probe.select(80, 80, ${selW}, ${selH})`).catch(() => {});
  await sleep(1200);
  const parked = scrollFrameWins.length;
  const isScroll = scrollWin.__scrollOverlay === true;
  const frameBounds = scrollFrameWins.map((w) => w.getBounds());
  const [top, bottom, left, right] = frameBounds;
  const cornersClosed = parked === 4
    && top.x === left.x && top.y + top.height === left.y
    && bottom.x === left.x && bottom.y === left.y + left.height
    && top.x + top.width === right.x + right.width
    && top.y + top.height === right.y && bottom.y === right.y + right.height;

  // 不await overlayAction 的 Promise：cancel 会销毁这个 renderer，Promise 不会回。
  await scrollWin.webContents.executeJavaScript(
    'window.api.overlayAction({ action: "cancel" }); true').catch(() => {});
  await sleep(700);
  const framesAfter = scrollFrameWins.length;
  const warmHasScroll = [...warmShells.values()]
    .some((w) => w && !w.isDestroyed() && w.__scrollOverlay);
  const warmUrls = [...warmShells.values()]
    .filter((w) => w && !w.isDestroyed())
    .map((w) => w.webContents.getURL().split('/').pop());

  await startCapture('area');
  await sleep(1200);
  const next = [...overlayWins.values()].find((w) => w && !w.isDestroyed());
  const nextUrl = next ? next.webContents.getURL() : '';
  const nextIsOverlay = /(^|\/)overlay\.html(?:$|[?#])/.test(nextUrl);
  const ok = parked === 4 && isScroll && cornersClosed && framesAfter === 0 && !warmHasScroll && nextIsOverlay;
  console.log('[scroll-lifecycle]', JSON.stringify({
    parked, isScroll, cornersClosed, frameBounds, framesAfter, warmHasScroll, warmUrls, nextUrl, nextIsOverlay
  }));
  console.log('[scroll-lifecycle]', ok ? 'PASS' : 'FAIL');
  if (next) await next.webContents.executeJavaScript(
    'window.api.overlayAction({ action: "cancel" }); true').catch(() => {});
  await sleep(400);
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 视频流实时性自检：长截图走的是 getUserMedia 桌面流，验证这一路拿到的是不是活画面 */
async function runStreamFrameProbe() {
  const d = screen.getPrimaryDisplay();
  const { src } = await pickScreenSource(d.id);
  if (!src) { console.log('[streamframe] no source'); app.quit(); return; }

  const w = new BrowserWindow({ x: 200, y: 200, width: 420, height: 260, frame: false,
    backgroundColor: '#FF3B30', alwaysOnTop: true, show: true });
  await sleep(500);

  const holder = new BrowserWindow({ show: false, webPreferences: { contextIsolation: false } });
  await holder.loadURL('about:blank');

  const script = (ms) => `(async () => {
    const st = await navigator.mediaDevices.getUserMedia({ audio:false, video:{ mandatory:{ chromeMediaSource:'desktop', chromeMediaSourceId:'${src.id}', maxWidth:1920, maxHeight:1080 } } });
    const v = document.createElement('video'); v.srcObject = st; v.muted = true; await v.play();
    await new Promise(r => setTimeout(r, ${ms}));
    const c = document.createElement('canvas'); c.width = 320; c.height = 200;
    const ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0, 320, 200);
    const px = ctx.getImageData(0,0,320,200).data;
    let h = 0; for (let i = 0; i < px.length; i += 64) h = (h * 31 + px[i]) >>> 0;
    const size = v.videoWidth + 'x' + v.videoHeight;
    st.getTracks().forEach(t => t.stop());
    return { h, size };
  })()`;

  const before = await holder.webContents.executeJavaScript(script(600));
  await w.webContents.loadURL('data:text/html,<body style="background:%230A84FF;margin:0"></body>');
  await sleep(900);
  const after = await holder.webContents.executeJavaScript(script(600));

  console.log('[streamframe]', JSON.stringify({
    before, after, streamUpdates: before.h !== after.h
  }));
  w.destroy(); holder.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 长截图质量归因：同一块区域用三条路径各抓一次，比 PSNR 看差在哪一环
   A = screencapture（原生 PNG，地面真值）
   B = 常驻屏幕流（getDisplayMedia → video → canvas，长截图实际走的路）
   C = desktopCapturer 原始位图（普通截图走的路） */
async function runFrameQualityProbe() {
  const d = screen.getPrimaryDisplay();
  const dir = path.join(os.tmpdir(), 'fq');
  ensureDir(dir);
  const rect = { x: 260, y: 220, w: 620, h: 400 };
  const win = new BrowserWindow({
    x: rect.x, y: rect.y, width: rect.w, height: rect.h, frame: false,
    backgroundColor: '#ffffff', show: true, alwaysOnTop: true
  });
  await win.loadURL('data:text/html,' + encodeURIComponent(`
    <body style="margin:0;background:#fff;font:15px -apple-system,'PingFang SC',sans-serif;color:#111">
      <div style="padding:14px 16px;line-height:24px">
        <b>长截图清晰度对照</b> — myShot 拼接质量测试页<br>
        这一段是 15px 正文，用来判断拼接后有没有被重采样：<br>
        中文汉字笔画、英文 baseline、数字 0123456789 都要能分辨<br>
        <span style="font-family:Menlo,monospace">mono 0123 iIl1| 细线 ▏▎▍▌▋</span><br>
        <span style="color:#c00">红色文字</span> <span style="color:#06c">蓝色文字</span> 看有没有彩边<br>
        <span style="font-size:11px">小字 11px 最容易糊</span>
      </div>
      <svg width="620" height="80"><path d="M10 40 H610" stroke="#000" stroke-width="1"/>
      <path d="M10 60 H610" stroke="#888" stroke-width="0.5"/></svg>
    </body>`));
  await sleep(700);

  const save = (name, dataURL) => {
    const img = nativeImage.createFromDataURL(dataURL);
    const f = path.join(dir, name);
    fs.writeFileSync(f, img.toPNG());
    return { file: f, size: img.getSize() };
  };

  const a = save('A_native.png', (await scCapture(rect)).dataURL);

  const src = await pickScreenSource(d.id);
  let b = null;
  if (src) {
    createStreamGrabber(d, src.id);
    for (let i = 0; i < 40 && !streamReady; i++) await sleep(100);
    const f = await grabStreamFrame(rect, d.bounds);
    if (f) b = save('B_stream.png', f.dataURL);
  }

  let c = null;
  const raw = await grabDisplaysRaw([d]);
  if (raw && raw.length) {
    const one = raw[0];
    const bmp = nativeImage.createFromBitmap(Buffer.from(one.bitmap.buffer), {
      width: one.bitmap.width, height: one.bitmap.height
    });
    const cropped = bmp.crop({
      x: rect.x * d.scaleFactor, y: rect.y * d.scaleFactor,
      width: rect.w * d.scaleFactor, height: rect.h * d.scaleFactor
    });
    const f = path.join(dir, 'C_desktopCapturer.png');
    fs.writeFileSync(f, cropped.toPNG());
    c = { file: f, size: cropped.getSize() };
  }

  const load = (p) => nativeImage.createFromPath(p);
  const psnr = (p1, p2) => {
    const A = load(p1).toBitmap(), B = load(p2).toBitmap();
    if (A.length !== B.length) return null;
    let se = 0;
    for (let i = 0; i < A.length; i += 4) {
      const d0 = A[i] - B[i], d1 = A[i + 1] - B[i + 1], d2 = A[i + 2] - B[i + 2];
      se += d0 * d0 + d1 * d1 + d2 * d2;
    }
    const mse = se / (A.length / 4 * 3);
    return mse === 0 ? 99 : Math.round(10 * Math.log10(255 * 255 / mse) * 100) / 100;
  };

  console.log('[frameq]', JSON.stringify({
    A: a && a.size, B: b && b.size, C: c && c.size,
    psnr_AB: b ? psnr(a.file, b.file) : null,
    psnr_AC: c ? psnr(a.file, c.file) : null
  }));
  win.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 400);
}

/* 托盘菜单结构自检：把实际会显示出来的菜单逐层打出来，改完菜单跑一遍就能对照 */
function runMenuProbe() {
  const dump = (items, depth) => items.map((it) => {
    const pad = '  '.repeat(depth);
    if (it.type === 'separator') return pad + '───';
    let line = pad + (it.label || '(无标题)');
    if (it.accelerator) line += '   [' + it.accelerator + ']';
    if (it.enabled === false) line += '   (disabled)';
    if (it.submenu) line += '\n' + dump(it.submenu, depth + 1);
    return line;
  }).join('\n');
  console.log('[menu] 顶层项 ' + trayMenuTemplate().filter((i) => i.type !== 'separator').length);
  console.log('[menu]\n' + dump(trayMenuTemplate(), 0));
  console.log('[menu] 标注目标 = ' + (latestShotPath() || '(无)'));
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 「标注」入口自检：打开最近一张截图，确认进入标注态并截屏留证 */
async function runAnnotateProbe() {
  const ok = await annotateLast();
  console.log('[annotate] opened=' + ok + ' target=' + (latestShotPath() || '(无)'));
  await sleep(1600);
  const ov = [...overlayWins.values()][0];
  if (ov) {
    try {
      const st = await ov.webContents.executeJavaScript('window.__probe.state()');
      console.log('[annotate] state ' + JSON.stringify(st));
      const ids = await ov.webContents.executeJavaScript(
        "Array.from(document.querySelectorAll('#toolbar .tb-btn')).map(b => b.id || b.dataset.tool).join('|')");
      console.log('[annotate] toolbar ' + ids);
    } catch (e) { console.log('[annotate] state error ' + e.message); }
    const img = await ov.webContents.capturePage();
    const out = path.join(os.tmpdir(), 'annotate_probe.png');
    fs.writeFileSync(out, img.toPNG());
    console.log('[annotate] shot ' + out);
  }
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 贴图按钮回归：用真实鼠标事件点选选区顶部栏、左侧竖条、底部工具条三处的贴图按钮。
   三处都走 finish('pin')；之前只有底部能用，是因为 onDown 的 capture 阶段把
   .selbar / .selstrip 上的 mousedown 当成了重新框选。 */
async function runPinButtonsProbe() {
  const cases = [
    ['top', "document.querySelectorAll('#selbar .sb-btn')[0]"],
    ['left', "[...document.querySelectorAll('#selstrip .sb-btn')].pop()"],
    ['bottom', "document.getElementById('act_pin')"]
  ];
  const results = [];
  for (const [name, expr] of cases) {
    // 普通区域选区（不是 annotateLast 的整图选区）：顶部栏位于选区外，
    // 才能覆盖用户看到顶部贴图按钮的实际路径。
    await startCapture('area');
    await sleep(700);
    const ov = [...overlayWins.values()].find((w) => w && !w.isDestroyed());
    if (!ov) { results.push({ name, ok: false, error: 'no overlay' }); continue; }
    const ds = await ov.webContents.executeJavaScript('window.__probe.dragSelect(300,200,900,600)');
    await sleep(400);
    const rect = await ov.webContents.executeJavaScript(`(() => {
      const e = ${expr};
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
      const hit = document.elementFromPoint(x, y);
      return { x, y, w: Math.round(r.width), h: Math.round(r.height),
        hit: hit ? (hit.id || hit.className) : null, toolbar: !!e.closest('.toolbar') };
    })()`).catch(() => null);
    if (!rect) { results.push({ name, ok: false, error: 'button missing' }); ov.destroy(); continue; }
    await ov.webContents.executeJavaScript("window.__down=[]; if(!window.__downProbe){window.__downProbe=1; document.addEventListener('mousedown',e=>window.__down.push({t:e.target.id||e.target.className,b:e.button}),true);} true").catch(() => {});
    ov.webContents.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(60);
    ov.webContents.sendInputEvent({ type: 'mouseUp', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(700);
    const pins = pinWins.size;
    const alive = !ov.isDestroyed();
    const state = alive ? await ov.webContents.executeJavaScript('({ ...window.__probe.state(), down: window.__down })').catch(() => null) : null;
    results.push({ name, ok: pins > 0, pins, ds, rect, overlayAlive: alive, sel: state && state.sel, tool: state && state.tool, down: state && state.down });
    for (const w of [...pinWins]) if (!w.isDestroyed()) w.destroy();
    for (const w of [...overlayWins.values()]) if (w && !w.isDestroyed()) w.destroy();
    await sleep(250);
  }
  console.log('[pin-buttons] ' + JSON.stringify(results));
  console.log('[pin-buttons] ' + (results.every((r) => r.ok) ? 'PASS' : 'FAIL'));
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 马赛克自检：三种形态各画一条轨迹，导出图 + 单次重绘耗时 */
/* 拖拽/标注响应：用真实鼠标事件画一条长线，统计每帧 render() 成本
   （>16.7ms 就会掉到 60fps 以下，用户会觉得"不跟手"） */
async function runDragProbe() {
  await sleep(2200);
  await startCapture('area');
  await sleep(700);
  const win = overlayWins.values().next().value;
  if (!win) { console.log('[drag] 没有遮罩窗口'); app.quit(); return; }
  win.focus();
  win.webContents.focus();
  await sleep(200);

  // 先框选，再切到铅笔工具，然后清空采样
  await win.webContents.executeJavaScript(
    'window.__probe.dragSelect(300,200,900,600); window.__probe.tool("pencil"); window.__probe.resetPerf(); true'
  );
  await sleep(200);

  const t0 = Date.now();
  win.webContents.sendInputEvent({ type: 'mouseDown', x: 420, y: 320, button: 'left', clickCount: 1 });
  const N = 90;
  for (let i = 0; i < N; i++) {
    const x = 420 + i * 5;
    const y = 320 + Math.round(Math.sin(i / 6) * 120);
    win.webContents.sendInputEvent({ type: 'mouseMove', x, y, button: 'left', modifiers: ['leftButtonDown'] });
    await sleep(8);
  }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: 420 + (N - 1) * 5, y: 320, button: 'left', clickCount: 1 });
  const dragMs = Date.now() - t0;
  await sleep(400);

  const out = await win.webContents.executeJavaScript(
    '({ perf: window.__probe.perfStats(), state: window.__probe.state() })'
  );
  console.log('[drag] 事件', N, '个 用时', dragMs, 'ms →', JSON.stringify(out.perf));
  console.log('[drag] 标注数', out.state.items, '选区', JSON.stringify(out.state.sel));
  await win.webContents.executeJavaScript('window.api.overlayAction({ action: "cancel" })');
  await sleep(300);
  app.quit();
}

/* 预热复用回归：连续两次截图，第二次不能带着第一次的选区与标注 */
async function runWarmProbe() {
  // 探针模式下启动预热被跳过，这里手动预热一次（等页面加载完）
  for (const d of screen.getAllDisplays()) warmOverlay(d);
  await sleep(1500);
  const grabWin = () => overlayWins.values().next().value;
  const state = (w) => w.webContents.executeJavaScript('window.__probe.state()');

  await startCapture('area');
  await sleep(500);
  let w = grabWin();
  if (!w) { console.log('[warm] 第一次截图没拿到遮罩窗口'); app.quit(); return; }
  const a = await w.webContents.executeJavaScript(
    'window.__probe.dragSelect(200,150,700,550); window.__probe.annotate("rect",[[300,250],[500,400]]); window.__probe.state()'
  );
  console.log('[warm] 第一次', JSON.stringify({ items: a.items, sel: a.sel, stage: a.stage }));
  await w.webContents.executeJavaScript('window.api.overlayAction({ action: "cancel" })');
  await sleep(400);

  await startCapture('area');
  await sleep(500);
  w = grabWin();
  if (!w) { console.log('[warm] 第二次截图没拿到遮罩窗口'); app.quit(); return; }
  const b = await state(w);
  console.log('[warm] 第二次', JSON.stringify({ items: b.items, sel: b.sel, stage: b.stage, img: b.img, sameWin: true }));
  const clean = b.items === 0 && b.sel === null && b.stage !== 'annotate';
  console.log('[warm] 复用干净', clean ? 'OK' : 'LEAK');
  try {
    const fp = grabFramePath();
    const bench = await w.webContents.executeJavaScript(`(async () => {
      const p = ${JSON.stringify(fp)};
      const fa = [], ib = [];
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        const res = await fetch('myshot-raw://frame?p=' + encodeURIComponent(p));
        const buf = await res.arrayBuffer();
        fa.push({ ms: Math.round(performance.now() - t0), bytes: buf.byteLength });
      }
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        const buf = await window.api.shotFrame(p);
        ib.push({ ms: Math.round(performance.now() - t0), bytes: buf ? buf.byteLength : 0 });
      }
      return { fetch: fa, ipc: ib };
    })()`);
    console.log('[warm] 取帧基准', JSON.stringify(bench));
  } catch (e) { console.log('[warm] 取帧基准失败', e.message); }
  await w.webContents.executeJavaScript('window.api.overlayAction({ action: "cancel" })');
  await sleep(300);
  console.log('[warm] 预热池大小', warmShells.size);
  app.quit();
}

/* 元素级不透明度自检：真抓屏 → 框选 → 真 WheelEvent（⌥/⇧⌥/普通）→ 像素比对预览与导出 */
async function runOpacityProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  hideOwnWindows();
  await sleep(200);
  const { displays, map } = await grabDisplays();
  const d = displays[0];
  const shot = map.get(d.id);
  if (!shot) { console.log('[opacity] no shot'); app.isQuiting = true; app.quit(); return; }
  const ov = createOverlayWindow(d, shot, 'area', {});
  await sleep(1400);
  const sel = await ov.webContents.executeJavaScript('window.__probe.dragSelect(300, 200, 1200, 900)');
  console.log('[opacity] select ' + JSON.stringify(sel));
  const wheel = await ov.webContents.executeJavaScript('window.__probe.opacityTest()');
  console.log('[opacity] wheel ' + JSON.stringify(wheel));
  const pixels = await ov.webContents.executeJavaScript('window.__probe.opacityPixels()');
  console.log('[opacity] pixels ' + JSON.stringify(pixels));
  const mosaic = await ov.webContents.executeJavaScript('window.__probe.opacityMosaicPixels()');
  console.log('[opacity] mosaic ' + JSON.stringify(mosaic));
  const dataURL = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
  if (dataURL) {
    const file = path.join(out, 'opacity_50.png');
    fs.writeFileSync(file, nativeImage.createFromDataURL(dataURL).toPNG());
    console.log('[opacity] file=' + file);
  }
  const wheelOk = wheel && wheel.afterAlt === 51 && wheel.afterShiftAlt === 41
    && wheel.normalOpacity === 41 && wheel.normalWidth === 4 && wheel.afterUndo === 50
    && wheel.highlightAfter === 90 && wheel.mosaicAfter === 90;
  const pixelOk = pixels && Array.isArray(pixels.expected) && Array.isArray(pixels.export)
    && pixels.expected.slice(0, 3).every((v, i) => Math.abs(v - pixels.export[i]) <= 3);
  const mosaicOk = mosaic && mosaic.a100 > 200 && Math.abs(mosaic.ratio - 0.4) <= 0.03;
  console.log('[opacity] verdict wheel=' + (wheelOk ? 'OK' : 'FAIL') + ' pixels=' + (pixelOk ? 'OK' : 'FAIL') + ' mosaic=' + (mosaicOk ? 'OK' : 'FAIL'));
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 400);
}

async function runMosaicProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  hideOwnWindows();
  await sleep(200);
  const { displays, map } = await grabDisplays();
  const d = displays[0];
  const shot = map.get(d.id);
  if (!shot) { console.log('[mosaic] no shot'); app.isQuiting = true; app.quit(); return; }
  const ov = createOverlayWindow(d, shot, 'area', {});
  await sleep(1400);
  const defs = await ov.webContents.executeJavaScript('window.__probe.defaults()');
  console.log('[mosaic] 默认值 ' + JSON.stringify(defs));
  const pts = [];
  for (let i = 0; i < 60; i++) {
    pts.push([300 + i * 12, 300 + Math.round(Math.sin(i / 6) * 60)]);
  }
  for (const style of ['pixel', 'frost']) {
    const r = await ov.webContents.executeJavaScript(
      `window.__probe.mosaicTest(${JSON.stringify(style)}, ${JSON.stringify(pts)}, 10, 100)`);
    const dataURL = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
    const file = path.join(out, `mosaic_${style}.png`);
    fs.writeFileSync(file, nativeImage.createFromDataURL(dataURL).toPNG());
    console.log(`[mosaic] ${style} ` + JSON.stringify(r) + ' file=' + file);
  }
  // 大小 / 不透明度对比：同一段轨迹，分别用 大小=1 / 大小=10、不透明度=100 / 40
  const pts2 = [];
  for (let i = 0; i < 70; i++) pts2.push([700 + i * 12, 180 + Math.round(Math.sin(i / 5) * 8)]);
  for (const [sz, op] of [[1, 100], [10, 100], [10, 40]]) {
    const r2 = await ov.webContents.executeJavaScript(
      `window.__probe.mosaicTest('pixel', ${JSON.stringify(pts2)}, ${sz}, ${op})`);
    const u2 = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
    if (u2) fs.writeFileSync(path.join(out, `mosaic_s${sz}_o${op}.png`), nativeImage.createFromDataURL(u2).toPNG());
    console.log(`[mosaic] size${sz} op${op} ` + JSON.stringify(r2));
  }

  // 真实拖拽（合成鼠标事件）→ 看轨迹点数与 bbox
  await ov.webContents.executeJavaScript(
    `window.__probe.clear(); window.__probe.dragSelect(300, 200, 1200, 900); void 0;`);
  await sleep(300);
  await ov.webContents.executeJavaScript(
    `const b = document.querySelector('.tb-btn[data-tool="mosaic"]'); if (b) b.click(); void 0;`);
  await sleep(150);
  const send = (type, x, y) => ov.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  send('mouseDown', 360, 430);
  for (let i = 1; i <= 20; i++) {
    send('mouseMove', 360 + i * 30, 430 + Math.round(Math.sin(i / 3) * 18));
    await sleep(22); // 模拟真人拖拽速度，避免被 rAF 合并掉
  }
  send('mouseUp', 960, 430);
  await sleep(200);
  const dragInfo = await ov.webContents.executeJavaScript('window.__probe.items()');
  console.log('[mosaic] drag ' + JSON.stringify(dragInfo));
  const dragUrl = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
  if (dragUrl) fs.writeFileSync(path.join(out, 'mosaic_drag.png'), nativeImage.createFromDataURL(dragUrl).toPNG());

  // 快速拖拽（不等帧）：收尾时应补上落点，笔迹要能到终点
  await ov.webContents.executeJavaScript('window.__probe.clear(); void 0;');
  send('mouseDown', 360, 1000);
  for (let i = 1; i <= 20; i++) send('mouseMove', 360 + i * 30, 1000);
  send('mouseUp', 960, 1000);
  await sleep(250);
  const fast = await ov.webContents.executeJavaScript('window.__probe.items()');
  console.log('[mosaic] fastdrag ' + JSON.stringify(fast));

  // 形态菜单：再点一次马赛克按钮弹出
  await ov.webContents.executeJavaScript(
    `const b2 = document.querySelector('.tb-btn[data-tool="mosaic"]'); if (b2) b2.click(); void 0;`);
  await sleep(300);
  const pop = await ov.capturePage();
  fs.writeFileSync(path.join(out, 'mosaic_pop.png'), pop.toPNG());
  const popInfo = await ov.webContents.executeJavaScript(
    `({ open: !document.querySelector('#popover').classList.contains('hidden'),
        radios: [...document.querySelectorAll('#popover .ms-radio')].map(r => (r.classList.contains('on') ? '*' : '') + r.textContent.trim()),
        sliders: [...document.querySelectorAll('#popover .ms-row')].map(r => r.querySelector('span').textContent + '=' + r.querySelector('b').textContent + ' [' + r.querySelector('input').min + '..' + r.querySelector('input').max + ']') })`);
  console.log('[mosaic] popover ' + JSON.stringify(popInfo));

  // 单点（没有拖动，只按一下）也要能画出圆点
  const dot = await ov.webContents.executeJavaScript(
    `window.__probe.mosaicTest('pixel', [[300, 700]], 10, 100)`);
  const dotUrl = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
  fs.writeFileSync(path.join(out, 'mosaic_dot.png'), nativeImage.createFromDataURL(dotUrl).toPNG());
  console.log('[mosaic] dot ' + JSON.stringify(dot));
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 400);
}

/* 十字定位自检：开遮罩 → 把光标移到固定点 → 截屏判断该行/列是否比邻域更亮 */
async function runBorderProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  hideOwnWindows();
  await sleep(200);
  const { displays, map } = await grabDisplays();
  const d = displays[0];
  const shot = map.get(d.id);
  if (!shot) { console.log('[border] no shot'); app.isQuiting = true; app.quit(); return; }
  const ov = createOverlayWindow(d, shot, 'area', {});
  await sleep(1400);
  await ov.webContents.executeJavaScript('window.__probe.dragSelect(300, 200, 900, 600)');
  await sleep(400);
  const rows = await ov.webContents.executeJavaScript('window.__probe.colSample(600, 195, 206)');
  const cols = await ov.webContents.executeJavaScript('window.__probe.colSample(300.5, 195, 206)');
  const summary = (arr) => {
    const on = arr.map((v, i) => ({ y: 195 + i, a: v[3], c: v.slice(0, 3) })).filter((o) => o.a > 8);
    return { rows: on.map((o) => o.y + ':' + o.c.join(',') + '@' + o.a), n: on.length };
  };
  console.log('[border] 上边框(列 600) ' + JSON.stringify(summary(rows)));
  console.log('[border] 左边界外(列 300.5) ' + JSON.stringify(summary(cols)));
  const cap = await ov.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'border_probe.png'), cap.toPNG());
  const win = ov;
  win.destroy();
  app.isQuiting = true;
  app.quit();
}

async function runCrossProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  hideOwnWindows();
  await sleep(200);
  const { displays, map } = await grabDisplays();
  const d = displays[0];
  const shot = map.get(d.id);
  if (!shot) { console.log('[cross] no shot'); app.isQuiting = true; app.quit(); return; }
  const ov = createOverlayWindow(d, shot, 'area', {});
  await sleep(1400);
  const pt = { x: 600, y: 400 };
  ov.focus();
  ov.webContents.focus();
  ov.webContents.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y, movementX: 1, movementY: 1 });
  await sleep(300);
  const st1 = await ov.webContents.executeJavaScript('window.__probe.state()');
  console.log('[cross] 合成鼠标事件后 mouse=' + JSON.stringify(st1.mouse));
  // 不依赖合成事件：直接把光标位置交给渲染进程，验证绘制本身
  await ov.webContents.executeJavaScript(`window.__probe.crossAt(${pt.x}, ${pt.y})`);
  await sleep(300);
  const cap = await ov.webContents.capturePage();
  const file = path.join(out, 'cross_probe.png');
  fs.writeFileSync(file, cap.toPNG());
  const size = cap.getSize();
  const bmp = cap.toBitmap();
  const dpr = Math.max(1, Math.round(size.width / d.bounds.width));
  const px = Math.min(size.width - 12, Math.round(pt.x * dpr));
  const py = Math.min(size.height - 12, Math.round(pt.y * dpr));
  const luma = (x, y) => {
    const i = (Math.max(0, Math.min(size.height - 1, y)) * size.width
      + Math.max(0, Math.min(size.width - 1, x))) * 4;
    return (bmp[i] + bmp[i + 1] + bmp[i + 2]) / 3;
  };
  // 竖线在水平线下方 100px 处取样，横线在垂直线右侧 100px 处取样，避开交叉点
  const onV = luma(px, py + 100);
  const offV = (luma(px - 10, py + 100) + luma(px + 10, py + 100)) / 2;
  const onH = luma(px + 100, py);
  const offH = (luma(px + 100, py - 10) + luma(px + 100, py + 10)) / 2;
  // 线芯颜色 / 线宽 / 有没有描边光晕：沿鼠标下方 100px 的行横切竖线
  const rowPx = await ov.webContents.executeJavaScript(
    `window.__probe.crossSample(${pt.y + 100}, ${pt.x - 6}, ${pt.x + 7})`);
  const line = rowPx.filter((p) => p[3] > 200);
  const core = line.length ? line[Math.floor(line.length / 2)] : null;
  const halo = rowPx.filter((p) => p[3] > 20 && p[3] <= 200).length;
  // 选区前是否暗化：比较画布像素与底图同位置像素
  const pc1 = await ov.webContents.executeJavaScript(`window.__probe.pixelCheck(300, 300)`);
  const pc2 = await ov.webContents.executeJavaScript(`window.__probe.pixelCheck(1200, 700)`);
  const dimmed = [pc1, pc2].map((p) => (p.img ? (p.img[0] - p.base[0]) : null));
  // 拖拽框选过程中准星是否仍然显示（实测：拖拽时准星不隐藏）
  const sendC = (type, x, y) => ov.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  sendC('mouseDown', 300, 300);
  await sleep(80);
  sendC('mouseMove', 600, 400);
  await sleep(260);
  // 用渲染进程直接构造「拖拽中」状态，避免合成事件是否送达带来的不确定性
  const dragSt = await ov.webContents.executeJavaScript('window.__probe.setDrag(300, 300, 600, 400)');
  await sleep(120);
  const dragRow = await ov.webContents.executeJavaScript(
    `window.__probe.crossSample(500, 594, 607)`);
  const dragLine = dragRow.filter((p) => p[3] > 200).length;
  const dragCore = dragRow.find((p) => p[3] > 200) || null;
  sendC('mouseUp', 600, 400);
  await sleep(120);
  console.log('[cross-drag] ' + JSON.stringify({
    dragging: dragSt.dragging, stage: dragSt.stage,
    crosshairPx: dragLine, core: dragCore
  }));
  console.log('[cross] ' + JSON.stringify({
    dpr, at: pt, onV: +onV.toFixed(1), offV: +offV.toFixed(1),
    onH: +onH.toFixed(1), offH: +offH.toFixed(1),
    vOK: Math.abs(onV - offV) > 10, hOK: Math.abs(onH - offH) > 10,
    core, linePx: line.length, haloPx: halo,
    baseVsImg: dimmed, noDim: dimmed.every((d) => d == null || Math.abs(d) <= 2),
    file
  }));
  console.log('[cross] 说明：core 是画布读回值（getImageData 会转回 sRGB，宽色域屏上等于补偿色）；'
    + '屏幕实测应为 (86,169,248)，用 screencapture 复核');
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 重影回归：模拟"页面在滚动时还在做淡入动画"（聊天界面流式输出就是这样），
   看拼接结果里有没有半透明重影 / 内容错位。判据：输出里每条文字的墨色应当
   一致；出现明显偏浅或叠字的行，就是抓到了动画中间帧。 */
async function runGhostProbe() {
  const oldDir = settings.get().saveDir;
  const oldMethod = settings.get().saveMethod;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'myshot_probe_ghost_'));
  settings.set({ saveDir: out, saveMethod: 'file' });
  const content = new BrowserWindow({
    x: 100, y: 90, width: 680, height: 600, show: true, title: 'ghost-probe',
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  try {
    await content.loadURL('about:blank');
    await content.webContents.executeJavaScript(`
      document.body.style.margin = '0';
      document.body.innerHTML = '<div id="sc" style="position:fixed;inset:0;overflow:auto;background:#fff;color:#111"></div>';
      const sc = document.getElementById('sc');
      let html = '';
      for (let i = 0; i < 160; i++) {
        html += '<div class="ln" style="height:56px;line-height:56px;padding:0 14px;'
             + 'font:16px -apple-system,sans-serif;border-bottom:1px solid #eee">'
             + '第 ' + i + ' 行 — myShot 重影回归测试 ghost probe line</div>';
      }
      sc.innerHTML = html;
      // 由探针显式控制：先把内容压到 60% 透明度，滚一下，再动画回到 1。
      // 动画期间抓到帧 = 半透明文字，和聊天界面淡入时抓到的一模一样。
      window.__fadeStart = () => { sc.style.transition = 'none'; sc.style.opacity = '0.6'; };
      window.__fadeEnd = () => {
        requestAnimationFrame(() => {
          sc.style.transition = 'opacity .45s ease';
          sc.style.opacity = '1';
        });
      };
      void 0;
    `);
    await sleep(600);

    startCapture('scroll');
    await sleep(1400);
    const ov = [...overlayWins.values()][0];
    if (!ov) { console.log('[ghost] overlay missing'); return; }
    await ov.webContents.executeJavaScript('window.__probe.select(140, 110, 560, 480)');
    await sleep(900);
    for (let i = 0; i < 8; i++) {
      await content.webContents.executeJavaScript('window.__fadeStart()');
      await content.webContents.executeJavaScript('document.getElementById("sc").scrollTop += 300');
      await content.webContents.executeJavaScript('window.__fadeEnd()');
      await sleep(800);
    }
    const st = await ov.webContents.executeJavaScript('window.__probe.state()');
    console.log('[ghost] state', JSON.stringify({
      frames: st.frames, height: st.height, skipped: st.skipped, warning: st.warning,
      pending: st.pending
    }));
    await ov.webContents.executeJavaScript('window.__probe.finish()');
    await sleep(1800);

    const files = fs.readdirSync(out).filter((f) => f.startsWith('myShot_') && f.endsWith('.png'));
    const latest = files.sort().pop();
    if (!latest) { console.log('[ghost] 没有产物'); return; }
    const img = nativeImage.createFromPath(path.join(out, latest));
    const size = img.getSize();
    const bmp = img.toBitmap();
    const w = size.width, h = size.height;
    // 每 8 行统计一次"墨量"（暗像素数），文字行墨量高、行间为 0
    const ink = [];
    for (let y = 0; y < h; y += 8) {
      let c = 0;
      for (let x = 0; x < w; x += 6) {
        const i = (y * w + x) * 4;
        if (bmp[i] < 120 && bmp[i + 1] < 120) c++;
      }
      ink.push(c);
    }
    // 找出文字行（墨量峰值）并统计其墨量分布
    const peaks = [];
    for (let i = 1; i < ink.length - 1; i++) {
      if (ink[i] > 2 && ink[i] >= ink[i - 1] && ink[i] > ink[i + 1]) peaks.push(ink[i]);
    }
    peaks.sort((a, b) => a - b);
    const med = peaks.length ? peaks[Math.floor(peaks.length / 2)] : 0;
    const weak = peaks.filter((v) => v < med * 0.6).length;
    console.log('[ghost] 结果', JSON.stringify({
      size: `${w}x${h}`, 文字行数: peaks.length, 墨量中位数: med,
      偏浅行数: weak, 最浅: peaks[0], 最深: peaks[peaks.length - 1]
    }));
  } catch (e) {
    console.log('[ghost] error', String((e && e.message) || e));
  } finally {
    settings.set({ saveDir: oldDir, saveMethod: oldMethod });
    closeOverlays();
    if (process.argv.includes('--keep-probe-out')) console.log('[ghost] kept ' + out);
    else try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) {}
  }
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 抓屏实时性自检：同一区域隔一段时间抓两次，中间故意改屏幕内容，看两次是否不同 */
async function runLiveFrameProbe() {
  const d = screen.getPrimaryDisplay();
  const w = new BrowserWindow({
    x: 200, y: 200, width: 420, height: 260, frame: false,
    backgroundColor: '#FF3B30', alwaysOnTop: true, show: true
  });
  await sleep(500);
  const rect = { displayId: d.id, x: 200, y: 200, w: 400, h: 240 };
  const a = await captureRegion(rect);
  await w.webContents.loadURL('data:text/html,<body style="background:%230A84FF;margin:0"></body>');
  await sleep(600);
  const b = await captureRegion(rect);
  w.destroy();

  const diff = (x, y) => {
    const A = nativeImage.createFromDataURL(a.dataURL).toBitmap();
    const B = nativeImage.createFromDataURL(b.dataURL).toBitmap();
    let n = 0;
    const len = Math.min(A.length, B.length);
    for (let i = 0; i < len; i += 4) if (Math.abs(A[i] - B[i]) > 12) n++;
    return { changed: n, total: len / 4, ratio: +(n / (len / 4)).toFixed(3) };
  };
  console.log('[liveframe]', JSON.stringify(diff()));
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 面板自检：贴图浮窗 / 录屏控制条 / 长截图 HUD 的渲染 */
async function runPanelsProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const d = screen.getPrimaryDisplay();
  const shot = await grabDisplays();
  const img = shot.map.get(d.id);

  // 1) 贴图浮窗：强制显示悬浮按钮条 + 弹一条提示
  const pin = createPinWindow(img.dataURL, { w: 420, h: 300 }, { cornerRadius: 8, shadow: true });
  await sleep(900);
  try {
    await pin.webContents.executeJavaScript(
      "document.getElementById('bar').style.opacity='1'; flash('不透明度 60%');");
    await sleep(300);
    const cap = await pin.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'panel_pin.png'), cap.toPNG());
  } catch (e) { console.log('[panels] pin failed', String(e.message || e)); }
  pin.destroy();

  // 2) 录屏控制条：暂停态
  const bar = new BrowserWindow({
    width: 268, height: 56, show: false, frame: false, transparent: true, hasShadow: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true }
  });
  bar.loadFile(HTML('record-bar.html'));
  await new Promise((r) => bar.webContents.once('did-finish-load', r));
  bar.webContents.send('bar:init', { state: 'paused', mode: 'video' });
  await sleep(500);
  fs.writeFileSync(path.join(out, 'panel_bar.png'), (await bar.webContents.capturePage()).toPNG());
  bar.destroy();

  // 3) 长截图 HUD：有帧、有增量、有跳过
  createScrollHud({ frames: 5, height: 1284, gain: 86, skipped: 2, note: '' });
  await sleep(900);
  if (scrollHud && !scrollHud.isDestroyed()) {
    fs.writeFileSync(path.join(out, 'panel_hud.png'), (await scrollHud.webContents.capturePage()).toPNG());
  }
  createScrollHud({
    frames: 3, height: 640, gain: 0, skipped: 4,
    note: '检测到画面跳变，已跳过该帧；请放慢滚动速度'
  });
  await sleep(900);
  if (scrollHud && !scrollHud.isDestroyed()) {
    fs.writeFileSync(path.join(out, 'panel_hud_warn.png'), (await scrollHud.webContents.capturePage()).toPNG());
  }
  // 4) 标注工具条的颜色/线宽弹出面板
  const { displays, map } = await grabDisplays();
  const dd = displays[0];
  const ov = createOverlayWindow(dd, map.get(dd.id), 'area', {});
  await sleep(1400);
  try {
    await ov.webContents.executeJavaScript(
      "S.sel={x:400,y:300,w:700,h:420}; S.stage='annotate'; buildToolbar(); showToolbar(); setTool('rect');");
    await sleep(400);   // 等 toolbar 定位完再开面板，否则 anchor 还在 0,0
    try {
      await ov.webContents.executeJavaScript(
        "(() => { const b = document.querySelector('[data-tool=toolbar]') || document.querySelectorAll('.tb-btn')[5]; b.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true})); })()");
      await sleep(420);
      fs.writeFileSync(path.join(out, 'panel_tip.png'), (await ov.webContents.capturePage()).toPNG());
    } catch (e) { console.log('[panels] tip failed', String(e.message || e)); }
    await ov.webContents.executeJavaScript("togglePopover(document.getElementById('colorBtn'))");
    await sleep(350);
    fs.writeFileSync(path.join(out, 'panel_popover.png'), (await ov.webContents.capturePage()).toPNG());
  } catch (e) { console.log('[panels] popover failed', String(e.message || e)); }
  closeOverlays();

  console.log('[panels] done');
  closeScrollHud();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 400);
}

/* 按键浮层录制集成探针：真实开录 → 注入按键行 → 截屏/停录 → 校验浮层与 keytap 清理 */
async function runKeysRecordProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const oldRecord = JSON.parse(JSON.stringify(settings.get().record || {}));
  settings.set({ record: { showKeys: true, keyDelay: 3, keyMax: 3, keyNoRepeat: false, keyOnlyShortcuts: false } });
  const ok = await startRecording({ mode: 'video', region: { x: 150, y: 150, w: 640, h: 420 } });
  console.log('[keysrec] start =', ok);
  const t0 = Date.now();
  while (recordState !== 'recording' && Date.now() - t0 < 12000) await sleep(50);
  await sleep(900);
  console.log('[keysrec] state=' + recordState,
    'enabled=' + keyDisplayEnabled,
    'tap=' + !!(keyTapProc && !keyTapProc.killed),
    'overlay=' + !!(keyOverlayWin && !keyOverlayWin.isDestroyed()),
    'ready=' + keyOverlayReady);
  if (!keyTapProc) {
    console.log('[keysrec] preflight=' + (await runKeytapPreflight()) + '（未启动 keytap，仍验证浮层渲染）');
    createKeyOverlayWindow();
    await sleep(600);
  }
  if (process.env.KEYS_LIVE) {
    console.log('[keysrec] live wait 6s（外部注入真实按键）');
    await sleep(6000);
  } else {
    onKeyTapLine('D 21 3276810 repeat=0'); // ⌘⇧4
    await sleep(220);
    onKeyTapLine('D 0 0 repeat=0');        // A
    await sleep(220);
    onKeyTapLine('D 49 0 repeat=0');       // Space
    await sleep(500);
  }
  console.log('[keysrec] caps=' + JSON.stringify(keyDisplayKeys.map((k) => k.text)));
  try {
    if (keyOverlayWin && !keyOverlayWin.isDestroyed()) {
      const cap = await keyOverlayWin.webContents.capturePage();
      fs.writeFileSync(path.join(out, 'keys_record_overlay.png'), cap.toPNG());
      console.log('[keysrec] overlay png ' + JSON.stringify(cap.getSize()));
    }
  } catch (e) { console.log('[keysrec] overlay capture failed', String(e.message || e)); }
  try {
    const scr = path.join(out, 'keys_record_screen.png');
    await new Promise((resolve) => {
      execFile('screencapture', ['-x', '-R', '150,150,640,420', scr], () => resolve());
    });
    console.log('[keysrec] screen png ' + fs.existsSync(scr));
  } catch (e) { console.log('[keysrec] screencapture failed', String(e.message || e)); }

  // 延迟消失：默认 keyDelay 1.5s，等 2.4s 后应已清空
  await sleep(2400);
  console.log('[keysrec] after delay caps=' + JSON.stringify(keyDisplayKeys.map((k) => k.text)));

  // 暂停：清空并隐藏浮层；暂停期间新按键不能进浮层；恢复后重新显示
  toggleRecordPause();
  await sleep(300);
  console.log('[keysrec] paused state=' + recordState,
    'keys=' + keyDisplayKeys.length,
    'overlayVisible=' + !!(keyOverlayWin && !keyOverlayWin.isDestroyed() && keyOverlayWin.isVisible()));
  onKeyTapLine('D 0 0 repeat=0');
  await sleep(200);
  console.log('[keysrec] paused caps=' + JSON.stringify(keyDisplayKeys.map((k) => k.text)));
  toggleRecordPause();
  await sleep(300);
  onKeyTapLine('D 0 0 repeat=0');
  await sleep(200);
  console.log('[keysrec] resumed state=' + recordState,
    'caps=' + JSON.stringify(keyDisplayKeys.map((k) => k.text)),
    'overlayVisible=' + !!(keyOverlayWin && !keyOverlayWin.isDestroyed() && keyOverlayWin.isVisible()));

  stopRecording();
  await sleep(2600);
  console.log('[keysrec] after stop state=' + recordState,
    'enabled=' + keyDisplayEnabled,
    'tap=' + !!(keyTapProc && !keyTapProc.killed),
    'overlay=' + !!(keyOverlayWin && !keyOverlayWin.isDestroyed()));
  settings.set({ record: oldRecord });
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 手感自检：撤销/重做覆盖度 + 小选区控制点降级 */
/* 触发一次真实截图（供录屏验证首帧是否闪黑） */
async function runTriggerProbe() {
  await sleep(2500);
  const t = Date.now();
  await startCapture('area');
  console.log('[trigger] sent', Date.now() - t, 'ms');
  await sleep(2500);
  closeOverlays();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 录屏启动耗时探针：从发起录屏到真正开始录制（recorder:started）用了多久 */
async function runRecordStartProbe() {
  const t0 = Date.now();
  const ok = await startRecording({});
  if (!ok) { console.log('[recstart] 启动失败'); app.quit(); return; }
  while (recordState !== 'recording' && Date.now() - t0 < 12000) await sleep(50);
  console.log('[recstart] 发起→开始录制', Date.now() - t0, 'ms state=' + recordState);
  await sleep(600);
  await cancelRecording();
  await sleep(400);
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 原始位图通路探针：desktopCapturer 取 raw BGRA → IPC → 渲染进程 putImageData 的端到端耗时 */
async function runBitmapProbe() {
  const d = screen.getPrimaryDisplay();
  const sz = { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
  await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: sz, fetchWindowIcons: false }); // 预热
  const t = Date.now();
  const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: sz, fetchWindowIcons: false });
  const img = srcs.find((x) => String(x.display_id) === String(d.id)) || srcs[0];
  const bmp = img.thumbnail.toBitmap();
  const tCap = Date.now() - t;
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, backgroundThrottling: false } });
  await win.loadFile(HTML('overlay.html'));
  const t2 = Date.now();
  const r = await win.webContents.executeJavaScript(`(async () => {
    const t0 = performance.now();
    const buf = await new Promise((res) => { window.__probe.onBitmap = res; window.api.probeBitmapReady && window.api.probeBitmapReady(); });
    return { got: buf ? buf.byteLength : 0, ms: performance.now() - t0 };
  })()`).catch((e) => ({ err: String(e) }));
  console.log('[bmp] capture', tCap, 'ms', (bmp.length / 1048576).toFixed(1) + 'MB', JSON.stringify(r));
  win.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* desktopCapturer 全屏抓取性能探针：衡量「截屏 → 原始像素」这条路线的延迟 */
async function runDcProbe() {
  const d = screen.getPrimaryDisplay();
  const sz = { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    const srcs = await Promise.race([
      desktopCapturer.getSources({ types: ['screen'], thumbnailSize: sz, fetchWindowIcons: false }),
      new Promise((r) => setTimeout(() => r(null), 5000))
    ]);
    const tList = Date.now() - t;
    if (!srcs) { console.log('[dc] 超时'); break; }
    const img = srcs.find((x) => String(x.display_id) === String(d.id)) || srcs[0];
    const t2 = Date.now();
    const bmp = img.thumbnail.toBitmap();
    const tBmp = Date.now() - t2;
    const t3 = Date.now();
    const png = img.thumbnail.toPNG();
    const tPng = Date.now() - t3;
    console.log('[dc] 第' + i + '次 列表', tList, 'ms toBitmap', tBmp, 'ms (' + (bmp.length / 1048576).toFixed(1) + 'MB) toPNG', tPng, 'ms (' + (png.length / 1048576).toFixed(1) + 'MB)', img.thumbnail.getSize().width + 'x' + img.thumbnail.getSize().height);
    await sleep(200);
  }
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 流帧新鲜度探针：用一个不停移动的小窗口验证常驻流取到的是「当前画面」而不是缓存帧 */
async function runStreamFreshProbe() {
  const crypto = require('crypto');
  const d = screen.getPrimaryDisplay();
  const src = await pickScreenSource(d.id);
  if (!src) { console.log('[fresh] 无源'); app.quit(); return; }
  createStreamGrabber(d, src.id);
  const t0 = Date.now();
  while (!streamReady && Date.now() - t0 < 5000) await sleep(50);
  const w = new BrowserWindow({
    x: 200, y: 200, width: 320, height: 220, frame: false, alwaysOnTop: true, show: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  await w.loadURL('data:text/html,' + encodeURIComponent(
    '<body style="margin:0;background:#000">' +
    '<div id="b" style="width:60px;height:60px;background:#fff;position:absolute;left:0;top:0"></div>' +
    '<script>let i=0;setInterval(()=>{i=(i+1)%240;const b=document.getElementById("b");b.style.left=i+"px";b.style.top=(i%150)+"px";},50)</script></body>'));
  await sleep(400);
  const hashes = [];
  for (let i = 0; i < 4; i++) {
    const t = Date.now();
    const f = await grabStreamFrame({ x: 200, y: 200, w: 320, h: 220 }, d.bounds);
    const h = f ? crypto.createHash('md5').update(f.dataURL).digest('hex').slice(0, 8) : 'null';
    hashes.push(h);
    console.log('[fresh] 帧' + i, Date.now() - t + 'ms', h);
    await sleep(220);
  }
  console.log('[fresh] 不同帧数', new Set(hashes.filter((h) => h !== 'null')).size, '/ 4');
  w.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 流抓帧性能探针：对比常驻屏幕流与 screencapture 的单帧耗时 */
async function runStreamPerfProbe() {
  const d = screen.getPrimaryDisplay();
  const src = await pickScreenSource(d.id);
  if (!src) { console.log('[sperf] 拿不到屏幕源'); app.quit(); return; }
  const t0 = Date.now();
  createStreamGrabber(d, src.id);
  while (!streamReady && Date.now() - t0 < 5000) await sleep(50);
  console.log('[sperf] 流就绪', Date.now() - t0, 'ms ready=' + streamReady);
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    const f = await grabStreamFrame({ x: 0, y: 0, w: d.bounds.width, h: d.bounds.height }, d.bounds);
    console.log('[sperf] 帧' + i, Date.now() - t, 'ms', f ? (f.dataURL.length / 1048576).toFixed(1) + 'MB' : 'null');
    await sleep(i === 0 ? 0 : 300);
  }
  const t1 = Date.now();
  const shot = await scCapture({ x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height });
  console.log('[sperf] screencapture', Date.now() - t1, 'ms', shot ? (shot.dataURL.length / 1048576).toFixed(1) + 'MB' : 'null');
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 性能探针：把「快捷键 → 遮罩可见」以及各产物的耗时打印出来，用于优化前后对比 */
async function runPerfProbe() {
  const d = screen.getPrimaryDisplay();
  await sleep(2200); // 等启动预热跑完，测的才是真实热路径
  const t0 = Date.now();
  const { map } = await grabDisplays();
  const tGrab = Date.now() - t0;
  const shot = map.get(d.id);
  console.log('[perf] grabDisplays', tGrab, 'ms', shot ? shot.width + 'x' + shot.height : 'null');

  closeOverlays();
  captureT0 = Date.now();
  const tStart = captureT0;
  const shells = new Map();
  for (const dd of screen.getAllDisplays()) shells.set(dd.id, createOverlayShell(dd));
  const tCap = Date.now();
  const gm = await grabDisplays({ displays: screen.getAllDisplays() });
  console.log('[perf] 抓屏(并行建窗中)', Date.now() - tCap, 'ms');
  for (const dd of screen.getAllDisplays()) {
    const sh = gm.map.get(dd.id);
    if (sh) attachOverlayInit(shells.get(dd.id), dd, sh, 'area', {});
  }
  await sleep(900);
  console.log('[perf] 触发→可交互(总)', Date.now() - tStart, 'ms');
  const ov = overlayWins.get(d.id);
  if (ov) { const cap = await ov.webContents.capturePage(); fs.writeFileSync(path.join(os.tmpdir(), 'perf_ov.png'), cap.toPNG()); }
  closeOverlays();

  const t2 = Date.now();
  const r = await captureRegion({ displayId: d.id, x: 100, y: 100, w: 400, h: 300 });
  console.log('[perf] 局部截图 400x300', Date.now() - t2, 'ms', r ? r.width + 'x' + r.height : 'null');

  const t3 = Date.now();
  const pin = createPinWindow(r.dataURL, {});
  await new Promise((res) => { pin.webContents.once('did-finish-load', res); setTimeout(res, 3000); });
  console.log('[perf] 贴图窗口', Date.now() - t3, 'ms');
  pin.destroy();

  const t4 = Date.now();
  const ocr = await runOCR(r.dataURL, {});
  console.log('[perf] OCR', Date.now() - t4, 'ms', ocr && ocr.ok ? String(ocr.text || '').slice(0, 20) : 'fail');

  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* GIF 导出探针：用 GIF_SRC 指定的视频跑同一条导出链路，打印大小/耗时；GIF_CANCEL_MS 可测取消。 */
async function runGifProbe() {
  const src = process.env.GIF_SRC || path.join(os.tmpdir(), 'gif-probe-src.mp4');
  if (!fs.existsSync(src)) {
    console.log('[gif] source missing', src);
    app.isQuiting = true;
    app.quit();
    return;
  }
  const cancelMs = Number(process.env.GIF_CANCEL_MS || 0);
  const ui = process.env.GIF_UI === '1';
  if (cancelMs > 0) {
    setTimeout(() => {
      console.log('[gif] cancel requested');
      // UI 模式下走真实的进度窗取消按钮链路（preload → IPC），否则直接取消
      if (ui && gifWin && !gifWin.isDestroyed()) {
        gifWin.webContents.executeJavaScript('window.api.gifCancel()').catch(() => {});
      } else {
        cancelGifExport();
      }
    }, cancelMs);
  }
  const t0 = Date.now();
  const r = await exportGif(src, { silent: !ui });
  console.log('[gif]', JSON.stringify({ ...r, wallMs: Date.now() - t0 }));
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 越界抓屏探针：正常区域必须等于「请求×scale」，越界（含兜底）必须抛错。 */
async function runRegionProbe() {
  const d = screen.getPrimaryDisplay();
  const results = [];
  const run = async (label, rect) => {
    const t0 = Date.now();
    try {
      const r = await captureRegion({ displayId: d.id, ...rect });
      results.push({
        label, ok: true, width: r && r.width, height: r && r.height,
        scale: r && r.scale, ms: Date.now() - t0
      });
    } catch (e) {
      results.push({ label, ok: false, error: String((e && e.message) || e), ms: Date.now() - t0 });
    }
  };
  const rightX = d.bounds.width > 1600 ? 1600 : Math.round(d.bounds.width - 80);
  await run('normal', { x: 100, y: 100, w: 400, h: 300 });
  await run('left-oob', { x: -100, y: 100, w: 400, h: 300 });
  await run('right-oob', { x: rightX, y: 100, w: 400, h: 300 });
  await run('left-oob-fallback', { x: -100, y: 100, w: 400, h: 300, forceFallback: true });
  await run('right-oob-fallback', { x: rightX, y: 100, w: 400, h: 300, forceFallback: true });
  const expectedW = Math.round(400 * d.scaleFactor);
  const expectedH = Math.round(300 * d.scaleFactor);
  const normal = results[0];
  const pass = normal.ok && normal.width === expectedW && normal.height === expectedH
    && normal.scale === d.scaleFactor
    && results.slice(1).every((r) => !r.ok && /选区超出屏幕范围/.test(r.error));
  console.log('[region] display', JSON.stringify({
    id: d.id, bounds: d.bounds, scale: d.scaleFactor, expected: [expectedW, expectedH]
  }));
  console.log('[region]', JSON.stringify(results));
  console.log('[region] pass=' + pass);
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 按键浮层探针：不依赖输入监控授权，只验证窗口渲染/键帽布局，截图后退出 */
async function runKeysProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  recordDisplay = screen.getPrimaryDisplay();
  recordRegion = { x: 0, y: 0, w: recordDisplay.bounds.width, h: recordDisplay.bounds.height };
  recordState = 'recording';
  createKeyOverlayWindow();
  await sleep(900);
  keyDisplayKeys = [
    { id: 1, text: '⌘⇧4', timer: null },
    { id: 2, text: 'A', timer: null },
    { id: 3, text: 'Space', timer: null }
  ];
  sendKeyOverlayUpdate();
  await sleep(450);
  try {
    const cap = await keyOverlayWin.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'keys_probe.png'), cap.toPNG());
    console.log('[keys]', JSON.stringify({ size: cap.getSize(), keys: keyDisplayKeys.map((k) => k.text) }));
  } catch (e) {
    console.log('[keys] capture failed', String(e.message || e));
  }
  recordState = 'idle';
  stopKeyDisplay();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 250);
}

async function runFeelProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const d = screen.getPrimaryDisplay();
  const { map } = await grabDisplays();
  const ov = createOverlayWindow(d, map.get(d.id), 'area', {});
  await sleep(1500);
  try {
    const r = await ov.webContents.executeJavaScript('window.__probe.historyTest()');
    console.log('[feel]', JSON.stringify(r));
    const k = await ov.webContents.executeJavaScript('window.__probe.keyTest()');
    console.log('[feel-keys]', JSON.stringify(k));
    const sm = await ov.webContents.executeJavaScript('window.__probe.smallSel()');
    console.log('[feel-small]', JSON.stringify(sm));
    await sleep(250);
    const cap = await ov.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'feel_small.png'), cap.toPNG());
  } catch (e) {
    console.log('[feel] failed', String(e.message || e));
  }
  closeOverlays();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 标注编辑自检：命中选中 → 拖动 → 删除 */
/* 偏好设置页的回归：快捷键录制必须产出能注册的 accelerator，
   数字输入框清空/越界不能被写成 0。 */
async function runPrefsProbe() {
  const out = [];
  const before = JSON.parse(JSON.stringify(settings.get()));   // 探针会改设置，跑完还原
  try {
    const win = new BrowserWindow({
      width: 900, height: 700, show: false,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true }
    });
    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2) console.log('[prefs:console]', msg);
    });
    await win.loadFile(HTML('prefs.html'));
    // 真实入口（openPrefs）是等页面加载完再推 prefs:init；探针窗口必须同样喂一次
    win.webContents.send('prefs:init', { settings: settings.get(), errors: shortcutErrors });
    await sleep(600);
    const r = await win.webContents.executeJavaScript(`(async () => {
      const res = {};
      // 找到「区域截图」那一行，点开录制
      // 快捷键表在「快捷键」标签页里，先切过去才会渲染
      const tab = document.querySelector('.tab[data-tab="keys"]');
      if (tab) { tab.click(); await new Promise((r) => setTimeout(r, 200)); }
      const rows = [...document.querySelectorAll('#keyTable tr')];
      const row = rows.find((tr) => tr.textContent.includes('区域截图'));
      const cap = row && row.querySelector('.keycap');
      if (!cap) return { error: '找不到快捷键录制入口', rows: rows.length, keys: (document.getElementById('keyTable') || {}).innerHTML ? document.getElementById('keyTable').innerHTML.slice(0, 200) : 'no keyTable', labels: rows.slice(0, 6).map((r) => r.textContent.trim()) };
      cap.click();
      // 模拟按住 Option 按 A：key 是组合字符 å，code 才是 KeyA
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'å', code: 'KeyA', altKey: true, bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
      res.recorded = (S.hotkeys && S.hotkeys.area) || null;

      // 数字输入：清空后应回退到原值，而不是写 0
      const num = document.querySelector('[data-num="quality"]');
      res.before = num.value;
      num.value = '';
      num.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 120));
      res.afterClear = num.value;

      // 越界值应被 min/max 夹住
      num.value = '5';
      num.dispatchEvent(new Event('change'));
      await new Promise((r) => setTimeout(r, 120));
      res.afterOutOfRange = num.value;

      // 本轮新增的录屏/截图设置项必须真的渲染出来并且能写回
      const delayEl = document.querySelector('[data-num="record.delay"]');
      res.hasDelay = !!delayEl;
      if (delayEl) {
        delayEl.value = '7';
        delayEl.dispatchEvent(new Event('change'));
        await new Promise((r) => setTimeout(r, 150));
      }
      res.qualitySel = (document.querySelector('[data-sel="record.quality"]') || {}).value;
      res.hasCorner = !!document.querySelector('[data-num="shot.cornerRadius"]');
      res.hasAutoOpen = !!document.querySelector('[data-toggle="record.autoOpen"]');
      const capTab = document.querySelector('.tab[data-tab="annotate"]');
      if (capTab) { capTab.click(); await new Promise((r) => setTimeout(r, 200)); }
      const camEl = document.querySelector('[data-toggle="record.camera.enabled"]');
      res.hasCamera = !!camEl;
      res.cameraSize = (document.querySelector('[data-num="record.camera.size"]') || {}).value;
      res.cameraCorner = (document.querySelector('[data-sel="record.camera.corner"]') || {}).value;
      res.cameraMirror = !!document.querySelector('[data-toggle="record.camera.mirror"]');
      const body = document.getElementById('body');
      if (camEl && body) {
        body.scrollTop = body.scrollTop + camEl.getBoundingClientRect().top - 220;
        res.cameraScrollTop = body.scrollTop;
      }
      return res;
    })()`);
    console.log('[prefs] 主进程读回的 record.delay =', (settings.get().record || {}).delay);
    out.push(JSON.stringify(r));
    console.log('[prefs]', JSON.stringify(r));
    await sleep(300);
    try {
      win.setContentSize(900, 1600);
      await sleep(300);
      const cap = await win.webContents.capturePage();
      const shot = path.join(os.tmpdir(), 'myshot_probe', 'prefs_camera.png');
      fs.writeFileSync(shot, cap.toPNG());
      console.log('[prefs] 截图', shot, JSON.stringify(cap.getSize()));
    } catch (e) {
      console.log('[prefs] 截图失败', String((e && e.message) || e));
    }
    if (!win.isDestroyed()) win.destroy();
  } catch (e) {
    console.log('[prefs] probe error', String((e && e.message) || e));
  } finally {
    settings.set(before);
    registerShortcuts();
  }
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

async function runEditProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const d = screen.getPrimaryDisplay();
  const { map } = await grabDisplays();
  const ov = createOverlayWindow(d, map.get(d.id), 'area', {});
  await sleep(1400);
  try {
    const r = await ov.webContents.executeJavaScript('window.__probe.editTest()');
    console.log('[edit] result', JSON.stringify(r));
    await sleep(300);
    const cap = await ov.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'edit_selected.png'), cap.toPNG());
  } catch (e) {
    console.log('[edit] failed', String(e.message || e));
  }
  closeOverlays();
  setTimeout(() => { app.quit(); }, 300);
}

/* 录屏自检：录 3 秒 → 停止 → 校验文件头与大小 */
async function runRecordProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const oldDir = settings.get().saveDir;
  settings.set({ saveDir: out });

  // 清掉上一次的残留，避免「webm 还剩几个」这种断言被历史文件干扰
  try { fs.rmSync(path.join(out, 'recordings'), { recursive: true, force: true }); } catch (_) {}
  // 自检时打开「系统声音」，验证没有虚拟声卡时的降级与提示
  const oldRecord = JSON.parse(JSON.stringify(settings.get().record || {}));
  settings.set({ record: { mic: false, systemAudio: true } });
  const w = new BrowserWindow({ x: 120, y: 120, width: 800, height: 560, show: true, title: 'record-probe' });
  await w.loadFile(HTML('prefs.html'));
  await sleep(600);

  const ok = await startRecording({
    mode: 'video',
    region: { x: 150, y: 150, w: 640, h: 420 }
  });
  console.log('[record] start =', ok, 'state =', recordState);
  await sleep(3200);
  console.log('[record] before stop state =', recordState);
  stopRecording();
  await sleep(2200);

  const dir = path.join(out, 'recordings');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.webm')) : [];
  if (files.length) {
    const f = path.join(dir, files.sort().pop());
    const st = fs.statSync(f);
    const head = fs.readFileSync(f).subarray(0, 4);
    console.log('[record] webm', files[files.length - 1], st.size, 'bytes', 'magic', head.toString('hex'));
  } else {
    const mp4Yet = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.mp4'));
    console.log(mp4Yet ? '[record] webm 已被转码并删除（符合默认设置）' : '[record] FAIL 没有产出 webm');
  }

  // 等转码完成（后台异步），再校验 mp4 是否真的能解码
  await sleep(6000);
  const mp4s = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.mp4')) : [];
  if (!mp4s.length) {
    console.log('[record] FAIL 没有产出 mp4');
  } else {
    const m = path.join(dir, mp4s.sort().pop());
    const st = fs.statSync(m);
    console.log('[record] mp4', mp4s[mp4s.length - 1], st.size, 'bytes');
    await new Promise((r) => {
      execFile(FFMPEG_BIN, ['-i', m, '-f', 'null', '-'], (err, _o, errOut) => {
        const info = String(errOut || '');
        const dur = (info.match(/Duration: ([\d:.]+)/) || [])[1] || '?';
        const dim = (info.match(/, (\d+x\d+)[ ,]/) || [])[1] || '?';
        console.log('[record] mp4 decode', err ? 'FAIL: ' + info.slice(0, 160) : 'ok',
          '| duration', dur, '| size', dim);
        r();
      });
    });
    const left = fs.readdirSync(dir).filter((f) => f.endsWith('.webm')).length;
    console.log('[record] webm left after convert =', left);
  }
  settings.set({ saveDir: oldDir, record: oldRecord });
  w.destroy();
  setTimeout(() => { app.quit(); }, 300);
}

/* 摄像头浮层自检：假摄像头 → 真实录制 → mp4 抽帧 + 右下角区域统计 */
async function runCameraProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const probeCorner = process.env.CAMERA_CORNER === 'rounded' ? 'rounded' : 'circle';
  const probeDeny = process.env.CAMERA_DENY === '1';
  const probeToggle = process.env.CAMERA_TOGGLE === '1';
  const oldDir = settings.get().saveDir;
  const oldRecord = JSON.parse(JSON.stringify(settings.get().record || {}));
  settings.set({ saveDir: out });
  settings.set({ record: {
    ...oldRecord,
    mic: false, systemAudio: false, convertMp4: true, keepWebm: true,
    camera: {
      enabled: true, size: 0.28, corner: probeCorner, mirror: true,
      deviceId: probeDeny ? '__probe_missing_camera__' : ''
    }
  } });
  console.log('[camera] probe corner =', probeCorner, 'deny =', probeDeny, 'toggle =', probeToggle);
  try { fs.rmSync(path.join(out, 'recordings'), { recursive: true, force: true }); } catch (_) {}

  const w = new BrowserWindow({
    x: 120, y: 120, width: 800, height: 560, show: true, title: 'camera-probe',
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  await w.loadFile(HTML('prefs.html'));
  await sleep(600);

  const ok = await startRecording({ mode: 'video', region: { x: 150, y: 150, w: 640, h: 420 } });
  console.log('[camera] start =', ok, 'state =', recordState, 'enabled =', recordCameraEnabled);
  if (!ok) {
    settings.set({ saveDir: oldDir, record: oldRecord });
    w.destroy();
    setTimeout(() => { app.quit(); }, 300);
    return;
  }
  const captureBar = async (tag) => {
    if (!recordBar || recordBar.isDestroyed()) return;
    const img = await recordBar.webContents.capturePage();
    const p = path.join(out, 'camera_bar_' + tag + '.png');
    fs.writeFileSync(p, img.toPNG());
    console.log('[camera] bar', tag, JSON.stringify(img.getSize()), p);
  };
  if (probeToggle) {
    await sleep(2500);
    await captureBar('on');
    const off = await toggleRecordCamera();
    console.log('[camera] toggle off =', off, 'enabled =', recordCameraEnabled);
    await sleep(1500);
    await captureBar('off');
    const on = await toggleRecordCamera();
    console.log('[camera] toggle on =', on, 'enabled =', recordCameraEnabled);
    await sleep(1500);
    await captureBar('on2');
  } else {
    await sleep(3200);
    await captureBar('on');
  }
  console.log('[camera] before stop state =', recordState, 'enabled =', recordCameraEnabled);
  stopRecording();
  await sleep(2400);
  await sleep(6000);

  const dir = path.join(out, 'recordings');
  const mp4s = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.mp4')) : [];
  if (!mp4s.length) {
    console.log('[camera] FAIL 没有产出 mp4');
  } else {
    const m = path.join(dir, mp4s.sort().pop());
    const st = fs.statSync(m);
    console.log('[camera] mp4', path.basename(m), st.size, 'bytes');
    const statFrame = (t, tag) => new Promise((resolve) => {
      const frame = path.join(out, 'camera_frame_' + tag + '.png');
      execFile(FFMPEG_BIN, ['-y', '-i', m, '-ss', String(t), '-frames:v', '1', frame], (err) => {
        if (err) {
          console.log('[camera] frame FAIL', tag, String(err.message || err));
          return resolve(null);
        }
        const img = nativeImage.createFromPath(frame);
        console.log('[camera] frame', tag, frame, JSON.stringify(img.getSize()));
        execFile(FFMPEG_BIN, ['-y', '-i', m, '-ss', String(t), '-frames:v', '1',
          '-vf', 'crop=iw*0.4:ih*0.4:iw*0.6:ih*0.6,format=rgb24',
          '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }, (e2, buf) => {
          if (e2 || !buf || !buf.length) {
            console.log('[camera] stats FAIL', tag, e2 ? String(e2.message || e2) : 'empty');
            return resolve(null);
          }
          let sr = 0, sg = 0, sb = 0;
          for (let i = 0; i + 2 < buf.length; i += 3) { sr += buf[i]; sg += buf[i + 1]; sb += buf[i + 2]; }
          const n = Math.floor(buf.length / 3);
          const green = sg / n - (sr / n + sb / n) / 2;
          console.log('[camera] stats', tag, '@' + t + 's', 'greenExcess =', green.toFixed(1), 'pixels =', n);
          resolve({ tag, green });
        });
      });
    });
    if (probeToggle) {
      await statFrame(2.0, 'on1');
      await statFrame(3.2, 'off');
      await statFrame(4.6, 'on2');
    } else {
      await statFrame(2, probeDeny ? 'denied' : probeCorner);
    }
  }
  settings.set({ saveDir: oldDir, record: oldRecord });
  w.destroy();
  setTimeout(() => { app.quit(); }, 300);
}

/* 带壳截图自检：选区 → 合成 SHELLS 全量外壳 → 落盘 + 截图 */
async function runShellProbe() {
  // 默认沿用 520×340（与 G 票基线一致）；SHELL_W/H 可切到手机比例做对比，
  // SHELL_OUT 可把导出放到独立目录，避免覆盖默认基线。
  const sel = {
    x: Number(process.env.SHELL_X || 200),
    y: Number(process.env.SHELL_Y || 150),
    w: Number(process.env.SHELL_W || 520),
    h: Number(process.env.SHELL_H || 340)
  };
  const out = path.join(os.tmpdir(), process.env.SHELL_OUT || 'myshot_probe');
  ensureDir(out);
  const shotWin = new BrowserWindow({ x: 120, y: 100, width: 900, height: 620, show: true, title: 'shell-probe' });
  await shotWin.loadFile(HTML('prefs.html'));
  await sleep(700);

  const d = screen.getPrimaryDisplay();
  const { map } = await grabDisplays();
  const ov = createOverlayWindow(d, map.get(d.id), 'shell', {});
  await sleep(1400);
  try {
    const info = await ov.webContents.executeJavaScript(
      `window.__probe.shell(${sel.x}, ${sel.y}, ${sel.w}, ${sel.h}, "macbook-pro-14")`);
    console.log('[shell] info', JSON.stringify(info));
    await sleep(600);
    const cap = await ov.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'shell_preview.png'), cap.toPNG());

    const devs = await ov.webContents.executeJavaScript('window.__probe.shells()');
    for (const dev of devs) {
      const dataURL = await ov.webContents.executeJavaScript(
        `window.__probe.shell(${sel.x}, ${sel.y}, ${sel.w}, ${sel.h}, ${JSON.stringify(dev)}).device && window.__probe.exportPNG()`);
      const img = nativeImage.createFromDataURL(dataURL);
      const file = path.join(out, `shell_${dev}.png`);
      fs.writeFileSync(file, img.toPNG());
      console.log('[shell]', dev, JSON.stringify(img.getSize()));
    }
  } catch (e) {
    console.log('[shell] failed', String(e.message || e));
  }
  closeOverlays();
  shotWin.destroy();
  setTimeout(() => { app.quit(); }, 300);
}

/* 长截图自检：真实界面内容 → 框选 → 程序化滚动 → 拼接 → 落盘校验 */
async function runScrollProbe() {
  const watchdog = setTimeout(() => { console.log('[scroll] TIMEOUT'); app.quit(); }, 60000);
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const oldDir = settings.get().saveDir;
  settings.set({ saveDir: out, saveMethod: 'file' });

  const content = new BrowserWindow({ x: 100, y: 90, width: 680, height: 600, show: true, title: 'scroll-probe' });
  await content.loadFile(HTML('prefs.html'));
  await content.webContents.executeJavaScript(`(() => {
    const side = document.getElementById('side'); if (side) side.style.display = 'none';
    const host = document.getElementById('body');
    const frag = document.createElement('div');
    for (let i = 0; i < 40; i++) {
      const w = 12 + Math.round(Math.abs(Math.sin(i * 1.7)) * 76);
      frag.innerHTML += '<div style="display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid rgba(0,0,0,.08)">'
        + '<span style="font:12px -apple-system;color:#333;width:190px">条目 ' + (i + 1) + ' · 长截图验证</span>'
        + '<span style="height:10px;width:' + w + '%;background:hsl(' + (i * 23 % 360) + ',60%,55%);border-radius:3px"></span>'
        + '</div>';
    }
    host.appendChild(frag);
    host.scrollTop = 0;
  })()`);
  await sleep(500);

  startCapture('scroll');
  await sleep(1400);
  const ov = [...overlayWins.values()][0];
  if (!ov) { console.log('[scroll] overlay missing'); app.quit(); return; }

  try {
    await ov.webContents.executeJavaScript('window.__probe.select(140, 110, 560, 500)');
  } catch (e) {
    console.log('[scroll] select failed', String(e.message || e));
  }
  await sleep(800);

  // 实验：把遮罩隐藏一段时间，验证「被完全遮挡后不再重绘」的假设
  if (process.argv.includes('--hide-overlay')) { ov.hide(); await sleep(200); }

  for (let i = 0; i < 5; i++) {
    await content.webContents.executeJavaScript('document.getElementById("body").scrollTop += 360');
    await sleep(900);
  }

  if (process.argv.includes('--hide-overlay')) ov.show();
  const st = await ov.webContents.executeJavaScript('window.__probe.state()');
  console.log('[scroll] state', JSON.stringify(st));

  await ov.webContents.executeJavaScript('window.__probe.finish()');
  await sleep(1800);

  const files = fs.readdirSync(out).filter((f) => f.startsWith('myShot_') && f.endsWith('.png')).sort();
  const latest = files.pop();
  if (latest) {
    const img = nativeImage.createFromPath(path.join(out, latest));
    console.log('[scroll] saved', latest, JSON.stringify(img.getSize()), fs.statSync(path.join(out, latest)).size, 'bytes');
  } else {
    console.log('[scroll] no file saved');
  }
  settings.set({ saveDir: oldDir });
  content.destroy();
  clearTimeout(watchdog);
  setTimeout(() => { app.quit(); }, 300);
}

/* 用磁盘上两张已保存的帧，验证匹配器本身 */
async function runPairProbe() {
  const a = nativeImage.createFromPath('/tmp/frame_a.png');
  const b = nativeImage.createFromPath('/tmp/frame_b.png');
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true } });
  await win.loadFile(HTML('scroll.html'));
  await sleep(600);
  try {
    const r = await win.webContents.executeJavaScript(
      `window.__probe.matchPair(${JSON.stringify(a.toDataURL())}, ${JSON.stringify(b.toDataURL())})`);
    console.log('[pair] result', JSON.stringify(r));
  } catch (e) {
    console.log('[pair] failed', String(e.message || e));
  }
  win.destroy();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 200);
}

/* 匹配算法标定：两帧固定位移，验证重叠计算是否等于真实位移 */
async function runMatchProbe() {
  // 用真实的偏好设置页当"网页"：内容多变、非重复，接近实际使用场景
  const oldDir = settings.get().saveDir;
  const oldMethod = settings.get().saveMethod;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'myshot_probe_match_'));
  // 探针必须写临时目录，绝不能把测试截图落进用户真实的截图目录
  settings.set({ saveDir: out, saveMethod: 'file' });
  // 这个窗口只是"被截的网页"，不需要任何应用能力，别加载 prefs.html
  // （它没有 preload，一加载就抛 window.api 未定义）
  const content = new BrowserWindow({
    x: 100, y: 90, width: 680, height: 600, show: true, title: 'scroll-probe',
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  try {
    await content.loadURL('about:blank');
    // 换成一段真正能滚动的长内容：空白页 body 本身不滚动，
    // 之前的探针滚 scrollTop 一直是 0，所以永远只拼出 1 帧（等于没测）
    await content.webContents.executeJavaScript(`
      document.body.innerHTML = '<div id="sc" style="position:fixed;inset:0;overflow:auto;background:#1b1b1d;color:#eee"></div>';
      const sc = document.getElementById('sc');
      let html = '';
      for (let i = 0; i < 120; i++) {
        html += '<div style="height:56px;padding:8px 14px;font:15px -apple-system,sans-serif;border-bottom:1px solid #333">'
             + '行 ' + i + ' — lorem ipsum ' + (i * 37) + ' dolor sit amet consectetur</div>';
      }
      sc.innerHTML = html;
    `);
    await sleep(600);

    startCapture('scroll');
    await sleep(1400);
    const ov = [...overlayWins.values()][0];
    if (!ov) { console.log('[scroll] overlay missing'); return; }

    try {
      await ov.webContents.executeJavaScript('window.__probe.select(140, 110, 560, 500)');
    } catch (e) {
      console.log('[scroll] select failed', String(e.message || e));
    }
    await sleep(900);
    const hashes = [];
    for (let i = 0; i < 5; i++) {
      await content.webContents.executeJavaScript('document.getElementById("sc").scrollTop += 360');
      await sleep(900);
      try {
        const h = await ov.webContents.executeJavaScript('window.__probe.snapshot()');
        hashes.push(h.hash + '/' + h.w + 'x' + h.h);
      } catch (e) { hashes.push('ERR'); }
    }
    console.log('[scroll] hashes', hashes.join(' '));
    if (process.argv.includes('--hide-overlay')) ov.show();
    const st = await ov.webContents.executeJavaScript('window.__probe.state()');
    console.log('[scroll] state', JSON.stringify(st));

    await ov.webContents.executeJavaScript('window.__probe.finish()');
    await sleep(1800);

    const files = fs.readdirSync(out).filter((f) => f.startsWith('myShot_') && f.endsWith('.png'));
    const latest = files.sort().pop();
    if (latest) {
      const img = nativeImage.createFromPath(path.join(out, latest));
      console.log('[scroll] saved', latest, JSON.stringify(img.getSize()), fs.statSync(path.join(out, latest)).size, 'bytes');
    } else {
      console.log('[scroll] no file saved');
    }
  } catch (e) {
    console.log('[scroll] probe error', String((e && e.message) || e));
  } finally {
    settings.set({ saveDir: oldDir, saveMethod: oldMethod });
    try { if (!content.isDestroyed()) content.destroy(); } catch (_) {}
    // --keep-probe-out：保留产物，方便人工看一眼拼接结果
    if (!process.argv.includes('--keep-probe-out')) {
      try { fs.rmSync(out, { recursive: true, force: true }); } catch (_) {}
    } else {
      console.log('[scroll] kept', out);
    }
    setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
  }
}

/* 窗口截图链路自检：窗口枚举 → 选择 → 隐藏渲染器采集 → 进入标注 */
async function runWindowProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const { displays, map } = await grabDisplays();
  const d = displays[0];
  const ov = createOverlayWindow(d, map.get(d.id), 'window', {});
  await sleep(1600);

  // 1) 窗口 bounds 是否拿得到（CGWindowListCopyWindowInfo → bin/wininfo）
  const list = await ov.webContents.executeJavaScript('window.api.windowBounds()');
  console.log('[win] bounds', list.length, JSON.stringify(list.slice(0, 3)));
  if (!list.length) {
    console.log('[win] FAIL 没有窗口信息（缺屏幕录制权限或 bin/wininfo 缺失）');
    closeOverlays(); app.quit(); return;
  }

  // 2) 把光标挪到最大那个窗口的中心，看高亮是否命中
  const target = list.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const cx = Math.round(target.x + target.w / 2);
  const cy = Math.round(target.y + target.h / 2);
  const st = await ov.webContents.executeJavaScript(`(async () => {
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: ${cx}, clientY: ${cy}, bubbles: true }));
    await new Promise((r) => setTimeout(r, 260));
    return window.__probe.winState();
  })()`);
  console.log('[win] hover', JSON.stringify(st));
  const cap = await ov.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'overlay_window.png'), cap.toPNG());

  // 3) 点击 → 采集该窗口 → 进入标注
  await ov.webContents.executeJavaScript(`document.dispatchEvent(new MouseEvent('mousedown',{clientX:${cx},clientY:${cy},bubbles:true,button:0}))`);
  await sleep(2500);
  const after = await ov.webContents.executeJavaScript('window.__probe.waitIdle()');
  console.log('[win] after click', JSON.stringify(after));
  const cap2 = await ov.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'overlay_window_after.png'), cap2.toPNG());

  // 导出尺寸必须等于「窗口 CSS 尺寸 × dpr」，否则说明取样坐标偏了
  try {
    const dataURL = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
    const buf = Buffer.from(String(dataURL).split(',')[1], 'base64');
    const png = nativeImage.createFromBuffer(buf);
    const sz = png.getSize();
    const want = { w: Math.round(after.sel.w * d.scaleFactor), h: Math.round(after.sel.h * d.scaleFactor) };
    console.log('[win] export', sz.width + 'x' + sz.height,
      'expect', want.w + 'x' + want.h,
      (sz.width === want.w && sz.height === want.h) ? 'OK' : 'MISMATCH');
    fs.writeFileSync(path.join(out, 'window_export.png'), buf);
  } catch (e) { console.log('[win] export failed', String(e.message || e)); }

  closeOverlays();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* 真实采集链路自检：抓屏 → 模拟拖拽选区 → 标注 → 导出 PNG → OCR 校验 */
/* 冻结态自检：真实触发一次区域截图，等底图到达后读遮罩状态并截图，
   用来验证「实时态 → 冻结态」这条链路（暗化 + 选区提亮）是否真的生效。 */
async function runShotProbe() {
  await new Promise((r) => setTimeout(r, 2500)); // 等预热抓屏
  startCapture('area');
  await new Promise((r) => setTimeout(r, 2500));
  const win = [...overlayWins.values()][0];
  if (!win || win.isDestroyed()) {
    console.log('[shot] 没有遮罩窗口');
    app.quit();
    return;
  }
  const st = await win.webContents.executeJavaScript('window.__probe.state()').catch((e) => ({ error: String(e) }));
  console.log('[shot] state', JSON.stringify(st));
  const png = path.join(os.tmpdir(), 'shot_probe.png');
  const img = await win.webContents.capturePage();
  fs.writeFileSync(png, img.toPNG());
  console.log('[shot] 已存', png, img.getSize());
  win.destroy();
  app.quit();
}

async function runLiveProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  hideOwnWindows();
  await sleep(200);
  const { displays, map, empty } = await grabDisplays();
  const d = displays[0];
  const shot = map.get(d.id);
  console.log('[live] display', JSON.stringify(d.bounds), 'scale', d.scaleFactor, 'empty', empty,
    'shot', shot && `${shot.width}x${shot.height}`);
  if (!shot) { console.log('[live] no shot'); app.quit(); return; }
  const ov = createOverlayWindow(d, shot, 'area', {});
  await sleep(1500);
  const r1 = await ov.webContents.executeJavaScript('window.__probe.dragSelect(320, 260, 1020, 700)');
  console.log('[live] afterDrag', JSON.stringify(r1));
  await sleep(300);
  await ov.webContents.executeJavaScript('window.__probe.annotate()');
  await sleep(300);
  if (process.argv.includes('--hide-overlay')) ov.show();
  const st = await ov.webContents.executeJavaScript('window.__probe.state()');
  console.log('[live] state', JSON.stringify(st));
  const dataURL = await ov.webContents.executeJavaScript('window.__probe.exportPNG()');
  const file = path.join(out, 'live_export.png');
  fs.writeFileSync(file, nativeImage.createFromDataURL(dataURL).toPNG());
  const img = nativeImage.createFromPath(file).getSize();
  console.log('[live] export', JSON.stringify(img), 'bytes', fs.statSync(file).size);
  const ocr = await runOCR(dataURL);
  console.log('[live] ocrText', JSON.stringify((ocr.text || '').slice(0, 120)));
  const cap = await ov.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'overlay_live.png'), cap.toPNG());
  closeOverlays();
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 300);
}

/* ------------------------------------------------------------------ */
/* 自检：把各窗口渲染结果截图到 /tmp/myshot_probe（用于视觉验收）        */
/* ------------------------------------------------------------------ */
async function runProbe() {
  const out = path.join(os.tmpdir(), 'myshot_probe');
  ensureDir(out);
  const shots = {};

  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (_ev, level, message, line, source) => {
      console.log('[renderer]', wc.getURL().split('/').pop(), message, `(${source}:${line})`);
    });
  });

  // 1. 偏好设置
  openPrefs();
  await sleep(2200);
  const prefsImg = await prefsWin.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'prefs.png'), prefsImg.toPNG());
  shots.prefs = prefsImg.getSize();
  // 再截一张滚到底的，检查录屏分组（含新增的 MP4 选项）
  try {
    await prefsWin.webContents.executeJavaScript(
      "document.querySelector('[data-tab=\"annotate\"]').click(); setTimeout(()=>{const hs=[...document.querySelectorAll('h2')]; const h=hs.find(x=>x.textContent.includes('录屏')); if(h) h.scrollIntoView({block:'start'});},60);");
    await sleep(400);
    const p2 = await prefsWin.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'prefs_bottom.png'), p2.toPNG());
  } catch (e) { console.log('[probe] prefs scroll failed', String(e.message || e)); }

  // 2. 截图遮罩（用偏好窗口画面当"屏幕"）
  const d = screen.getPrimaryDisplay();
  const fake = { dataURL: prefsImg.toDataURL(), width: prefsImg.getSize().width, height: prefsImg.getSize().height };
  const ov = createOverlayWindow(d, fake, 'area', {});
  await sleep(1800);
  try {
    const info = await ov.webContents.executeJavaScript('window.__probe.demo()');
    await sleep(600);
    const ovImg = await ov.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'overlay.png'), ovImg.toPNG());
    shots.overlay = info;
  } catch (e) {
    shots.overlayError = String(e.message || e);
  }
  closeOverlays();

  // 3. 贴图窗口
  const pin = createPinWindow(fake.dataURL, { w: 420, h: 300 });
  await sleep(1200);
  try {
    const pinImg = await pin.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'pin.png'), pinImg.toPNG());
    shots.pin = pinImg.getSize();
  } catch (e) { shots.pinError = String(e.message || e); }
  pin.destroy();

  // 4. 贴图库
  const libDir = ensureDir(path.join(app.getPath('userData'), 'library'));
  for (let i = 0; i < 3; i++) {
    fs.writeFileSync(path.join(libDir, `pin_probe_${i}.png`), prefsImg.toPNG());
  }
  openLibraryWindow();
  await sleep(1500);
  try {
    const libImg = await libraryWin.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'library.png'), libImg.toPNG());
    shots.library = libImg.getSize();
  } catch (e) { shots.libraryError = String(e.message || e); }

  // 5. OCR 窗口
  openOCRWindow('myShot OCR 结果窗口\n按 ⌘C 拷贝全部文字，勾选「识别文本取消换行」会合并为一行。', fake.dataURL);
  await sleep(1200);
  try {
    const ocrImg = await ocrWin.webContents.capturePage();
    fs.writeFileSync(path.join(out, 'ocr.png'), ocrImg.toPNG());
    shots.ocr = ocrImg.getSize();
  } catch (e) { shots.ocrError = String(e.message || e); }

  console.log('[probe]', JSON.stringify(shots, null, 2), out);
  setTimeout(() => { app.isQuiting = true; app.quit(); }, 400);
}

app.on('window-all-closed', () => {
  // 常驻菜单栏，不随窗口关闭退出
});
app.on('will-quit', () => {
  stopGrabServer();
  stopKeyDisplay();
  globalShortcut.unregisterAll();
  for (const [, w] of warmShells) { try { if (!w.isDestroyed()) w.destroy(); } catch (_) {} }
  warmShells.clear();
});
app.on('activate', () => {});
