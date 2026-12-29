'use strict';
/* 通用视觉规范 截图遮罩层：选区 / 内联标注 / 输出 */

/* ------------------------------ 图标 ------------------------------ */
const svg = (body, extra = '') =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;

const ICONS = {
  rect: svg('<rect x="2.5" y="3.5" width="11" height="9" rx="1.6"/>'),
  ellipse: svg('<ellipse cx="8" cy="8" rx="5.6" ry="4.6"/>'),
  line: svg('<path d="M3 13 13 3"/>'),
  arrow: svg('<path d="M3 13 12.2 3.8"/><path d="M7.6 3.4h5v5"/>'),
  curve: svg('<path d="M3 13c0-6.4 10-3.4 10-9"/><path d="M9.6 3.6h3.6V7"/>'),
  pencil: svg('<path d="M3 13l.8-2.8 6.6-6.6a1.3 1.3 0 0 1 1.9 1.9L5.6 12.2 3 13z"/>'),
  // 对齐 通用视觉规范：实心方框 + 对角两个"洞"，读作棋盘格＝马赛克/像素化
  mosaic: svg('<path fill="currentColor" fill-rule="evenodd" stroke="none" d="M2.5 2.5h11v11h-11z M8.4 3.4h4.2v4.2h-4.2z M3.4 8.4h4.2v4.2h-4.2z"/>'),
  highlight: svg('<path d="M3.4 12.6h9.2"/><path d="M4.6 9.4 9.2 2.8l3.2 2.2-4.6 6.6H4.6z"/>'),
  text: svg('<path d="M3 3.4h10"/><path d="M8 3.4v9.2"/><path d="M6.2 12.6h3.6"/>'),
  step: svg('<circle cx="8" cy="8" r="5.6"/><path d="M6.7 6.5 8.2 5.6v5.2"/>'),
  zoom: svg('<circle cx="7.2" cy="7.2" r="4.4"/><path d="M10.6 10.6 14 14"/><path d="M7.2 5.4v3.6M5.4 7.2h3.6"/>'),
  undo: svg('<path d="M3.2 7.4A5 5 0 1 1 5 12.2"/><path d="M3 3.8v3.8h3.8"/>'),
  redo: svg('<path d="M12.8 7.4A5 5 0 1 0 11 12.2"/><path d="M13 3.8v3.8H9.2"/>'),
  clear: svg('<path d="M3.2 4.4h9.6"/><path d="M6 4.4V3.2h4v1.2"/><path d="M4.4 4.4l.7 8.2h5.8l.7-8.2"/>'),
  save: svg('<path d="M8 3v6.4"/><path d="M5.4 7 8 9.6 10.6 7"/><path d="M3.2 11.2v1.4h9.6v-1.4"/>'),
  copy: svg('<rect x="5.6" y="5.6" width="7.2" height="7.4" rx="1.2"/><path d="M10.4 5.6V3.9a.9.9 0 0 0-.9-.9H4.1a.9.9 0 0 0-.9.9v6.4c0 .5.4.9.9.9h1.5"/>'),
  pin: svg('<path d="M9.6 2.4 13.6 6.4l-1.9.5-2.3 2.3.3 2.1-1.4 1.4-4.7-4.7L4.9 6.6l2.1.3L9.3 4.6z"/><path d="M4.2 11.8 2.6 13.4"/>'),
  ocr: svg('<path d="M2.6 5.2V3.4h2.2M9.6 3.4h3.8v1.8M13.4 10.8v1.8H11M5.4 12.6H2.6v-1.8"/><path d="M5.2 6.2h5.6M5.2 8.4h5.6M5.2 10.6h3.4"/>'),
  translate: svg('<path d="M2.6 3.4h6.2M5.7 3.4v1.2c0 2.4-1.5 4.4-3.4 5.4"/><path d="M4 7.2c.6 1.6 2 2.8 3.6 3.4"/><path d="M9.6 13.2 12 6.4l2.4 6.8"/><path d="M10.5 11.2h3"/>'),
  cancel: svg('<path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8"/>'),
  scroll: svg('<rect x="5.7" y="5.3" width="4.6" height="5.4" rx="1.1"/><path d="M5.3 3.9 8 2.2 10.7 3.9"/><path d="M5.3 12.1 8 13.8 10.7 12.1"/>'),
  done: svg('<path d="M3.2 8.4 6.4 11.6 12.8 4.6"/>'),
  check: svg('<path d="M3.2 8.4 6.4 11.6 12.8 4.6"/>'),
  plus: svg('<path d="M8 3.6v8.8M3.6 8h8.8"/>'),
  minus: svg('<path d="M3.6 8h8.8"/>'),
  window: svg('<rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6"/><path d="M2.2 6h11.6"/>')
};

/* --------------------------- 颜色 --------------------------- */
// 通用视觉规范 的准星/选框在屏幕上实测为 RGB(86,169,248)。Chromium 在 P3 显示器上会把
// canvas 里的 sRGB 颜色做一次 sRGB→P3 转换，屏幕读数会变成 (107,167,242)（实测）。
// 因此在宽色域屏上直接声明 display-p3 颜色，两种屏幕都能得到 (86,169,248)。
const WIDE_GAMUT = (typeof matchMedia === 'function')
  && matchMedia('(color-gamut: p3)').matches;
const C_SELECT_BLUE = WIDE_GAMUT
  ? 'color(display-p3 0.337 0.663 0.973)'
  : '#56A9F8';
// 顶部栏蓝 (74,159,248) 与提示文字红 (218,98,87)：同样是 通用视觉规范 屏幕实测值，
// 用 display-p3 声明，避免 sRGB 被转换后偏色。
const C_BAR_BLUE = WIDE_GAMUT
  ? 'color(display-p3 0.290 0.624 0.973)'
  : '#4A9FF8';
const C_HINT_RED = WIDE_GAMUT
  ? 'color(display-p3 0.855 0.384 0.341)'
  : '#DA6257';

// 交给 CSS 用（CSS 里拿不到 JS 常量）
try {
  document.documentElement.style.setProperty('--bar-blue', C_BAR_BLUE);
  document.documentElement.style.setProperty('--hint-red', C_HINT_RED);
} catch (_) {}

/* ------------------------------ 状态 ------------------------------ */
const S = {
  img: null, imgW: 0, imgH: 0,
  W: 0, H: 0, dpr: 1, scale: 1,
  sel: null,                 // {x,y,w,h} CSS px
  ratio: null,               // {w,h,label} 数字键锁定的宽高比，null=自由
  lastPt: null,              // 光标最后位置（R/H/Z 取色用）
  mouse: null,               // 光标位置：贯穿全屏的十字定位线用
  imgAt: { x: 0, y: 0 },     // 底图左上角在遮罩坐标系里的位置（窗口截图不再是 0,0）
  stage: 'select',           // select | annotate
  tool: null,
  color: '#FF3B30', lineWidth: 3, fontSize: 16, shadow: true, fill: false,
  mosaicStyle: 'pixel',     // 马赛克形态：pixel 马赛克 / frost 毛玻璃（通用视觉规范 全新会话实测默认＝马赛克）
  mosaicSize: 1,            // 大小 1..10（通用视觉规范 全新会话实测默认＝1）
  mosaicOpacity: 100,       // 不透明度 1..100（通用视觉规范 实测滑块下限＝1，默认 100）
  mosaicBrush: 26,          // 兼容旧字段：实际笔刷由 mosaicParams() 按大小换算
  mosaicBlock: 12,          // 兼容旧字段：实际颗粒由 mosaicParams() 按大小换算
  items: [],
  history: [],          // 快照栈：每次改动前压一份，⌘Z 可撤销删除/清空/移动
  future: [],           // 重做栈
  drag: null,
  settings: {}, mode: 'area', opts: {}, displayId: null,
  multi: false, isPrimary: true,
  hoverHandle: null,
  editing: null,
  shell: null,          // 带壳截图：{ device }
  selected: null,       // 当前选中的标注索引
  opacityGesture: null, // ⌥+滚轮调透明度：{ index, at }，用于合并连续滚轮为一次撤销
  busy: false
};

const $ = (id) => document.getElementById(id);
const baseC = $('base'), annoC = $('anno');
const bctx = baseC.getContext('2d');
const actx = annoC.getContext('2d');
const toolbar = $('toolbar'), popover = $('popover'), hintEl = $('hint');
const sizeTag = $('sizeTag'), textInput = $('textInput'), toastEl = $('toast');
const pickerEl = $('windowPicker');

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round = (v) => Math.round(v);

// 遮罩坐标 → 底图像素坐标。
// 整屏截图时 imgAt 是 (0,0)；窗口截图时底图只是那个窗口，
// 必须减掉窗口原点，否则所有取样（马赛克/放大镜/取色/导出）都会偏。
const imgX = (x) => (x - S.imgAt.x) * S.scale;
const imgY = (y) => (y - S.imgAt.y) * S.scale;

/* ------------------------------ 初始化 ------------------------------ */
window.api.onOverlayInit(async (data) => {
  // 预热复用：同一个遮罩窗口会被多次截图使用，先把上一次的选区/标注/浮层清干净，
  // 否则第二次截图会带着上一张图的标注
  S.items = []; S.history = []; S.future = [];
  S.sel = null; S.drag = null; S.stage = 'select'; S.tool = null;
  S.preview = null; S.ratio = null; S.mouse = null; S.lastPt = null;
  S.live = false; S.img = null; S.imgW = 0; S.imgH = 0;
  // finish() 会把 busy 置 true 防止重复提交，以前靠"窗口随即销毁"复位；
  // 现在窗口是复用的，必须在这里显式清掉，否则下一次截图点不动
  S.busy = false; S.editing = null; S.selected = null; S.opacityGesture = null; S.shell = null; S.loupe = null;
  textInput.classList.add('hidden');
  textInput.onblur = null;
  hideToolbar(); hideSelChrome();
  popover.classList.add('hidden');
  hintEl.classList.remove('hidden');
  sizeTag.classList.remove('hidden');
  S.settings = data.settings || {};
  S.mode = data.mode || 'area';
  S.opts = data.opts || {};
  S.displayId = data.displayId;
  S.multi = !!data.multi;
  S.isPrimary = !!data.isPrimary;

  const an = S.settings.annotate || {};
  S.color = an.color || '#FF3B30';
  S.lineWidth = an.lineWidth || 3;
  S.fontSize = an.fontSize || 16;
  S.shadow = an.shadow !== false;
  S.fill = !!an.fill;

  S.shotShadow = !!(S.settings.shot && S.settings.shot.shadow);

  if (!data.shot) {
    // 首屏"实时态"：先出遮罩（暗化 + 选区 UI）让用户立刻能框选，
    // 底图稍后由 overlay:shot 补上，省掉抓屏那 ~330ms 的等待。
    S.live = true;
    S.imgW = S.W; S.imgH = S.H; S.scale = 1;
    layout();
    S.imgW = Math.round(S.W * S.dpr); S.imgH = Math.round(S.H * S.dpr); S.scale = S.dpr;
    bindEventsOnce();
    applyMode();
    render();
    if (S.settings.showCrosshair === false) document.body.style.cursor = 'default';
    requestAnimationFrame(() => { try { window.api.overlayReady({ live: 1 }); } catch (_) {} });
    return;
  }

  if (data.shot.bitmap) {
    // 快路径：主进程用 desktopCapturer 直接拿到原始 BGRA，省掉 PNG 编码/解码（~700ms → ~320ms）
    S.img = bitmapToCanvas(data.shot.bitmap);
    S.imgW = data.shot.bitmap.width;
    S.imgH = data.shot.bitmap.height;
  } else {
    S.img = new Image();
    await new Promise((res) => { S.img.onload = res; S.img.src = data.shot.dataURL; });
    S.imgW = S.img.naturalWidth || data.shot.width;
    S.imgH = S.img.naturalHeight || data.shot.height;
  }

  layout();
  bindEventsOnce();
  applyMode();
  render();

  if (S.settings.showCrosshair === false) document.body.style.cursor = 'default';
  // 等这一帧真的画出来再让主进程显示窗口，否则会先闪一下黑底
  requestAnimationFrame(() => { try { window.api.overlayReady(); } catch (_) {} });
});

let eventsBound = false;
function bindEventsOnce() {
  if (eventsBound) return;
  eventsBound = true;
  bindEvents();
}

/* 底图到达（实时态 → 冻结态） */
window.api.onOverlayShot(async (data) => {
  if (!data || !data.shot) return;
  const tRecv = performance.now();
  const shot = data.shot;
  if (shot.bitmap && shot.bitmap.file) {
    // 原生抓屏把整帧写在临时文件里，这里用自定义协议直接读（比 28MB IPC 快 ~80ms）
    S.img = await fileBitmapToCanvas(shot.bitmap);
    S.imgW = shot.bitmap.width;
    S.imgH = shot.bitmap.height;
  } else if (shot.bitmap) {
    S.img = bitmapToCanvas(shot.bitmap);
    S.imgW = shot.bitmap.width;
    S.imgH = shot.bitmap.height;
  } else {
    const im = new Image();
    await new Promise((res) => { im.onload = res; im.onerror = res; im.src = shot.dataURL; });
    S.img = im;
    S.imgW = im.naturalWidth || shot.width;
    S.imgH = im.naturalHeight || shot.height;
  }
  const tDecode = performance.now();
  S.live = false;
  S.scale = S.imgW / S.W;
  S.imgAt = data.imgAt || { x: 0, y: 0 };
  render();
  const tRender = performance.now();
  if (S.stage === 'annotate') positionSelBar();
  // 底图这一帧画完了，再让主进程把遮罩显示出来（冻结优先：看到的第一眼就是最终结果）
  requestAnimationFrame(() => {
    try {
      window.api.overlayReady({
        decode: Math.round(tDecode - tRecv),
        render: Math.round(tRender - tDecode),
        raf: Math.round(performance.now() - tRender),
        ft: window.__ft || null
      });
    } catch (_) { try { window.api.overlayReady(); } catch (__) {} }
  });
});

/* 从抓屏帧文件读整帧（RGBA）→ canvas。走 myshot-raw:// 自定义协议，不占 IPC。 */
async function fileBitmapToCanvas(bm) {
  const url = 'myshot-raw://frame?p=' + encodeURIComponent(bm.file);
  const t0 = performance.now();
  const res = await fetch(url);
  if (!res.ok) throw new Error('frame fetch ' + res.status);
  const t1 = performance.now();
  const buf = await res.arrayBuffer();
  const t2 = performance.now();
  const cv = document.createElement('canvas');
  cv.width = bm.width; cv.height = bm.height;
  // bin/grab 直接给 display 色域（P3）的原始像素，这里必须按 P3 解释，否则颜色会偏
  const cx = bm.p3 ? cv.getContext('2d', { colorSpace: 'display-p3' }) : cv.getContext('2d');
  const idata = bm.p3
    ? new ImageData(new Uint8ClampedArray(buf), bm.width, bm.height, { colorSpace: 'display-p3' })
    : new ImageData(new Uint8ClampedArray(buf), bm.width, bm.height);
  cx.putImageData(idata, 0, 0);
  const t3 = performance.now();
  window.__ft = { head: Math.round(t1 - t0), body: Math.round(t2 - t1), put: Math.round(t3 - t2) };
  return cv;
}

/* 原始位图（BGRA，macOS）→ 可 drawImage 的 canvas。
   ImageData 要的是 RGBA，所以就地换一下 B/R 两个通道；6.7M 像素约 30–50ms，比 PNG 解码快。 */
function bitmapToCanvas(bm) {
  // bin/grab 直接给 RGBA（Swift 侧已换好通道），省掉 JS 里 7M 像素的循环（~60ms）
  if (bm.rgba) {
    const raw = bm.buffer instanceof Uint8Array ? bm.buffer : new Uint8Array(bm.buffer);
    const cv = document.createElement('canvas');
    cv.width = bm.width; cv.height = bm.height;
    cv.getContext('2d', { willReadFrequently: true })
      .putImageData(new ImageData(new Uint8ClampedArray(raw), bm.width, bm.height), 0, 0);
    return cv;
  }
  let u8 = bm.buffer instanceof Uint8Array ? bm.buffer : new Uint8Array(bm.buffer);
  if (u8.byteOffset % 4 !== 0) u8 = u8.slice();
  const px = new Uint32Array(u8.buffer, u8.byteOffset, bm.width * bm.height);
  for (let i = 0; i < px.length; i++) {
    const v = px[i];
    px[i] = (v & 0xff00ff00) | ((v & 0xff) << 16) | ((v >>> 16) & 0xff);
  }
  const c = document.createElement('canvas');
  c.width = bm.width; c.height = bm.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(u8.buffer, u8.byteOffset, u8.length), bm.width, bm.height), 0, 0);
  return c;
}

