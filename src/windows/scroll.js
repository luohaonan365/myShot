'use strict';
/**
 * 长截图（文档坐标版）
 *
 * 这一版不再维护一张会被反复扩容、按「上一帧增量」就地拼接的 canvas。
 * 帧由 scroll-engine.js 按绝对文档坐标记账：每段只追加“尚未覆盖”的行，
 * 反滚/来回滚落回已覆盖区域不会产生任何像素，固定底栏也只在最终输出贴一次。
 */

const ipc = window.api;
const hole = document.getElementById('hole');
const dimFull = document.getElementById('dimFull');
const tag = document.getElementById('tag');
const hint = document.getElementById('hint');

const S = {
  displayId: null,
  sourceId: null,
  screenPx: null,
  interval: 300,
  settings: {},
  sel: null,
  drag: null,
  phase: 'select',
  engine: null,
  frames: 0,
  height: 0,
  warning: '',
  noteLevel: 'info',
  k: 1,
  captureBusy: false,
  timer: null,
  ticks: 0,
  lastTickMs: 0,
  lastResult: null,
  lastGain: 0,
  finishConfirmed: false,
  autoRunning: false,
  lastPreviewAt: 0,
  lastHudAt: 0,
  lastPreviewH: 0
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------ 初始化 ------------------------------ */
ipc.onScrollInit((data) => {
  S.displayId = data.displayId;
  S.bounds = data.bounds || null;
  S.interval = Math.min(2000, Math.max(60, Number(data.interval) || 300));
  S.settings = data.settings || {};
  S.k = data.scaleFactor || 1;
  S.sourceId = data.sourceId || null;
  S.screenPx = data.screenPx || null;
  bind();
  if (data.presetSel && data.presetSel.w > 2 && data.presetSel.h > 2) {
    S.sel = {
      x: Math.round(data.presetSel.x), y: Math.round(data.presetSel.y),
      w: Math.round(data.presetSel.w), h: Math.round(data.presetSel.h)
    };
    startCapture();
  }
});

ipc.onScrollFinishRequest(() => finish());
ipc.onScrollCancelRequest(() => cancel());
ipc.onScrollAuto(async ({ steps }) => {
  if (S.autoRunning || !S.sel || S.phase !== 'capture') return;
  S.autoRunning = true;
  const cx = S.sel.x + S.sel.w / 2;
  const cy = S.sel.y + S.sel.h / 2;
  let denied = false;
  for (let i = 0; i < (steps || 12) && S.phase === 'capture'; i++) {
    const r = await ipc.scrollStep({ x: cx, y: cy, delta: -3 });
    if (r && r.reason === 'no-accessibility') { denied = true; break; }
    await delay(620);
  }
  S.autoRunning = false;
  if (denied) {
    S.warning = '自动滚轮需要「辅助功能」授权：系统设置 › 隐私与安全性 › 辅助功能';
    S.noteLevel = 'warn';
    pushHud();
  }
});

function bind() {
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (S.phase === 'select') cancel();
  });
}

/* ------------------------------ 选区 ------------------------------ */
function onDown(e) {
  if (S.phase !== 'select' || e.button !== 0) return;
  S.drag = { x: e.clientX, y: e.clientY };
  S.sel = { x: e.clientX, y: e.clientY, w: 0, h: 0 };
  paintSel();
}

function onMove(e) {
  if (!S.drag) return;
  const x = Math.min(S.drag.x, e.clientX);
  const y = Math.min(S.drag.y, e.clientY);
  S.sel = { x, y, w: Math.abs(e.clientX - S.drag.x), h: Math.abs(e.clientY - S.drag.y) };
  paintSel();
}

async function onUp() {
  if (!S.drag) return;
  S.drag = null;
  if (!S.sel || S.sel.w < 20 || S.sel.h < 40) {
    S.sel = null;
    hole.classList.remove('on');
    dimFull.classList.remove('off');
    tag.classList.add('hidden');
    return;
  }
  S.sel = { x: Math.round(S.sel.x), y: Math.round(S.sel.y), w: Math.round(S.sel.w), h: Math.round(S.sel.h) };
  await startCapture();
}

