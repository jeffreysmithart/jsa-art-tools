/*
 * Value Study Lite: upload an image, simplify it to a few values, add a grid,
 * download. Uses the full app's color and processing code (js/color.js,
 * js/process.js), so a study here matches the same study in the full app.
 * Everything runs in the browser; the image is never sent anywhere.
 */
(function () {
  'use strict';
  const P = VST.process;
  const C = VST.color;

  const WORK_MAX = 1400; // preview processing size (long side, px), as in the full app
  const EXPORT_MAX = 2400; // download size
  const STORE_KEY = 'vst-lite-settings';
  const GRID_COLORS = { black: '0,0,0', white: '255,255,255', red: '226,56,56' };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const DEFAULTS = {
    tone: 'gray', // gray | color
    bands: 3, // 0 = all values, else 2..6
    split: 'fit', // fit | even
    blur: 0, // 0..100
    grid: { on: false, cols: 3, rows: 3, diag: false, color: 'black' },
  };
  const S = loadSettings();

  // The current image, at preview size
  const work = { el: null, name: '', w: 0, h: 0, lab0: null, lab: null, blurKey: null, hist: null, original: null, study: null, bands: null };
  let showOriginal = false;

  const view = $('#view');
  const vctx = view.getContext('2d');

  /* ---------- Settings (remembered in this browser when storage allows) ---------- */

  function loadSettings() {
    const s = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        if (saved.tone === 'gray' || saved.tone === 'color') s.tone = saved.tone;
        if ([0, 2, 3, 4, 5, 6].includes(saved.bands)) s.bands = saved.bands;
        if (saved.split === 'fit' || saved.split === 'even') s.split = saved.split;
        if (Number.isFinite(saved.blur)) s.blur = clamp(saved.blur, 0, 100);
        if (saved.grid && typeof saved.grid === 'object') {
          const g = saved.grid;
          s.grid.on = !!g.on;
          s.grid.diag = !!g.diag;
          if (Number.isFinite(g.cols)) s.grid.cols = clamp(g.cols | 0, 1, 24);
          if (Number.isFinite(g.rows)) s.grid.rows = clamp(g.rows | 0, 1, 24);
          if (GRID_COLORS[g.color]) s.grid.color = g.color;
        }
      }
    } catch (e) {
      /* storage unavailable: use defaults */
    }
    return s;
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
    } catch (e) {
      /* private mode or blocked storage: settings just aren't remembered */
    }
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  /* ---------- Loading an image ---------- */

  function loadFile(file) {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      toast("That file isn't an image. Try a JPG, PNG or WebP.", true);
      return;
    }
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => {
      URL.revokeObjectURL(url);
      work.el = el;
      work.name = (file.name || 'image').replace(/\.[^.]+$/, '');
      buildSource();
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      toast("This image couldn't be opened. Try saving it as a JPG or PNG first.", true);
    };
    el.src = url;
  }

  function sizeFor(w, h, max) {
    const s = Math.min(1, max / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
  }

  /** Draws the image at the given size and returns the canvas and its pixels. */
  function drawSource(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(work.el, 0, 0, w, h);
    return { canvas: c, rgba: ctx.getImageData(0, 0, w, h).data };
  }

  function buildSource() {
    const { w, h } = sizeFor(work.el.naturalWidth, work.el.naturalHeight, WORK_MAX);
    const { canvas, rgba } = drawSource(w, h);
    Object.assign(work, { w, h, original: canvas, lab0: P.computeLab(rgba, w * h), lab: null, blurKey: null, hist: null });
    work.study = document.createElement('canvas');
    work.study.width = w;
    work.study.height = h;
    view.width = w;
    view.height = h;
    $('#empty').hidden = true;
    $('#frame').hidden = false;
    $('#btn-original').disabled = false;
    $('#btn-download').disabled = false;
    renderStudy();
  }

  /* ---------- Study ---------- */

  function blurSigma(w, h) {
    return (S.blur / 100) * 0.02 * Math.max(w, h);
  }

  function ensureLab() {
    if (work.lab && work.blurKey === S.blur) return;
    work.lab = P.blurLab(work.lab0, work.w, work.h, blurSigma(work.w, work.h));
    work.blurKey = S.blur;
    work.hist = P.histogram(work.lab.L);
  }

  /** Where the values split, from this image's (squinted) values. */
  function thresholds(hist) {
    return S.split === 'even' ? P.evenThresholds(S.bands) : P.autoThresholds(hist, S.bands);
  }

  /**
   * Renders a study of `lab` into `out` (RGBA). Values are painted with each
   * area's average value, the full app's default. Returns band info or null.
   */
  function produceStudy(lab, hist, t, out) {
    const color = S.tone === 'color';
    if (!S.bands) {
      if (color) P.renderColor(lab, out);
      else P.renderGray(lab, out);
      return null;
    }
    const levels = P.bandLevels('average', S.bands, t, hist);
    const shares = P.renderValues(lab, t, levels, color, out);
    return levels.map((L, i) => ({ L, share: shares[i] }));
  }

  function renderStudy() {
    if (!work.lab0) return;
    ensureLab();
    const ctx = work.study.getContext('2d');
    const img = ctx.createImageData(work.w, work.h);
    work.bands = produceStudy(work.lab, work.hist, S.bands ? thresholds(work.hist) : null, img.data);
    ctx.putImageData(img, 0, 0);
    renderSwatches(work.bands);
    draw();
  }

  /* ---------- Drawing the view ---------- */

  function drawGrid(ctx, W, H, lineWidth) {
    const g = S.grid;
    if (!g.on) return;
    ctx.save();
    ctx.strokeStyle = `rgb(${GRID_COLORS[g.color]})`;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    const off = lineWidth % 2 ? 0.5 : 0;
    for (let c = 1; c < g.cols; c++) {
      const x = Math.round((W * c) / g.cols) + off;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let r = 1; r < g.rows; r++) {
      const y = Math.round((H * r) / g.rows) + off;
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    if (g.diag) {
      ctx.moveTo(0, 0);
      ctx.lineTo(W, H);
      ctx.moveTo(W, 0);
      ctx.lineTo(0, H);
    }
    ctx.stroke();
    ctx.strokeRect(lineWidth / 2, lineWidth / 2, W - lineWidth, H - lineWidth);
    ctx.restore();
  }

  /** Fits the canvas into the stage, keeping its shape. */
  function layout() {
    if (!work.w) return;
    const stage = $('#stage');
    const cs = getComputedStyle(stage);
    const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 28; // caption
    if (availW <= 0 || availH <= 0) return;
    const s = Math.min(availW / work.w, availH / work.h);
    view.style.width = `${Math.floor(work.w * s)}px`;
    view.style.height = `${Math.floor(work.h * s)}px`;
  }

  function draw() {
    if (!work.study) return;
    layout();
    vctx.drawImage(showOriginal ? work.original : work.study, 0, 0);
    // about one screen pixel wide, whatever size the canvas is shown at
    const shown = view.getBoundingClientRect().width || work.w;
    const dpr = window.devicePixelRatio || 1;
    drawGrid(vctx, work.w, work.h, Math.max(1, Math.round((work.w / shown) * Math.max(1, dpr / 1.5))));
    updateCaption();
  }

  function describe() {
    let text = S.tone === 'color' ? 'Color' : 'Grayscale';
    if (S.bands) text += ` · ${S.bands} values${S.bands === 2 ? ' (notan)' : ''}`;
    else text += ' · all values';
    if (S.blur) text += ' · squint';
    return text;
  }

  function updateCaption() {
    $('#caption').textContent = showOriginal ? 'Original' : describe();
    view.setAttribute('aria-label', showOriginal ? 'Original image' : `Value study: ${describe()}`);
  }

  function renderSwatches(bands) {
    const box = $('#swatches');
    box.innerHTML = '';
    $('#swatch-note').hidden = !bands;
    if (!bands) return;
    const top = Math.max(...bands.map((b) => b.share));
    bands.forEach((b) => {
      const el = document.createElement('div');
      el.className = 'swatch' + (b.share === top ? ' dominant' : '');
      const pct = Math.round(b.share * 100);
      const g = C.lToGray8(b.L);
      el.innerHTML =
        `<span class="pct">${pct}%</span>` +
        `<span class="track"><span class="bar" style="height:${Math.max(4, Math.round((b.share / (top || 1)) * 100))}%;background:rgb(${g},${g},${g})"></span></span>` +
        `<span class="v">${(b.L / 10).toFixed(1)}</span>`;
      el.title = `Value ${(b.L / 10).toFixed(1)} covers ${pct}% of the picture`;
      box.appendChild(el);
    });
  }

  new ResizeObserver(() => draw()).observe($('#stage'));

  /* ---------- Download ---------- */

  function downloadStudy() {
    if (!work.el) return;
    const btn = $('#btn-download');
    btn.disabled = true;
    btn.textContent = 'Preparing…';
    // let the button repaint before the heavy work
    setTimeout(() => {
      try {
        const { w, h } = sizeFor(work.el.naturalWidth, work.el.naturalHeight, EXPORT_MAX);
        const { rgba } = drawSource(w, h);
        const lab = P.blurLab(P.computeLab(rgba, w * h), w, h, blurSigma(w, h));
        const hist = P.histogram(lab.L);
        ensureLab();
        // same splits as the preview, so the download matches what's on screen
        const t = S.bands ? thresholds(work.hist) : null;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        const img = ctx.createImageData(w, h);
        produceStudy(lab, hist, t, img.data);
        ctx.putImageData(img, 0, 0);
        drawGrid(ctx, w, h, Math.max(2, Math.round(Math.max(w, h) / 900)));
        const suffix = S.bands ? `${S.bands}-values` : 'values';
        c.toBlob((blob) => {
          if (!blob) {
            toast("The download couldn't be made. Try a smaller image.", true);
          } else {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${work.name || 'study'}-${suffix}.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 4000);
          }
          resetDownload();
        }, 'image/png');
      } catch (e) {
        toast("The download couldn't be made. Try a smaller image.", true);
        resetDownload();
      }
    }, 30);
  }

  function resetDownload() {
    const btn = $('#btn-download');
    btn.disabled = !work.el;
    btn.textContent = 'Download study';
  }

  /* ---------- Controls ---------- */

  function setSeg(seg, attr, value) {
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset[attr] === String(value))));
  }

  function syncControls() {
    setSeg($('#tone-seg'), 'tone', S.tone);
    setSeg($('#bands-seg'), 'n', S.bands);
    setSeg($('#split-seg'), 'split', S.split);
    setSeg($('#grid-color-seg'), 'color', S.grid.color);
    $('#split-ctl').hidden = !S.bands;
    $('#blur').value = S.blur;
    $('#blur-out').textContent = S.blur ? String(S.blur) : 'Off';
    $('#grid-on').checked = S.grid.on;
    $('#grid-cols').value = S.grid.cols;
    $('#grid-rows').value = S.grid.rows;
    $('#grid-diag').checked = S.grid.diag;
    $('#btn-original').setAttribute('aria-pressed', String(showOriginal));
    $('#btn-original').textContent = showOriginal ? 'Show study' : 'Show original';
  }

  function changed(rerender) {
    saveSettings();
    syncControls();
    if (rerender) renderStudy();
    else draw();
  }

  function onSeg(id, attr, apply) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) apply(b.dataset[attr]);
    });
  }
  onSeg('#tone-seg', 'tone', (v) => { S.tone = v; changed(true); });
  onSeg('#bands-seg', 'n', (v) => setBands(+v));
  onSeg('#split-seg', 'split', (v) => { S.split = v; changed(true); });
  onSeg('#grid-color-seg', 'color', (v) => { S.grid.color = v; S.grid.on = true; changed(false); });

  function setBands(n) {
    S.bands = n;
    showOriginal = false;
    changed(true);
  }

  $('#blur').addEventListener('input', (e) => {
    S.blur = +e.target.value;
    changed(true);
  });

  $('#grid-on').addEventListener('change', (e) => { S.grid.on = e.target.checked; changed(false); });
  $('#grid-diag').addEventListener('change', (e) => { S.grid.diag = e.target.checked; S.grid.on = true; changed(false); });
  ['#grid-cols', '#grid-rows'].forEach((id) => {
    $(id).addEventListener('input', (e) => {
      const v = parseInt(e.target.value, 10);
      if (!Number.isFinite(v)) return; // still typing
      S.grid[id === '#grid-cols' ? 'cols' : 'rows'] = clamp(v, 1, 24);
      S.grid.on = true;
      saveSettings();
      $('#grid-on').checked = true;
      draw();
    });
    $(id).addEventListener('change', () => syncControls());
  });

  function toggleOriginal() {
    if (!work.el) return;
    showOriginal = !showOriginal;
    syncControls();
    draw();
  }
  $('#btn-original').addEventListener('click', toggleOriginal);
  $('#btn-download').addEventListener('click', downloadStudy);

  ['#file', '#file-top'].forEach((id) => {
    $(id).addEventListener('change', (e) => {
      loadFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });
  });

  /* Drop anywhere on the page */
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    $('#drop-hint').hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('#drop-hint').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('#drop-hint').hidden = true;
    loadFile(e.dataTransfer.files[0]);
  });

  /* Paste an image */
  window.addEventListener('paste', (e) => {
    const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
    const item = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    loadFile(item.getAsFile());
  });

  /* Keyboard: 0 and 2–6 values, G grid, V original */
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === '0' || (k >= '2' && k <= '6')) setBands(+k);
    else if (k === 'g') { S.grid.on = !S.grid.on; changed(false); }
    else if (k === 'v') toggleOriginal();
    else return;
    e.preventDefault();
  });

  /* ---------- Toast ---------- */

  let toastTimer = 0;
  function toast(msg, error) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.toggle('error', !!error);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
  }

  syncControls();

  // for tests
  VST.lite = { state: S, work };
})();
