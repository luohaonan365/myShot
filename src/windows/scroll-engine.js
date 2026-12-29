'use strict';
/**
 * Long-screenshot document ledger.
 *
 * The old implementation treated a long screenshot as a mutable image plus a
 * stream of per-frame deltas.  Any missed/ambiguous frame permanently shifted
 * the coordinate system and a reverse frame could be appended as new content.
 *
 * This engine is deliberately different:
 *   - every accepted viewport has an absolute document Y (docY);
 *   - content is kept in immutable segments keyed by docY, never re-flowed;
 *   - a frame only adds the rows that extend the covered interval;
 *   - frames that land inside content already covered are no-ops, so scrolling
 *     back and forth cannot duplicate a page;
 *   - a bottom-pinned strip is removed from the content coordinate system and
 *     re-attached exactly once when the final image is rendered.
 */
(function (global) {
  const SAMPLE_W = 720;
  const COLS = 80;
  const MAX_STEP_FRACTION = 0.90;
  let lastDocMatchDiag = null;
  let lastFixedDiag = null;

  function makeSig(canvas, cropBottom) {
    const hPx = Math.max(1, canvas.height - (cropBottom || 0));
    // Keep one signature row per source pixel. Downscaling the viewport left
    // fractional rows at every seam: with a 1–3px scroll step, rounding each
    // append repeatedly copied the same fractional row and slowly corrupted
    // the document signature. At native row resolution, integer scroll
    // deltas append and compare without accumulating quantization error.
    const h = hPx;
    const c = document.createElement('canvas');
    c.width = SAMPLE_W;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, canvas.width, hPx, 0, 0, SAMPLE_W, h);
    const data = ctx.getImageData(0, 0, SAMPLE_W, h).data;
    const rows = new Uint8Array(h * COLS);
    const step = SAMPLE_W / COLS;
    for (let y = 0; y < h; y++) {
      const base = y * COLS;
      for (let ci = 0; ci < COLS; ci++) {
        let sum = 0, n = 0;
        const x0 = Math.floor(ci * step);
        const x1 = Math.min(SAMPLE_W, Math.floor((ci + 1) * step));
        for (let x = x0; x < x1; x += 2) {
          const i = (y * SAMPLE_W + x) * 4;
          sum += (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
          n++;
        }
        rows[base + ci] = n ? Math.round(sum / n) : 0;
      }
    }
    let hash = 0x811c9dc5;
    for (let i = 0; i < rows.length; i++) {
      hash ^= rows[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return { rows, w: COLS, h, hash, sx: canvas.width / SAMPLE_W, hPx };
  }

  function changedRatio(prev, cur) {
    if (!prev || !cur || prev.h !== cur.h) return 1;
    let changed = 0, total = 0;
    for (let i = 0; i < prev.rows.length; i += 2) {
      total++;
      if (Math.abs(prev.rows[i] - cur.rows[i]) > 18) changed++;
    }
    return total ? changed / total : 1;
  }

  /**
   * Signed vertical translation search between two row signatures.
   * A positive delta means the current viewport starts delta px lower in the
   * document than the previous one (content scrolled up). A negative delta
   * means the viewport moved back up.
   */
  function matchSigs(prev, cur, hint) {
    if (!prev || !cur || prev.h !== cur.h) return null;
    const h = cur.h;
    const margin = Math.max(3, Math.floor(h * 0.08));

    const scoreAt = (d) => {
      const y0 = Math.max(margin, -d + margin);
      const y1 = Math.min(h - margin, h - d - margin);
      if (y1 - y0 < 12) return null;
      const stepY = Math.max(1, Math.floor((y1 - y0) / 100));
      let sum = 0, n = 0;
      for (let y = y0; y < y1; y += stepY) {
        const py = y + d;
        for (let c = 0; c < COLS; c++) {
          sum += Math.abs(prev.rows[py * COLS + c] - cur.rows[y * COLS + c]);
          n++;
        }
      }
      return n ? sum / n : null;
    };

    const same = scoreAt(0);
    if (same == null) return null;
    if (same < 1.2 || changedRatio(prev, cur) < 0.004) {
      return { delta: 0, score: same, same: true };
    }

    const maxD = Math.floor(h * MAX_STEP_FRACTION);
    const positive = [];
    let bestPositive = Infinity;
    for (let d = 2; d <= maxD; d++) {
      const sc = scoreAt(d);
      if (sc == null) continue;
      positive.push({ d, sc });
      if (sc < bestPositive) bestPositive = sc;
    }

    let bestNegative = null;
    for (let d = -2; d >= -maxD; d--) {
      const sc = scoreAt(d);
      if (sc == null) continue;
      if (!bestNegative || sc < bestNegative.sc) bestNegative = { d, sc };
    }

    const posGood = positive.length && bestPositive <= 42;
    const negGood = bestNegative && bestNegative.sc <= 42;
    const negWins = negGood && (!posGood || bestNegative.sc <= bestPositive * 0.70);
    if (negWins) {
      return { delta: Math.round(bestNegative.d * cur.sx), score: bestNegative.sc, reverse: true };
    }

    if (!posGood) {
      if (negGood) return { delta: Math.round(bestNegative.d * cur.sx), score: bestNegative.sc, reverse: true };
      return null;
    }

    const near = positive.filter((s) => s.sc <= bestPositive * 1.08);
    let pick = null;
    const expected = Number(hint) > 0 ? Number(hint) : 0;
    if (expected) {
      const expectedD = expected / cur.sx;
      const windowed = near.filter((s) => s.d >= expectedD * 0.5 && s.d <= expectedD * 2);
      if (windowed.length) {
        windowed.sort((a, b) => Math.abs(a.d - expectedD) - Math.abs(b.d - expectedD) || a.sc - b.sc);
        pick = windowed[0];
      }
    }
    if (!pick) {
      near.sort((a, b) => a.d - b.d);
      pick = near[0];
    }
    return { delta: Math.round(pick.d * cur.sx), score: pick.sc };
  }

  // Match the incoming viewport against the whole document that is already
  // covered.  A single previous frame is not enough on repetitive pages:
  // two sections can look almost identical while their absolute document
  // position is different.  The document signature makes that position
  // explicit, so "第 3 节" can never win just because it is the smallest
  // candidate delta.
  function matchDocSigs(doc, cur, lastDocY, expectedDelta) {
    if (!doc || !cur || !doc.hPx) return null;
    const scale = doc.h / doc.hPx;
    const lastRow = Math.round((lastDocY || 0) * scale);
    const expectedTop = lastRow + Math.round((expectedDelta || 0) * scale);
    const maxD = Math.floor(cur.h * MAX_STEP_FRACTION);
    const minOverlap = Math.max(8, Math.floor(cur.h * 0.08));
    const lo = Math.max(0, lastRow - maxD);
    const hi = Math.min(doc.h - 1, lastRow + maxD);
    let best = null;
    const candidates = [];
    for (let top = lo; top <= hi; top++) {
      const overlap = Math.min(cur.h, doc.h - top);
      if (overlap < minOverlap) continue;
      const stepY = Math.max(1, Math.floor(overlap / 160));
      let sum = 0, bad = 0, n = 0;
      for (let y = 0; y < overlap; y += stepY) {
        const py = (top + y) * COLS;
        const cy = y * COLS;
        for (let c = 0; c < COLS; c++) {
          const diff = Math.abs(doc.rows[py + c] - cur.rows[cy + c]);
          sum += diff;
          if (diff > 18) bad++;
        }
        n += COLS;
      }
      if (!n) continue;
      const mean = sum / n;
      const badRate = bad / n;
      const score = mean + badRate * 30;
      const delta = (top - lastRow) / scale;
      candidates.push({ top, delta, mean, badRate, score, coverage: overlap / cur.h });
    }
    candidates.sort((a, b) => a.score - b.score);
    best = candidates[0] || null;
    if (best) {
      // When two positions are almost equally convincing (common on repeating
      // text), prefer the one consistent with the motion just observed. This
      // rejects a short tail-overlap that coincidentally scores a little better.
      const tolerance = Math.min(3.0, Math.max(0.75, best.score * 0.5));
      let near = candidates.filter((c) => c.score <= best.score + tolerance);
      // Coarse scoring only samples ~160 row positions. On flat, repeating
      // bands a 1-3px shifted match can land on the sampling lattice and score
      // exactly zero. Re-score the small shortlist against every row before
      // trusting the motion prior; otherwise a stale prior can pick the
      // shifted lookalike and duplicate a few rows after a reversal.
      if (near.length <= 64) {
        for (const c of near) {
          const overlap = Math.min(cur.h, doc.h - c.top);
          let sum = 0, bad = 0, n = 0;
          for (let y = 0; y < overlap; y++) {
            const py = (c.top + y) * COLS;
            const cy = y * COLS;
            for (let x = 0; x < COLS; x++) {
              const diff = Math.abs(doc.rows[py + x] - cur.rows[cy + x]);
              sum += diff;
              if (diff > 18) bad++;
            }
            n += COLS;
          }
          c.mean = sum / n;
          c.badRate = bad / n;
          c.score = c.mean + c.badRate * 30;
        }
        near.sort((a, b) => a.score - b.score);
        best = near[0];
        const preciseTolerance = Math.min(3.0, Math.max(0.75, best.score * 0.5));
        const preciseNear = near.filter((c) => c.score <= best.score + preciseTolerance);
        best = preciseNear.reduce((a, b) => (
          Math.abs(b.top - expectedTop) < Math.abs(a.top - expectedTop) ? b : a
        ));
      } else {
        best = near.reduce((a, b) => (
          Math.abs(b.top - expectedTop) < Math.abs(a.top - expectedTop) ? b : a
        ));
      }
    }
    lastDocMatchDiag = { docH: doc.h, curH: cur.h, lastDocY, lastRow, minOverlap, lo, hi, best, top: candidates.slice(0, 8), candidateCount: candidates.length, zeroLike: candidates.filter((c) => c.score <= (best ? best.score + 0.75 : 0)).length };
    if (!best || best.score > 42) return null;
    return { delta: Math.round(best.delta), score: best.score };
  }

  function cropRows(canvas, startRow, count) {
    const y = Math.max(0, Math.min(canvas.height - 1, Math.round(startRow)));
    const h = Math.max(1, Math.min(canvas.height - y, Math.round(count)));
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = h;
    c.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    return c;
  }

  function cropBottom(canvas, bottom) {
    if (!bottom) return canvas;
    return cropRows(canvas, 0, canvas.height - bottom);
  }

  function meanRowDiff(a, b, y) {
    let s = 0;
    for (let i = 0; i < COLS; i++) s += Math.abs(a.rows[y * COLS + i] - b.rows[y * COLS + i]);
    return s / COLS;
  }

  function detectFixedBottom(first, second) {
    const a = makeSig(first, 0), b = makeSig(second, 0);
    const diag = { aH: a.h, topDiff: null, suffixRows: 0, std: null, result: null };
    lastFixedDiag = diag;
    if (a.h !== b.h) return null;
    // Do nothing until the page has actually moved. Otherwise the whole frame
    // is identical and the suffix looks "fixed" merely because nothing changed.
    let topDiff = 0, topN = 0;
    for (let y = 0; y < Math.floor(a.h * 0.6); y += 4) { topDiff += meanRowDiff(a, b, y); topN++; }
    diag.topDiff = topN ? topDiff / topN : null;
    if (!topN || topDiff / topN < 1.0) return null;

    let rows = 0;
    for (let y = a.h - 1; y >= 0; y--) {
      if (meanRowDiff(a, b, y) <= 8.0) rows++;
      else break;
    }
    diag.suffixRows = rows;
    const minRows = Math.max(6, Math.floor(a.h * 0.04));
    if (rows < minRows || rows > Math.floor(a.h * 0.45)) { diag.result = 0; return 0; }

    let sum = 0, sum2 = 0, n = 0;
    for (let y = a.h - rows; y < a.h; y++) {
      for (let c = 0; c < COLS; c++) {
        const v = a.rows[y * COLS + c];
        sum += v; sum2 += v * v; n++;
      }
    }
    const mean = sum / Math.max(1, n);
    const std = Math.sqrt(Math.max(0, sum2 / Math.max(1, n) - mean * mean));
    diag.std = std;
    if (std < 4) { diag.result = 0; return 0; }
    diag.result = Math.round(rows * (first.height / a.h));
    return diag.result;
  }

  class ScrollDocEngine {
    constructor() {
      this.width = 0;
      this.scale = 1;
      this.fixedBottom = 0;
      this.fixedChecked = false;
      this.footerCanvas = null;
      this.firstCanvas = null;
      this.firstRaw = null;
      this.lastSample = null;
      this.docSig = null;
      this.lastDocY = 0;
      this.lastShift = 0;
      this.lastAcceptedDelta = 0;
      this.coveredTop = 0;
      this.coveredBottom = 0;
      this.segments = [];
      this.history = [];
      this.frames = 0;
      this.seen = 0;
      this.skipped = 0;
      this.gap = false;
      this.misses = 0;
    }

    init(canvas) {
      this.width = canvas.width;
      this.firstCanvas = canvas;
      this.firstRaw = canvas;
      this.lastSample = makeSig(canvas, 0);
      this.docSig = makeSig(canvas, 0);
      this.lastDocY = 0;
      this.coveredTop = 0;
      this.coveredBottom = canvas.height;
      this.segments = [{ docY: 0, canvas }];
      this.frames = 1;
      this.seen = 1;
    }

    _resetFromFirst() {
      const first = cropBottom(this.firstCanvas, this.fixedBottom);
      this.firstCanvas = first;
      this.lastSample = makeSig(first, 0);
      this.docSig = makeSig(first, 0);
      this.lastDocY = 0;
      this.lastShift = 0;
      this.lastAcceptedDelta = 0;
      this.coveredTop = 0;
      this.coveredBottom = first.height;
      this.segments = [{ docY: 0, canvas: first }];
      this.frames = 1;
      this.history = [];
    }

    addFrame(canvas, direction) {
      if (!this.firstCanvas) { this.init(canvas); return { ok: true, added: canvas.height, docY: 0, shift: 0, initial: true }; }
      this.seen++;
      if (canvas.width !== this.width) return { ok: false, reason: 'size' };

      if (!this.fixedChecked && this.seen >= 2) {
        const b = detectFixedBottom(this.firstCanvas, canvas);
        if (b !== null) {
          this.fixedChecked = true;
          if (b > 0) {
            this.fixedBottom = b;
            this.footerCanvas = cropRows(this.firstRaw, this.firstRaw.height - b, b);
            this._resetFromFirst();
          }
        }
      }

      const cur = makeSig(canvas, this.fixedBottom);
      if (cur.hash === this.lastSample.hash) {
        this.lastSample = cur;
        return { ok: true, shift: 0, added: 0, docY: this.lastDocY, score: 0 };
      }
      const docSig = this.docSig;
      // The global wheel monitor tells which way the user just scrolled.  It
      // is only a tie-break prior for repeating layouts; pixel evidence still
      // decides whether a frame is accepted.  dir > 0 = wheel up (reverse),
      // dir < 0 = wheel down (forward) — same convention as scrollmon.m.
      const dir = Number(direction) || 0;
      let prior = this.lastAcceptedDelta;
      if (dir > 0) prior = -Math.abs(this.lastAcceptedDelta || cur.sx * 60);
      else if (dir < 0) prior = Math.abs(this.lastAcceptedDelta || cur.sx * 60);
      const m = matchDocSigs(docSig, cur, this.lastDocY, prior);
      const diag = lastDocMatchDiag;
      const top3 = diag ? diag.top.slice(0, 3).map((c) => ({ t: c.top, s: Math.round(c.score * 10) / 10 })) : null;
      if (!m) { this.misses++; this.skipped++; return { ok: false, reason: 'nomatch' }; }
      if (m.same || m.delta === 0) { this.lastSample = cur; return { ok: true, shift: 0, added: 0, docY: this.lastDocY, score: m.score }; }

      let newTop = this.lastDocY + m.delta;
      if (newTop < 0) newTop = 0;
      const curH = canvas.height - this.fixedBottom;
      if (newTop > this.coveredBottom + 2) {
        this.gap = true;
        this.skipped++;
        return { ok: false, reason: 'gap' };
      }

      let added = 0;
      if (newTop + curH > this.coveredBottom) {
        const from = Math.max(0, this.coveredBottom - newTop);
        const addH = Math.round(newTop + curH - this.coveredBottom);
        if (addH > 0 && from < curH) {
          const content = cropBottom(canvas, this.fixedBottom);
          const piece = cropRows(content, from, addH);
          this.segments.push({ docY: this.coveredBottom, canvas: piece });
          this.coveredBottom += addH;
          this._appendDocSig(cur, from, addH);
          added = addH;
          this.frames++;
          this.history.push({ addH, delta: m.delta, docY: newTop, score: Math.round(m.score * 10) / 10, mode: 'append', top3, dir });
        }
      } else if (this.history.length < 200) {
        this.history.push({ addH: 0, delta: m.delta, docY: newTop, score: Math.round(m.score * 10) / 10, mode: newTop < this.coveredTop ? 'above-start' : 'covered', top3, dir });
      }

      this.lastDocY = newTop;
      this.lastShift = m.delta;
      this.lastAcceptedDelta = m.delta;
      this.lastSample = cur;
      return { ok: true, shift: m.delta, added, docY: newTop, score: m.score };
    }

    _appendDocSig(cur, from, addH) {
      const oldH = this.docSig.h;
      const newH = this.coveredBottom;
      if (newH <= oldH) return;
      let rows = this.docSig.rows;
      const capRows = Math.floor(rows.length / COLS);
      if (capRows < newH) {
        const cap = Math.min(65535, Math.max(newH, capRows * 2));
        const grown = new Uint8Array(cap * COLS);
        grown.set(rows);
        rows = grown;
        this.docSig.rows = rows;
      }
      const srcBase = from;
      for (let i = oldH; i < newH; i++) {
        const sr = Math.max(0, Math.min(cur.h - 1, srcBase + (i - oldH)));
        rows.set(cur.rows.subarray(sr * COLS, sr * COLS + COLS), i * COLS);
      }
      this.docSig.h = newH;
      this.docSig.hPx = this.coveredBottom;
      this.docSig.hash = 0;
    }

    height() { return this.coveredBottom - this.coveredTop; }

    render() {
      const total = this.height();
      const out = document.createElement('canvas');
      out.width = this.width;
      out.height = total;
      const ctx = out.getContext('2d', { willReadFrequently: true });
      const list = this.segments.slice().sort((a, b) => a.docY - b.docY);
      for (const s of list) {
        ctx.drawImage(s.canvas, 0, Math.round(s.docY - this.coveredTop));
      }
      return out;
    }

    finalCanvas() {
      const body = this.render();
      if (!this.footerCanvas) return body;
      const out = document.createElement('canvas');
      out.width = body.width;
      out.height = body.height + this.footerCanvas.height;
      const ctx = out.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(body, 0, 0);
      ctx.drawImage(this.footerCanvas, 0, body.height);
      return out;
    }
  }

  global.ScrollDocEngine = ScrollDocEngine;
  global.ScrollEngineDebug = {
    makeSig, matchSigs, matchDocSigs, detectFixedBottom, changedRatio,
    getLastDocMatch: () => lastDocMatchDiag,
    getLastFixedDiag: () => lastFixedDiag
  };
})(window);