function paintSel() {
  const s = S.sel;
  if (!s || s.w < 2 || s.h < 2) return;
  dimFull.classList.add('off');
  hole.classList.add('on');
  hole.style.left = s.x + 'px';
  hole.style.top = s.y + 'px';
  hole.style.width = s.w + 'px';
  hole.style.height = s.h + 'px';
  tag.classList.remove('hidden');
  tag.textContent = `${Math.round(s.w)} × ${Math.round(s.h)}`;
  tag.style.left = clamp(s.x, 4, window.innerWidth - 90) + 'px';
  tag.style.top = (s.y > 26 ? s.y - 24 : s.y + 6) + 'px';
}

/* ------------------------------ 采集 ------------------------------ */
async function startCapture() {
  S.phase = 'capture';
  S.engine = new window.ScrollDocEngine();
  S.frames = 0;
  S.height = 0;
  S.warning = '';
  S.noteLevel = 'info';
  S.lastResult = null;
  S.lastGain = 0;
  S.finishConfirmed = false;
  S.ticks = 0;
  S.lastPreviewAt = 0;
  S.lastHudAt = 0;
  S.lastPreviewH = 0;
  hint.innerHTML = '滚动页面以继续拼接 · 点击 <b>完成</b> 输出长图';

  try { await ipc.setIgnoreMouse(true); } catch (_) {}
  try { await ipc.scrollPark(S.sel); } catch (e) { console.warn('[scroll] park failed', e.message); }
  await ipc.scrollHud({
    displayId: S.displayId,
    sel: S.sel ? { x: S.sel.x, y: S.sel.y, w: S.sel.w, h: S.sel.h } : null,
    frames: 0, height: 0,
    note: S.sel.h < 400
      ? `选区只有 ${Math.round(S.sel.h)}px，偏小容易丢帧；建议框选 600px 以上`
      : '滚动目标窗口，完成后点「完成」'
  });

  await tick();
  S.timer = setInterval(tick, S.interval);
}

async function tick() {
  if (S.phase !== 'capture' || S.captureBusy) return;
  S.captureBusy = true;
  const t0 = performance.now();
  S.ticks++;
  try {
    const s = S.sel;
    let shots = [];
    if (S.interval > 80) {
      try { const shot = await ipc.scrollFrame({ displayId: S.displayId, x: s.x, y: s.y, w: s.w, h: s.h }); if (shot) shots = [shot]; } catch (_) {}
    } else {
      try { shots = await ipc.scrollStreamFrames({ displayId: S.displayId, x: s.x, y: s.y, w: s.w, h: s.h, limit: 8 }); } catch (_) {}
      if (!shots || !shots.length) {
        try { const shot = await ipc.scrollStreamFrame({ displayId: S.displayId, x: s.x, y: s.y, w: s.w, h: s.h }); if (shot) shots = [shot]; } catch (_) {}
      }
    }
    if ((!shots || !shots.length)) {
      try { const shot = await ipc.captureRegion({ displayId: S.displayId, x: s.x, y: s.y, w: s.w, h: s.h, keepFile: true }); if (shot) shots = [shot]; } catch (_) {}
    }
    if (S.phase !== 'capture') return;
    if (!shots.length) {
      S.warning = '采集失败，请检查屏幕录制权限'; S.noteLevel = 'warn'; pushHud();
      return;
    }
    shots.sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
    for (const shot of shots) {
      if (S.phase !== 'capture') break;
      await ingestShot(shot);
    }
  } catch (e) {
    S.warning = '拼接异常：' + (e.message || e); S.noteLevel = 'warn'; pushHud();
  } finally {
    S.captureBusy = false;
    S.lastTickMs = Math.round(performance.now() - t0);
  }
}

function loadImage(dataURL) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('帧解码失败'));
    img.src = dataURL;
  });
}

async function shotCanvas(shot) {
  if (shot.canvas) return shot.canvas;
  const img = await loadImage(shot.dataURL);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
  return c;
}

