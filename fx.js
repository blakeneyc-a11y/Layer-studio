// Ways for a layer to come and go. Each effect is a drawing of the layer at "h", how far gone it is: 0 is all there, 1 is gone.
// Playing h backwards brings the layer back, so every effect works both ways. Everything is plain 2D canvas, which all phones can do.
window.layerFx = (() => {
  const LIST = [['fade', 'Fade'], ['xray', 'X-ray'], ['dissolve', 'Dissolve'], ['burn', 'Burn'], ['wipe', 'Wipe'], ['spot', 'Spotlight'], ['melt', 'Melt'], ['pixels', 'Pixels'], ['glitch', 'Glitch'], ['fall', 'Fall'], ['any', 'Surprise me']];
  const REAL = LIST.map(x => x[0]).filter(k => k !== 'fade' && k !== 'any'), clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), ease = v => { v = clamp(v); return v * v * (3 - 2 * v); };
  const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const rnd = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

  /* cloudy noise that tiles, evened out so that a threshold of .3 always removes 30% of it */
  const S = 256, LEVELS = 8192; let clouds = null, grain = null;
  function noise(cells) {
    const f = new Float32Array(S * S); let amp = 1;
    for (const c of cells) { for (let y = 0; y < S; y++) { const v = y * c / S, y0 = v | 0, fy = ease(v - y0); for (let x = 0; x < S; x++) { const u = x * c / S, x0 = u | 0, fx = ease(u - x0), g = (i, j) => rnd((i % c) + (j % c) * 57 + c * 131); f[y * S + x] += amp * ((g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy); } } amp *= .55; }
    const order = Float32Array.from(f).sort(), out = new Float32Array(S * S); for (let i = 0; i < f.length; i++) { let a = 0, b = order.length; while (a < b) { const m = (a + b) >> 1; if (order[m] < f[i]) a = m + 1; else b = m; } out[i] = a / order.length; } return out;
  }

  /* get a layer ready. part: {img, x, y, w, h} in picture units; size: the whole picture; k: canvas pixels for each picture unit */
  function make(part, size, k, key) {
    const c = sheet(size.w * k, size.h * k), src = sheet(part.w * k, part.h * k), sx = src.getContext('2d', { willReadFrequently: false }); sx.imageSmoothingQuality = 'high'; sx.drawImage(part.img, 0, 0, src.width, src.height);
    const q = Math.min(1, 420 / Math.max(src.width, src.height)), low = sheet(src.width * q, src.height * q), lx = low.getContext('2d', { willReadFrequently: true }); lx.drawImage(src, 0, 0, low.width, low.height);
    const d = lx.getImageData(0, 0, low.width, low.height), a = d.data, W = low.width, H = low.height; let x0 = W, y0 = H, x1 = 0, y1 = 0; // where the layer really has something in it
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a[(y * W + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < x0) { x0 = y0 = 0; x1 = W - 1; y1 = H - 1; }
    const X = part.x * k, Y = part.y * k, fx = { c, x: c.getContext('2d'), src, X, Y, key, seed: 1 + Math.random() * 900 | 0, box: { x: X + x0 / q, y: Y + y0 / q, w: (x1 - x0 + 1) / q, h: (y1 - y0 + 1) / q }, k };
    fx.area = { x: fx.box.x / k, y: fx.box.y / k, w: fx.box.w / k, h: fx.box.h / k };
    if (key === 'xray') { // a cold negative in which seams, folds and edges glow
      const o = lx.createImageData(W, H), b = o.data, L = (i) => (a[i] * .3 + a[i + 1] * .59 + a[i + 2] * .11) * a[i + 3] / 255;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (!a[i + 3]) continue; const r = x < W - 1 ? i + 4 : i, u = y < H - 1 ? i + W * 4 : i, e = clamp((Math.abs(L(i) - L(r)) + Math.abs(L(i) - L(u))) / 46), v = clamp((1 - L(i) / 255) * .5 + e * .9); b[i] = 8 + 200 * v; b[i + 1] = 62 + 185 * v; b[i + 2] = 128 + 127 * v; b[i + 3] = a[i + 3] * (.5 + .45 * v); }
      lx.putImageData(o, 0, 0); fx.neg = low;
    }
    if (key === 'glitch') fx.tints = ['#ff2e55', '#19e0ff'].map(t => { const g = sheet(W, H), gx = g.getContext('2d'); gx.drawImage(src, 0, 0, W, H); gx.globalCompositeOperation = 'source-in'; gx.fillStyle = t; gx.fillRect(0, 0, W, H); return g; });
    if (key === 'dissolve' || key === 'burn') {
      clouds = clouds || noise([4, 9, 21]); grain = grain || noise([45, 90]); const m = Math.min(1, 440 / Math.max(fx.box.w, fx.box.h)), w = Math.max(1, Math.round(fx.box.w * m)), h = Math.max(1, Math.round(fx.box.h * m)), burn = key === 'burn', mix = burn ? .06 : .6, down = burn ? .3 : 0, step = Math.min(1, 250 / Math.max(w, h)), raw = new Uint16Array(w * h), sum = new Float64Array(LEVELS), ox = fx.seed * 7.3, oy = fx.seed * 13.7;
      for (let y = 0; y < h; y++) { const v = y * step + oy, y0 = Math.floor(v), fy = v - y0, r0 = (y0 & 255) * S, r1 = ((y0 + 1) & 255) * S, ly = Math.min(H - 1, ((fx.box.y - Y + (y + .5) * fx.box.h / h) * q) | 0); for (let x = 0; x < w; x++) { const u = x * step + ox, x0 = Math.floor(u), gx = u - x0, c0 = x0 & 255, c1 = (x0 + 1) & 255, at = t => (t[r0 + c0] * (1 - gx) + t[r0 + c1] * gx) * (1 - fy) + (t[r1 + c0] * (1 - gx) + t[r1 + c1] * gx) * fy;
        const n = raw[y * w + x] = (clamp((at(clouds) * (1 - mix) + at(grain) * mix) * (1 - down) + down * (1 - y / h)) * (LEVELS - 1)) | 0; const lx2 = Math.min(W - 1, ((fx.box.x - X + (x + .5) * fx.box.w / w) * q) | 0); if (a[(ly * W + lx2) * 4 + 3] > 24) sum[n]++; } }
      let t = 0; for (let i = 0; i < LEVELS; i++) { t += sum[i]; sum[i] = t; } for (let i = 0; i < raw.length; i++) raw[i] = t ? sum[raw[i]] / t * (LEVELS - 1) : raw[i];
      fx.field = raw; fx.mask = sheet(w, h); fx.mx = fx.mask.getContext('2d', { willReadFrequently: true }); fx.data = fx.mx.createImageData(w, h); fx.bits = new Uint32Array(fx.data.data.buffer); fx.lut = new Uint32Array(LEVELS); if (burn) { fx.hot = sheet(w, h); fx.hx = fx.hot.getContext('2d', { willReadFrequently: true }); fx.heat = fx.hx.createImageData(w, h); fx.hbits = new Uint32Array(fx.heat.data.buffer); fx.hlut = new Uint32Array(LEVELS); }
    }
    return fx;
  }

  const whole = f => f.x.drawImage(f.src, f.X, f.Y);
  const DRAW = {
    fade(f, h) { f.x.globalAlpha = 1 - h; whole(f); },
    xray(f, h, b) { // a bright line passes down; behind it the layer is a fading negative
      const x = f.x, band = b.h * .34, line = b.y + h * (b.h + band), top = line - band, W = f.c.width, H = f.c.height;
      x.save(); x.beginPath(); x.rect(0, top, W, band); x.clip(); x.drawImage(f.neg, f.X, f.Y, f.src.width, f.src.height); const g = x.createLinearGradient(0, top, 0, line); g.addColorStop(0, '#000'); g.addColorStop(.75, 'rgba(0,0,0,.12)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.globalCompositeOperation = 'destination-out'; x.fillStyle = g; x.fillRect(0, top, W, band); x.restore();
      x.save(); x.beginPath(); x.rect(0, line, W, Math.max(0, H - line)); x.clip(); whole(f); x.restore();
      if (line < b.y + b.h && h > 0) { const t = Math.max(1, b.h * .004), glow = b.h * .035, l = b.x - b.w * .06, w = b.w * 1.12, e = x.createLinearGradient(l, 0, l + w, 0); e.addColorStop(0, 'rgba(150,235,255,0)'); e.addColorStop(.15, 'rgba(150,235,255,1)'); e.addColorStop(.85, 'rgba(150,235,255,1)'); e.addColorStop(1, 'rgba(150,235,255,0)'); const v = x.createLinearGradient(0, line - glow, 0, line + glow); v.addColorStop(0, 'rgba(90,210,255,0)'); v.addColorStop(.5, 'rgba(120,225,255,.55)'); v.addColorStop(1, 'rgba(90,210,255,0)'); x.save(); x.globalCompositeOperation = 'source-atop'; x.fillStyle = v; x.fillRect(l, line - glow, w, glow * 2); x.restore(); x.fillStyle = e; x.fillRect(l, line - t, w, t * 2); }
    },
    dissolve(f, h) { mask(f, h, .07); },
    burn(f, h) { mask(f, h, .012); f.x.globalCompositeOperation = 'source-atop'; f.x.drawImage(f.hot, f.box.x, f.box.y, f.box.w, f.box.h); },
    wipe(f, h, b) { const x = f.x, s = .22, t = h * (1 + s) - s, g = x.createLinearGradient(b.x, b.y, b.x + b.w * .35, b.y + b.h); whole(f); g.addColorStop(clamp(t), 'rgba(0,0,0,' + (t < 0 ? clamp(-t / s) : 0) + ')'); g.addColorStop(clamp(t + s), 'rgba(0,0,0,' + (t + s > 1 ? clamp((1 - t) / s) : 1) + ')'); x.globalCompositeOperation = 'destination-in'; x.fillStyle = g; x.fillRect(0, 0, f.c.width, f.c.height); },
    spot(f, h, b) { // an opening that grows from the middle, with a lit rim
      const x = f.x, cx = b.x + b.w / 2, cy = b.y + b.h / 2, R = Math.hypot(b.w, b.h) / 2 * 1.12, r = R * h; whole(f); if (r < 1) return; const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, '#000'); g.addColorStop(.9, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.globalCompositeOperation = 'destination-out'; x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
      x.globalCompositeOperation = 'source-atop'; const w = R * .05, e = x.createRadialGradient(cx, cy, Math.max(0, r - w), cx, cy, r + w); e.addColorStop(0, 'rgba(255,244,214,0)'); e.addColorStop(.5, 'rgba(255,244,214,.75)'); e.addColorStop(1, 'rgba(255,244,214,0)'); x.fillStyle = e; x.beginPath(); x.arc(cx, cy, r + w, 0, 7); x.fill();
    },
    melt(f, h) { const b = f.box, n = 54, w = b.w / n, far = f.c.height - b.y; let lag = rnd(f.seed); for (let i = 0; i < n; i++) { lag = clamp(lag + (rnd(f.seed + i * 3.7) - .5) * .5); const d = clamp(h * 1.6 - lag * .6), x = b.x + i * w, drop = d * d * far * 1.05; f.x.globalAlpha = 1 - ease((d - .55) / .45); if (f.x.globalAlpha) f.x.drawImage(f.src, x - f.X, b.y - f.Y, w + 1, b.h, x, b.y + drop, w + 1, b.h * (1 + d * .35)); } },
    pixels(f, h) { const b = f.box, size = Math.max(1, ease(h * 1.25) * b.w / 9), s = sheet(Math.ceil(b.w / size), Math.ceil(b.h / size)), sx = s.getContext('2d'); if (size < 1.5) { f.x.globalAlpha = 1; whole(f); return; } sx.imageSmoothingQuality = 'high'; sx.drawImage(f.src, b.x - f.X, b.y - f.Y, b.w, b.h, 0, 0, b.w / size, b.h / size); if (h > .4) for (let j = 0; j < s.height; j++) for (let i = 0; i < s.width; i++) { const g = clamp(((h - .4) / .6 * 1.15 - rnd(f.seed + i * 7.3 + j * 91.7)) / .15); if (g) { sx.globalCompositeOperation = 'destination-out'; sx.globalAlpha = g; sx.fillRect(i, j, 1, 1); } } f.x.imageSmoothingEnabled = false; f.x.drawImage(s, 0, 0, s.width, s.height, b.x, b.y, s.width * size, s.height * size); f.x.imageSmoothingEnabled = true; },
    glitch(f, h) { // strips slide from place to place. The pace comes from the transition, so a long one moves slowly
      const b = f.box, x = f.x, n = 22, u = h * 20, s0 = Math.floor(u), m = ease((u - s0) * 1.6), amp = Math.sin(Math.PI * clamp(h)) * b.w * .2, sy = b.h / n, r = f.tints[0].width / f.src.width, place = (i, s) => rnd(s * 1.7 + i * 13.1) > .45 ? (rnd(s + i * 3.3) - .5) * 2 * amp : 0;
      for (let i = 0; i < n; i++) { const left = 1 - clamp(((h - .15) / .85 * 1.1 - rnd(f.seed + i * 5.1)) / .1); if (left <= 0) continue; const y = b.y + i * sy, off = place(i, s0) * (1 - m) + place(i, s0 + 1) * m, a = [b.x - f.X, y - f.Y, b.w, sy + 1]; if (amp > 1) f.tints.forEach((g, j) => { x.globalAlpha = .5 * left; x.drawImage(g, ...a.map(v => v * r), b.x + off + (j ? 1 : -1) * amp * .22, y, b.w, sy + 1); }); x.globalAlpha = left; x.drawImage(f.src, ...a, b.x + off, y, b.w, sy + 1); } },
    fall(f, h) { const b = f.box, x = f.x, cx = b.x + b.w / 2, cy = b.y + b.h / 2, side = f.seed % 2 ? 1 : -1, lift = Math.sin(Math.min(1, h * 5) * Math.PI) * b.h * .03; x.globalAlpha = 1 - ease((h - .75) / .25); x.translate(cx + side * h * b.w * .12, cy - lift + h * h * (f.c.height - b.y) * 1.05); x.rotate(side * h * .32); x.translate(-cx, -cy); whole(f); }
  };
  function mask(f, h, soft) { // keep what is still to go; for burning, colour the edge that is about to. Colours are worked out once for each level, so a frame is only a lookup
    const t = h * (1 + 2 * soft) - soft, n = f.field.length, top = f.hlut ? .11 : 0, rim = top * Math.min(1, h * 12, (1 - h) * 12 + .25);
    for (let i = 0; i < LEVELS; i++) { const d = i / (LEVELS - 1) - t; f.lut[i] = Math.round(255 * clamp(d / soft + .5)) << 24 >>> 0; if (top) { const e = rim > 0 ? clamp(1 - d / rim) : 0; f.hlut[i] = (Math.round(255 * Math.min(1, e * 1.5)) << 24 | Math.round(90 * e ** 8) << 16 | Math.round(20 + 200 * e * e * e) << 8 | Math.round(90 + 165 * e)) >>> 0; } }
    for (let i = 0; i < n; i++) f.bits[i] = f.lut[f.field[i]]; f.mx.putImageData(f.data, 0, 0); if (top) { for (let i = 0; i < n; i++) f.hbits[i] = f.hlut[f.field[i]]; f.hx.putImageData(f.heat, 0, 0); }
    whole(f); const b = f.box, c = f.x; c.globalCompositeOperation = 'destination-in'; c.imageSmoothingQuality = 'high'; c.drawImage(f.mask, b.x, b.y, b.w, b.h);
  }
  function paint(f, h, group, now) { const x = f.x; x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, f.c.width, f.c.height); const g = group ? { x: group.x * f.k, y: group.y * f.k, w: group.w * f.k, h: group.h * f.k } : f.box; (DRAW[f.key] || DRAW.fade)(f, clamp(h), g, now || 0); }
  return { LIST, has: k => LIST.some(x => x[0] === k), name: k => (LIST.find(x => x[0] === k) || LIST[0])[1], pick: k => k === 'any' ? REAL[Math.random() * REAL.length | 0] : k, make, paint };
})();