function layout() {
  S.dpr = window.devicePixelRatio || 1;
  S.W = window.innerWidth;
  S.H = window.innerHeight;
  for (const c of [baseC, annoC]) {
    c.width = Math.round(S.W * S.dpr);
    c.height = Math.round(S.H * S.dpr);
    c.style.width = S.W + 'px';
    c.style.height = S.H + 'px';
  }
  S.scale = S.imgW / S.W;
}

function applyMode() {
  if (S.mode === 'pick') {
    setHint(`点击屏幕取色（<b>${(S.settings.pick && S.settings.pick.space) || 'sRGB'}</b>），颜色将复制到剪切板 · <b>ESC</b> 退出`);
    return;
  }
  if (S.mode === 'window') {
    setHint('把光标移到要截取的窗口上，点击即截取 · <b>ESC</b> 退出');
    document.body.style.cursor = 'default';
    if (!window.api.windowBounds) renderWindowPicker();
    return;
  }
  if (S.mode === 'recordArea') {
    setHint('拖拽选择录制区域，松手即开始录制 · <b>右键/ESC</b> 退出');
    return;
  }
  if (S.mode === 'full') {
    S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    enterAnnotate();
    return;
  }
  if (S.mode === 'preset') {
    const w = clamp(Number(S.settings.presetWidth) || 800, 20, S.W);
    const h = clamp(Number(S.settings.presetHeight) || 600, 20, S.H);
    S.sel = { x: round((S.W - w) / 2), y: round((S.H - h) / 2), w, h };
    enterAnnotate();
    return;
  }
  if (S.mode === 'lastArea' || S.mode === 'quick') {
    const la = S.settings.lastArea;
    if (la && la.w > 4 && la.h > 4 && la.x + la.w <= S.W + 2 && la.y + la.h <= S.H + 2) {
      S.sel = { x: la.x, y: la.y, w: la.w, h: la.h };
      enterAnnotate();
      return;
    }
  }
  // 通用视觉规范 的提示条是左下角一张多行「快捷键速查表」，这里对齐成同样的形态；
  // 只列 myShot 真正绑了的键（onKeyDown 实测：F / 方向键 / ⌘C / ⌘S / ESC）
  setHint([
    '单击 D 选择上一次截图区域',
    '单击 F 选择全屏',
    '点按数字按键锁定框选区域宽度:高度比例',
    '0=Free  1=1:1  2=2:3  3=3:4  4=4:5',
    '5=5:7  6=9:16  7=16:9  8=3:2  9=4:3',
    '单击 ESC 或者右键退出截图',
    '@gap',
    '单击 R 拷贝RGB颜色',
    '单击 H 拷贝HEX颜色',
    '单击 Z 拷贝自定义颜色'
  ].map((t) => (t === '@gap' ? '<span class="gap"></span>' : '<span class="row">' + t + '</span>')).join(''));
}

/* ------------------------------ 渲染 ------------------------------ */
/* 渲染耗时采样：拖拽/标注的跟手度取决于单帧 render() 成本，
   超过 16.7ms 就会掉帧（--probe-drag 读这组数） */
const perfRing = [];
function render() {
  const t0 = performance.now();
  renderBase();
  renderAnno();
  if (S.stage === 'annotate') positionSelBar();
  perfRing.push(performance.now() - t0);
  if (perfRing.length > 300) perfRing.shift();
}

// 贯穿全屏的十字定位线（对齐 通用视觉规范）：跟随光标，拖拽选区时隐藏
let crossRaf = 0;
function scheduleCrosshair() {
  if (crossRaf) return;
  crossRaf = requestAnimationFrame(() => {
    crossRaf = 0;
    if (S.stage === 'select') render();
  });
}

function drawCrosshair() {
  // 对齐 通用视觉规范 实测：1pt 纯色 #56A9F8、完全不透明、无描边、贯穿全屏；
  // 拖拽框选过程中仍然显示（通用视觉规范 实测：拖拽时准星不隐藏），选区确定后才消失
  if (S.stage !== 'select') return;
  if (S.settings.showCrosshair === false) return;
  const m = S.mouse;
  if (!m) return;
  const x = Math.round(m.x) + 0.5;
  const y = Math.round(m.y) + 0.5;
  actx.save();
  actx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  actx.lineWidth = 1;
  actx.strokeStyle = C_SELECT_BLUE;
  actx.beginPath();
  actx.moveTo(0, y); actx.lineTo(S.W, y);
  actx.moveTo(x, 0); actx.lineTo(x, S.H);
  actx.stroke();
  actx.restore();
}

function renderBase() {
  bctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  bctx.clearRect(0, 0, S.W, S.H);
  // 按图片真实宽高比绘制：窗口截图的高度通常小于屏幕高度，
  // 如果硬拉成 S.W×S.H 会整体纵向拉伸、标注坐标也跟着错位
  if (S.img) {
    const iw = S.imgW / S.scale;
    const ih = S.imgH / S.scale;
    bctx.drawImage(S.img, S.imgAt.x, S.imgAt.y, iw, ih);
  }

  const s = S.sel;
  // 对齐 通用视觉规范 实测：还没框选时完全不暗化（白底保持 255、黑底保持 0），
  // 只有选区确定后才在选区外压 50% 黑（实测 255→128）
  if (!s) return;
  bctx.fillStyle = 'rgba(0,0,0,0.50)';
  bctx.fillRect(0, 0, S.W, s.y);
  bctx.fillRect(0, s.y + s.h, S.W, S.H - (s.y + s.h));
  bctx.fillRect(0, s.y, s.x, s.h);
  bctx.fillRect(s.x + s.w, s.y, S.W - (s.x + s.w), s.h);
  // 让选中区域恢复原始亮度（实时态没有底图，直接挖空透出真实屏幕）
  if (S.img) {
    bctx.drawImage(S.img, imgX(s.x), imgY(s.y), s.w * S.scale, s.h * S.scale, s.x, s.y, s.w, s.h);
  } else {
    bctx.clearRect(s.x, s.y, s.w, s.h);
  }
}

function renderAnno() {
  // 十字线必须跟着每一次标注层重绘走：updateLoupe() 会直接调 renderAnno()，
  // 之前它把刚画好的十字线整层清掉，导致真机上「完全看不到准星」
  renderAnnoInner();
  drawCrosshair();
}

function renderAnnoInner() {
  actx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  actx.clearRect(0, 0, S.W, S.H);
  const s = S.sel;
  if (!s) return;
  if (S.shell) { drawShellPreview(actx, s); return; }

  actx.save();
  actx.beginPath();
  actx.rect(s.x, s.y, s.w, s.h);
  actx.clip();
  for (const it of S.items) drawItem(actx, it);
  if (S.drag && S.drag.preview) drawItem(actx, S.drag.preview);
  drawSelectedBox(actx);
  actx.restore();

  drawSelectionUI(actx, s);
  drawLoupe(actx);
}