async function ingestShot(shot) {
  let canvas;
  try { canvas = await shotCanvas(shot); } catch (_) { return; }
  const r = S.engine.addFrame(canvas, Number(shot.dir) || 0);
  S.lastResult = r;
  S.frames = S.engine.frames;
  S.height = S.engine.height();
  S.lastGain = Math.round((r.added || 0) / S.k);
  S.warning = '';
  if (r && r.reason === 'gap') { S.warning = '检测到内容缺口：请放慢滚动'; S.noteLevel = 'warn'; }
  else if (r && r.reason === 'nomatch') { /* 停在原地很正常，不弹提示 */ }
  if (r && r.ok) { S.noteLevel = 'info'; }
  const now = Date.now();
  if (now - S.lastHudAt > (r && r.added ? 60 : 220)) pushHud();
}

/* ------------------------------ HUD / 预览 ------------------------------ */
function pushPreview(force) {
  if (!S.engine || !S.engine.frames) return;
  const now = Date.now();
  const h = S.engine.height();
  if (!force && now - S.lastPreviewAt < 500 && Math.abs(h - S.lastPreviewH) < 16) return;
  S.lastPreviewAt = now;
  S.lastPreviewH = h;
  try {
    const body = S.engine.render();
    const totalH = body.height + (S.engine.footerCanvas ? S.engine.footerCanvas.height : 0);
    const BOX_W = 440, BOX_H = 1244;
    const k = Math.min(BOX_W / body.width, BOX_H / totalH);
    const tw = Math.max(1, Math.round(body.width * k));
    const th = Math.max(1, Math.round(totalH * k));
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const cx = c.getContext('2d');
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(body, 0, 0, tw, th);
    if (S.engine.footerCanvas) {
      const fh = Math.max(1, Math.round(S.engine.footerCanvas.height * k));
      cx.drawImage(S.engine.footerCanvas, 0, 0, S.engine.footerCanvas.width, S.engine.footerCanvas.height, 0, th - fh, tw, fh);
    }
    ipc.scrollPreview({
      url: c.toDataURL('image/jpeg', 0.86), tw, th,
      w: Math.round(body.width / S.k), h: Math.round(totalH / S.k),
      frames: S.engine.frames
    });
  } catch (_) {}
}

function pushHud(force) {
  const now = Date.now();
  if (!force && now - S.lastHudAt < 80) return;
  S.lastHudAt = now;
  pushPreview(force);
  ipc.scrollUpdate({
    frames: S.engine ? S.engine.frames : 0,
    height: Math.round((S.engine ? S.engine.height() : 0) / S.k),
    gain: S.lastGain || 0,
    skipped: S.engine ? S.engine.skipped : 0,
    note: S.warning || '',
    level: S.noteLevel || 'info'
  });
}

/* ------------------------------ 结束 / 取消 ------------------------------ */
function askConfirm(message) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.id = 'scrollConfirm';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);cursor:default;';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(420px,calc(100vw - 48px));padding:20px 22px 16px;border-radius:12px;background:#fff;color:#1d1d1f;box-shadow:0 18px 60px rgba(0,0,0,.35);font-size:13px;line-height:1.65;';
    card.textContent = message;
    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;margin-top:14px;';
    const no = document.createElement('button');
    no.textContent = '取消'; no.style.cssText = 'padding:5px 16px;border:0;border-radius:6px;background:#eee;font:inherit;';
    const yes = document.createElement('button');
    yes.textContent = '输出'; yes.style.cssText = 'padding:5px 16px;border:0;border-radius:6px;background:#0A84FF;color:#fff;font:inherit;';
    no.onclick = () => { wrap.remove(); resolve(false); };
    yes.onclick = () => { wrap.remove(); resolve(true); };
    wrap.onkeydown = (e) => { if (e.key === 'Escape') no.click(); if (e.key === 'Enter') yes.click(); };
    btns.append(no, yes); card.append(btns); wrap.append(card); document.body.append(wrap);
    yes.focus();
  });
}

async function finish() {
  if (S.phase === 'done' || S.phase === 'finishing') return;
  S.phase = 'finishing';
  stopTimer();
  for (let i = 0; i < 150 && S.captureBusy; i++) await delay(20);
  // 用户按「完成」时的画面就是结束位置；补抓一张当前选区。
  try {
    const shot = await ipc.captureRegion({ displayId: S.displayId, x: S.sel.x, y: S.sel.y, w: S.sel.w, h: S.sel.h, keepFile: true });
    if (shot) await ingestShot(shot);
  } catch (_) {}
  if (!S.engine || !S.engine.frames) {
    S.phase = 'done';
    await ipc.overlayAction({ action: 'cancel' });
    return;
  }
  if ((S.engine.gap || S.engine.misses > 40) && !S.finishConfirmed) {
    S.phase = 'confirm';
    try { await ipc.setIgnoreMouse(false); } catch (_) {}
    try { window.moveTo(S.bounds ? S.bounds.x : 0, S.bounds ? S.bounds.y : 0); window.focus(); } catch (_) {}
    let ok = false;
    try { ok = await askConfirm('拼接过程中有画面未能接上，结果可能有缺口。仍要输出？'); } catch (_) {}
    if (!ok) { await cancel(); return; }
    S.finishConfirmed = true;
  }
  S.phase = 'done';
  stopTimer();
  const output = S.engine.finalCanvas();
  const dataURL = output.toDataURL('image/png');
  try { await ipc.scrollCleanup(); } catch (_) {}
  await ipc.overlayAction({
    action: 'scrollDone', dataURL, w: output.width, h: output.height,
    size: { w: S.engine.width, h: S.engine.height() },
    frames: S.engine.frames, skipped: S.engine.skipped
  });
}

async function cancel() {
  if (S.phase === 'done') return;
  S.phase = 'done';
  stopTimer();
  await ipc.overlayAction({ action: 'cancel' });
}

function stopTimer() {
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
}

function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); cancel(); }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && S.phase === 'capture') { e.preventDefault(); finish(); }
}

/* ------------------------------ 自检钩子 ------------------------------ */
function scrollTestCanvas(offset, noise) {
  const W = 720, H = 760;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    let seed = 0;
    if (noise) seed = ((y + offset) * 2654435761) >>> 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let v;
      if (noise) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        v = seed & 255;
        img.data[i + 1] = (seed >>> 8) & 255;
        img.data[i + 2] = (seed >>> 16) & 255;
      } else {
        const band = ((y + offset) % 240 + 240) % 240;
        v = band < 40 ? 250 : band < 80 ? 35 : band < 140 ? 210 : band < 180 ? 55 : 160;
        img.data[i + 1] = (v * 0.72 + (x % 17) * 2) | 0;
        img.data[i + 2] = (v * 0.4 + (x % 13)) | 0;
      }
      img.data[i] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