function drawSelectionUI(ctx, s) {
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = C_SELECT_BLUE;
  // 对齐 通用视觉规范 实测：1pt 边框画在选区「外沿」（描边整体落在选区外），不侵占选区内容
  ctx.strokeRect(s.x - 0.5, s.y - 0.5, Math.max(0, s.w + 1), Math.max(0, s.h + 1));

  if (!S.tool) {
    // 8 个控制点（小选区自动降级）
    const pts = handlesFor(s);
    for (const p of pts) {
      ctx.beginPath();
      ctx.rect(p.x - 3.5, p.y - 3.5, 7, 7);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = 'rgba(59,158,255,0.9)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function handlePoints(s) {
  const x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
  const cx = x1 + s.w / 2, cy = y1 + s.h / 2;
  return [
    { id: 'nw', x: x1, y: y1 }, { id: 'n', x: cx, y: y1 }, { id: 'ne', x: x2, y: y1 },
    { id: 'e', x: x2, y: cy }, { id: 'se', x: x2, y: y2 }, { id: 's', x: cx, y: y2 },
    { id: 'sw', x: x1, y: y2 }, { id: 'w', x: x1, y: cy }
  ];
}

/* 选区放大镜：通用视觉规范 选区时的像素级取景 */
function drawLoupe(ctx) {
  if (!S.loupe || S.stage === 'annotate' || !S.img) return;
  const { x, y, px, py, color } = S.loupe;
  const R = 46, zoom = S.loupeZoom || 7;
  const cx = clamp(x + 70, R + 6, S.W - R - 6);
  const cy = clamp(y + 70, R + 6, S.H - R - 6);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(20,20,22,0.92)';
  ctx.fill();
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  const sw = (R * 2) / zoom;
  ctx.drawImage(S.img, px - sw / 2, py - sw / 2, sw, sw, cx - R, cy - R, R * 2, R * 2);
  ctx.imageSmoothingEnabled = true;
  // 十字线
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // 颜色样本 + 坐标
  ctx.fillStyle = 'rgba(20,20,22,0.92)';
  const tw = 108, th = 34;
  const tx = cx - tw / 2, ty = cy + R + 5;
  roundRect(ctx, tx, ty, tw, th, 5);
  ctx.fill();
  ctx.fillStyle = color;
  roundRect(ctx, tx + 6, ty + 6, 9, 9, 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1;
  roundRect(ctx, tx + 6, ty + 6, 9, 9, 2);
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '10px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${color.toUpperCase()}`, tx + 20, ty + 11);
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.fillText(`${round(px / S.scale)}, ${round(py / S.scale)}`, tx + 6, ty + 25);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ------------------------------ 标注命中与移动 ------------------------------ */
function measureText(text, size) {
  actx.save();
  actx.font = `600 ${size}px -apple-system, "PingFang SC", sans-serif`;
  const w = actx.measureText(String(text || '')).width;
  actx.restore();
  return w;
}

function itemBounds(it) {
  if (!it) return null;
  switch (it.type) {
    case 'rect':
    case 'ellipse':
      return { x: it.x, y: it.y, w: it.w, h: it.h };
    case 'mosaic': {
      if (!it.pts) return { x: it.x, y: it.y, w: it.w, h: it.h };
      const pts = it.pts;
      const pad = (it.brush || 26) / 2;
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const p of pts) {
        if (p[0] < x1) x1 = p[0];
        if (p[0] > x2) x2 = p[0];
        if (p[1] < y1) y1 = p[1];
        if (p[1] > y2) y2 = p[1];
      }
      return { x: x1 - pad, y: y1 - pad, w: (x2 - x1) + pad * 2, h: (y2 - y1) + pad * 2 };
    }
    case 'line':
    case 'arrow':
    case 'curveArrow':
      return {
        x: Math.min(it.x1, it.x2), y: Math.min(it.y1, it.y2),
        w: Math.abs(it.x2 - it.x1), h: Math.abs(it.y2 - it.y1)
      };
    case 'pencil':
    case 'highlight': {
      const pts = it.pts || [];
      if (!pts.length) return null;
      let minX = pts[0][0], minY = pts[0][1], maxX = minX, maxY = minY;
      for (const [x, y] of pts) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      const pad = Math.max(6, (it.width || 3) * 2.5);
      return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    }
    case 'text': {
      const size = it.fontSize || 16;
      const lines = String(it.text || '').split('\n');
      let w = 20;
      for (const ln of lines) w = Math.max(w, measureText(ln, size));
      return { x: it.x - 3, y: it.y - 2, w: w + 6, h: lines.length * size * 1.25 + 4 };
    }
    case 'step': {
      const r = it.r || 11;
      return { x: it.x - r - 3, y: it.y - r - 3, w: (r + 3) * 2, h: (r + 3) * 2 };
    }
    case 'zoom': {
      const r = it.r || 40;
      return { x: it.x - r, y: it.y - r, w: r * 2, h: r * 2 };
    }
  }
  return null;
}

function hitItem(p) {
  const tol = 4;
  for (let i = S.items.length - 1; i >= 0; i--) {
    const b = itemBounds(S.items[i]);
    if (!b) continue;
    if (p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol) return i;
  }
  return -1;
}

function translateItem(it, dx, dy) {
  if (it.type === 'mosaic' && it.pts) {
    it.pts = it.pts.map(([x, y]) => [x + dx, y + dy]);
  } else if (['rect', 'ellipse', 'mosaic', 'text', 'step', 'zoom'].includes(it.type)) {
    it.x += dx; it.y += dy;
  } else if (['line', 'arrow', 'curveArrow'].includes(it.type)) {
    it.x1 += dx; it.y1 += dy; it.x2 += dx; it.y2 += dy;
  } else if (['pencil', 'highlight'].includes(it.type)) {
    it.pts = (it.pts || []).map(([x, y]) => [x + dx, y + dy]);
  }
}

function drawSelectedBox(ctx) {
  if (S.selected === null) return;
  const it = S.items[S.selected];
  const b = itemBounds(it);
  if (!b) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(10,132,255,0.95)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(Math.round(b.x) - 2.5, Math.round(b.y) - 2.5, Math.round(b.w) + 5, Math.round(b.h) + 5);
  ctx.setLineDash([]);
  for (const [cx, cy] of [[b.x - 2, b.y - 2], [b.x + b.w + 2, b.y - 2], [b.x - 2, b.y + b.h + 2], [b.x + b.w + 2, b.y + b.h + 2]]) {
    ctx.beginPath();
    ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#0A84FF';
    ctx.fill();
  }
  ctx.restore();
}

/* ------------------------------ 标注绘制 ------------------------------ */
// 元素级不透明度：0–100，缺省 100。旧标注没有这个字段，按 100 处理。
function itemOpacityPct(it) {
  const n = Number(it && it.opacity);
  return Number.isFinite(n) ? clamp(n, 0, 100) : 100;
}

function drawItem(ctx, it) {
  if (!it) return;
  ctx.save();
  const baseAlpha = itemOpacityPct(it) / 100;
  ctx.globalAlpha = baseAlpha;
  ctx.strokeStyle = it.color;
  ctx.fillStyle = it.color;
  ctx.lineWidth = it.width || 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (it.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
  }

  switch (it.type) {
    case 'rect': {
      const r = { x: it.x, y: it.y, w: it.w, h: it.h };
      if (it.fill) {
        ctx.globalAlpha = baseAlpha * 0.22;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.globalAlpha = baseAlpha;
      }
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      break;
    }
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(it.x + it.w / 2, it.y + it.h / 2, Math.abs(it.w / 2), Math.abs(it.h / 2), 0, 0, Math.PI * 2);
      if (it.fill) {
        ctx.globalAlpha = baseAlpha * 0.22;
        ctx.fill();
        ctx.globalAlpha = baseAlpha;
      }
      ctx.stroke();
      break;
    }
    case 'line': {
      ctx.beginPath();
      ctx.moveTo(it.x1, it.y1);
      ctx.lineTo(it.x2, it.y2);
      ctx.stroke();
      break;
    }
    case 'arrow': {
      drawArrow(ctx, it.x1, it.y1, it.x2, it.y2, it.width);
      break;
    }
    case 'curveArrow': {
      const mx = (it.x1 + it.x2) / 2, my = (it.y1 + it.y2) / 2;
      const dx = it.x2 - it.x1, dy = it.y2 - it.y1;
      const len = Math.hypot(dx, dy) || 1;
      const bow = it.bow === undefined ? 0.2 : it.bow;
      const cx = mx - (dy / len) * len * bow;
      const cy = my + (dx / len) * len * bow;
      ctx.beginPath();
      ctx.moveTo(it.x1, it.y1);
      ctx.quadraticCurveTo(cx, cy, it.x2, it.y2);
      ctx.stroke();
      const ang = Math.atan2(it.y2 - cy, it.x2 - cx);
      arrowHead(ctx, it.x2, it.y2, ang, it.width);
      break;
    }
    case 'pencil': {
      const pts = it.pts || [];
      if (pts.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
      break;
    }
    case 'mosaic': {
      if (it.pts && it.pts.length) { drawMosaicStroke(ctx, it); break; }
      if (it.w < 2 || it.h < 2) break;
      const pat = mosaicPattern(it);
      if (pat) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(pat, it.x, it.y, it.w, it.h);
        ctx.imageSmoothingEnabled = true;
      }
      break;
    }
    case 'highlight': {
      ctx.globalAlpha = baseAlpha * 0.38;
      ctx.lineWidth = (it.width || 3) * 5;
      ctx.strokeStyle = it.color;
      ctx.lineCap = 'round';
      ctx.shadowBlur = 0;
      const pts = it.pts || [];
      if (pts.length < 2) break;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
      ctx.globalAlpha = baseAlpha;
      break;
    }
    case 'text': {
      const size = it.fontSize || 16;
      ctx.font = `600 ${size}px -apple-system, "PingFang SC", sans-serif`;
      ctx.textBaseline = 'top';
      const lines = String(it.text || '').split('\n');
      lines.forEach((ln, i) => ctx.fillText(ln, it.x, it.y + i * size * 1.25));
      break;
    }
    case 'step': {
      const r = it.r || 11;
      ctx.beginPath();
      ctx.arc(it.x, it.y, r, 0, Math.PI * 2);
      ctx.fillStyle = it.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `600 ${Math.round(r)}px -apple-system, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(it.n), it.x, it.y + 0.5);
      break;
    }
    case 'zoom': {
      const r = it.r || 40;
      ctx.save();
      ctx.beginPath();
      ctx.arc(it.x, it.y, r, 0, Math.PI * 2);
      ctx.clip();
      const sx = imgX(it.x), sy = imgY(it.y), sr = (r / 2) * S.scale;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(S.img, sx - sr, sy - sr, sr * 2, sr * 2, it.x - r, it.y - r, r * 2, r * 2);
      ctx.restore();
      ctx.beginPath();
      ctx.arc(it.x, it.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = it.color;
      ctx.lineWidth = it.width || 3;
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

function arrowHead(ctx, x, y, angle, width) {
  const size = Math.max(9, (width || 3) * 3.2);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angle - Math.PI / 7), y - size * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(x - size * Math.cos(angle + Math.PI / 7), y - size * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

function drawArrow(ctx, x1, y1, x2, y2, width) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const size = Math.max(9, (width || 3) * 3.2);
  // 线缩短一点，避免箭头根部露出
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - size * 0.55 * Math.cos(ang), y2 - size * 0.55 * Math.sin(ang));
  ctx.stroke();
  arrowHead(ctx, x2, y2, ang, width);
}

function mosaicPattern(it) {
  const sx = imgX(it.x), sy = imgY(it.y);
  const sw = it.w * S.scale, sh = it.h * S.scale;
  const block = Math.max(3, (it.block || 9) * S.scale);
  const cols = Math.max(1, Math.round(sw / block));
  const rows = Math.max(1, Math.round(sh / block));
  const c = document.createElement('canvas');
  c.width = cols; c.height = rows;
  const cx = c.getContext('2d');
  cx.drawImage(S.img, sx, sy, sw, sh, 0, 0, cols, rows);
  return c;
}

/* 马赛克效果层：像素化 / 毛玻璃 / 模糊。
   三种形态共用一块"效果画布"，再由笔刷轨迹做 destination-in 遮罩，
   这样涂抹出来的形状是圆头连续的，而不是方框。 */
let moEffectCv = null, moMaskCv = null, moTinyCv = null, moPixCv = null;

/* 把「大小 1..10」换算成颗粒边长与笔刷直径：
   实测 通用视觉规范 大小=10 时块边过渡约 8 物理像素（≈4 CSS px）、大小=1 时约 5 物理像素（≈2.5 CSS px），
   这里用 block = 2 + 0.2*size 拟合两端（size10→4、size1→2.2），笔刷同步放大保持手感 */
function mosaicParams() {
  const n = Math.min(10, Math.max(1, Number(S.mosaicSize) || 1));
  // 块边长（CSS px）按 通用视觉规范 实测拟合：大小 1→约 1px、5→19px、10→36.5px
  // 线性拟合 block ≈ 4n-3（1→1、5→17、10→37，误差 ≤2px）
  const block = Math.max(1, 4 * n - 3);
  return {
    block,
    brush: Math.round(8 + 3 * n),
    opacity: Math.min(100, Math.max(1, Number(S.mosaicOpacity) == null ? 100 : Number(S.mosaicOpacity)))
  };
}

function mosaicEffect(minX, minY, w, h, style, block) {
  const sc = S.scale;
  const cw = Math.max(1, Math.round(w * sc));
  const ch = Math.max(1, Math.round(h * sc));
  if (!moEffectCv) moEffectCv = document.createElement('canvas');
  const out = moEffectCv;
  if (out.width !== cw) out.width = cw;
  if (out.height !== ch) out.height = ch;
  const cx = out.getContext('2d');
  cx.setTransform(1, 0, 0, 1, 0, 0);
  cx.clearRect(0, 0, cw, ch);
  if (!S.img) return out;
  const sx = imgX(minX), sy = imgY(minY), sw = w * sc, sh = h * sc;
  if (style === 'blur' || style === 'frost') {
    // 毛玻璃模糊半径按 通用视觉规范 实测反推：大小 10 时黑白锐边被抹成约 130 CSS px 过渡
    // （等效高斯 σ≈50 CSS px ≈ 1.4×块边长）；模糊（blur 形态）取一半，观感更收敛
    const r = (style === 'frost' ? (block || 1) * 1.4 : (block || 1) * 0.7) * sc;
    cx.filter = `blur(${Math.max(1, Math.round(r))}px)`;
    cx.drawImage(S.img, sx, sy, sw, sh, 0, 0, cw, ch);
    cx.filter = 'none';
    if (style === 'frost') {
      // 通用视觉规范 毛玻璃不是单纯模糊：实测黑区 0→151（白色半透明材质抬亮）、白区 255→241（略压暗）
      cx.fillStyle = 'rgba(255,255,255,0.55)';
      cx.fillRect(0, 0, cw, ch);
    }
    return out;
  }
  const b = Math.max(2, (block || 4) * sc);
  const cols = Math.max(1, Math.round(cw / b));
  const rows = Math.max(1, Math.round(ch / b));
  if (!moTinyCv) moTinyCv = document.createElement('canvas');
  const tiny = moTinyCv;
  if (tiny.width !== cols) tiny.width = cols;
  if (tiny.height !== rows) tiny.height = rows;
  const tx = tiny.getContext('2d');
  tx.drawImage(S.img, sx, sy, sw, sh, 0, 0, cols, rows);
  cx.imageSmoothingEnabled = false;
  cx.drawImage(tiny, 0, 0, cols, rows, 0, 0, cw, ch);
  cx.imageSmoothingEnabled = true;
  return out;
}

function drawMosaicStroke(ctx, it) {
  if (!S.img) return;
  const pts = it.pts;
  const brush = Math.max(4, it.brush || 26);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const pad = brush / 2 + 2;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(S.W, maxX + pad); maxY = Math.min(S.H, maxY + pad);
  const w = maxX - minX, h = maxY - minY;
  if (w < 2 || h < 2) return;
  const effect = mosaicEffect(minX, minY, w, h, it.style, it.block);
  if (!moMaskCv) moMaskCv = document.createElement('canvas');
  const mask = moMaskCv;
  if (mask.width !== effect.width) mask.width = effect.width;
  if (mask.height !== effect.height) mask.height = effect.height;
  const mx = mask.getContext('2d');
  mx.setTransform(1, 0, 0, 1, 0, 0);
  mx.clearRect(0, 0, mask.width, mask.height);
  mx.setTransform(S.scale, 0, 0, S.scale, -minX * S.scale, -minY * S.scale);
  mx.strokeStyle = '#fff';
  mx.lineWidth = brush;
  mx.lineCap = 'round';
  mx.lineJoin = 'round';
  mx.beginPath();
  mx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 1) mx.lineTo(pts[0][0] + 0.01, pts[0][1]);
  for (let i = 1; i < pts.length; i++) mx.lineTo(pts[i][0], pts[i][1]);
  mx.stroke();
  const ex = effect.getContext('2d');
  ex.globalCompositeOperation = 'destination-in';
  ex.drawImage(mask, 0, 0);
  ex.globalCompositeOperation = 'source-over';
  // 不透明度统一由 drawItem 顶层的 baseAlpha 控制，这里不能再乘一次。
  ctx.drawImage(effect, minX, minY, w, h);
}

/* ------------------------------ 选区交互 ------------------------------ */
function bindEvents() {
  window.addEventListener('resize', () => { layout(); render(); });

  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('mouseup', onUp, true);
  document.addEventListener('dblclick', onDblClick, true);
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (S.settings.rightClickExit === false) return;
    if (S.editing) { commitText(); return; }
    cancelAll();
  });
  window.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('keydown', onKeyDown, true);
}

function onMoveFrame(p) {
  if (S.drag) return;
  if (!S.sel && S.mode !== 'full') updateLoupe(p);
}

function onDown(e) {
  if (e.button !== 0) return;
  if (e.target === textInput) return;
  // 选区顶部栏位于选区外（setSelection 会把它摆在选区上方）；若不在 capture 阶段
  // 先让行，下面的空白区逻辑会把这次点击当成重新框选，直接把 S.sel 清成 0x0，
  // 顶部贴图按钮的 click 也就不会发生。竖条同理。
  if (e.target.closest && (e.target.closest('.toolbar') || e.target.closest('.selbar') ||
    e.target.closest('.selstrip') || e.target.closest('.popover') || e.target.closest('.window-picker'))) return;
  if (S.busy) return;
  const p = { x: e.clientX, y: e.clientY };

  if (S.mode === 'pick') { pickColorAt(p); return; }
  if (S.mode === 'window') {
    if (winHover) captureHoveredWindow(winHover.id);
    else updateWindowHover(p, true);
    return;
  }

  if (S.editing) { commitText(); return; }

  if (S.tool) {
    if (!S.sel || !inside(S.sel, p)) return;
    startAnnotate(p);
    return;
  }

  if (S.sel) {
    const h = hitHandle(S.sel, p);
    if (h) { S.drag = { kind: 'resize', handle: h, start: p, origin: { ...S.sel } }; return; }

    // 先看是否点中已有标注：命中即选中，可拖动 / 删除
    const idx = hitItem(p);
    if (idx >= 0) {
      pushHistory();
      S.selected = idx;
      S.drag = {
        kind: 'moveItem', start: p, index: idx,
        snapshot: JSON.parse(JSON.stringify(S.items[idx]))
      };
      setHint('已选中标注 · 拖动移动 · <b>Delete</b> 删除 · <b>方向键</b> 微调 · <b>ESC</b> 取消选中');
      render();
      return;
    }
    S.selected = null;

    if (inside(S.sel, p)) { S.drag = { kind: 'move', start: p, origin: { ...S.sel } }; hideToolbar(); return; }
  }
  S.drag = { kind: 'create', start: p };
  S.sel = { x: p.x, y: p.y, w: 0, h: 0 };
  S.items = []; S.history.length = 0; S.future.length = 0;
  hideToolbar();
  render();
}

// 鼠标移动每帧只处理一次：mousemove 的触发频率远高于屏幕刷新率，
// 逐条处理等于把同样的整屏重绘做两三遍
let moveRaf = 0, movePending = null;
function scheduleMove(p) {
  movePending = p;
  if (moveRaf) return;
  moveRaf = requestAnimationFrame(() => {
    moveRaf = 0;
    const q = movePending;
    movePending = null;
    if (q) onMoveFrame(q);
  });
}

function onMove(e) {
  const p = { x: e.clientX, y: e.clientY };
  S.lastPt = p;
  if (S.mode === 'window') { updateWindowHover(p); return; }
  if (S.mode === 'pick') return;

  S.mouse = p;
  if (S.stage === 'select') scheduleCrosshair();

  if (!S.drag) {
    // 悬停光标 / 放大镜
    if (S.sel && !S.tool) {
      const h = hitHandle(S.sel, p);
      document.body.style.cursor = h ? handleCursor(h) : (inside(S.sel, p) ? 'move' : 'crosshair');
    } else {
      document.body.style.cursor = S.settings.showCrosshair === false ? 'default' : 'crosshair';
    }
    if (!S.sel && S.mode !== 'full') {
      scheduleMove(p);
    }
    return;
  }

  if (S.drag.kind === 'create') {
    const s = applyRatio(normRect(S.drag.start, p));
    S.sel = s;
    updateCursorGui(s);
    render();
    return;
  }

  if (S.drag.kind === 'move') {
    const dx = p.x - S.drag.start.x, dy = p.y - S.drag.start.y;
    S.sel = clampRect({
      x: S.drag.origin.x + dx, y: S.drag.origin.y + dy,
      w: S.drag.origin.w, h: S.drag.origin.h
    });
    updateCursorGui(S.sel);
    render();
    return;
  }

  if (S.drag.kind === 'resize') {
    S.sel = resizeRect(S.drag.origin, S.drag.handle, p);
    updateCursorGui(S.sel);
    render();
    return;
  }

  if (S.drag.kind === 'moveItem') {
    const dx = p.x - S.drag.start.x;
    const dy = p.y - S.drag.start.y;
    S.items[S.drag.index] = JSON.parse(JSON.stringify(S.drag.snapshot));
    translateItem(S.items[S.drag.index], dx, dy);
    render();
    return;
  }

  if (S.drag.kind === 'annotate') {
    updateAnnotate(p, e.shiftKey);
    render();
  }
}

function onUp(e) {
  if (!S.drag) return;
  const kind = S.drag.kind;

  if (kind === 'create' || kind === 'resize' || kind === 'move') {
    if (kind === 'create') {
      if (S.sel.w < 3 || S.sel.h < 3) {
        S.sel = null; S.drag = null; render(); return;
      }
    }
    S.drag = null;
    enterAnnotate();
    return;
  }

  if (kind === 'moveItem') {
    S.drag = null;
    updateToolbarState();
    render();
    return;
  }

  if (kind === 'annotate') {
    // 快速拖拽时最后一次 move 可能还在 rAF 队列里，收尾前补上落点，避免笔迹短一截
    if (S.drag && S.drag.preview && typeof e.clientX === 'number') {
      updateAnnotate({ x: e.clientX, y: e.clientY });
    }
    const it = S.drag.preview;
    S.drag = null;
    if (it && validItem(it)) {
      pushHistory();
      S.items.push(it);
      // 自由涂抹类（画笔/高亮/马赛克）画完不留选中框，通用视觉规范 也是这样
      S.selected = ['pencil', 'highlight', 'mosaic'].includes(it.type) ? null : S.items.length - 1;
    }
    updateToolbarState();
    render();
  }
}

function onDblClick(e) {
  if (!S.sel || S.tool) return;
  if (!inside(S.sel, { x: e.clientX, y: e.clientY })) return;
  if (S.settings.doubleClickToCopy === false) return;
  finish('copy');
}

function onWheel(e) {
  if (!S.sel) return;
  e.preventDefault();
  if (S.editing) return;
  const step = e.shiftKey ? 3 : 1;
  const delta = e.deltaY > 0 ? step : -step;
  // 选中元素后 ⌥+滚轮调不透明度（⇧⌥ 每次 10%，否则 1%）；普通滚轮仍调线宽/字号。
  if (e.altKey && S.selected !== null && S.stage === 'annotate') {
    const it = S.items[S.selected];
    if (it) {
      const opStep = e.shiftKey ? 10 : 1;
      const opDelta = e.deltaY > 0 ? opStep : -opStep;
      const prev = itemOpacityPct(it);
      const next = clamp(prev + opDelta, 10, 100);
      if (next !== prev) {
        const now = Date.now();
        const g = S.opacityGesture;
        // 连续滚轮合并为一次历史：500ms 内、同一个元素只压一次快照。
        if (!g || g.index !== S.selected || now - g.at > 500) pushHistory();
        S.opacityGesture = { index: S.selected, at: now };
        it.opacity = next;
        render();
      }
      showToast(`不透明度 ${next}%`);
      return;
    }
  }
  if (S.tool === 'text') {
    // 文字工具下滚轮调字号，通用视觉规范 也是这个逻辑
    S.fontSize = clamp(S.fontSize + delta, 10, 120);
    if (S.selected !== null && S.items[S.selected] && S.items[S.selected].type === 'text') {
      S.items[S.selected].fontSize = S.fontSize;
      render();
    }
    showToast(`字号 ${S.fontSize}px`);
    return;
  }
  S.lineWidth = clamp(S.lineWidth + delta, 1, 20);
  if (S.selected !== null && S.items[S.selected]) {
    S.items[S.selected].width = S.lineWidth;
    render();
  }
  showToast(`线条粗细 ${S.lineWidth}px`);
  updateToolbarState();
}

function onKeyDown(e) {
  if (S.editing) {
    if (e.key === 'Escape') { e.preventDefault(); cancelText(); }
    return;
  }
  const mod = e.metaKey || e.ctrlKey;

  if (e.key === 'Escape') {
    e.preventDefault();
    if (S.selected !== null) {
      S.selected = null;
      setHint('按住 <b>⇧</b> 锁定比例 · 滚轮调粗细 · <b>⌥</b>+滚轮调透明度 · <b>⌘C</b> 复制 · <b>⌘S</b> 保存 · <b>Q</b> 清空');
      render();
      return;
    }
    if (S.tool) { S.tool = null; updateToolbarState(); render(); return; }
    if (S.sel) { S.sel = null; S.items = []; S.stage = 'select'; hideToolbar(); render(); return; }
    cancelAll();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (S.sel) finish('copy');
    return;
  }
  if (mod && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    if (S.sel) finish('copy');
    return;
  }
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (S.sel) finish(e.shiftKey ? 'saveAs' : 'save');
    return;
  }
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    enterAnnotate();
    return;
  }
  if (!mod && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault();
    S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    enterAnnotate();
    return;
  }
  if (!mod && (e.key === 'd' || e.key === 'D')) {
    e.preventDefault();
    const la = S.settings.lastArea;
    if (la && la.w > 4 && la.h > 4) {
      S.sel = { x: la.x, y: la.y, w: la.w, h: la.h };
      enterAnnotate();
    } else {
      showToast('还没有「上一次截图区域」');
    }
    return;
  }
  // 选区阶段：数字键锁宽高比（标注阶段数字键仍是切换工具）
  if (!mod && S.stage === 'select' && /^[0-9]$/.test(e.key)) {
    e.preventDefault();
    const r = RATIOS[Number(e.key)];
    S.ratio = r;
    showToast(r ? `锁定比例 ${r.label}` : '自由比例');
    if (S.sel) { S.sel = applyRatio(S.sel); render(); }
    return;
  }
  if (!mod && S.stage === 'select' && ['r', 'h', 'z'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    copyColorAt(e.key.toLowerCase() === 'r' ? 'rgb' : e.key.toLowerCase() === 'h' ? 'hex' : 'custom');
    return;
  }
  if (!mod && (e.key === 'q' || e.key === 'Q')) {
    e.preventDefault();
    if (!S.items.length) return;
    pushHistory();
    S.items = [];
    updateToolbarState(); render();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.selected !== null) {
    e.preventDefault();
    pushHistory();
    S.items.splice(S.selected, 1);
    S.selected = null;
    updateToolbarState();
    render();
    return;
  }

  // 方向键：选中元素时移动元素，否则微调选区
  if (e.key.startsWith('Arrow') && S.selected !== null) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const it = S.items[S.selected];
    if (it) {
      pushHistory();
      if (e.key === 'ArrowLeft') translateItem(it, -step, 0);
      if (e.key === 'ArrowRight') translateItem(it, step, 0);
      if (e.key === 'ArrowUp') translateItem(it, 0, -step);
      if (e.key === 'ArrowDown') translateItem(it, 0, step);
      render();
    }
    return;
  }

  // 方向键微调选区 1px，Shift 加速 10px
  if (e.key.startsWith('Arrow') && S.sel) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const s = S.sel;
    if (e.key === 'ArrowLeft') s.x -= step;
    if (e.key === 'ArrowRight') s.x += step;
    if (e.key === 'ArrowUp') s.y -= step;
    if (e.key === 'ArrowDown') s.y += step;
    S.sel = clampRect(s);
    updateCursorGui(S.sel);
    positionToolbar();
    render();
    return;
  }
  // 工具快捷键
  const toolKeys = { '1': 'rect', '2': 'ellipse', '3': 'line', '4': 'arrow', '5': 'pencil', '6': 'mosaic', '7': 'highlight', '8': 'text', '9': 'step', '0': 'zoom' };
  if (!mod && toolKeys[e.key] && S.sel) {
    e.preventDefault();
    setTool(toolKeys[e.key]);
  }
}

/* ------------------------------ 几何工具 ------------------------------ */
const RATIOS = {
  0: null,
  1: { w: 1, h: 1, label: '1:1' },
  2: { w: 2, h: 3, label: '2:3' },
  3: { w: 3, h: 4, label: '3:4' },
  4: { w: 4, h: 5, label: '4:5' },
  5: { w: 5, h: 7, label: '5:7' },
  6: { w: 9, h: 16, label: '9:16' },
  7: { w: 16, h: 9, label: '16:9' },
  8: { w: 3, h: 2, label: '3:2' },
  9: { w: 4, h: 3, label: '4:3' }
};

// 数字键锁定宽高比后，拖拽出的选框按比例收拢（以拖动起点为锚）
function applyRatio(s) {
  const r = S.ratio;
  if (!r) return s;
  const ar = r.w / r.h;
  let w = s.w, h = s.h;
  if (w / h > ar) w = Math.round(h * ar); else h = Math.round(w / ar);
  return clampRect({ x: s.x, y: s.y, w: Math.max(4, w), h: Math.max(4, h) });
}

// 取底图上一个像素（返回 [r,g,b]），越界/没底图返回 null
function sampleAt(p) {
  if (!S.img) return null;
  const px = clamp(imgX(p.x), 0, S.imgW - 1);
  const py = clamp(imgY(p.y), 0, S.imgH - 1);
  const c = document.createElement('canvas');
  c.width = 1; c.height = 1;
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.drawImage(S.img, px, py, 1, 1, 0, 0, 1, 1);
  try { const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; } catch (_) { return null; }
}

// 通用视觉规范 的 R/H/Z：在选区阶段直接把光标处的颜色按指定格式复制走
async function copyColorAt(fmt) {
  const p = S.lastPt || { x: S.W / 2, y: S.H / 2 };
  const rgb = sampleAt(p);
  if (!rgb) { showToast('底图还没准备好，稍等一下'); return; }
  const space = (S.settings.pick && S.settings.pick.space) || 'sRGB';
  let text;
  if (fmt === 'rgb') text = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  else if (fmt === 'hex') text = hexOf(rgb);
  else text = formatPick(convertColor(rgb[0], rgb[1], rgb[2], space));
  await window.api.ocrCopy(text);
  showToast(`已复制 ${text}`);
}

function normRect(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return clampRect({ x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
}
function clampRect(r) {
  let { x, y, w, h } = r;
  w = Math.max(1, Math.min(w, S.W));
  h = Math.max(1, Math.min(h, S.H));
  x = clamp(x, 0, S.W - w);
  y = clamp(y, 0, S.H - h);
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}
function resizeRect(origin, handle, p) {
  let { x, y, w, h } = origin;
  let x2 = x + w, y2 = y + h;
  if (handle.includes('w')) x = Math.min(p.x, x2 - 4);
  if (handle.includes('e')) x2 = Math.max(p.x, x + 4);
  if (handle.includes('n')) y = Math.min(p.y, y2 - 4);
  if (handle.includes('s')) y2 = Math.max(p.y, y + 4);
  return clampRect({ x, y, w: x2 - x, h: y2 - y });
}
function inside(r, p) {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}
// 选区很小时 8 个控制点会叠在一起，点哪儿都是缩放、根本拖不动；
// 按尺寸降级：小选区只留四角，再小就完全不给控制点（只能整体移动或重画）
function handlesFor(s) {
  if (!s) return [];
  if (s.w < 16 || s.h < 16) return [];
  if (s.w < 44 || s.h < 44) return handlePoints(s).filter((h) => h.id.length === 2);
  return handlePoints(s);
}

function hitHandle(s, p) {
  for (const h of handlesFor(s)) {
    if (Math.abs(p.x - h.x) <= 6 && Math.abs(p.y - h.y) <= 6) return h.id;
  }
  return null;
}
function handleCursor(id) {
  return { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' }[id] || 'crosshair';
}

function updateCursorGui(s) {
  if (!s || s.w < 2 || s.h < 2) { sizeTag.classList.add('hidden'); return; }
  sizeTag.classList.remove('hidden');
  sizeTag.textContent = `${s.w} × ${s.h}`;
  const tw = sizeTag.offsetWidth || 70;
  let x = s.x, y = s.y - 24;
  if (y < 4) y = s.y + 6;
  x = clamp(x, 4, S.W - tw - 4);
  sizeTag.style.left = x + 'px';
  sizeTag.style.top = y + 'px';
}

// 取样画布复用：原来每移动一次鼠标就 createElement('canvas')，
// 一秒几十次 GC，拖选时能明显感觉到顿挫
let sampleCv = null, sampleCtx = null;
function updateLoupe(p) {
  const px = clamp(imgX(p.x), 0, S.imgW - 1);
  const py = clamp(imgY(p.y), 0, S.imgH - 1);
  if (!sampleCv) {
    sampleCv = document.createElement('canvas');
    sampleCv.width = 1; sampleCv.height = 1;
    sampleCtx = sampleCv.getContext('2d', { willReadFrequently: true });
  }
  const cx = sampleCtx;
  if (!S.img) return; // 实时态底图还没到，放大镜先不出
  cx.drawImage(S.img, px, py, 1, 1, 0, 0, 1, 1);
  let d;
  try { d = cx.getImageData(0, 0, 1, 1).data; } catch (_) { d = [0, 0, 0, 255]; }
  const hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  S.loupe = { x: p.x, y: p.y, px, py, color: hex };
  renderAnno();
}

/* ------------------------------ 标注交互 ------------------------------ */
function setTool(t) {
  S.tool = S.tool === t ? null : t;
  if (S.tool) S.stage = 'annotate';
  updateToolbarState();
  render();
}

function startAnnotate(p) {
  const base = { color: S.color, width: S.lineWidth, shadow: S.shadow, fill: S.fill };
  if (S.tool === 'text') {
    openTextEditor(p);
    return;
  }
  if (S.tool === 'step') {
    const n = S.items.filter((i) => i.type === 'step').length + 1;
    const it = { type: 'step', x: p.x, y: p.y, r: Math.max(10, S.lineWidth * 3 + 4), n, color: S.color, shadow: S.shadow };
    pushHistory();
    S.items.push(it);
    updateToolbarState(); render();
    return;
  }
  S.drag = { kind: 'annotate', start: p, preview: null, base };
  if (['pencil', 'highlight'].includes(S.tool)) {
    S.drag.preview = { type: S.tool, pts: [[p.x, p.y]], color: S.color, width: S.lineWidth, shadow: S.shadow };
  } else if (S.tool === 'mosaic') {
    { const mp = mosaicParams(); S.drag.preview = { type: 'mosaic', pts: [[p.x, p.y]], brush: mp.brush, style: S.mosaicStyle, block: mp.block, opacity: mp.opacity }; }
  }
}

function updateAnnotate(p, shift) {
  const d = S.drag;
  if (!d) return;
  const a = d.start;
  const b = shift ? constrain(a, p) : p;
  const t = S.tool;

  if (t === 'pencil' || t === 'highlight') {
    d.preview.pts.push([p.x, p.y]);
    return;
  }
  if (t === 'mosaic') {
    // 涂抹式：像画笔一样连续记录轨迹，笔刷宽度固定
    if (!d.preview || !d.preview.pts) {
      { const mp = mosaicParams(); d.preview = { type: 'mosaic', pts: [[a.x, a.y]], brush: mp.brush, style: S.mosaicStyle, block: mp.block, opacity: mp.opacity }; }
    }
    const last = d.preview.pts[d.preview.pts.length - 1];
    if (Math.hypot(p.x - last[0], p.y - last[1]) >= 2) d.preview.pts.push([p.x, p.y]);
    return;
  }
  if (t === 'rect' || t === 'ellipse') {
    const r = normRect(a, b);
    d.preview = { type: t, x: r.x, y: r.y, w: r.w, h: r.h, color: S.color, width: S.lineWidth, fill: t === 'rect' && S.fill, shadow: S.shadow };
    return;
  }
  if (t === 'line' || t === 'arrow') {
    d.preview = { type: t, x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: S.color, width: S.lineWidth, shadow: S.shadow };
    return;
  }
  if (t === 'curveArrow') {
    d.preview = { type: 'curveArrow', x1: a.x, y1: a.y, x2: b.x, y2: b.y, bow: 0.22, color: S.color, width: S.lineWidth, shadow: S.shadow };
    return;
  }
  if (t === 'zoom') {
    d.preview = { type: 'zoom', x: a.x, y: a.y, r: Math.max(24, Math.hypot(b.x - a.x, b.y - a.y)), color: S.color, width: S.lineWidth };
  }
}

// Shift 约束：正方形 / 正圆 / 45° 直线
function constrain(a, p) {
  const dx = p.x - a.x, dy = p.y - a.y;
  if (S.tool === 'line' || S.tool === 'arrow' || S.tool === 'curveArrow') {
    const ang = Math.atan2(dy, dx);
    const snap = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return { x: a.x + Math.cos(snap) * len, y: a.y + Math.sin(snap) * len };
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + Math.sign(dx || 1) * s, y: a.y + Math.sign(dy || 1) * s };
}

function validItem(it) {
  if (!it) return false;
  if (it.type === 'mosaic') return it.pts ? (it.pts.length > 0) : (it.w > 2 && it.h > 2);
  if (['rect', 'ellipse'].includes(it.type)) return it.w > 2 && it.h > 2;
  if (['line', 'arrow', 'curveArrow'].includes(it.type)) return Math.hypot(it.x2 - it.x1, it.y2 - it.y1) > 4;
  if (['pencil', 'highlight'].includes(it.type)) return (it.pts || []).length > 1;
  if (it.type === 'zoom') return it.r > 10;
  if (it.type === 'text') return String(it.text || '').trim().length > 0;
  return true;
}

/* 文字工具 */
function openTextEditor(p) {
  const ta = textInput;
  ta.classList.remove('hidden');
  ta.style.left = p.x + 'px';
  ta.style.top = p.y + 'px';
  ta.style.color = S.color;
  ta.style.fontSize = S.fontSize + 'px';
  // 每次都要复位，否则会带着上一次输入框被撑开的宽高
  ta.style.width = '';
  ta.style.height = '';
  ta.style.minWidth = '80px';
  ta.value = '';
  S.editing = { x: p.x, y: p.y };
  setTimeout(() => ta.focus(), 0);
  ta.oninput = () => {
    ta.style.width = Math.max(80, ta.scrollWidth + 2) + 'px';
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
    // 贴到右/下边缘时把输入框拉回可视区，避免半个字跑到屏幕外
    const box = ta.getBoundingClientRect();
    if (box.right > S.W - 4) ta.style.left = Math.max(2, S.W - box.width - 6) + 'px';
    if (box.bottom > S.H - 4) ta.style.top = Math.max(2, S.H - box.height - 6) + 'px';
  };
  ta.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); cancelText(); }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitText(); }
    e.stopPropagation();
  };
  ta.onblur = () => commitText();
}

function commitText() {
  if (!S.editing) return;
  const txt = textInput.value;
  const pos = S.editing;
  S.editing = null;
  textInput.classList.add('hidden');
  textInput.onblur = null;
  if (txt.trim()) {
    pushHistory();
    S.items.push({
      type: 'text', x: pos.x, y: pos.y, text: txt,
      color: S.color, fontSize: S.fontSize, shadow: S.shadow
    });
  }
  updateToolbarState();
  render();
}

function cancelText() {
  S.editing = null;
  textInput.classList.add('hidden');
  textInput.onblur = null;
  render();
}

/* 撤销 / 重做（快照式）
   原来只做「弹出最后一笔」，结果是：删掉一个标注、按 Q 清空、拖动移动元素之后，
   ⌘Z 全都救不回来。改成整份 items 快照，任何改动前压栈，撤销就是整体回滚。 */
function snapshot() {
  return { items: JSON.parse(JSON.stringify(S.items)), selected: S.selected };
}
function pushHistory() {
  S.history.push(snapshot());
  if (S.history.length > 120) S.history.shift();
  S.future.length = 0;
}
function applySnapshot(st) {
  S.items = st.items || [];
  const sel = st.selected;
  S.selected = (typeof sel === 'number' && sel >= 0 && sel < S.items.length) ? sel : null;
  S.opacityGesture = null;
  updateToolbarState();
  render();
}
function undo() {
  if (!S.history.length) { showToast('没有可撤销的操作'); return; }
  S.future.push(snapshot());
  applySnapshot(S.history.pop());
}
function redo() {
  if (!S.future.length) { showToast('没有可重做的操作'); return; }
  S.history.push(snapshot());
  applySnapshot(S.future.pop());
}

/* ------------------------------ 进入标注态 ------------------------------ */
function enterAnnotate() {
  if (!S.sel) return;
  S.stage = 'annotate';
  if (S.mode === 'recordArea') {
    const region = { x: S.sel.x, y: S.sel.y, w: S.sel.w, h: S.sel.h };
    S.busy = true;
    window.api.recordStart({ mode: 'video', region, displayId: S.displayId }).then(() => {
      window.api.overlayAction({ action: 'cancel' });
    });
    return;
  }
  if (S.mode === 'shell') {
    const preset = (S.settings.shell && S.settings.shell.device) || 'macbook-pro-14';
    S.shell = { device: SHELLS[preset] ? preset : 'macbook-pro-14' };
    S.drag = null;
    S.loupe = null;
    buildShellBar();
    updateCursorGui(S.sel);
    render();
    return;
  }
  S.drag = null;
  S.loupe = null;
  S.settings.lastArea = { ...S.sel };
  try { window.api.setSettings({ lastArea: { ...S.sel } }); } catch (_) {}
  hintEl.classList.add('hidden');
  sizeTag.classList.add('hidden');
  buildToolbar();
  buildSelBar();
  buildSelStrip();
  showToolbar();
  positionSelBar();
  render();

  if (S.opts && S.opts.then) {
    const action = S.opts.then;
    S.opts.then = null;
    setTimeout(() => finish(action), 60);
  }
}

/* ------------------------------ 工具条 ------------------------------ */
const TOOLS = [
  { id: 'rect', icon: 'rect', title: '矩形  1' },
  { id: 'ellipse', icon: 'ellipse', title: '椭圆  2' },
  { id: 'line', icon: 'line', title: '直线  3' },
  { id: 'arrow', icon: 'arrow', title: '箭头  4' },
  { id: 'curveArrow', icon: 'curve', title: '曲线箭头  拖拽画出弧线' },
  { id: 'pencil', icon: 'pencil', title: '画笔  5' },
  { id: 'mosaic', icon: 'mosaic', title: '马赛克  6' },
  { id: 'highlight', icon: 'highlight', title: '高亮  7' },
  { id: 'text', icon: 'text', title: '文字  8' },
  { id: 'step', icon: 'step', title: '序号标注  9' },
  { id: 'zoom', icon: 'zoom', title: '放大镜  0' }
];

const PALETTE = ['#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#0A84FF', '#AF52DE', '#FF2D55', '#FFFFFF', '#000000', '#8E8E93'];

function buildToolbar() {
  if (toolbar.dataset.built) { updateToolbarState(); return; }
  const frag = document.createDocumentFragment();
  for (const t of TOOLS) {
    const b = document.createElement('div');
    b.className = 'tb-btn';
    b.dataset.tool = t.id;
    b.innerHTML = ICONS[t.icon];
    bindTip(b, t.title);
    b.onclick = (e) => {
      e.stopPropagation();
      // 马赛克：已经选中时再点一次 → 弹形态菜单（长按同样能弹）
      if (t.id === 'mosaic' && S.tool === 'mosaic') { toggleMosaicPop(b); return; }
      setTool(t.id);
    };
    if (t.id === 'mosaic') {
      let lpTimer = 0, longPressed = false;
      b.addEventListener('pointerdown', () => {
        longPressed = false;
        lpTimer = setTimeout(() => {
          lpTimer = 0;
          longPressed = true;
          setTool('mosaic');
          toggleMosaicPop(b);
        }, 420);
      });
      const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; } };
      b.addEventListener('pointerup', () => cancelLp());
      b.addEventListener('pointerleave', cancelLp);
      b.addEventListener('click', (e) => {
        if (longPressed) { longPressed = false; e.stopPropagation(); }
      }, true);
    }
    frag.appendChild(b);
  }
  frag.appendChild(gap());

  // 与 通用视觉规范 一致：工具之后依次是「贴图 / 撤销 / OCR / 翻译」，不再放颜色、重做、清除、复制
  // （颜色改从选区顶部栏的取色点进入；重做 ⇧⌘Z、清除 Q、复制 ⌘C 走快捷键）
  const pinBtn = document.createElement('div');
  pinBtn.className = 'tb-btn'; pinBtn.id = 'act_pin'; bindTip(pinBtn, '贴到屏幕上  ⌥S');
  pinBtn.innerHTML = ICONS.pin;
  pinBtn.onclick = (e) => { e.stopPropagation(); finish('pin'); };
  frag.appendChild(pinBtn);

  const undoBtn = document.createElement('div');
  undoBtn.className = 'tb-btn'; undoBtn.id = 'undoBtn'; bindTip(undoBtn, '撤销  ⌘Z');
  undoBtn.innerHTML = ICONS.undo;
  undoBtn.onclick = (e) => { e.stopPropagation(); undo(); };
  frag.appendChild(undoBtn);

  const ocrBtn = document.createElement('div');
  ocrBtn.className = 'tb-btn'; ocrBtn.id = 'act_ocr'; bindTip(ocrBtn, '识别文字  ⌥O');
  ocrBtn.innerHTML = '<span class="tb-badge">OCR</span>';
  ocrBtn.onclick = (e) => { e.stopPropagation(); finish('ocr'); };
  frag.appendChild(ocrBtn);

  const transBtn = document.createElement('div');
  transBtn.className = 'tb-btn'; transBtn.id = 'act_translate'; bindTip(transBtn, '翻译截图文字  ⌥T');
  transBtn.innerHTML = ICONS.translate;
  transBtn.onclick = (e) => { e.stopPropagation(); finish('translate'); };
  frag.appendChild(transBtn);

  frag.appendChild(gap());
  const cancel = document.createElement('div');
  cancel.className = 'tb-btn';
  bindTip(cancel, '取消截图  ESC');
  cancel.innerHTML = ICONS.cancel;
  cancel.onclick = (e) => { e.stopPropagation(); cancelAll(); };
  frag.appendChild(cancel);

  // 长截图：沿用当前选区直接进入滚动拼接（对齐 通用视觉规范 工具条里的「长截图」按钮）
  const scrollBtn = document.createElement('div');
  scrollBtn.className = 'tb-btn';
  scrollBtn.id = 'act_scroll';
  bindTip(scrollBtn, '长截图（滚动拼接）');
  scrollBtn.innerHTML = ICONS.scroll;
  scrollBtn.onclick = (e) => {
    e.stopPropagation();
    if (!S.sel) return;
    window.api.overlayAction({
      action: 'scroll',
      sel: { x: S.sel.x, y: S.sel.y, w: S.sel.w, h: S.sel.h },
      displayId: S.displayId
    });
  };
  frag.appendChild(scrollBtn);

  const saveBtn = document.createElement('div');
  saveBtn.className = 'tb-btn';
  saveBtn.id = 'act_save';
  bindTip(saveBtn, '保存到文件  ⌘S');
  saveBtn.innerHTML = ICONS.save;
  saveBtn.onclick = (e) => { e.stopPropagation(); finishBySaveMethod(); };
  frag.appendChild(saveBtn);

  // 完成（对齐 通用视觉规范 的 ✓：等价于 Enter，复制到剪贴板）
  const done = document.createElement('div');
  done.className = 'tb-btn done'; done.id = 'act_done';
  bindTip(done, '完成  Enter');
  done.innerHTML = ICONS.done;
  done.onclick = (e) => { e.stopPropagation(); finish('copy'); };
  frag.appendChild(done);

  toolbar.appendChild(frag);
  toolbar.dataset.built = '1';
  toolbar.addEventListener('mousedown', (e) => e.stopPropagation());
  updateToolbarState();
}

/* 工具条悬停说明：原生 title 要等 1~2 秒，这里自己做，220ms 就出 */
const tipEl = $('tip');
let tipTimer = null;

function bindTip(el, text) {
  el.removeAttribute('title');           // 别让系统 tooltip 再叠一层
  el.addEventListener('mouseenter', () => {
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(el, text), 220);
  });
  el.addEventListener('mouseleave', hideTip);
  el.addEventListener('mousedown', hideTip);
}

function showTip(anchor, text) {
  if (!tipEl || !anchor.isConnected) return;
  // 「矩形  1」这种把末尾数字拆出来显示成键帽
  const m = String(text).match(/^(.*?)\s{2,}(\S+)$/);
  tipEl.innerHTML = m ? `${m[1]}<kbd>${m[2]}</kbd>` : String(text);
  tipEl.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
  let x = r.left + r.width / 2 - tw / 2;
  let y = r.top - th - 8;
  if (y < 4) y = r.bottom + 8;
  x = clamp(x, 6, S.W - tw - 6);
  tipEl.style.left = x + 'px';
  tipEl.style.top = y + 'px';
  requestAnimationFrame(() => tipEl.classList.add('show'));
}

function hideTip() {
  clearTimeout(tipTimer);
  if (!tipEl) return;
  tipEl.classList.remove('show');
  tipEl.classList.add('hidden');
}

function gap() {
  const d = document.createElement('div');
  d.className = 'tb-gap';
  return d;
}

function sep() {
  const d = document.createElement('div');
  d.className = 'tb-sep';
  return d;
}

function updateToolbarState() {
  const dot = $('colorDot');
  if (dot) dot.style.background = S.color;
  toolbar.querySelectorAll('[data-tool]').forEach((el) => {
    el.classList.toggle('active', el.dataset.tool === S.tool);
  });
  const u = $('undoBtn'), r = $('redoBtn'), c = $('clearBtn');
  if (u) u.classList.toggle('disabled', S.history.length === 0);
  if (r) r.classList.toggle('disabled', S.future.length === 0);
  if (c) c.classList.toggle('disabled', S.items.length === 0);
}

function showToolbar() {
  toolbar.classList.remove('hidden');
  requestAnimationFrame(() => {
    positionToolbar();
    toolbar.classList.add('show');
  });
}
function hideToolbar() {
  toolbar.classList.add('hidden');
  toolbar.classList.remove('show');
  popover.classList.add('hidden');
}

function positionToolbar() {
  if (!S.sel || toolbar.classList.contains('hidden')) return;
  const s = S.sel;
  const tw = toolbar.offsetWidth || 640;
  const th = toolbar.offsetHeight || 40;
  let x = s.x + (s.w - tw) / 2;          // 通用视觉规范：工具条在选区下方居中
  let y = s.y + s.h + 11;
  if (y + th > S.H - 8) y = s.y - th - 11;
  if (y < 8) y = Math.min(S.H - th - 8, s.y + s.h + 11);
  x = clamp(x, 8, S.W - tw - 8);
  toolbar.style.left = round(x) + 'px';
  toolbar.style.top = round(y) + 'px';
}

/* ---------------------- 选区顶部操作栏 / 左侧竖条 ---------------------- */
const selbar = $('selbar'), selstrip = $('selstrip');

function buildSelBar() {
  if (selbar.dataset.built) return;
  selbar.dataset.built = '1';
  selbar.addEventListener('mousedown', (e) => e.stopPropagation());
  selbar.innerHTML = '';

  const size = document.createElement('span');
  size.className = 'sb-size'; size.id = 'sbSize';
  selbar.appendChild(size);

  const dot = document.createElement('span');
  dot.className = 'sb-dot'; dot.id = 'sbDot';
  bindTip(dot, '颜色与线宽');
  dot.onclick = (e) => { e.stopPropagation(); togglePopover(dot); };
  selbar.appendChild(dot);

  const sh = document.createElement('span');
  sh.className = 'sb-toggle'; sh.id = 'sbShadow';
  sh.innerHTML = `<span class="sb-check">${ICONS.check}</span><span>阴影</span>`;
  bindTip(sh, '截图加投影');
  sh.onclick = (e) => {
    e.stopPropagation();
    S.shotShadow = !S.shotShadow;
    try { window.api.setSettings({ shot: { ...(S.settings.shot || {}), shadow: S.shotShadow } }); } catch (_) {}
    updateSelBar(); render();
  };
  selbar.appendChild(sh);

  const sp = document.createElement('span');
  sp.className = 'sb-spacer';
  selbar.appendChild(sp);

  const pin = document.createElement('span');
  pin.className = 'sb-btn'; pin.innerHTML = ICONS.pin;
  bindTip(pin, '贴到屏幕上  ⌥S');
  pin.onclick = (e) => { e.stopPropagation(); finish('pin'); };
  selbar.appendChild(pin);

  const close = document.createElement('span');
  close.className = 'sb-btn'; close.innerHTML = ICONS.cancel;
  bindTip(close, '取消截图  ESC');
  close.onclick = (e) => { e.stopPropagation(); cancelAll(); };
  selbar.appendChild(close);
}

function buildSelStrip() {
  if (selstrip.dataset.built) return;
  selstrip.dataset.built = '1';
  selstrip.addEventListener('mousedown', (e) => e.stopPropagation());
  const mk = (icon, tip, fn) => {
    const b = document.createElement('span');
    b.className = 'sb-btn'; b.innerHTML = ICONS[icon];
    bindTip(b, tip);
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    selstrip.appendChild(b);
  };
  mk('zoom', '放大镜  0', () => setTool(S.tool === 'zoom' ? null : 'zoom'));
  mk('minus', '缩小放大镜', () => { S.loupeZoom = clamp((S.loupeZoom || 7) - 2, 3, 13); showToast('放大镜 ×' + S.loupeZoom); });
  mk('plus', '放大放大镜', () => { S.loupeZoom = clamp((S.loupeZoom || 7) + 2, 3, 13); showToast('放大镜 ×' + S.loupeZoom); });
  mk('pin', '贴到屏幕上  ⌥S', () => finish('pin'));
}

function updateSelBar() {
  const sz = $('sbSize');
  if (sz && S.sel) sz.textContent = `${Math.round(S.sel.w)} × ${Math.round(S.sel.h)}`;
  const sh = $('sbShadow');
  if (sh) sh.classList.toggle('on', !!S.shotShadow);
  const dot = $('sbDot');
  if (dot) dot.style.background = S.color;
}

function positionSelBar() {
  if (!S.sel || S.stage !== 'annotate') { hideSelChrome(); return; }
  const s = S.sel, bh = 27;
  selbar.classList.remove('hidden');
  selstrip.classList.remove('hidden');
  selbar.style.left = round(s.x) + 'px';
  selbar.style.width = round(s.w) + 'px';
  const inside = s.y - bh < 2;
  selbar.style.top = round(inside ? s.y : s.y - bh) + 'px';
  selstrip.style.left = round(s.x + 6) + 'px';
  selstrip.style.top = round(inside ? s.y + bh + 6 : s.y + 6) + 'px';
  updateSelBar();
}

function hideSelChrome() {
  selbar.classList.add('hidden');
  selstrip.classList.add('hidden');
}

/* 颜色 / 线宽弹层 */
function togglePopover(anchor) {
  if (!popover.classList.contains('hidden')) { popover.classList.add('hidden'); return; }
  popover.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'pop-title';
  title.textContent = '颜色';
  popover.appendChild(title);

  const grid = document.createElement('div');
  grid.className = 'swatches';
  for (const c of PALETTE) {
    const el = document.createElement('div');
    el.className = 'swatch' + (c.toLowerCase() === S.color.toLowerCase() ? ' on' : '');
    el.style.background = c;
    el.onclick = () => { S.color = c; render(); togglePopover(anchor); };
    grid.appendChild(el);
  }
  popover.appendChild(grid);

  const custom = document.createElement('div');
  custom.className = 'pop-row';
  custom.innerHTML = '<span>自定义</span>';
  const inp = document.createElement('input');
  inp.type = 'color';
  inp.value = S.color;
  inp.oninput = () => { S.color = inp.value; render(); updateToolbarState(); };
  custom.appendChild(inp);
  popover.appendChild(custom);

  const wTitle = document.createElement('div');
  wTitle.className = 'pop-title';
  wTitle.style.marginTop = '10px';
  wTitle.textContent = '线条粗细';
  popover.appendChild(wTitle);

  const widths = document.createElement('div');
  widths.className = 'widths';
  [2, 3, 5, 8].forEach((w) => {
    const el = document.createElement('div');
    el.className = 'wbtn' + (S.lineWidth === w ? ' on' : '');
    el.innerHTML = `<i style="height:${Math.max(1, w / 1.6)}px"></i>`;
    el.onclick = () => { S.lineWidth = w; updateToolbarState(); render(); togglePopover(anchor); };
    widths.appendChild(el);
  });
  popover.appendChild(widths);

  const fillRow = document.createElement('div');
  fillRow.className = 'pop-row';
  fillRow.innerHTML = '<span>填充</span>';
  const pill = document.createElement('div');
  pill.className = 'toggle-pill' + (S.fill ? ' on' : '');
  pill.onclick = () => { S.fill = !S.fill; pill.classList.toggle('on', S.fill); };
  fillRow.appendChild(pill);
  popover.appendChild(fillRow);

  const shadowRow = document.createElement('div');
  shadowRow.className = 'pop-row';
  shadowRow.innerHTML = '<span>阴影</span>';
  const pill2 = document.createElement('div');
  pill2.className = 'toggle-pill' + (S.shadow ? ' on' : '');
  pill2.onclick = () => { S.shadow = !S.shadow; pill2.classList.toggle('on', S.shadow); };
  shadowRow.appendChild(pill2);
  popover.appendChild(shadowRow);

  popover.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const pw = popover.offsetWidth, ph = popover.offsetHeight;
  let x = clamp(r.left - 20, 8, S.W - pw - 8);
  let y = r.top - ph - 8;
  if (y < 8) y = r.bottom + 8;
  popover.style.left = x + 'px';
  popover.style.top = y + 'px';
  popover.onclick = (e) => e.stopPropagation();
}

/* 马赛克设置面板：布局对齐 通用视觉规范 实测——左侧「大小 / 不透明度」两条滑块，
   右侧「马赛克 / 毛玻璃」两个单选；默认 毛玻璃、大小 10、不透明度 100 */
const MOSAIC_STYLES = [
  { id: 'pixel', name: '马赛克' },
  { id: 'frost', name: '毛玻璃' }
];

function mosaicSliderRow(label, min, max, value, onInput) {
  const row = document.createElement('div');
  row.className = 'ms-row';
  const name = document.createElement('span');
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = '1';
  input.value = String(value);
  const out = document.createElement('b');
  out.textContent = String(value);
  input.oninput = () => {
    out.textContent = input.value;
    onInput(Number(input.value));
  };
  input.onmousedown = (e) => e.stopPropagation();
  row.appendChild(name); row.appendChild(input); row.appendChild(out);
  return row;
}

function toggleMosaicPop(anchor) {
  if (!popover.classList.contains('hidden')) { popover.classList.add('hidden'); return; }
  popover.innerHTML = '';
  popover.classList.add('ms-pop');
  const left = document.createElement('div');
  left.className = 'ms-left';
  left.appendChild(mosaicSliderRow('大小', 1, 10, Math.min(10, Math.max(1, S.mosaicSize || 1)), (v) => {
    S.mosaicSize = v; render();
  }));
  left.appendChild(mosaicSliderRow('不透明度', 1, 100, Math.min(100, Math.max(1, S.mosaicOpacity == null ? 100 : S.mosaicOpacity)), (v) => {
    S.mosaicOpacity = v; render();
  }));
  popover.appendChild(left);

  const right = document.createElement('div');
  right.className = 'ms-right';
  for (const st of MOSAIC_STYLES) {
    const lab = document.createElement('label');
    lab.className = 'ms-radio' + (S.mosaicStyle === st.id ? ' on' : '');
    const dot = document.createElement('i');
    const txt = document.createElement('span');
    txt.textContent = st.name;
    lab.appendChild(dot); lab.appendChild(txt);
    lab.onclick = () => { S.mosaicStyle = st.id; render(); toggleMosaicPop(anchor); };
    right.appendChild(lab);
  }
  popover.appendChild(right);

  popover.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const pw = popover.offsetWidth, ph = popover.offsetHeight;
  let x = clamp(r.left - 20, 8, S.W - pw - 8);
  let y = r.top - ph - 8;
  if (y < 8) y = r.bottom + 8;
  popover.style.left = x + 'px';
  popover.style.top = y + 'px';
  popover.onclick = (e) => e.stopPropagation();
}

document.addEventListener('mousedown', (e) => {
  const t = e.target;
  const keep = !!(t && t.closest && (t.closest('.popover') || t.closest('#colorBtn')
    || t.closest('.tb-btn[data-tool="mosaic"]') || t.closest('#sbDot')));
  if (!popover.classList.contains('hidden') && !keep) {
    popover.classList.add('hidden');
  }
}, true);

/* ---------------------- 光标下窗口高亮（⌥Z 真实手感） ---------------------- */
let winHover = null;
let winHoverAt = 0;

async function updateWindowHover(p, force) {
  const now = performance.now();
  if (!force && now - winHoverAt < 70) return;
  winHoverAt = now;
  let list = [];
  try { list = await window.api.windowBounds(); } catch (_) { list = []; }
  if (!list.length) {
    // 拿不到窗口信息（缺权限/缺 wininfo），退回缩略图选择器
    if (!winHover && !pickerEl.dataset.shown) {
      pickerEl.dataset.shown = '1';
      renderWindowPicker();
    }
    return;
  }
  // 列表本身就是前到后，第一个命中的就是最上层窗口
  const hit = list.find((w) => p.x >= w.x && p.x < w.x + w.w && p.y >= w.y && p.y < w.y + w.h);
  if (!hit) {
    if (winHover) { winHover = null; S.sel = null; updateCursorGui(null); render(); }
    return;
  }
  if (winHover && winHover.id === hit.id) return;
  winHover = hit;
  S.sel = { x: hit.x, y: hit.y, w: hit.w, h: hit.h };
  updateCursorGui(S.sel);
  render();
}

async function captureHoveredWindow(sourceId) {
  if (S.busy) return;
  S.busy = true;
  const hit = winHover ? { x: winHover.x, y: winHover.y } : null;
  document.body.style.cursor = 'default';
  const r = await window.api.captureWindow(sourceId);
  S.busy = false;
  if (!r || !r.dataURL) { showToast('窗口采集失败，请检查屏幕录制权限'); return; }
  S.mode = 'area';
  S.img = new Image();
  await new Promise((res) => { S.img.onload = res; S.img.src = r.dataURL; });
  S.imgW = S.img.naturalWidth; S.imgH = S.img.naturalHeight;
  // 底图是窗口本身，比例尺只能是屏幕的像素比，不能再用 imgW / 屏幕宽
  S.scale = S.dpr;
  S.imgAt = { x: hit ? hit.x : 0, y: hit ? hit.y : 0 };
  S.sel = { ...S.imgAt, w: S.imgW / S.scale, h: S.imgH / S.scale };
  enterAnnotate();
}

/* ------------------------------ 窗口选择器（兜底） ------------------------------ */
async function renderWindowPicker() {
  pickerEl.classList.remove('hidden');
  pickerEl.innerHTML = '<div class="picker-tip">选择一个窗口进行截图</div>';
  let list = [];
  try { list = await window.api.listWindows(); } catch (_) {}
  if (!list.length) {
    pickerEl.innerHTML = '<div class="picker-tip">未获取到窗口列表，请检查「屏幕录制」权限</div>';
    return;
  }
  for (const w of list) {
    const card = document.createElement('div');
    card.className = 'win-card';
    card.innerHTML = `<img src="${w.thumbnail}" alt=""><div class="name">${w.icon ? `<img src="${w.icon}">` : ''}<span>${escapeHtml(w.name)}</span></div>`;
    card.onclick = async (e) => {
      e.stopPropagation();
      card.style.outline = '2px solid #0A84FF';
      const r = await window.api.captureWindow(w.id);
      if (!r || !r.dataURL) { showToast('窗口采集失败，请检查屏幕录制权限'); return; }
      pickerEl.classList.add('hidden');
      S.mode = 'area';
      S.img = new Image();
      await new Promise((res) => { S.img.onload = res; S.img.src = r.dataURL; });
      S.imgW = S.img.naturalWidth; S.imgH = S.img.naturalHeight;
      S.scale = S.dpr;
      S.imgAt = { x: 0, y: 0 };
      S.sel = { x: 0, y: 0, w: S.imgW / S.scale, h: S.imgH / S.scale };
      enterAnnotate();
    };
    pickerEl.appendChild(card);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ------------------------------ 取色 ------------------------------ */
async function pickColorAt(p) {
  if (!S.img) return;
  const px = clamp(imgX(p.x), 0, S.imgW - 1);
  const py = clamp(imgY(p.y), 0, S.imgH - 1);
  const c = document.createElement('canvas');
  c.width = 1; c.height = 1;
  const cx = c.getContext('2d');
  cx.drawImage(S.img, px, py, 1, 1, 0, 0, 1, 1);
  let d = [0, 0, 0, 255];
  try { d = cx.getImageData(0, 0, 1, 1).data; } catch (_) {}
  const space = (S.settings.pick && S.settings.pick.space) || 'sRGB';
  const rgb = convertColor(d[0], d[1], d[2], space);
  const text = formatPick(rgb);
  await window.api.ocrCopy(text);
  const native = (S.settings.pick && S.settings.pick.showNative)
    ? `  原生 ${d[0]},${d[1]},${d[2]}` : '';
  showToast(`已复制 ${text}${native}`);
  setTimeout(() => window.api.overlayAction({ action: 'cancel' }), 550);
}

/* ------------------------------ 输出 ------------------------------ */
function buildDataURL() {
  if (!S.img) { showToast('底图还没准备好，稍等一下再保存'); return null; }
  const s = S.sel;
  if (S.shell) return composeShell(s, S.shell.device).toDataURL('image/png');
  const outW = Math.max(1, Math.round(s.w * S.scale));
  const outH = Math.max(1, Math.round(s.h * S.scale));
  const c = document.createElement('canvas');
  c.width = outW; c.height = outH;
  const ctx = c.getContext('2d');
  ctx.drawImage(S.img, imgX(s.x), imgY(s.y), outW, outH, 0, 0, outW, outH);
  ctx.setTransform(S.scale, 0, 0, S.scale, -s.x * S.scale, -s.y * S.scale);
  for (const it of S.items) drawItem(ctx, it);
  const styled = applyShotStyle(c);
  return styled.toDataURL('image/png');
}

/* 普通截图也能加圆角/阴影（通用视觉规范 的 needFilletOfnotSingleWindow /
   needShadowOfnotSingleWindow）。默认关闭，开了才会多出一层画布。 */
function applyShotStyle(src) {
  const st = S.settings.shot || {};
  const r = Math.max(0, Number(st.cornerRadius) || 0) * S.scale;
  const shadow = S.shotShadow != null ? !!S.shotShadow : !!st.shadow;
  if (!r && !shadow) return src;

  // 阴影需要留出外扩空间，否则会被画布裁掉
  const pad = shadow ? Math.round(28 * S.scale) : 0;
  const w = src.width, h = src.height;
  const out = document.createElement('canvas');
  out.width = w + pad * 2;
  out.height = h + pad * 2;
  const ctx = out.getContext('2d');
  const radius = Math.min(r, Math.min(w, h) / 2);

  const path = () => {
    ctx.beginPath();
    if (radius > 0 && ctx.roundRect) ctx.roundRect(pad, pad, w, h, radius);
    else if (radius > 0) {
      const x0 = pad, y0 = pad, x1 = pad + w, y1 = pad + h;
      ctx.moveTo(x0 + radius, y0);
      ctx.arcTo(x1, y0, x1, y1, radius);
      ctx.arcTo(x1, y1, x0, y1, radius);
      ctx.arcTo(x0, y1, x0, y0, radius);
      ctx.arcTo(x0, y0, x1, y0, radius);
      ctx.closePath();
    } else {
      ctx.rect(pad, pad, w, h);
    }
  };

  if (shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.38)';
    ctx.shadowBlur = 26 * S.scale;
    ctx.shadowOffsetY = 8 * S.scale;
    ctx.fillStyle = '#000';
    path();
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  path();
  ctx.clip();
  ctx.drawImage(src, pad, pad);
  ctx.restore();
  return out;
}

async function finishBySaveMethod() {
  const m = S.settings.saveMethod || 'ask';
  if (m === 'clipboard') return finish('copy');
  if (m === 'both') return finish('saveAndCopy');
  if (m === 'library') return finish('pin');
  if (m === 'app') return finish('save');
  if (m === 'file') return finish('save');
  return finish('saveAs');
}

async function finish(action) {
  if (S.busy || !S.sel) return;
  if (S.editing) commitText();
  S.busy = true;
  const dataURL = buildDataURL();
  const payload = {
    action,
    dataURL,
    size: { w: S.sel.w, h: S.sel.h },
    w: Math.round(S.sel.w * S.scale),
    h: Math.round(S.sel.h * S.scale),
    region: { x: S.sel.x, y: S.sel.y, w: S.sel.w, h: S.sel.h }
  };
  if (action === 'copy') { showToast('已复制到剪切板'); }
  await window.api.overlayAction(payload);
}

function cancelAll() {
  window.api.overlayAction({ action: 'cancel' });
  document.body.style.cursor = 'default';
}

/* ------------------------------ 提示 ------------------------------ */
function setHint(html) {
  if (S.settings.showTips === false) { hintEl.classList.add('hidden'); return; }
  hintEl.innerHTML = html;
}
let toastTimer = null;
function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 1200);
}

/* ------------------------------ 自检钩子（仅用于视觉验收） ------------------------------ */
window.__probe = {
  tool(t) { setTool(t); return S.tool; },
  // 手感自检：撤销/重做是否真的能救回「删除/移动/清空」，控制点是否按尺寸降级
  historyTest() {
    const out = {};
    S.items = [
      { type: 'rect', x: 100, y: 100, w: 80, h: 60, color: '#FF3B30', width: 3 },
      { type: 'text', x: 200, y: 200, text: 'A', color: '#FFCC00', fontSize: 18 }
    ];
    S.history.length = 0; S.future.length = 0; S.selected = null;

    // 1) 删除 → 撤销
    S.selected = 0;
    pushHistory();
    S.items.splice(0, 1);
    S.selected = null;
    out.afterDelete = S.items.length;
    undo();
    out.afterUndoDelete = S.items.length;

    // 2) 移动 → 撤销
    S.history.length = 0; S.future.length = 0;
    const x0 = S.items[0].x;
    pushHistory();
    translateItem(S.items[0], 40, 25);
    out.movedX = S.items[0].x;
    undo();
    out.afterUndoMoveX = S.items[0].x;
    out.moveRestored = S.items[0].x === x0;

    // 3) 清空 → 撤销 → 重做
    S.history.length = 0; S.future.length = 0;
    pushHistory();
    S.items = [];
    out.afterClear = S.items.length;
    undo();
    out.afterUndoClear = S.items.length;
    redo();
    out.afterRedoClear = S.items.length;

    // 4) 控制点按选区尺寸降级
    out.handles = {
      big: handlesFor({ x: 0, y: 0, w: 200, h: 200 }).length,
      mid: handlesFor({ x: 0, y: 0, w: 40, h: 40 }).length,
      small: handlesFor({ x: 0, y: 0, w: 12, h: 12 }).length
    };
    return out;
  },
  // 键盘全链路：真按 Delete / ⌘Z / ⌘⇧Z，验证事件绑定而不只是函数
  keyTest() {
    const key = (k, opts = {}) => document.dispatchEvent(
      new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, opts))
    );
    S.items = [
      { type: 'rect', x: 100, y: 100, w: 80, h: 60, color: '#FF3B30', width: 3 },
      { type: 'rect', x: 300, y: 300, w: 60, h: 40, color: '#0A84FF', width: 3 }
    ];
    S.history.length = 0; S.future.length = 0; S.selected = 1;
    const out = { start: S.items.length };
    key('Delete');
    out.afterDel = S.items.length;
    key('z', { metaKey: true });
    out.afterUndo = S.items.length;
    key('z', { metaKey: true, shiftKey: true });
    out.afterRedo = S.items.length;
    key('q');
    out.afterClearAll = S.items.length;
    key('z', { metaKey: true });
    out.afterUndoClear = S.items.length;
    return out;
  },
  smallSel() {
    S.items = [];
    S.sel = { x: 720, y: 520, w: 30, h: 24 };
    S.stage = 'annotate';
    updateCursorGui(S.sel);
    render();
    return { sel: S.sel, handles: handlesFor(S.sel).length };
  },
  winState() {
    return { hover: winHover ? winHover.id : null, sel: S.sel, mode: S.mode };
  },
  winHoverAt(x, y) {
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
    return true;
  },
  shell(x, y, w, h, device) {
    S.mode = 'shell';
    S.sel = { x, y, w, h };
    enterAnnotate();
    if (device && SHELLS[device]) { S.shell.device = device; updateShellBar(); }
    render();
    return { device: S.shell.device, sel: S.sel };
  },
  // 让 --probe-shell 自动覆盖 SHELLS 全量，补机型时不用再改探针列表
  shells() { return Object.keys(SHELLS); },
  demo() {
    S.sel = { x: 180, y: 150, w: 720, h: 470 };
    enterAnnotate();
    S.items = [
      { type: 'rect', x: 220, y: 200, w: 180, h: 96, color: '#FF3B30', width: 3, shadow: true, fill: false },
      { type: 'ellipse', x: 430, y: 200, w: 150, h: 96, color: '#FFCC00', width: 3, shadow: true },
      { type: 'arrow', x1: 640, y1: 310, x2: 800, y2: 220, color: '#0A84FF', width: 4, shadow: true },
      { type: 'curveArrow', x1: 240, y1: 340, x2: 400, y2: 430, bow: 0.22, color: '#34C759', width: 4, shadow: true },
      { type: 'text', x: 430, y: 330, text: '文字标注', color: '#FF3B30', fontSize: 18, shadow: true },
      { type: 'step', x: 262, y: 430, r: 12, n: 1, color: '#FF3B30' },
      { type: 'step', x: 302, y: 430, r: 12, n: 2, color: '#0A84FF' },
      { type: 'highlight', pts: [[440, 440], [520, 452], [600, 440]], color: '#FFCC00', width: 3 },
      { type: 'mosaic', x: 620, y: 380, w: 120, h: 74, block: 9, color: '#000', width: 1 }
    ];
    setTool('rect');
    render();
    return { W: S.W, H: S.H, sel: S.sel, items: S.items.length };
  },
  dragSelect(x1, y1, x2, y2) {
    const fire = (t, x, y) => document.dispatchEvent(new MouseEvent(t, { clientX: x, clientY: y, bubbles: true, button: 0 }));
    fire('mousedown', x1, y1);
    fire('mousemove', (x1 + x2) / 2, (y1 + y2) / 2);
    fire('mousemove', x2, y2);
    fire('mouseup', x2, y2);
    return { sel: S.sel, stage: S.stage, toolbar: !toolbar.classList.contains('hidden') };
  },
  annotate() {
    S.items.push({ type: 'rect', x: S.sel.x + 30, y: S.sel.y + 30, w: 180, h: 90, color: '#FF3B30', width: 3, shadow: true });
    S.items.push({ type: 'arrow', x1: S.sel.x + 240, y1: S.sel.y + 140, x2: S.sel.x + 380, y2: S.sel.y + 60, color: '#0A84FF', width: 4 });
    S.items.push({ type: 'text', x: S.sel.x + 30, y: S.sel.y + 150, text: '端到端自检', color: '#FFCC00', fontSize: 18, shadow: true });
    render();
    return S.items.length;
  },
  exportPNG() { return buildDataURL(); },
  editTest() {
    S.sel = { x: 200, y: 160, w: 700, h: 460 };
    S.items = [
      { type: 'rect', x: 260, y: 220, w: 180, h: 90, color: '#FF3B30', width: 3 },
      { type: 'text', x: 300, y: 360, text: '可编辑', color: '#FFCC00', fontSize: 18 }
    ];
    S.selected = null;
    enterAnnotate();
    const before = S.items[0].x;
    const fire = (t, x, y) => document.dispatchEvent(new MouseEvent(t, { clientX: x, clientY: y, bubbles: true, button: 0 }));
    fire('mousedown', 300, 250);
    fire('mousemove', 340, 285);
    fire('mouseup', 340, 285);
    const moved = S.items[0].x - before;
    const selIdx = S.selected;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    const afterDelete = S.items.map((i) => i.type);
    render();
    return { moved, selIdx, afterDelete, selectedAfter: S.selected };
  },
  perfStats() {
    if (!perfRing.length) return { n: 0 };
    const a = perfRing.slice().sort((x, y) => x - y);
    const at = (q) => a[Math.min(a.length - 1, Math.floor(q * a.length))];
    return {
      n: a.length,
      median: +at(0.5).toFixed(2),
      p90: +at(0.9).toFixed(2),
      max: +a[a.length - 1].toFixed(2)
    };
  },
  resetPerf() { perfRing.length = 0; return true; },
  state() { return { W: S.W, H: S.H, scale: S.scale, sel: S.sel, items: S.items.length, tool: S.tool, img: !!S.img, imgW: S.imgW, imgH: S.imgH, live: !!S.live, ratio: S.ratio, mouse: S.mouse }; },
  // 十字定位自检：直接设光标位置并重绘，避免依赖合成鼠标事件
  crossAt(x, y) { S.mouse = { x, y }; render(); return { mouse: S.mouse, stage: S.stage }; },
  clear() { S.items = []; S.selected = null; S.history = []; S.future = []; render(); return true; },
  // 底图是否被压暗：直接比较「画布上的像素」与「底图同位置像素」
  pixelCheck(x, y) {
    const bx = Math.round(x * S.dpr), by = Math.round(y * S.dpr);
    const base = Array.from(bctx.getImageData(bx, by, 1, 1).data);
    let img = null;
    if (S.img) {
      if (!moPixCv) moPixCv = document.createElement('canvas');
      const c = moPixCv; c.width = 1; c.height = 1;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.clearRect(0, 0, 1, 1);
      cx.drawImage(S.img, bx, by, 1, 1, 0, 0, 1, 1);
      img = Array.from(cx.getImageData(0, 0, 1, 1).data);
    }
    return { base, img, sel: S.sel };
  },
  // 模拟「正在拖拽框选」的状态，用来验证拖拽中准星是否仍然绘制
  setDrag(x0, y0, x1, y1) {
    S.stage = 'select';
    S.drag = { kind: 'create', start: { x: x0, y: y0 } };
    S.sel = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
    S.mouse = { x: x1, y: y1 };
    render();
    return { dragging: !!S.drag, stage: S.stage, sel: S.sel };
  },
  // 准星取样：沿一条线读像素，返回颜色与宽度
  crossSample(y, x0, x1) {
    const d = actx.getImageData(Math.round(x0 * S.dpr), Math.round(y * S.dpr), Math.round((x1 - x0) * S.dpr), 1).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return px;
  },
  // 默认值断言（必须在任何 mosaicTest 之前调用）
  defaults() {
    return { style: S.mosaicStyle, size: S.mosaicSize, opacity: S.mosaicOpacity,
      brush: S.mosaicBrush, wideGamut: !!WIDE_GAMUT, blue: C_SELECT_BLUE };
  },
  // 竖直取样：沿一列读像素（用于量选区边框宽度）
  colSample(x, y0, y1) {
    const d = actx.getImageData(Math.round(x * S.dpr), Math.round(y0 * S.dpr), 1, Math.round((y1 - y0) * S.dpr)).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return px;
  },
  items() { return S.items.map((it) => ({ type: it.type, pts: it.pts ? it.pts.length : 0, style: it.style, opacity: itemOpacityPct(it), sel: S.selected, last: it.pts ? it.pts[it.pts.length - 1] : null })); },
  // 元素级不透明度：真发 WheelEvent 走完整事件链，验证 ⌥ / ⇧⌥、普通滚轮与撤销。
  opacityTest() {
    S.stage = 'annotate';
    if (!S.sel) S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    S.items = [
      { type: 'rect', x: S.sel.x + 40, y: S.sel.y + 40, w: 180, h: 100, color: '#FF3B30', width: 3, fill: true, opacity: 50 },
      { type: 'highlight', pts: [[S.sel.x + 40, S.sel.y + 180], [S.sel.x + 140, S.sel.y + 200]], color: '#FFCC00', width: 3, opacity: 100 },
      { type: 'mosaic', x: S.sel.x + 260, y: S.sel.y + 40, w: 100, h: 60, color: '#000', width: 1, block: 9, opacity: 100 }
    ];
    S.selected = 0;
    S.history.length = 0; S.future.length = 0; S.opacityGesture = null;
    S.lineWidth = 3;
    const fire = (deltaY, opts) => window.dispatchEvent(new WheelEvent('wheel', Object.assign({ deltaY, altKey: true, shiftKey: false, bubbles: true, cancelable: true }, opts || {})));
    fire(100);
    const afterAlt = itemOpacityPct(S.items[0]);
    fire(-100, { shiftKey: true });
    const afterShiftAlt = itemOpacityPct(S.items[0]);
    fire(100, { altKey: false });
    const normalOpacity = itemOpacityPct(S.items[0]);
    const normalWidth = S.items[0].width;
    undo();
    const afterUndo = itemOpacityPct(S.items[0]);
    // 非 rect 元素也走同一条 ⌥+滚轮路径
    S.history.length = 0; S.future.length = 0; S.opacityGesture = null;
    S.selected = 1;
    fire(-100, { shiftKey: true });
    const highlightAfter = itemOpacityPct(S.items[1]);
    S.history.length = 0; S.future.length = 0; S.opacityGesture = null;
    S.selected = 2;
    fire(-100, { shiftKey: true });
    const mosaicAfter = itemOpacityPct(S.items[2]);
    return { start: 50, afterAlt, afterShiftAlt, normalOpacity, normalWidth, afterUndo, highlightAfter, mosaicAfter, history: S.history.length, items: S.items.map((it) => ({ type: it.type, opacity: itemOpacityPct(it) })) };
  },
  // 马赛克双重 alpha 回归：绘制层只应乘一次 opacity，40% 的 alpha 应约为 100% 的 0.4。
  opacityMosaicPixels() {
    S.stage = 'annotate';
    if (!S.sel) S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    S.shotShadow = false;
    S.shell = null;
    const pts = [[S.sel.x + 80, S.sel.y + 80], [S.sel.x + 260, S.sel.y + 80]];
    const at = { x: S.sel.x + 170, y: S.sel.y + 80 };
    const set = (op) => {
      S.items = [{ type: 'mosaic', pts, brush: 40, style: 'pixel', block: 10, opacity: op }];
      S.selected = 0;
      S.history.length = 0; S.future.length = 0; S.opacityGesture = null;
      render();
      return actx.getImageData(Math.round(at.x * S.dpr), Math.round(at.y * S.dpr), 1, 1).data[3];
    };
    const a100 = set(100);
    const a40 = set(40);
    return { a100, a40, ratio: a100 ? Math.round((a40 / a100) * 1000) / 1000 : 0, at };
  },
  // 预览/导出像素比对：同一标注在 actx 上的 alpha 与导出 PNG 的合成结果应一致。
  async opacityPixels() {
    S.stage = 'annotate';
    if (!S.sel) S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    S.shotShadow = false;
    S.shell = null;
    if (S.settings && S.settings.shot) S.settings.shot = Object.assign({}, S.settings.shot, { shadow: false, cornerRadius: 0 });
    S.items = [{ type: 'rect', x: S.sel.x + 40, y: S.sel.y + 30, w: 220, h: 120, color: '#FF0000', width: 1, fill: true, opacity: 50 }];
    S.selected = 0;
    S.history.length = 0; S.future.length = 0; S.opacityGesture = null;
    render();
    const cx = S.sel.x + 150, cy = S.sel.y + 90;
    const sample = (ctx, x, y) => Array.from(ctx.getImageData(Math.round(x * S.dpr), Math.round(y * S.dpr), 1, 1).data);
    const base = sample(bctx, cx, cy);
    const preview = sample(actx, cx, cy);
    const url = buildDataURL();
    if (!url) return { error: 'no export' };
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ec = c.getContext('2d', { willReadFrequently: true });
    ec.drawImage(img, 0, 0);
    const ex = Math.round((cx - S.sel.x) * S.scale);
    const ey = Math.round((cy - S.sel.y) * S.scale);
    const exported = Array.from(ec.getImageData(ex, ey, 1, 1).data);
    const a = preview[3] / 255;
    const expected = [0, 1, 2].map((i) => Math.round(preview[i] * a + base[i] * (1 - a))).concat(preview[3]);
    return { base, preview, export: exported, expected, exportXY: [ex, ey], opacity: itemOpacityPct(S.items[0]), sel: S.sel, scale: S.scale, dpr: S.dpr };
  },
  // 马赛克自检：铺一条轨迹，返回单次重绘耗时
  mosaicTest(style, pts, size, opacity) {
    S.stage = 'annotate';
    if (!S.sel) S.sel = { x: 0, y: 0, w: S.W, h: S.H };
    if (size != null) S.mosaicSize = size;
    if (opacity != null) S.mosaicOpacity = opacity;
    const mp = mosaicParams();
    S.items = [{ type: 'mosaic', pts, brush: mp.brush, style: style || S.mosaicStyle, block: mp.block, opacity: mp.opacity }];
    const t0 = performance.now();
    render();
    const ms = performance.now() - t0;
    return {
      ms: Math.round(ms * 10) / 10, pts: pts.length, style: style || S.mosaicStyle,
      size: S.mosaicSize, opacity: mp.opacity,
      block: Math.round(mp.block * 100) / 100, brush: mp.brush
    };
  }
};


/* ------------------------------------------------------------------ */
/* 带壳截图                                                            */
/* ------------------------------------------------------------------ */
const SHELLS = {
  // notch / island 的比例都以「屏幕内容宽 cw」为基准，数值来自 设计规范 外壳位图 alpha 洞实测：
  // MBP14 刘海 162×25 / 洞宽 1506；MBP16 188×31 / 1728；iPhone 15 Pro Max 岛 376×110 / 1290，顶距 34。
  'macbook-pro-14': { name: 'MacBook Pro 14"', bezel: 0.012, radius: 0.030, base: true, baseTone: 'silver', camera: 'notch', notch: { w: 162 / 1506, h: 25 / 976 } },
  'macbook-pro-16': { name: 'MacBook Pro 16"', bezel: 0.010, radius: 0.027, base: true, baseTone: 'silver', camera: 'notch', notch: { w: 188 / 1728, h: 31 / 1116 } },
  // myShot 的 Air 是 M1（通用视觉规范 同机型无刘海）；带刘海的 Air 2022 是另一款。
  'macbook-air-13': { name: 'MacBook Air 13"', bezel: 0.009, radius: 0.028, base: true, baseTone: 'spacegray', camera: 'dot' },
  // 以下 6 个桌面机型的比例来自 设计规范 外壳位图 alpha 洞实测（docs/research/2026-11-20-shell-models.md §4），
  // 归一化基准是屏幕洞宽 cw；bezelSide/Top/Bottom 允许四边不同，baseW/baseH 为底座相对机身宽/洞宽。
  'macbook-air-13-2022': { name: 'MacBook Air 13" 2022', bezelSide: 0.0225, bezelTop: 0.0228, bezelBottom: 0.0462, radius: 0.0276, base: true, baseTone: 'silver', baseW: 1.197, baseH: 0.037, camera: 'notch', notch: { w: 204 / 1668, h: 33 / 1085 } },
  'macbook-pro-13': { name: 'MacBook Pro 13"', bezelSide: 0.0299, bezelTop: 0.0500, bezelBottom: 0.0396, radius: 0.0292, base: true, baseTone: 'silver', baseW: 1.232, baseH: 0.042, camera: 'dot' },
  'macbook-pro-15': { name: 'MacBook Pro 15"', bezelSide: 0.0316, bezelTop: 0.0501, bezelBottom: 0.0412, radius: 0.0304, base: true, baseTone: 'silver', baseW: 1.231, baseH: 0.041, camera: 'dot' },
  'macbook-pro-16-intel': { name: 'MacBook Pro 16" Intel', bezelSide: 0.0176, bezelTop: 0.0314, bezelBottom: 0.0331, radius: 0.0246, base: true, baseTone: 'silver', baseW: 1.229, baseH: 0.037, camera: 'dot' },
  'imac-24': { name: 'iMac 24"', bezel: 0.020, radius: 0.022, base: false, chin: 0.155, camera: 'dot' },
  // iMac 27" 与 XDR 都是「屏幕 + 下巴/窄边 + 支架」；支架不画成 MacBook 底座。
  // 支架比例按 通用视觉规范 位图 alpha 轮廓归一化到洞宽 cw：iMac27 颈 550→底 844 / 高 320，
  // XDR 是等宽 657 的立柱 / 高 441（通用视觉规范 里 iMac27 的 1102 是机身底缘，不是脚）。
  'imac-27': { name: 'iMac 27"', bezelSide: 0.0449, bezelTop: 0.0455, bezelBottom: 0, radius: 0.0219, base: false, chin: 0.1426, chinTone: 'silver', camera: 'dot', stand: { neckW: 0.2155, baseW: 0.3307, height: 0.1254 } },
  'xdr': { name: 'XDR', bezelSide: 0.0125, bezelTop: 0.0129, bezelBottom: 0.0133, radius: 0.0039, base: false, camera: 'dot', stand: { neckW: 0.2572, baseW: 0.2572, height: 0.1727 } },
  'iphone-15-pro': { name: 'iPhone 15 Pro', bezel: 0.030, radius: 0.120, base: false, camera: 'island', island: { w: 376 / 1290, h: 110 / 1290, top: 34 / 1290 } },
  'iphone-15': { name: 'iPhone 15', bezel: 0.033, radius: 0.122, base: false, camera: 'island', island: { w: 376 / 1290, h: 110 / 1290, top: 34 / 1290 } },
  // 以下 4 个手机机型同样来自 设计规范 位图 alpha 洞实测；边框四边不同，灵动岛/刘海按洞宽 cw 归一化。
  'iphone-air': { name: 'iPhone Air', bezelSide: 0.0429, bezelTop: 0.0357, bezelBottom: 0.0357, radius: 0.0786, base: false, camera: 'island', island: { w: 376 / 1260, h: 110 / 1260, top: 45 / 1260 } },
  'iphone-17-pro-max': { name: 'iPhone 17 Pro Max', bezelSide: 0.0394, bezelTop: 0.0326, bezelBottom: 0.0341, radius: 0.0742, base: false, camera: 'island', island: { w: 376 / 1320, h: 110 / 1320, top: 42 / 1320 } },
  'iphone-16-pro-max': { name: 'iPhone 16 Pro Max', bezelSide: 0.0379, bezelTop: 0.0318, bezelBottom: 0.0333, radius: 0.0750, base: false, camera: 'island', island: { w: 376 / 1320, h: 110 / 1320, top: 42 / 1320 } },
  'iphone-13-pro-max': { name: 'iPhone 13 Pro Max', bezelSide: 0.0541, bezelTop: 0.0462, bezelBottom: 0.0488, radius: 0.1227, base: false, camera: 'notch', notch: { w: 300 / 758, h: 59 / 758, hMode: 'cw' } },
  'ipad-pro-11': { name: 'iPad Pro 11"', bezel: 0.034, radius: 0.048, base: false, camera: 'dot' },
  'ipad-pro-13': { name: 'iPad Pro 13"', bezel: 0.031, radius: 0.050, base: false, camera: 'dot' }
};

function composeShell(sel, deviceId) {
  const d = SHELLS[deviceId] || SHELLS['macbook-pro-14'];
  const sx = Math.round(sel.x * S.scale);
  const sy = Math.round(sel.y * S.scale);
  const cw = Math.max(1, Math.round(sel.w * S.scale));
  const ch = Math.max(1, Math.round(sel.h * S.scale));

  const bSide = Math.max(8, Math.round(cw * (d.bezelSide != null ? d.bezelSide : d.bezel)));
  const bTop = Math.max(8, Math.round(cw * (d.bezelTop != null ? d.bezelTop : d.bezel)));
  const bBottom = Math.max(0, Math.round(cw * (d.bezelBottom != null ? d.bezelBottom : d.bezel)));
  const screenW = cw + bSide * 2;
  const screenH = ch + bTop + bBottom;
  // 新 6 机型的 radius/chin 也按洞宽 cw 归一化；旧 8 种没有 bezelSide，继续按 screenW 取，保持像素不变。
  const normW = d.bezelSide != null ? cw : screenW;
  const chinH = d.chin ? Math.round(normW * d.chin) : 0;   // iMac 的下巴
  const bodyH = screenH + chinH;
  const bodyR = Math.round(normW * d.radius);
  // 新增机型的 baseH / stand 比例来自「洞宽 cw」的归一化实测；旧 8 种没有 baseH/stand，继续走 screenW 的旧口径，保持像素不变。
  const baseH = d.base ? Math.round((d.baseH != null ? cw : screenW) * (d.baseH != null ? d.baseH : 0.030)) : 0;
  const standH = d.stand ? Math.round(cw * d.stand.height) : 0;
  // 底座可能比机身宽（通用视觉规范 MacBook 底座 1.18–1.23×机身），留白要按底座外扩量算，否则会被画布裁掉。
  const baseOverhang = d.base ? Math.max(0, (screenW * (d.baseW != null ? d.baseW : 1.07) - screenW) / 2) : 0;
  const standW = d.stand ? cw * (d.stand.baseW != null ? d.stand.baseW : d.stand.neckW) : 0;
  const standOverhang = d.stand ? Math.max(0, (standW - screenW) / 2) : 0;
  const pad = Math.round(Math.max(36, cw * 0.06, baseOverhang + 10, standOverhang + 10));
  const W = screenW + pad * 2;
  const H = bodyH + baseH + standH + pad * 2;

  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');

  // 显示器支架：先画在机身后面，机身盖住颈部上沿。
  // 通用视觉规范 的 iMac 27 是「颈 550 → 底 844」的梯形，XDR 是等宽 657 的立柱，底缘都带小圆角。
  if (d.stand) {
    const st = d.stand;
    const topY = pad + bodyH;
    const botY = topY + standH;
    const neckW = Math.max(8, Math.round(cw * st.neckW));
    const baseW = Math.max(neckW, Math.round(cw * (st.baseW != null ? st.baseW : st.neckW)));
    const r = Math.max(4, Math.round(baseW * 0.04));
    const cx = pad + screenW / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.30)';
    ctx.shadowBlur = pad * 0.55;
    ctx.shadowOffsetY = pad * 0.18;
    ctx.beginPath();
    ctx.moveTo(cx - neckW / 2, topY);
    ctx.lineTo(cx + neckW / 2, topY);
    ctx.lineTo(cx + baseW / 2, botY - r);
    ctx.quadraticCurveTo(cx + baseW / 2, botY, cx + baseW / 2 - r, botY);
    ctx.lineTo(cx - baseW / 2 + r, botY);
    ctx.quadraticCurveTo(cx - baseW / 2, botY, cx - baseW / 2, botY - r);
    ctx.closePath();
    const ng = ctx.createLinearGradient(0, topY, 0, botY);
    ng.addColorStop(0, '#b9bbbe');
    ng.addColorStop(0.35, '#d9dadd');
    ng.addColorStop(0.75, '#ececee');
    ng.addColorStop(1, '#f6f6f7');
    ctx.fillStyle = ng;
    ctx.fill();
    ctx.restore();
  }

  const bodyGrad = ctx.createLinearGradient(0, pad, 0, pad + bodyH);
  bodyGrad.addColorStop(0, '#4a4a4e');
  bodyGrad.addColorStop(0.5, '#2c2c2f');
  bodyGrad.addColorStop(1, '#171719');

  // 机身（含投影）
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.34)';
  ctx.shadowBlur = pad * 0.75;
  ctx.shadowOffsetY = pad * 0.25;
  roundRect(ctx, pad, pad, screenW, bodyH, bodyR);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.restore();

  // 屏幕黑边
  const inset = Math.max(2, Math.round(Math.min(bSide, bTop) * 0.35));
  roundRect(ctx, pad + inset, pad + inset, screenW - inset * 2, screenH - inset * 2, Math.max(2, bodyR - inset));
  ctx.fillStyle = '#0b0b0c';
  ctx.fill();

  // 截图内容（圆角裁切）
  const innerR = Math.max(2, Math.round(bodyR * 0.62));
  ctx.save();
  roundRect(ctx, pad + bSide, pad + bTop, cw, ch, innerR);
  ctx.clip();
  ctx.drawImage(S.img, sx, sy, cw, ch, pad + bSide, pad + bTop, cw, ch);
  ctx.restore();

  // 摄像头 / 灵动岛 / 刘海
  ctx.fillStyle = '#0b0b0c';
  if (d.camera === 'island') {
    // 通用视觉规范 15 Pro Max：376×110 / 洞宽 1290，顶距 34。岛高按洞宽取，不跟 bezel 走。
    const isl = d.island || { w: 0.29, h: 0.085, top: 0.026 };
    const iw = Math.max(8, Math.round(cw * isl.w));
    const ih = Math.max(6, Math.round(cw * isl.h));
    const itop = Math.max(2, Math.round(cw * isl.top));
    roundRect(ctx, pad + bSide + Math.round((cw - iw) / 2), pad + bTop + itop, iw, ih, ih / 2);
    ctx.fill();
  } else if (d.camera === 'notch') {
    // MacBook 刘海贴屏幕上沿，顶部两角方、底部两角圆；两侧保留屏幕内容。
    const nt = d.notch || { w: 0.107, h: 0.026 };
    const nw = Math.max(10, Math.round(cw * nt.w));
    // MacBook 刘海高度按屏幕内容高 ch 取；手机刘海（iPhone 13 Pro Max）按洞宽 cw 取，
    // 否则在 520×340 这类非手机比例选区里会被压扁。
    const nh = Math.max(4, Math.round((nt.hMode === 'cw' ? cw : ch) * nt.h));
    const nx = pad + bSide + Math.round((cw - nw) / 2);
    const ny = pad + bTop;
    const nr = Math.min(nh * 0.45, Math.max(2, Math.round(nw * 0.04)));
    ctx.beginPath();
    ctx.moveTo(nx, ny);
    ctx.lineTo(nx + nw, ny);
    ctx.lineTo(nx + nw, ny + nh - nr);
    ctx.quadraticCurveTo(nx + nw, ny + nh, nx + nw - nr, ny + nh);
    ctx.lineTo(nx + nr, ny + nh);
    ctx.quadraticCurveTo(nx, ny + nh, nx, ny + nh - nr);
    ctx.closePath();
    ctx.fill();
  } else {
    const r = Math.max(2, Math.round(Math.min(bSide, bTop) * 0.22));
    ctx.beginPath();
    ctx.arc(pad + screenW / 2, pad + Math.round(bTop * 0.55), r, 0, Math.PI * 2);
    ctx.fill();
  }

  // iMac 下巴：留一条浅色区域 + 品牌点
  if (chinH) {
    const chinY = pad + screenH;
    const g2 = ctx.createLinearGradient(0, chinY, 0, chinY + chinH);
    if (d.chinTone === 'silver') {
      g2.addColorStop(0, '#dfe0e2');
      g2.addColorStop(1, '#b9bbbd');
    } else {
      g2.addColorStop(0, '#3c3c40');
      g2.addColorStop(1, '#242427');
    }
    ctx.save();
    roundRect(ctx, pad, chinY - bodyR * 0.6, screenW, chinH + bodyR * 0.6, bodyR);
    ctx.clip();
    ctx.fillStyle = g2;
    ctx.fillRect(pad, chinY - bodyR * 0.6, screenW, chinH + bodyR * 0.6);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(pad + screenW / 2, chinY + chinH * 0.45, Math.max(2, Math.round(chinH * 0.05)), 0, Math.PI * 2);
    ctx.fillStyle = d.chinTone === 'silver' ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.18)';
    ctx.fill();
  }

  // MacBook 底座
  if (d.base) {
    const bw = Math.round(screenW * (d.baseW != null ? d.baseW : 1.07));
    const bx = pad - Math.round((bw - screenW) / 2);
    const by = pad + bodyH;
    // 通用视觉规范 MBP 底座是浅银（主色约 rgb(165,166,168)），顶部还有一道更亮的金属边；
    // Air M1 是深空灰，保持深色渐变，避免把「底座颜色反」修成另一种偏色。
    const grad = ctx.createLinearGradient(0, by, 0, by + baseH);
    if (d.baseTone === 'spacegray') {
      grad.addColorStop(0, '#bcbdc1');
      grad.addColorStop(0.30, '#8a8b8f');
      grad.addColorStop(0.75, '#5f6065');
      grad.addColorStop(1, '#3a3b3f');
    } else {
      grad.addColorStop(0, '#eff0f2');
      grad.addColorStop(0.30, '#a5a6a8');
      grad.addColorStop(0.75, '#848589');
      grad.addColorStop(1, '#55565a');
    }
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + bw, by);
    ctx.quadraticCurveTo(bx + bw, by + baseH, bx + bw - baseH * 0.45, by + baseH);
    ctx.lineTo(bx + baseH * 0.45, by + baseH);
    ctx.quadraticCurveTo(bx, by + baseH, bx, by);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(pad + screenW / 2, by + baseH * 0.32, bw * 0.09, baseH * 0.14, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fill();
  }

  return c;
}

function drawShellPreview(ctx, s) {
  const c = composeShell(s, S.shell.device);
  const scale = Math.min((S.W * 0.7) / c.width, (S.H * 0.68) / c.height);
  const w = c.width * scale, h = c.height * scale;
  const x = (S.W - w) / 2, y = (S.H - h) / 2;

  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, 0, S.W, S.H);
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 30;
  ctx.drawImage(c, x, y, w, h);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.round(h) - 1);
  ctx.restore();
  positionShellBar();
}

function buildShellBar() {
  if (toolbar.dataset.shellBuilt) { positionShellBar(); return; }
  toolbar.innerHTML = '';
  toolbar.dataset.shellBuilt = '1';
  const ids = Object.keys(SHELLS);
  for (const id of ids) {
    const b = document.createElement('div');
    b.className = 'tb-btn shell-chip';
    b.dataset.device = id;
    b.title = SHELLS[id].name;
    b.textContent = SHELLS[id].name.replace(/["]/g, '');
    b.style.width = 'auto';
    b.style.padding = '0 8px';
    b.style.fontSize = '11px';
    b.onclick = (e) => {
      e.stopPropagation();
      S.shell.device = id;
      updateShellBar();
      render();
    };
    toolbar.appendChild(b);
  }
  toolbar.appendChild(sep());
  const save = document.createElement('div');
  save.className = 'tb-btn'; save.title = '保存  ⌘S'; save.innerHTML = ICONS.save;
  save.onclick = (e) => { e.stopPropagation(); finishBySaveMethod(); };
  toolbar.appendChild(save);
  const copy = document.createElement('div');
  copy.className = 'tb-btn'; copy.title = '复制  ⌘C'; copy.innerHTML = ICONS.copy;
  copy.onclick = (e) => { e.stopPropagation(); finish('copy'); };
  toolbar.appendChild(copy);
  toolbar.appendChild(sep());
  const cancel = document.createElement('div');
  cancel.className = 'tb-btn'; cancel.title = '取消  ESC'; cancel.innerHTML = ICONS.cancel;
  cancel.onclick = (e) => { e.stopPropagation(); cancelAll(); };
  toolbar.appendChild(cancel);

  toolbar.classList.remove('hidden');
  requestAnimationFrame(() => {
    positionShellBar();
    toolbar.classList.add('show');
  });
  updateShellBar();
}

function updateShellBar() {
  toolbar.querySelectorAll('.shell-chip').forEach((el) => {
    el.classList.toggle('active', el.dataset.device === S.shell.device);
  });
}

function positionShellBar() {
  if (!toolbar.classList.contains('hidden') && toolbar.dataset.shellBuilt) {
    const th = toolbar.offsetHeight || 38;
    const tw = toolbar.offsetWidth || 520;
    const x = Math.round((S.W - tw) / 2);
    const y = Math.round(S.H - th - 32);
    toolbar.style.left = x + 'px';
    toolbar.style.top = y + 'px';
  }
}

/* ------------------------------------------------------------------ */
/* 取色：色域转换 + 自定义模板                                          */
/* ------------------------------------------------------------------ */
const M_SRGB2XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.0721750],
  [0.0193339, 0.1191920, 0.9503041]
];
const M_XYZ2P3 = [
  [2.4934969, -0.9313836, -0.4027108],
  [-0.8294890, 1.7626641, 0.0236247],
  [0.0358458, -0.0761724, 0.9568845]
];
const M_XYZ2ADOBE = [
  [2.0413690, -0.5649464, -0.3446944],
  [-0.9692660, 1.8760108, 0.0415560],
  [0.0134474, -0.1183897, 1.0154096]
];

const srgbDecode = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const srgbEncode = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const adobeEncode = (c) => Math.pow(Math.max(0, c), 1 / 2.19921875);

function mat3(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]
  ];
}

/** 把屏幕取到的 sRGB 值转换到目标色域，返回 0-255 的三元组 */
function convertColor(r, g, b, space) {
  if (!space || space === 'sRGB' || space === 'GenericRGB') return [r, g, b];
  const lin = [srgbDecode(r / 255), srgbDecode(g / 255), srgbDecode(b / 255)];
  const xyz = mat3(M_SRGB2XYZ, lin);
  const target = space === 'P3' ? mat3(M_XYZ2P3, xyz) : mat3(M_XYZ2ADOBE, xyz);
  const enc = space === 'P3'
    ? target.map((v) => srgbEncode(Math.min(1, Math.max(0, v))))
    : target.map((v) => adobeEncode(Math.min(1, Math.max(0, v))));
  return enc.map((v) => Math.round(v * 255));
}

function hexOf(rgb) {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** 按 通用视觉规范 的模板规则输出：_R/_G/_B 会被替换成数值 */
function formatPick(rgb) {
  const cfg = S.settings.pick || {};
  const tpl = (cfg.template || '').trim();
  if (!tpl) return hexOf(rgb);
  return tpl.replace(/_R/g, rgb[0]).replace(/_G/g, rgb[1]).replace(/_B/g, rgb[2]);
}