window.__probe = {
  async select(x, y, w, h) {
    S.sel = { x, y, w, h };
    paintSel();
    await startCapture();
    return true;
  },
  async waitIdle(timeout = 5000) {
    const t0 = Date.now();
    let lastFrames = -1;
    let lastHeight = -1;
    let stable = 0;
    while (Date.now() - t0 < timeout) {
      if (!S.captureBusy && S.phase !== 'finishing' && S.engine) {
        const frames = S.engine.frames;
        const height = S.engine.height();
        if (frames === lastFrames && height === lastHeight) stable++;
        else { lastFrames = frames; lastHeight = height; stable = 0; }
        if (stable >= 16) break;
      } else stable = 0;
      await delay(25);
    }
    await delay(80);
    return this.state();
  },
  state() {
    const e = S.engine;
    return {
      phase: S.phase,
      frames: e ? e.frames : 0,
      height: e ? e.height() : 0,
      cssHeight: Math.round((e ? e.height() : 0) / S.k),
      warning: S.warning,
      match: S.lastResult,
      sel: S.sel,
      ticks: S.ticks || 0,
      lastTickMs: S.lastTickMs || 0,
      history: e ? e.history : [],
      skipped: e ? e.skipped : 0,
      finishConfirmed: !!S.finishConfirmed,
      pending: false,
      queueLen: 0,
      fixedBottom: e ? e.fixedBottom : 0,
      fixedBottomChecked: e ? e.fixedChecked : false,
      selH: S.sel ? S.sel.h : 0,
      lastStepDelta: S.lastResult && S.lastResult.shift || 0,
      docMatch: window.ScrollEngineDebug && window.ScrollEngineDebug.getLastDocMatch
        ? window.ScrollEngineDebug.getLastDocMatch() : null,
      fixedDiag: window.ScrollEngineDebug && window.ScrollEngineDebug.getLastFixedDiag
        ? window.ScrollEngineDebug.getLastFixedDiag() : null
    };
  },
  finish() { finish(); },
  confirmFinish() { S.finishConfirmed = true; return true; },
  async snapshot() {
    const s = S.sel;
    const shot = await ipc.scrollFrame({ displayId: S.displayId, x: s.x, y: s.y, w: s.w, h: s.h });
    const img = await loadImage(shot.dataURL);
    return { w: img.naturalWidth, h: img.naturalHeight };
  },
  async reverseStitchTest() {
    const A = scrollTestCanvas(0, false), B = scrollTestCanvas(120, false), C = scrollTestCanvas(0, false);
    const e = new window.ScrollDocEngine();
    e.addFrame(A, -1); e.addFrame(B, -1); e.addFrame(B, -1);
    const before = { frames: e.frames, height: e.height() };
    e.addFrame(C, 1); e.addFrame(C, 1);
    const after = { frames: e.frames, height: e.height() };
    const n1 = window.ScrollEngineDebug.makeSig(scrollTestCanvas(120, true));
    const n0 = window.ScrollEngineDebug.makeSig(scrollTestCanvas(0, true));
    const signed = window.ScrollEngineDebug.matchSigs(n1, n0, 120);
    return { before, after, skipped: e.skipped, signed, history: e.history };
  },
  async reverseResumeStepTest() {
    // A repetitive page whose period is 240. After scrolling forward in 120px
    // steps to 960, reverse to 240, then resume forward in 60px steps (not
    // the old 120px magnitude). A correct ledger must reach 960+760=1720.
    const e = new window.ScrollDocEngine();
    e.addFrame(scrollTestCanvas(0, false), -1);
    for (let off = 120; off <= 960; off += 120) e.addFrame(scrollTestCanvas(off, false), -1);
    const before = e.height();
    for (const off of [840, 720, 600, 480, 360, 240]) e.addFrame(scrollTestCanvas(off, false), 1);
    for (let off = 300; off <= 1800; off += 60) {
      e.addFrame(scrollTestCanvas(off, false), -1);
    }
    return { before, after: e.height(), expected: 1800 + 760, history: e.history.slice(-24) };
  },
  async reversePastStartTest() {
    const e = new window.ScrollDocEngine();
    e.addFrame(scrollTestCanvas(0, true), -1);
    for (const off of [150, 300, 450, 600]) {
      e.addFrame(scrollTestCanvas(off, true), -1); e.addFrame(scrollTestCanvas(off, true), -1);
    }
    const before = { frames: e.frames, height: e.height() };
    for (const off of [450, 300, 150, 0, -150, -300, -450, -600]) {
      e.addFrame(scrollTestCanvas(off, true), 1); e.addFrame(scrollTestCanvas(off, true), 1);
    }
    const after = { frames: e.frames, height: e.height() };
    return { before, after, skipped: e.skipped, history: e.history };
  },
  async fastScrollTest() {
    const e = new window.ScrollDocEngine();
    for (const off of [0, 180, 360, 540, 720, 900]) e.addFrame(scrollTestCanvas(off, true), -1);
    e.addFrame(scrollTestCanvas(900, true), -1);
    return { frames: e.frames, height: e.height(), skipped: e.skipped, pending: false, history: e.history };
  }
};
