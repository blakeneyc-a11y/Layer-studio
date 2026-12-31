'use strict';
/* Difference engine. The page starts it as a Web Worker from
   this function's own text, so it needs no second download; Node can load it for tests.
   src  = the picture the layer is lifted from (jacket on)
   base = the picture the layer will sit on (jacket off)
   Both are RGBA Uint8 arrays of w*h pixels. Nothing here invents pixels: the
   result is colour + transparency solved from the two pictures. */
function layerCore(self, module) {

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

/* ---------- small image helpers ---------- */
/* Local means without storing them for the whole picture: fill() gives K values for a pixel,
   use() receives their mean over the (2r+1)^2 window round each pixel, row by row. */
function windows(w, h, r, K, fill, use) {
  const rows = 2 * r + 1, ring = Array.from({ length: rows }, () => new Float32Array(w * K)), col = new Float64Array(w * K);
  const f = new Float64Array(K), s = new Float64Array(K), m = new Float64Array(K); let have = 0;
  const load = (y, sign) => { const R = ring[y % rows];
    if (sign > 0) for (let x = 0, o = 0; x < w; x++) { fill(y * w + x, f); for (let k = 0; k < K; k++, o++) { R[o] = f[k]; col[o] += R[o]; } }
    else for (let o = 0; o < R.length; o++) col[o] -= R[o]; have += sign; };
  for (let y = 0; y < r && y < h; y++) load(y, 1);
  for (let y = 0; y < h; y++) {
    if (y - r - 1 >= 0) load(y - r - 1, -1); if (y + r < h) load(y + r, 1);
    s.fill(0); let n = 0; for (let x = 0; x < r && x < w; x++, n++) for (let k = 0; k < K; k++) s[k] += col[x * K + k];
    for (let x = 0; x < w; x++) {
      if (x - r - 1 >= 0) { for (let k = 0; k < K; k++) s[k] -= col[(x - r - 1) * K + k]; n--; }
      if (x + r < w) { for (let k = 0; k < K; k++) s[k] += col[(x + r) * K + k]; n++; }
      for (let k = 0; k < K; k++) m[k] = s[k] / (n * have); use(y * w + x, m);
    }
  }
}
function distance(mask, w, h, cap) {              // chamfer distance (px*3) to the nearest set pixel
  const d = new Uint16Array(w * h), F = 65000;
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : F;
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) {
    let v = d[i]; if (!v) continue;
    if (x) v = Math.min(v, d[i - 1] + 3);
    if (y) { v = Math.min(v, d[i - w] + 3); if (x) v = Math.min(v, d[i - w - 1] + 4); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4); }
    d[i] = Math.min(v, F);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1, i = y * w + x; x >= 0; x--, i--) {
    let v = d[i]; if (!v) continue;
    if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
    if (y < h - 1) { v = Math.min(v, d[i + w] + 3); if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4); if (x) v = Math.min(v, d[i + w - 1] + 4); }
    d[i] = Math.min(v, F);
  }
  return d;
}
function components(mask, w, h) {                 // 8-connected labels, plus size and box of each
  const lab = new Int32Array(w * h), stack = new Int32Array(w * h), info = [null]; let n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || lab[i]) continue;
    let sp = 0, area = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; stack[sp++] = i; lab[i] = ++n;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p / w) | 0; area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const q = Y * w + X; if (mask[q] && !lab[q]) { lab[q] = n; stack[sp++] = q; }
      }
    }
    info.push({ id: n, area, x0, y0, x1, y1, seed: i });
  }
  return { lab, info };
}

/* ---------- how noisy are the parts that did not change ---------- */
function blockNoise(A, B, w, h) {
  const bs = 16, v = [];
  for (let y = 0; y + bs <= h; y += bs) for (let x = 0; x + bs <= w; x += bs) {
    let s = 0;
    for (let j = 0; j < bs; j += 2) for (let i = 0; i < bs; i += 2) {
      const p = ((y + j) * w + x + i) * 4;
      s += Math.max(Math.abs(A[p] - B[p]), Math.abs(A[p + 1] - B[p + 1]), Math.abs(A[p + 2] - B[p + 2]));
    }
    v.push(s / (bs * bs / 4));
  }
  v.sort((a, b) => a - b);
  return v.length ? v[(v.length * .3) | 0] : 0;
}

/* ---------- things that only slid a few pixels (cloth, hair) ----------
   Grid of patches; each changed patch looks for the same patch nearby in base. */
function localMovement(A, B, w, h, noise, reach) {
  const step = 8, half = 16, gw = Math.ceil(w / step), gh = Math.ceil(h / step);
  const fx = new Float32Array(gw * gh), fy = new Float32Array(gw * gh), ok = new Uint8Array(gw * gh);
  const sad = (cx, cy, dx, dy, st, lim) => {
    let s = 0, n = 0;
    for (let j = -half; j < half; j += st) {
      const y = cy + j, Y = y + dy; if (y < 0 || Y < 0 || y >= h || Y >= h) continue;
      for (let i = -half; i < half; i += st) {
        const x = cx + i, X = x + dx; if (x < 0 || X < 0 || x >= w || X >= w) continue;
        const p = (y * w + x) * 4, q = (Y * w + X) * 4;
        s += Math.abs(A[p] - B[q]) + Math.abs(A[p + 1] - B[q + 1]) + Math.abs(A[p + 2] - B[q + 2]); n += 3;
      }
      if (s > lim * n * 4 && n > 200) return s / n;
    }
    return n ? s / n : 1e9;
  };
  let any = 0;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const cx = gx * step + 4, cy = gy * step + 4, g = gy * gw + gx;
    const s0 = sad(cx, cy, 0, 0, 3, 1e9); if (s0 < noise * 2 + 1 || s0 > 60) continue;
    let b = s0, bx = 0, by = 0;
    for (let dy = -reach; dy <= reach; dy += 2) for (let dx = -reach; dx <= reach; dx += 2) {
      const s = sad(cx, cy, dx, dy, 3, b); if (s < b) { b = s; bx = dx; by = dy; }
    }
    const x0 = bx, y0 = by;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) {
      const s = sad(cx, cy, x0 + dx, y0 + dy, 3, b); if (s < b) { b = s; bx = x0 + dx; by = y0 + dy; }
    }
    if ((bx || by) && b < s0 * .62 && b < noise * 3 + 5) { ok[g] = 1; fx[g] = bx; fy[g] = by; any++; }
  }
  if (!any) return null;
  // a moved patch must agree with its neighbours, otherwise it is a coincidence
  const keep = new Uint8Array(gw * gh); let kept = 0;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const g = gy * gw + gx; if (!ok[g]) continue; let a = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const X = gx + i, Y = gy + j; if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue; const q = Y * gw + X;
      if (ok[q] && Math.abs(fx[q] - fx[g]) <= 2 && Math.abs(fy[q] - fy[g]) <= 2) a++;
    }
    if (a >= 9) { keep[g] = 1; kept++; }
  }
  if (!kept) return null;
  // carry the movement on to patches at the object's rim, where part of the patch is covered or in shadow:
  // compare pattern (correlation), not brightness
  const L = X => { const o = new Float32Array(w * h); for (let i = 0; i < o.length; i++) o[i] = (X[i * 4] + 2 * X[i * 4 + 1] + X[i * 4 + 2]) / 4; return o; };
  const la = L(A), lb = L(B), rr = 5;
  const match = (cx, cy, dx, dy) => {
    let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (let j = -rr; j <= rr; j++) for (let i = -rr; i <= rr; i++) {
      const x = cx + i, y = cy + j, X = x + dx, Y = y + dy; if (x < 0 || y < 0 || x >= w || y >= h || X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const u = la[y * w + x], v = lb[Y * w + X]; n++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v;
    }
    if (n < 60) return null; const va = aa / n - (a / n) ** 2, vb = bb / n - (b / n) ** 2, c = ab / n - a * b / n / n;
    return { va, vb, r: c / Math.sqrt(va * vb + 1e-3), g: c / (vb + 1e-3) };
  };
  const dead = new Uint8Array(gw * gh);
  for (let it = 0; it < 8; it++) {
    const add = [];
    for (let gy = 1; gy < gh - 1; gy++) for (let gx = 1; gx < gw - 1; gx++) {
      const g = gy * gw + gx; if (keep[g] || dead[g] > 2) continue; let n = 0, sx = 0, sy = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = g + j * gw + i; if (keep[q]) { n++; sx += fx[q]; sy += fy[q]; } }
      if (!n) continue; const cx = gx * step + 4, cy = gy * step + 4; sx = Math.round(sx / n); sy = Math.round(sy / n);
      const z = match(cx, cy, 0, 0); if (!z) continue; const floor = (2 * noise + 2) ** 2;
      if (z.va < floor) { if (n >= 4 && z.vb < floor) add.push([g, sx, sy]); else dead[g]++; continue; }
      let b = -1, bx = 0, by = 0, bg = 0;
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) { const m = match(cx, cy, sx + i, sy + j); if (!m) continue; const v = m.r - .015 * Math.hypot(i, j); if (v > b) { b = v; bx = sx + i; by = sy + j; bg = m.g; } }
      if (b > .72 && b > z.r + .02 && bg > .3 && bg < 1.35) add.push([g, bx, by]); else dead[g]++;
    }
    if (!add.length) break; for (const [g, x, y] of add) { keep[g] = 1; fx[g] = x; fy[g] = y; kept++; }
  }
  // cloth moves in patches with some body; a thin strip is usually one outline replacing another, which is a real change
  const non = new Uint8Array(gw * gh); for (let i = 0; i < non.length; i++) non[i] = keep[i] ? 0 : 1;
  const deep = distance(non, gw, gh), { lab, info } = components(keep, gw, gh), best = new Uint16Array(info.length);
  for (let i = 0; i < lab.length; i++) if (deep[i] > best[lab[i]]) best[lab[i]] = deep[i];
  const strip = new Uint8Array(gw * gh); for (let i = 0; i < lab.length; i++) if (keep[i] && best[lab[i]] < 10) { keep[i] = 0; strip[i] = 1; }
  return { step, gw, gh, fx, fy, keep, strip };
}

/* ---------- main detection ---------- */
function detect(src, base, w, h, opt, tick) {
  tick = tick || (() => {});
  const N = w * h, sens = Math.pow(2, -(opt.sens || 0) / 2), px = opt.px || Math.max(1, Math.min(w, h) / 1500);
  const noise = opt.noise == null ? blockNoise(src, base, w, h) : opt.noise, n1 = Math.max(noise, .25);
  const tHi = Math.max(1.5, 5.5 * n1 * sens + 1), tLo = Math.max(1, 4 * n1 * sens + .4);
  tick('Checking what only moved', .1);

  // A = src, G = base with small slides undone (used for judging only, never exported)
  let G = base, moved = null, strip = null;
  if (opt.move !== false) {
    const m = localMovement(src, base, w, h, noise, Math.round(8 * px / 2) * 2);
    if (m) {
      strip = i => m.strip[((i / w | 0) / m.step | 0) * m.gw + ((i % w) / m.step | 0)];
      moved = new Uint8Array(N); G = new Uint8ClampedArray(base);
      // for each pixel try the slides of nearby patches, keep the one that explains it best
      for (let y = 0; y < h; y++) { const gy = (y / m.step) | 0; for (let x = 0; x < w; x++) {
        const gx = (x / m.step) | 0, i = y * w + x, p = i * 4; let best = -1, bs = 1e9;
        for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
          const X = gx + k, Y = gy + j; if (X < 0 || Y < 0 || X >= m.gw || Y >= m.gh) continue;
          const g = Y * m.gw + X; if (!m.keep[g]) continue;
          const qx = x + m.fx[g], qy = y + m.fy[g]; if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          let s = 0;
          for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
            const P = clamp(y + b, 0, h - 1) * w + clamp(x + a, 0, w - 1), Q = clamp(qy + b, 0, h - 1) * w + clamp(qx + a, 0, w - 1);
            s += Math.abs(src[P * 4] - base[Q * 4]) + Math.abs(src[P * 4 + 1] - base[Q * 4 + 1]) + Math.abs(src[P * 4 + 2] - base[Q * 4 + 2]);
          }
          if (s < bs) { bs = s; best = (qy * w + qx) * 4; }
        }
        if (best >= 0) {                                                  // must beat staying put
          let s = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const P = (clamp(y + b, 0, h - 1) * w + clamp(x + a, 0, w - 1)) * 4; s += Math.abs(src[P] - base[P]) + Math.abs(src[P + 1] - base[P + 1]) + Math.abs(src[P + 2] - base[P + 2]); }
          if (s <= bs) best = -1;
        }
        if (best >= 0) { moved[i] = 1; G[p] = base[best]; G[p + 1] = base[best + 1]; G[p + 2] = base[best + 2]; }
      } }
    }
  }
  tick('Comparing every pixel', .3);

  // signed difference per channel; inside moved cloth, allow a one-pixel slack
  const D = [0, 1, 2].map(() => new Int16Array(N)), d = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = i * 4; let m = 0;
    for (let c = 0; c < 3; c++) {
      let v = src[p + c] - G[p + c];
      if (moved && moved[i] && v) {
        let lo = 255, hi = 0, lo2 = 255, hi2 = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
          const q = (clamp(y + b, 0, h - 1) * w + clamp(x + a, 0, w - 1)) * 4 + c, g = G[q], s = src[q];
          if (g < lo) lo = g; if (g > hi) hi = g; if (s < lo2) lo2 = s; if (s > hi2) hi2 = s;
        }
        const e1 = src[p + c] < lo ? src[p + c] - lo : src[p + c] > hi ? src[p + c] - hi : 0;
        const e2 = G[p + c] < lo2 ? lo2 - G[p + c] : G[p + c] > hi2 ? hi2 - G[p + c] : 0;
        v = Math.abs(e1) < Math.abs(e2) ? e1 : e2;
      }
      D[c][i] = v; v = Math.abs(v); if (v > m) m = v;
    }
    d[i] = m;
  }
  const changed = new Uint8Array(N), sm = new Float32Array(N);
  windows(w, h, 1, 3, (i, f) => { f[0] = D[0][i]; f[1] = D[1][i]; f[2] = D[2][i]; }, (i, m) => {
    const s = Math.max(Math.abs(m[0]), Math.abs(m[1]), Math.abs(m[2])); sm[i] = s; if (d[i] > tHi || s > tLo) changed[i] = 1; });
  { const { lab, info } = components(changed, w, h), min = 60 * px * px;
    for (let i = 0; i < N; i++) if (lab[i] && info[lab[i]].area < min) changed[i] = 0; }
  tick('Telling shadow from object', .45);

  // local "is this the same surface, only darker?" test: src ≈ gain * base in a small window
  const R = 2, kind = new Uint8Array(N);          // 1 clearly object, 2 clearly shading, 0 unsure
  const gain = new Float32Array(N), rel = new Uint8Array(N), rough = new Uint8Array(N), bright = new Uint8Array(N);
  const LUM = (X, p) => (X[p] + 2 * X[p + 1] + X[p + 2]) / 4;
  windows(w, h, R, 9, (i, f) => { const p = i * 4, a = LUM(src, p), b = LUM(G, p); f[0] = a * b; f[1] = b * b; f[2] = a * a; for (let c = 0; c < 3; c++) { f[3 + c] = src[p + c]; f[6 + c] = G[p + c]; } }, (i, m) => {
    const g = m[0] / Math.max(m[1], 1), res = Math.sqrt(Math.max(0, m[2] - g * m[0])), mb = Math.sqrt(m[1]);
    let lo = 1e9, hi = 0; for (let c = 3; c < 6; c++) { const k = (m[c] + 4) / (m[c + 3] + 4); if (k < lo) lo = k; if (k > hi) hi = k; }
    const r = hi / lo, tol = 2.2 * n1 + 1.5 + .035 * mb; gain[i] = g; rel[i] = Math.min(255, r * 100); bright[i] = mb;
    rough[i] = res < tol ? 0 : res < 3 * tol + 4 ? 1 : 2;               // how badly "same surface, darker" fits
    // between two near-black surfaces ratios mean little, so only a clear step up in brightness counts there
    if (changed[i] && (rough[i] === 2 || (mb < 70 ? g > 1.35 && mb * (g - 1) > 4 * n1 + 8 : g < .42 || g > 1.35 || r > 1.45))) kind[i] = 1;
  });
  tick('Finding the outline', .6);

  // seeds. 1 = object, 2 = not object
  const seed = new Uint8Array(N);
  { const nk = new Uint8Array(N); for (let i = 0; i < N; i++) nk[i] = kind[i] === 1 ? 0 : 1;
    const e = distance(nk, w, h); for (let i = 0; i < N; i++) if (e[i] > 3 * R) seed[i] = 1; }
  // colours the object is known to have (brightness x two hue axes); a "hole" in one of these is likely a coincidence
  const q17 = v => clamp(Math.round(v / 6) + 8, 0, 16);
  const bin = p => (((src[p] + 2 * src[p + 1] + src[p + 2]) >> 6) * 17 + q17(src[p] - src[p + 1])) * 17 + q17(src[p + 2] - src[p + 1]);
  const typ = new Uint8Array(4624), learn = () => {
    const hist = new Float32Array(4624); let nO = 0;
    for (let i = 0; i < N; i++) if (seed[i] === 1) { hist[bin(i * 4)]++; nO++; }
    for (let r = 0; r < 16; r++) for (let g = 0; g < 17; g++) for (let b = 0; b < 17; b++) {
      let s = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const x = r + i, y = g + j, z = b + k; if (x >= 0 && y >= 0 && z >= 0 && x < 16 && y < 17 && z < 17) s += hist[(x * 17 + y) * 17 + z];
      }
      typ[(r * 17 + g) * 17 + b] = s > .02 * nO ? 1 : 0;
    }
  };
  learn();
  // second look, now that the object's colours are known. Same surface under a shadow shows either as
  // base's hue made darker, or as base's own pattern still visible (net, print, studs, hair)
  windows(w, h, 4, 4, (i, f) => { const p = i * 4, a = LUM(src, p), b = LUM(G, p); f[0] = a; f[1] = a * a; f[2] = b * b; f[3] = a * b; }, (i, m) => {
    if (!changed[i]) return; const own = typ[bin(i * 4)], g = gain[i], mb = bright[i], r = rel[i] / 100;
    const vA = m[1] - m[0] * m[0], g4 = m[3] / Math.max(1, m[2]), left = m[1] - g4 * m[3];
    if (vA > (3 * n1 + 2) ** 2 && left < .2 * vA && Math.sqrt(Math.max(0, left)) < (own ? 1 : 2) * (3 * n1 + 2 + .03 * mb) && g4 > .12 && g4 < 1.15) { kind[i] = 2; return; }
    if (own || mb < 20 || g > 1.12) return;
    if (g > .1 && r < 1.5 && rough[i] < 2 && kind[i] === 1) kind[i] = 0;
    if (g > .12 && r < 1.38 && !rough[i]) kind[i] = 2;
  });
  if (moved) for (let i = 0; i < N; i++) if (moved[i] && kind[i] === 1) kind[i] = 0;
  seed.fill(0);
  { const nk = new Uint8Array(N); for (let i = 0; i < N; i++) nk[i] = kind[i] === 1 ? 0 : 1;
    const e = distance(nk, w, h); for (let i = 0; i < N; i++) if (e[i] > 3 * R) seed[i] = 1; }
  learn();
  const thick = distance(changed, w, h), rh = Math.round((opt.holes == null ? 6 : opt.holes) * px * 3);
  const coreU = new Uint8Array(N); for (let i = 0; i < N; i++) coreU[i] = thick[i] > rh ? 1 : 0;
  { // a small solid patch in the object's own colour, sitting inside the change, is a coincidence too
    const { lab, info } = components(coreU, w, h), hit = new Float64Array(info.length);
    for (let i = 0; i < N; i++) if (lab[i] && typ[bin(i * 4)]) hit[lab[i]]++;
    for (let i = 0; i < N; i++) { const q = lab[i]; if (q && info[q].area < .004 * N && hit[q] > .7 * info[q].area) coreU[i] = 0; }
  }
  const near = distance(coreU, w, h), coreW = new Uint8Array(N); for (let i = 0; i < N; i++) coreW[i] = coreU[i] && thick[i] > 2.6 * rh ? 1 : 0;
  const nearW = distance(coreW, w, h);
  for (let i = 0; i < N; i++) if (!changed[i]) {
    if (typ[bin(i * 4)] ? nearW[i] <= 3 : near[i] <= rh + 1) seed[i] = 2;   // well inside a solid unchanged area
    else if (thick[i] > 3 && !typ[bin(i * 4)]) seed[i] = 2;               // thin, but not the object's colour
  }
  { const nk = new Uint8Array(N); for (let i = 0; i < N; i++) nk[i] = kind[i] === 2 || (!changed[i] && seed[i] === 2) ? 0 : 1;
    const e = distance(nk, w, h); for (let i = 0; i < N; i++) if (e[i] > 3 * R && !seed[i]) seed[i] = 2; }

  // the blurred pixels along an outline belong to neither side yet: free them so the edge can fall where it is steepest
  { const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = typ[bin(i * 4)] && !(seed[i] === 2) ? 1 : 0; const e = distance(m, w, h);
    for (let i = 0; i < N; i++) if (seed[i] === 2 && e[i] <= 15 && !typ[bin(i * 4)]) seed[i] = 0; }

  // grow the seeds into the unsure pixels; crossing a step in the difference is expensive
  const label = new Uint8Array(seed), cost = new Float32Array(N).fill(1e9), NB = 1024, Q = Array.from({ length: NB }, () => []);
  let cur = 0, left = 0; const quant = 2;
  for (let i = 0; i < N; i++) if (label[i]) cost[i] = 0;
  const dirs = [-1, 1, -w, w];
  const stepCost = (i, j) => .5 + Math.max(Math.abs(D[0][i] - D[0][j]), Math.abs(D[1][i] - D[1][j]), Math.abs(D[2][i] - D[2][j]));
  const push = (i, c) => { Q[(Math.min(c, 500) * quant | 0) % NB].push(i); left++; };
  const relax = i => { const x = i % w; for (let k = 0; k < 4; k++) {
    if ((k === 0 && !x) || (k === 1 && x === w - 1)) continue; const j = i + dirs[k]; if (j < 0 || j >= N || seed[j]) continue;
    const c = cost[i] + stepCost(i, j); if (c < cost[j]) { cost[j] = c; label[j] = label[i]; push(j, c); }
  } };
  for (let i = 0; i < N; i++) if (seed[i]) relax(i);
  for (cur = 0; left > 0 && cur < 200000; cur++) { const q = Q[cur % NB]; while (q.length) { const i = q.pop(); left--; relax(i); } }
  tick('Cleaning up', .75);
  // settle the unsure pixels together: probability flows freely across smooth areas and is
  // blocked by edges that exist in src but not in base (random-walker segmentation)
  {
    const T = new Float32Array(256), lg = [0, 1, 2].map(() => new Float32Array(N)); for (let v = 0; v < 256; v++) T[v] = 60 * Math.log(v + 10);
    windows(w, h, 1, 3, (i, f) => { const p = i * 4; for (let c = 0; c < 3; c++) f[c] = T[src[p + c]] - T[G[p + c]]; }, (i, m) => { lg[0][i] = m[0]; lg[1][i] = m[1]; lg[2][i] = m[2]; });
    // link strength to the right and downward neighbour; edges both pictures share count for less
    const link = (i, j) => { const q = Math.max(Math.abs(lg[0][i] - lg[0][j]), Math.abs(lg[1][i] - lg[1][j]), Math.abs(lg[2][i] - lg[2][j]), 24 * Math.abs(Math.log((LUM(src, i * 4) + 10) / (LUM(src, j * 4) + 10)))); return Math.exp(-q * q / 8) + .0006; };
    const P = new Float32Array(N), wr = new Float32Array(N), wd = new Float32Array(N), par = [[], []];
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      P[i] = label[i] === 1 ? 1 : 0;
      if (x < w - 1 && !(seed[i] && seed[i + 1])) wr[i] = link(i, i + 1); if (y < h - 1 && !(seed[i] && seed[i + w])) wd[i] = link(i, i + w);
      if (!seed[i]) par[(x + y) & 1].push(i);
    }
    // faint leans for wide smooth areas: brighter than base -> object, darker -> maybe only shadow, unchanged -> not object
    const lean = [0, 1].map(k => Float32Array.from(par[k], i => changed[i] ? (gain[i] > 1.1 || gain[i] < .3 ? 1e-3 : 2e-4) : typ[bin(i * 4)] ? -5e-5 : -1e-3));
    const its = Math.round(320 * Math.min(2.5, Math.max(1, px)));
    for (let it = 0; it < its; it++) for (let k = 0; k < 2; k++) { const set = par[k], ln = lean[k]; for (let s = 0; s < set.length; s++) {
      const i = set[s], x = i % w, a = x ? wr[i - 1] : 0, b = wr[i], c = i >= w ? wd[i - w] : 0, e = wd[i], u = ln[s];
      const v = ((a ? a * P[i - 1] : 0) + (b ? b * P[i + 1] : 0) + (c ? c * P[i - w] : 0) + (e ? e * P[i + w] : 0) + (u > 0 ? u : 0)) / (a + b + c + e + Math.abs(u)); P[i] += 1.88 * (v - P[i]);
    } }
    for (let i = 0; i < N; i++) if (!seed[i]) label[i] = P[i] > .5 ? 1 : 2;
  }
  // thin slid strips only matter where they hug the object; elsewhere (a neckline, say) they are the cloth that slid
  const slid = new Uint8Array(N);
  if (strip) { const non = new Uint8Array(N); for (let i = 0; i < N; i++) non[i] = label[i] === 1 ? 0 : 1; const t = distance(non, w, h); for (let i = 0; i < N; i++) non[i] = t[i] > 18 * px ? 1 : 0; const f = distance(non, w, h);
    for (let i = 0; i < N; i++) if (strip(i) && f[i] > 24 * px) { slid[i] = clamp((f[i] / 3 / px - 8) * 9, 1, 255); label[i] = 2; } }   // fades out over ~28 px
  // "the same surface, only darker" can also be an object that happens to be a darker shade of what is under it (tan leather
  // over skin). A shadow keeps the hue closely; a patch whose hue moved and that the object surrounds is part of the object
  { const reach = Math.round(.15 * Math.max(w, h)), hit = new Uint8Array(N), far = 1e6, cand = new Uint8Array(N);
    for (let i = 0; i < N; i++) cand[i] = changed[i] && label[i] !== 1 && !slid[i] && !(moved && moved[i]) && rel[i] >= 118 && bright[i] > 30 ? 1 : 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const run = new Int32Array(N);
      for (let n = 0; n < N; n++) { const i = dy < 0 || (!dy && dx < 0) ? N - 1 - n : n, x = i % w, y = (i / w) | 0, X = x - dx, Y = y - dy;
        run[i] = label[i] === 1 ? 0 : X < 0 || Y < 0 || X >= w || Y >= h ? far : run[Y * w + X] + 1; if (run[i] <= reach) hit[i]++; } }
    const { lab, info } = components(cand, w, h), sum = new Float64Array(info.length), hue = new Float64Array(info.length);
    for (let i = 0; i < N; i++) if (lab[i]) { sum[lab[i]] += hit[i]; hue[lab[i]] += rel[i]; }
    for (let i = 0; i < N; i++) { const q = lab[i]; if (q && sum[q] >= 5 * info[q].area && hue[q] >= 125 * info[q].area) label[i] = 1; } }
  // drop crumbs, close pinholes
  const crumb = Math.max(12, (opt.crumb == null ? 1 : opt.crumb) * 250 * px * px);
  { const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = label[i] === 1 ? 1 : 0; const { lab, info } = components(m, w, h);
    for (let i = 0; i < N; i++) if (lab[i] && info[lab[i]].area < crumb) label[i] = 2; }
  { const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = label[i] === 1 ? 0 : 1; const { lab, info } = components(m, w, h), own = new Float64Array(info.length);
    for (let i = 0; i < N; i++) if (lab[i] && typ[bin(i * 4)]) own[lab[i]]++;
    for (let i = 0; i < N; i++) { const q = lab[i]; if (q && (info[q].area < 40 * px * px || (info[q].area < .004 * N && own[q] > .6 * info[q].area))) label[i] = 1; } }
  return { noise, tHi, tLo, px, G, moved, slid, sm, changed, kind, seed, label };
}
/* ---------- turn the mask into colour + transparency ----------
   label: 1 object, 2 not. edit: 0 none, 1 added by hand, 2 erased by hand.
   opt.shadows keeps soft shadows as see-through dark pixels. */
function compose(src, base, w, h, det, edit, opt) {
  const N = w * h, { label, G, changed, moved, slid, sm, tLo } = det, out = new Uint8ClampedArray(N * 4);
  const obj = new Uint8Array(N); for (let i = 0; i < N; i++) obj[i] = edit && edit[i] ? (edit[i] === 1 ? 1 : 0) : label[i] === 1 ? 1 : 0;
  const inv = new Uint8Array(N); for (let i = 0; i < N; i++) inv[i] = obj[i] ^ 1;
  const dIn = distance(inv, w, h), dOut = distance(obj, w, h), ring = 7;      // 7/3 px on either side of the edge
  // where the two sides are too alike in colour to measure a blend, the edge follows the outline with its steps smoothed out
  const soft = new Float32Array(N), sr = Math.max(1, Math.round(1.5 * (det.px || 1)));
  { const t = new Float32Array(N); windows(w, h, sr, 1, (i, f) => { f[0] = obj[i]; }, (i, m) => { t[i] = m[0]; }); windows(w, h, sr, 1, (i, f) => { f[0] = t[i]; }, (i, m) => { soft[i] = m[0]; }); }
  const RW = 5, sum = [new Float64Array(3), new Float64Array(3), new Float64Array(3)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, p = i * 4, er = edit && edit[i] === 2, ad = edit && edit[i] === 1;
    if (er || (slid[i] === 255 && !ad)) continue;
    let al = obj[i], F = null, shade = 0;
    if ((obj[i] ? dIn[i] : dOut[i]) <= ring && !ad) {
      // object colour just inside, surroundings just outside, and how much of each this pixel is
      const f = sum[0], a = sum[1], b = sum[2]; f.fill(0); a.fill(0); b.fill(0); let nf = 0, no = 0;
      for (let j = -RW; j <= RW; j++) { const Y = y + j; if (Y < 0 || Y >= h) continue; for (let k = -RW; k <= RW; k++) { const X = x + k; if (X < 0 || X >= w) continue;
        const q = Y * w + X, Q = q * 4;
        if (obj[q]) { if (dIn[q] > ring) { const wt = 1 / (1 + j * j + k * k); nf += wt; f[0] += wt * src[Q]; f[1] += wt * src[Q + 1]; f[2] += wt * src[Q + 2]; } }
        else if (dOut[q] > ring) { no++; for (let c = 0; c < 3; c++) { a[c] += src[Q + c]; b[c] += G[Q + c]; } } } }
      if (nf && no) {
        let vv = 0, vd = 0; const g = [0, 0, 0];
        for (let c = 0; c < 3; c++) { g[c] = Math.min(255, G[p + c] * clamp((a[c] + no) / (b[c] + no), .05, 1.6)); f[c] /= nf; const v = f[c] - g[c]; vv += v * v; vd += v * (src[p + c] - g[c]); }
        if (vv > 900) { al = clamp(vd / vv, 0, 1); al = al < .06 ? 0 : al > .94 ? 1 : al; if (al > 0 && al < 1) F = [0, 1, 2].map(c => clamp((src[p + c] - (1 - al) * g[c]) / al, 0, 255)); }
        else if (changed[i] && Math.max(Math.abs(f[0] - a[0] / no), Math.abs(f[1] - a[1] / no), Math.abs(f[2] - a[2] / no)) < 8) al = 1;   // no edge in src: only base has one here, so cover it
        else { al = clamp((soft[i] - .15) / .7, 0, 1); al = al < .06 ? 0 : al > .94 ? 1 : al; if (al > 0 && al < 1 && !obj[i]) F = [f[0], f[1], f[2]]; }
      }
    }
    const inRing = !obj[i] ? dOut[i] <= ring : true;
    if (opt.shadows !== false && al < 1) {
      const t = moved && moved[i] && !inRing ? 0 : inRing && (changed[i] || al > 0) ? 1 : changed[i] ? clamp((sm[i] - tLo * .6) / (tLo * .7), .25, 1) : 0;
      if (t > 0) shade = t * (1 - slid[i] / 255);
    }
    if (al >= 1) { out[p] = src[p]; out[p + 1] = src[p + 1]; out[p + 2] = src[p + 2]; out[p + 3] = 255; continue; }
    if (shade) {                                  // least opacity that still turns base into src here, then the exact colour for it
      let need = al; const T = [0, 1, 2].map(c => base[p + c] + (src[p + c] - base[p + c]) * shade);
      for (let c = 0; c < 3; c++) { const B = base[p + c], d = T[c] - B; if (d < 0) need = Math.max(need, -d / B); else if (d > 0) need = Math.max(need, d / (255 - B)); }
      const a8 = Math.min(255, Math.ceil(need * 255 - 1e-6)); if (!a8) continue; const a = a8 / 255;
      for (let c = 0; c < 3; c++) out[p + c] = Math.round((T[c] - (1 - a) * base[p + c]) / a); out[p + 3] = a8;
    } else if (al > 0) { for (let c = 0; c < 3; c++) out[p + c] = Math.round(F ? F[c] : src[p + c]); out[p + 3] = Math.round(al * 255); }
  }
  return out;
}

/* ---------- cleaning a finished layer, without its base ----------
   Takes off three things: dark see-through shading away from anything solid (cast shadow), faint haze, and stray
   specks. A layer that is see-through nearly everywhere (a veil, a glow) keeps its haze, since that is the layer. */
function tidy(L, w, h) {
  const N = w * h, k = Math.max(1, Math.max(w, h) / 1500), solid = new Uint8Array(N); let seen = 0, hard = 0, gone = 0;
  for (let i = 0; i < N; i++) { const a = L[i * 4 + 3]; if (a > 20) seen++; if (a >= 190) { solid[i] = 1; hard++; } }
  if (!seen) return 0; const wipe = i => { const p = i * 4; if (L[p + 3] > 8) gone++; L[p] = L[p + 1] = L[p + 2] = L[p + 3] = 0; };
  if (hard > seen * .1) { const d = distance(solid, w, h), rim = Math.round(2.5 * 3 * k);
    for (let i = 0; i < N; i++) { const p = i * 4, a = L[p + 3]; if (!a || solid[i] || d[i] <= rim) continue; if (a < 64 || Math.max(L[p], L[p + 1], L[p + 2]) < 90) wipe(i); } }
  const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = L[i * 4 + 3] > 20 ? 1 : 0;
  const { lab, info } = components(m, w, h), sum = new Float64Array(info.length); let big = 0; for (let i = 1; i < info.length; i++) big = Math.max(big, info[i].area);
  for (let i = 0; i < N; i++) if (lab[i]) sum[lab[i]] += L[i * 4 + 3];
  const drop = info.map(r => r && r.area < big && (r.area < Math.max(40 * k * k, big * .0003) || (r.area < big * .01 && sum[r.id] / r.area < 140)));
  for (let i = 0; i < N; i++) if (lab[i] && drop[lab[i]]) wipe(i);
  for (let i = 0; i < N; i++) m[i] = L[i * 4 + 3] > 20 ? 1 : 0; const near = distance(m, w, h), rim = Math.round(2.5 * 3 * k);   // haze round what was just taken off
  for (let i = 0; i < N; i++) if (L[i * 4 + 3] && near[i] > rim) wipe(i);
  return gone;
}

/* ---------- splitting one layer into its separate things ----------
   1. The layer is shrunk and grouped into areas of like colour, which gives a first guess at the pieces.
   2. What the person draws outranks the guess. Every pixel then goes to whichever piece can reach it most easily, where
      crossing a colour edge is hard and spreading over like colour is easy.
   3. The dividing line is found again at full size, and softened so neither piece is left with a jagged or tinted edge.
      The lower piece carries on a little way underneath the upper one, so no gap opens up as one of them fades.
   Piece 1 is in front. With every piece showing, the picture looks the same as before. */
function labOf(r, g, b, o, i) { const f = v => { v /= 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }, R = f(r), G = f(g), B = f(b), h = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + .13793; const X = h((.4124 * R + .3576 * G + .1805 * B) / .9505), Y = h(.2126 * R + .7152 * G + .0722 * B), Z = h((.0193 * R + .1192 * G + .9505 * B) / 1.089); o[i] = (116 * Y - 16) * .7; o[i + 1] = 500 * (X - Y); o[i + 2] = 200 * (Y - Z); } // lightness counts for less, since folds and shading change it
function splitOpen(px, w, h) {
  const k = Math.min(1, 480 / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), N = W * H, C = new Float32Array(N * 3), on = new Uint8Array(N);
  for (let y = 0; y < H; y++) { const y0 = Math.floor(y * h / H), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / H)); for (let x = 0; x < W; x++) { const x0 = Math.floor(x * w / W), x1 = Math.max(x0 + 1, Math.floor((x + 1) * w / W)); let r = 0, g = 0, b = 0, a = 0;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const p = (j * w + i) * 4, q = px[p + 3]; r += px[p] * q; g += px[p + 1] * q; b += px[p + 2] * q; a += q; }
    const i = y * W + x; if (a > 24 * (y1 - y0) * (x1 - x0)) { on[i] = 1; labOf(r / a, g / a, b / a, C, i * 3); } } }
  const S = C.slice(); for (let it = 0; it < 2; it++) { const src = S.slice(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!on[i]) continue; let n = 0, s0 = 0, s1 = 0, s2 = 0; // smooths grain, keeps edges
    for (let j = -1; j <= 1; j++) for (let e = -1; e <= 1; e++) { const X = x + e, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const q = Y * W + X; if (!on[q]) continue; const d0 = src[q * 3] - src[i * 3], d1 = src[q * 3 + 1] - src[i * 3 + 1], d2 = src[q * 3 + 2] - src[i * 3 + 2], u = 1 / (1 + (d0 * d0 + d1 * d1 + d2 * d2) / 40); n += u; s0 += u * src[q * 3]; s1 += u * src[q * 3 + 1]; s2 += u * src[q * 3 + 2]; }
    S[i * 3] = s0 / n; S[i * 3 + 1] = s1 / n; S[i * 3 + 2] = s2 / n; } }
  const cut = { px, w, h, W, H, on, S, area: null, n: 1 }; guess(cut); return cut;
}
const gap = (S, a, b) => Math.hypot(S[a * 3] - S[b * 3], S[a * 3 + 1] - S[b * 3 + 1], S[a * 3 + 2] - S[b * 3 + 2]);
function guess(cut) {
  const { W, H, on, S } = cut, N = W * H, up = new Int32Array(N), size = new Int32Array(N).fill(1), slack = new Float32Array(N), K = 60; let seen = 0; for (let i = 0; i < N; i++) { up[i] = i; slack[i] = K; seen += on[i]; }
  const find = i => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; }, buckets = Array.from({ length: 401 }, () => []);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!on[i]) continue; if (x + 1 < W && on[i + 1]) buckets[Math.min(400, gap(S, i, i + 1) * 4 | 0)].push(i, i + 1); if (y + 1 < H && on[i + W]) buckets[Math.min(400, gap(S, i, i + W) * 4 | 0)].push(i, i + W); }
  for (let b = 0; b <= 400; b++) { const e = buckets[b], d = b / 4; for (let q = 0; q < e.length; q += 2) { const a = find(e[q]), c = find(e[q + 1]); if (a !== c && d <= Math.min(slack[a], slack[c])) { up[c] = a; size[a] += size[c]; slack[a] = d + K / size[a]; } } }
  const id = new Map(), area = new Int32Array(N); let R = [null]; for (let i = 0; i < N; i++) if (on[i]) { const r = find(i); let k = id.get(r); if (!k) { id.set(r, k = R.length); R.push({ n: 0, s: [0, 0, 0], y: 0, to: k, near: new Map() }); } area[i] = k; const q = R[k]; q.n++; q.y += (i / W) | 0; for (let c = 0; c < 3; c++) q.s[c] += S[i * 3 + c]; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, a = area[i]; if (!a) continue; for (const q of [x + 1 < W ? i + 1 : i, y + 1 < H ? i + W : i]) { const b = area[q]; if (b && b !== a) { let t = R[a].near.get(b); if (!t) { t = [0, x, y, x, y]; R[a].near.set(b, t); R[b].near.set(a, t); } t[0]++; if (x < t[1]) t[1] = x; if (x > t[3]) t[3] = x; if (y > t[4]) t[4] = y; } } } // how much border two areas share, and the box it lies in
  const live = new Set(R.keys()); live.delete(0); const far = (a, b) => Math.hypot(...a.s.map((v, c) => v / a.n - b.s[c] / b.n));
  const join = (a, b) => { const A = R[a], B = R[b]; A.n += B.n; A.y += B.y; for (let c = 0; c < 3; c++) A.s[c] += B.s[c]; B.to = a; live.delete(b); for (const [q, v] of B.near) { if (q === a) continue; const o = A.near.get(q), t = o ? [o[0] + v[0], Math.min(o[1], v[1]), Math.min(o[2], v[2]), Math.max(o[3], v[3]), Math.max(o[4], v[4])] : v, Q = R[q]; A.near.set(q, t); Q.near.delete(b); Q.near.set(a, t); } A.near.delete(b); };
  const absorb = lim => { const large = [...live].filter(q => R[q].n > lim * 1.5); for (const a of [...live].sort((p, q) => R[p].n - R[q].n)) { if (!live.has(a) || R[a].n >= lim) continue; let best = 0, v = Infinity; const all = [...R[a].near.values()].reduce((s, t) => s + t[0], 0); // small areas join the neighbour that surrounds them most and looks most alike
    for (const [q, t] of R[a].near) { const d = far(R[a], R[q]) + 45 * (1 - t[0] / all); if (d < v) { v = d; best = q; } } for (const q of large) if (q !== a && live.has(q)) { const d = far(R[a], R[q]); if (d < 13 && d < v) { v = d; best = q; } } if (!best) { if (lim > seen * .02 && R[a].n > seen * .012) continue; for (const q of live) if (q !== a) { const d = far(R[a], R[q]); if (d < v) { v = d; best = q; } } } if (best) join(best, a); } };
  const alike = most => { for (;;) { let v = Infinity, x = 0, y = 0; const L = [...live]; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const d = far(R[L[i]], R[L[j]]); if (d < v) { v = d; x = L[i]; y = L[j]; } } if (L.length < 2 || (v > 15 && L.length <= most)) break; R[x].n >= R[y].n ? join(x, y) : join(y, x); } };
  absorb(seen * .002); absorb(seen * .006); if (live.size < 400) alike(1e9);
  for (let more = true; more;) { more = false; for (const a of live) { let hit = 0; for (const [q, t] of R[a].near) if (t[0] > 2.1 * (t[3] - t[1] + t[4] - t[2] + 2)) { hit = q; break; } if (hit) { R[a].n >= R[hit].n ? join(a, hit) : join(hit, a); more = true; break; } } } // stripes and checks: areas that share far more border than two plain neighbours could are one thing
  absorb(seen * .035); alike(5);
  const order = [...live].sort((a, b) => R[a].y / R[a].n - R[b].y / R[b].n), num = new Map(order.map((r, i) => [r, i + 1])), root = k => { while (R[k].to !== k) k = R[k].to; return k; }, out = new Uint8Array(N); for (let i = 0; i < N; i++) if (area[i]) out[i] = num.get(root(area[i])); cut.area = out; cut.n = Math.max(1, order.length);
}
function partsOf(cut) { // each separate patch of one colour area, numbered, with crumbs joined to what they touch
  const { W, H, area } = cut, N = W * H, part = new Uint16Array(N), size = [0], st = []; for (let s = 0; s < N; s++) { if (!area[s] || part[s] || size.length > 65000) continue; const id = size.length; size.push(0); part[s] = id; st.push(s); while (st.length) { const i = st.pop(), x = i % W; size[id]++; for (const p of [x + 1 < W ? i + 1 : i, x ? i - 1 : i, i + W < N ? i + W : i, i >= W ? i - W : i]) if (!part[p] && area[p] === area[s]) { part[p] = id; st.push(p); } } }
  const to = size.map((_, i) => i), near = new Map(); for (let i = 0; i < N; i++) { const a = part[i]; if (!a) continue; for (const p of [(i + 1) % W ? i + 1 : i, i + W < N ? i + W : i]) { const b = part[p]; if (!b || b === a) continue; for (const [u, v] of [[a, b], [b, a]]) if (size[u] < 30 && size[v] > size[u]) { const m = near.get(u) || near.set(u, new Map()).get(u); m.set(v, (m.get(v) || 0) + 1); } } }
  for (const [u, m] of near) to[u] = [...m].sort((a, b) => b[1] - a[1])[0][0]; const top = i => { while (to[i] !== i) i = to[i]; return i; }; for (let i = 0; i < N; i++) if (part[i]) part[i] = top(part[i]); return part;
}
function spread(W, H, on, seed, step, extra) { // cheapest-first from every seed at once
  const N = W * H, D = new Int32Array(N).fill(0x7fffffff), lab = new Uint8Array(N), done = new Uint8Array(N), M = 512, Q = Array.from({ length: M }, () => []); let left = 0; for (let i = 0; i < N; i++) if (seed[i]) { D[i] = 0; lab[i] = seed[i]; Q[0].push(i); left++; }
  for (let d = 0; left > 0; d++) { const q = Q[d % M]; for (let u = 0; u < q.length; u++) { const i = q[u]; left--; if (done[i] || D[i] !== d) continue; done[i] = 1; const x = i % W, y = (i / W) | 0;
    for (let j = -1; j <= 1; j++) for (let e = -1; e <= 1; e++) { if (!j && !e) continue; const X = x + e, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const p = Y * W + X; if (done[p] || on[p] === 2) continue; const c = d + Math.min(M - 1, ((j && e ? 3 : 2) * (on[p] && on[i] ? step(i, p) : 40) + (extra && on[p] ? extra(p, lab[i]) : 0)) | 0 || 1); if (c < D[p]) { D[p] = c; lab[p] = lab[i]; Q[c % M].push(p); left++; } } } Q[d % M] = []; }
  return lab;
}
function splitLabel(cut, marks, auto) { // marks: 0, or the piece someone drew there
  const { W, H, on, S, area } = cut, N = W * H, seed = new Uint8Array(N), use = auto && cut.n > 1; let any = false;
  if (use) { const said = new Map(); // what was drawn, area by area
    for (let i = 0; i < N; i++) if (marks[i] && on[i] && marks[i] !== area[i]) { let q = said.get(area[i]); if (!q) said.set(area[i], q = [0, 0, 0, 0]); q[0]++; for (let c = 0; c < 3; c++) q[c + 1] += S[i * 3 + c]; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, a = area[i]; if (!a) continue; if ((x + 2 < W && area[i + 2] && area[i + 2] !== a) || (x > 1 && area[i - 2] && area[i - 2] !== a) || (y + 2 < H && area[i + 2 * W] && area[i + 2 * W] !== a) || (y > 1 && area[i - 2 * W] && area[i - 2 * W] !== a)) continue;
      const q = said.get(a); if (q && Math.hypot(S[i * 3] - q[1] / q[0], S[i * 3 + 1] - q[2] / q[0], S[i * 3 + 2] - q[3] / q[0]) < 24) continue; seed[i] = a; any = true; } } // like what was drawn over: it goes with the drawing
  for (let i = 0; i < N; i++) if (marks[i] && on[i]) { seed[i] = marks[i]; any = true; }
  if (!any) return on.slice();
  const pal = []; for (let i = 0; i < N; i += 3) { const l = seed[i]; if (!l || !on[i]) continue; const P = pal[l] || (pal[l] = []); let hit = null; for (const q of P) if (Math.hypot(S[i * 3] - q[0], S[i * 3 + 1] - q[1], S[i * 3 + 2] - q[2]) < 9) { hit = q; break; } if (hit) hit[3]++; else if (P.length < 24) P.push([S[i * 3], S[i * 3 + 1], S[i * 3 + 2], 1]); }
  for (let l = 0; l < pal.length; l++) if (pal[l]) { const t = pal[l].reduce((s, q) => s + q[3], 0); pal[l] = pal[l].filter(q => q[3] > t * .02 || pal[l].length < 3); }
  const lab = spread(W, H, on, seed, (i, p) => { const d = gap(S, i, p) / 3; return 1 + Math.min(60, d * d); }, (p, l) => { let v = 1e9; for (const q of pal[l] || []) { const d = Math.hypot(S[p * 3] - q[0], S[p * 3 + 1] - q[1], S[p * 3 + 2] - q[2]); if (d < v) v = d; } return v > 1e8 ? 0 : Math.min(30, (v / 9) * (v / 9) * 3); });
  for (let i = 0; i < N; i++) if (!on[i]) lab[i] = 0; return lab;
}
function splitCut(cut, small) {
  const { px, w, h, W, H } = cut, N = w * h, z = Math.max(1, Math.max(w, h) / 1500), k = W / w, full = new Uint8Array(N), near = spread(W, H, new Uint8Array(W * H).fill(1), small, () => 1); // every place belongs to its closest piece, so nothing faint is dropped
  for (let y = 0; y < h; y++) { const Y = Math.min(H - 1, (y + .5) * H / h | 0); for (let x = 0; x < w; x++) full[y * w + x] = near[Y * W + Math.min(W - 1, (x + .5) * W / w | 0)]; }
  if (k < 1) { // find the line again at full size, only close to where it was
    const r = Math.ceil(1.6 / k), on = new Uint8Array(N).fill(2), seed = new Uint8Array(N); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, a = full[i]; if ((x + 1 < w && full[i + 1] !== a) || (y + 1 < h && full[i + w] !== a)) for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) on.fill(1, j * w + Math.max(0, x - r), j * w + Math.min(w, x + r + 1)); }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (on[i] === 1 && ((x + 1 < w && on[i + 1] === 2) || (x && on[i - 1] === 2) || (y + 1 < h && on[i + w] === 2) || (y && on[i - w] === 2) || !x || !y || x === w - 1 || y === h - 1)) seed[i] = full[i]; }
    const got = spread(w, h, on, seed, (i, p) => { i *= 4; p *= 4; const d = Math.max(Math.abs(px[i] - px[p]), Math.abs(px[i + 1] - px[p + 1]), Math.abs(px[i + 2] - px[p + 2])) / 8; return 1 + Math.min(40, d * d); }); for (let i = 0; i < N; i++) if (got[i]) full[i] = got[i]; }
  const r = Math.max(1, Math.round(1.5 * z)), E = r + Math.max(2, Math.round(2.5 * z)), n = Math.max(...new Set(small)), alpha = i => px[i * 4 + 3], line = []; // how far each pixel is from another piece, up to E
  const dist = new Uint8Array(N).fill(255), other = new Uint8Array(N); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, a = full[i]; if (alpha(i) < 250) continue; for (const p of [x + 1 < w ? i + 1 : i, x ? i - 1 : i, y + 1 < h ? i + w : i, y ? i - w : i]) if (full[p] !== a && alpha(p) >= 250) { dist[i] = 1; other[i] = full[p]; line.push(i); break; } }
  const zone = line.slice(); for (let u = 0; u < zone.length; u++) { const i = zone[u], d = dist[i]; if (d >= E) continue; const x = i % w, y = (i / w) | 0; for (const p of [x + 1 < w ? i + 1 : i, x ? i - 1 : i, y + 1 < h ? i + w : i, y ? i - w : i]) if (dist[p] === 255 && full[p] === full[i] && alpha(p) >= 250) { dist[p] = d + 1; other[p] = other[i]; zone.push(p); } }
  const colour = Array.from({ length: n + 1 }, () => new Map()); // each piece's own clean colour, carried across the line
  for (let l = 1; l <= n; l++) { const m = colour[l], q = []; for (const i of zone) if (full[i] === l && dist[i] === r + 1) { m.set(i, i * 4); q.push(i); } if (!q.length) for (const i of zone) if (full[i] === l) { m.set(i, i * 4); q.push(i); }
    for (let u = 0; u < q.length; u++) { const i = q[u], x = i % w, y = (i / w) | 0; for (const p of [x + 1 < w ? i + 1 : i, x ? i - 1 : i, y + 1 < h ? i + w : i, y ? i - w : i]) if (dist[p] !== 255 && !m.has(p) && (full[p] !== l || dist[p] <= r)) { m.set(p, m.get(i)); q.push(p); } } }
  const box = Array.from({ length: n + 1 }, () => [w, h, -1, -1]), grow = (l, x, y) => { const b = box[l]; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (alpha(i)) grow(full[i], x, y); }
  const out = []; for (let l = 1; l <= n; l++) { const b = box[l]; if (b[2] < 0) { out.push(null); continue; } const x0 = Math.max(0, b[0] - E - 2), y0 = Math.max(0, b[1] - E - 2), x1 = Math.min(w, b[2] + E + 3), y1 = Math.min(h, b[3] + E + 3); out.push({ n: l, x: x0, y: y0, w: x1 - x0, h: y1 - y0, px: new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4) }); }
  const set = (l, i, c0, c1, c2, a) => { const o = out[l - 1]; if (!o) return; const x = i % w - o.x, y = ((i / w) | 0) - o.y; if (x < 0 || y < 0 || x >= o.w || y >= o.h) return; const p = (y * o.w + x) * 4; o.px[p] = c0; o.px[p + 1] = c1; o.px[p + 2] = c2; o.px[p + 3] = a; };
  for (let i = 0; i < N; i++) if (alpha(i)) set(full[i], i, px[i * 4], px[i * 4 + 1], px[i * 4 + 2], alpha(i));
  for (const i of zone) { const a = full[i], b = other[i], f = Math.min(a, b), g = Math.max(a, b), p = i * 4, F = colour[f].get(i), B = colour[g].get(i); if (B === undefined || (F === undefined && dist[i] <= r)) continue; let t = a === f ? 1 : 0;
    if (dist[i] <= r) { let dd = 0, dc = 0; for (let c = 0; c < 3; c++) { const v = px[F + c] - px[B + c]; dd += v * v; dc += v * (px[p + c] - px[B + c]); } if (dd > 900) { t = clamp(dc / dd, 0, 1); t = t < .06 ? 0 : t > .94 ? 1 : t; } }
    if (t > 0 && t < 1) { const T = Math.round(t * 255), u = T / 255, c = [0, 1, 2].map(q => clamp((px[p + q] - (1 - u) * px[B + q]) / u, 0, 255)); let off = 0; for (let q = 0; q < 3; q++) off = Math.max(off, Math.abs(u * c[q] + (1 - u) * px[B + q] - px[p + q])); if (off > 3) t = a === f ? 1 : 0; else { set(f, i, c[0], c[1], c[2], T); set(g, i, px[B], px[B + 1], px[B + 2], 255); continue; } }
    if (t === 0) { set(f, i, 0, 0, 0, 0); set(g, i, px[p], px[p + 1], px[p + 2], 255); } else { set(f, i, px[p], px[p + 1], px[p + 2], alpha(i)); if (alpha(i) === 255) { const d = a === f ? dist[i] : 1; set(g, i, px[B], px[B + 1], px[B + 2], d >= E ? 90 : d === E - 1 ? 180 : 255); } else if (a === g) set(g, i, 0, 0, 0, 0); } }
  return out.filter(Boolean);
}

/* stack the layer on base exactly as an editor would (8-bit), compare with src */
function verify(src, base, layer, w, h) {
  const N = w * h, H = new Float64Array(256), Hin = new Float64Array(256), Hb = new Float64Array(256); let n = 0;
  for (let i = 0; i < N; i++) { const p = i * 4, a = layer[p + 3] / 255; let m = 0, mb = 0;
    for (let c = 0; c < 3; c++) { const v = Math.abs(Math.round(layer[p + c] * a + base[p + c] * (1 - a)) - src[p + c]); if (v > m) m = v; const u = Math.abs(base[p + c] - src[p + c]); if (u > mb) mb = u; }
    H[m]++; Hb[mb]++; if (a) { Hin[m]++; n++; } }
  const st = (H, n) => { let s = 0, e = 0, mx = 0, le1 = 0, le8 = 0; for (let v = 0; v < 256; v++) if (H[v]) { s += v * H[v]; mx = v; if (v <= 1) le1 += H[v]; if (v <= 8) le8 += H[v]; } return { mean: n ? s / n : 0, max: mx, le1: n ? le1 / n : 1, le8: n ? le8 / n : 1 }; };
  return { all: st(H, N), layer: st(Hin, n), before: st(Hb, N), covered: n / N };
}
/* ---------- lining the two pictures up ----------
   Finds x' = M x that maps a base pixel to its place in src (shift, scale, turn, shear).
   The layer is always delivered in base's frame. */
function grey(X, w, h, max) {
  const f = Math.max(1, Math.floor(Math.max(w, h) / max)), W = Math.floor(w / f), H = Math.floor(h / f), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) { const p = ((y * f + j) * w + x * f + i) * 4; s += X[p] + 2 * X[p + 1] + X[p + 2]; } o[y * W + x] = s / (4 * f * f); }
  return { d: o, w: W, h: H, f };
}
function halve(g) { const W = g.w >> 1, H = g.h >> 1, o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = 2 * y * g.w + 2 * x; o[y * W + x] = (g.d[p] + g.d[p + 1] + g.d[p + g.w] + g.d[p + g.w + 1]) / 4; } return { d: o, w: W, h: H, f: g.f * 2 }; }
const at = (g, x, y) => { const X = x | 0, Y = y | 0, a = x - X, b = y - Y, p = Y * g.w + X; return (1 - b) * ((1 - a) * g.d[p] + a * g.d[p + 1]) + b * ((1 - a) * g.d[p + g.w] + a * g.d[p + g.w + 1]); };
/* M in full-size pixels: [a,b,tx,c,d,ty]; pixel centres at +.5 */
function misfit(A, B, M, step) {                   // robust: big differences are capped, they are what we are looking for
  let s = 0, n = 0; for (let y = 1; y < B.h - 1; y += step) for (let x = 1; x < B.w - 1; x += step) {
    const X = (x + .5) * B.f, Y = (y + .5) * B.f, u = (M[0] * X + M[1] * Y + M[2]) / A.f - .5, v = (M[3] * X + M[4] * Y + M[5]) / A.f - .5;
    if (u < 0 || v < 0 || u >= A.w - 1 || v >= A.h - 1) continue; s += Math.min(24, Math.abs(at(A, u, v) - B.d[y * B.w + x])); n++; }
  return n > B.w * B.h / step / step * .4 ? s / n : 1e9;
}
function solve6(A, b) { const n = 6; for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; if (Math.abs(A[i][i]) < 1e-9) return null;
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } }
  const x = []; for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; } return x; }
function refine(A, B, M, its) {                    // Gauss-Newton on a full affine, ignoring pixels that disagree
  const cx = B.w * B.f / 2, cy = B.h * B.f / 2, sc = Math.max(cx, cy);
  for (let it = 0; it < its; it++) {
    const H = Array.from({ length: 6 }, () => new Float64Array(6)), g = new Float64Array(6), J = new Float64Array(6), st = Math.max(1, Math.round(Math.sqrt(B.w * B.h / 9e4))), T = it < its / 2 ? 14 : 8; let n = 0;
    for (let y = 2; y < B.h - 2; y += st) for (let x = 2; x < B.w - 2; x += st) {
      const X = (x + .5) * B.f, Y = (y + .5) * B.f, u = (M[0] * X + M[1] * Y + M[2]) / A.f - .5, v = (M[3] * X + M[4] * Y + M[5]) / A.f - .5;
      if (u < 1 || v < 1 || u >= A.w - 2 || v >= A.h - 2) continue; const r = at(A, u, v) - B.d[y * B.w + x]; if (Math.abs(r) > T) continue;
      const gx = (at(A, u + 1, v) - at(A, u - 1, v)) / 2 / A.f, gy = (at(A, u, v + 1) - at(A, u, v - 1)) / 2 / A.f, k = (1 - (r / T) ** 2) ** 2, a = (X - cx) / sc, b = (Y - cy) / sc;
      J[0] = gx * a; J[1] = gx * b; J[2] = gx; J[3] = gy * a; J[4] = gy * b; J[5] = gy; n++;
      for (let i = 0; i < 6; i++) { g[i] -= k * r * J[i]; for (let j = i; j < 6; j++) H[i][j] += k * J[i] * J[j]; }
    }
    if (n < 300) return M; for (let i = 0; i < 6; i++) { for (let j = 0; j < i; j++) H[i][j] = H[j][i]; H[i][i] *= 1.0001; }
    const s = solve6(H.map(r => Array.from(r)), Array.from(g)); if (!s) return M;
    M = [M[0] + s[0] / sc, M[1] + s[1] / sc, M[2] + s[2] - (s[0] * cx + s[1] * cy) / sc, M[3] + s[3] / sc, M[4] + s[4] / sc, M[5] + s[5] - (s[3] * cx + s[4] * cy) / sc];
  }
  return M;
}
function align(src, sw, sh, base, w, h) {
  let A = [grey(src, sw, sh, 1100)], B = [grey(base, w, h, 1100)];
  while (B[B.length - 1].w > 90 && B[B.length - 1].h > 90 && A[A.length - 1].w > 60 && A[A.length - 1].h > 60) { A.push(halve(A[A.length - 1])); B.push(halve(B[B.length - 1])); }
  const L = B.length - 1, kx = sw / w, ky = sh / h, starts = [[kx, 0, 0, 0, ky, 0]];
  if (Math.abs(kx / ky - 1) > .004) { const k = Math.max(kx, ky), q = Math.min(kx, ky); starts.length = 0; for (const z of [k, q, 1]) starts.push([z, 0, (sw - z * w) / 2, 0, z, (sh - z * h) / 2]); }
  else if (sw !== w) starts.push([1, 0, (sw - w) / 2, 0, 1, (sh - h) / 2]);
  let best = null, e0 = misfit(A[0], B[0], starts[0], 2);
  for (const s of starts) {
    let M = s, e = misfit(A[L], B[L], M, 1); const f = B[L].f, R = Math.ceil(Math.max(B[L].w, B[L].h) * .1), M0 = s;
    if (!(sw === w && sh === h && e0 < 1.2)) for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const m = [M0[0], M0[1], M0[2] + i * f, M0[3], M0[4], M0[5] + j * f], q = misfit(A[L], B[L], m, 2) + .002 * Math.hypot(i, j); if (q < e - .001) { e = q; M = m; } }
    for (let l = L; l >= 0; l--) M = refine(A[l], B[l], M, 14);
    e = misfit(A[0], B[0], M, 2); if (!best || e < best.e) best = { M, e };
  }
  let { M, e } = best; if (sw === w && sh === h && e > e0 - .03) { M = [1, 0, 0, 0, 1, 0]; e = e0; }
  // corner movement decides whether this is "already lined up", a whole-pixel shift, or needs resampling
  const c = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => [M[0] * x + M[1] * y + M[2] - x, M[3] * x + M[4] * y + M[5] - y]);
  const dx = c.reduce((s, q) => s + q[0], 0) / 4, dy = c.reduce((s, q) => s + q[1], 0) / 4, spread = Math.max(...c.map(q => Math.hypot(q[0] - dx, q[1] - dy)));
  let mode = 'warp'; if (sw === w && sh === h || spread < .35) { if (spread < .35 && Math.abs(dx - Math.round(dx)) < .3 && Math.abs(dy - Math.round(dy)) < .3) { M = [1, 0, Math.round(dx), 0, 1, Math.round(dy)]; mode = M[2] || M[5] ? 'shift' : 'same'; } }
  return { M, mode, dx, dy, spread, before: e0, after: e, scale: Math.sqrt(Math.abs(M[0] * M[4] - M[1] * M[3])), turn: Math.atan2(M[3], M[0]) * 57.29578 };
}
function resample(src, sw, sh, M, w, h) {          // bicubic; alpha 0 where src has nothing to offer
  const o = new Uint8ClampedArray(w * h * 4), whole = M[0] === 1 && M[4] === 1 && !M[1] && !M[3] && Number.isInteger(M[2]) && Number.isInteger(M[5]);
  const K = t => { t = Math.abs(t); return t < 1 ? 1.5 * t * t * t - 2.5 * t * t + 1 : t < 2 ? -.5 * t * t * t + 2.5 * t * t - 4 * t + 2 : 0; }, wx = [0, 0, 0, 0], wy = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4, u = M[0] * (x + .5) + M[1] * (y + .5) + M[2] - .5, v = M[3] * (x + .5) + M[4] * (y + .5) + M[5] - .5;
    if (u < -.5 || v < -.5 || u > sw - .5 || v > sh - .5) continue; o[p + 3] = 255;
    if (whole) { const q = (Math.round(v) * sw + Math.round(u)) * 4; o[p] = src[q]; o[p + 1] = src[q + 1]; o[p + 2] = src[q + 2]; continue; }
    const X = Math.floor(u), Y = Math.floor(v); for (let i = 0; i < 4; i++) { wx[i] = K(u - (X - 1 + i)); wy[i] = K(v - (Y - 1 + i)); }
    let r = 0, g = 0, b = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const q = (clamp(Y - 1 + j, 0, sh - 1) * sw + clamp(X - 1 + i, 0, sw - 1)) * 4, t = wx[i] * wy[j]; r += t * src[q]; g += t * src[q + 1]; b += t * src[q + 2]; }
    o[p] = r; o[p + 1] = g; o[p + 2] = b;
  }
  return o;
}
/* exposure drift between the two shots: src ≈ k*base + o on the pixels that did not change */
function exposure(src, base, N) {
  const st = Math.max(1, (N / 2e5) | 0), out = []; let off = 0;
  for (let c = 0; c < 3; c++) { let k = 1, o = 0;
    for (let it = 0; it < 12; it++) { const T = it < 4 ? 30 : it < 8 ? 14 : 7; let n = 0, x = 0, y = 0, xx = 0, xy = 0;
      for (let i = 0; i < N; i += st) { const p = i * 4; if (!src[p + 3]) continue; const b = base[p + c], a = src[p + c]; if (b < 8 || b > 245 || a < 8 || a > 245) continue; const r = a - k * b - o; if (Math.abs(r) > T) continue; const z = (1 - (r / T) ** 2) ** 2; n += z; x += z * b; y += z * a; xx += z * b * b; xy += z * a * b; }
      const q = n * xx - x * x; if (n < 200 || q < 1) break; k = clamp((n * xy - x * y) / q, .6, 1.6); o = (y - k * x) / n; }
    out.push([k, o]); off = Math.max(off, Math.abs(k * 128 + o - 128)); }
  return { fit: out, off };
}

/* ---------- whole job ---------- */
function analyse(src, sw, sh, base, w, h, opt, tick) {
  tick('Lining the pictures up', .02);
  const al = align(src, sw, sh, base, w, h); let S = al.mode === 'same' ? src : resample(src, sw, sh, al.M, w, h);
  const N = w * h, ex = exposure(S, base, N); let matched = false;
  for (let i = 0; i < N; i++) { const p = i * 4; if (!S[p + 3]) { if (S === src) continue; S[p] = base[p]; S[p + 1] = base[p + 1]; S[p + 2] = base[p + 2]; } }
  const raw = blockNoise(S, base, w, h);
  if (ex.off > 2.5) {                              // bring src to base's exposure so the layer sits naturally on base
    const lut = ex.fit.map(([k, o]) => Uint8ClampedArray.from({ length: 256 }, (_, v) => (v - o) / k)), t = new Uint8ClampedArray(N * 4);
    for (let p = 0; p < N * 4; p += 4) { t[p] = lut[0][S[p]]; t[p + 1] = lut[1][S[p + 1]]; t[p + 2] = lut[2][S[p + 2]]; t[p + 3] = 255; }
    if (blockNoise(t, base, w, h) < raw * .75) { S = t; matched = true; }
  }
  const noise = blockNoise(S, base, w, h), px = Math.max(1, Math.min(w, h) / 1500);
  // only the part of the picture that changed needs the slow work
  const B = 16, bw = Math.ceil(w / B), bh = Math.ceil(h / B), hotB = new Uint8Array(bw * bh), tb = Math.max(1.5, 2.2 * noise + .8); let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let Y = 0; Y < bh; Y++) for (let X = 0; X < bw; X++) { let s = 0, n = 0, hot = 0;
    for (let y = Y * B; y < Y * B + B && y < h; y++) for (let x = X * B; x < X * B + B && x < w; x++) { const p = (y * w + x) * 4, d = Math.max(Math.abs(S[p] - base[p]), Math.abs(S[p + 1] - base[p + 1]), Math.abs(S[p + 2] - base[p + 2])); s += d; n++; if (d > 6 * noise + 6) hot++; }
    hotB[Y * bw + X] = hot > 5 ? 3 : s / n > tb ? 1 : 0; }
  for (let Y = 0; Y < bh; Y++) for (let X = 0; X < bw; X++) if (hotB[Y * bw + X]) { let k = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (X + i >= 0 && Y + j >= 0 && X + i < bw && Y + j < bh) k += hotB[(Y + j) * bw + X + i];
    if (k >= 3) { x0 = Math.min(x0, X * B); y0 = Math.min(y0, Y * B); x1 = Math.max(x1, X * B + B); y1 = Math.max(y1, Y * B + B); } }
  const info = { align: al, matched, exposure: ex.off, noise, w, h };
  if (x1 < 0) return { S, base, w, h, info, empty: true };
  const m = Math.round(56 * px); x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w, x1 + m); y1 = Math.min(h, y1 + m);
  const cw = x1 - x0, ch = y1 - y0, cut = X => { const o = new Uint8ClampedArray(cw * ch * 4); for (let y = 0; y < ch; y++) o.set(X.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x1) * 4), y * cw * 4); return o; };
  const cs = cut(S), cb = cut(base), full = detect(cs, cb, cw, ch, { ...opt, noise, px }, tick);
  return { S, base, w, h, info, box: [x0, y0, cw, ch], cs, cb, det: { label: full.label, G: full.G, changed: full.changed, moved: full.moved, slid: full.slid, sm: full.sm, tLo: full.tLo, px } };
}
/* edit: full-size Uint8 (0,1 add,2 erase) or null. off: Set of dropped region ids */
function finish(job, edit, off, opt) {
  const { w, h, S, base } = job, layer = new Uint8ClampedArray(w * h * 4);
  // hand-added pixels may lie outside the analysed box: copy them straight from src
  if (job.empty) { if (edit) for (let i = 0; i < w * h; i++) if (edit[i] === 1) { const p = i * 4; layer[p] = S[p]; layer[p + 1] = S[p + 1]; layer[p + 2] = S[p + 2]; layer[p + 3] = 255; } return { layer, regions: [], stats: verify(S, base, layer, w, h) }; }
  const [x0, y0, cw, ch] = job.box, n = cw * ch; let e = null;
  if (edit) { e = new Uint8Array(n); for (let y = 0; y < ch; y++) e.set(edit.subarray((y + y0) * w + x0, (y + y0) * w + x0 + cw), y * cw); }
  const L = compose(job.cs, job.cb, cw, ch, job.det, e, opt);
  if (!job.reg) {                                  // regions are fixed at first look so taps keep their meaning
    const m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = L[i * 4 + 3] > 20 ? 1 : 0; const { lab, info } = components(m, cw, ch), obj = new Float64Array(info.length);
    for (let i = 0; i < n; i++) if (lab[i] && job.det.label[i] === 1) obj[lab[i]]++;
    const map = new Uint16Array(info.length), list = [], P = job.det.px * job.det.px;
    const order = info.slice(1).sort((a, b) => b.area - a.area);
    for (const r of order) if (list.length < 250 && r.area >= 30 * P && (obj[r.id] > 0 || r.area >= 1500 * P)) { list.push({ id: list.length + 1, area: r.area, x0: r.x0 + x0, y0: r.y0 + y0, x1: r.x1 + x0, y1: r.y1 + y0 }); map[r.id] = list.length; }
    const reg = new Uint16Array(n); for (let i = 0; i < n; i++) reg[i] = lab[i] ? map[lab[i]] || 65535 : 0;     // 65535 = crumb, dropped
    // faint rims belong to the region they grow out of; faint haze that touches nothing is camera or compression noise, so it goes
    const reach = Math.round(24 * job.det.px); let edge = []; for (let i = 0; i < n; i++) if (reg[i] && reg[i] !== 65535) edge.push(i);
    for (let step = 0; step < reach && edge.length; step++) { const next = []; for (const i of edge) { const x = i % cw, id = reg[i];
      for (const j of [x ? i - 1 : -1, x < cw - 1 ? i + 1 : -1, i - cw, i + cw]) if (j >= 0 && j < n && !reg[j] && L[j * 4 + 3]) { reg[j] = id; next.push(j); } } edge = next; }
    for (let i = 0; i < n; i++) if (!reg[i] && L[i * 4 + 3]) reg[i] = 65535;
    // small pieces that hardly differ from the base are smudges, and tiny ones are specks. They start off, and a tap brings one back
    const diff = new Float64Array(list.length + 1), cnt = new Float64Array(list.length + 1);
    for (let i = 0; i < n; i++) { const g = lab[i] ? map[lab[i]] : 0; if (g) { const p = i * 4; diff[g] += Math.max(Math.abs(job.cs[p] - job.cb[p]), Math.abs(job.cs[p + 1] - job.cb[p + 1]), Math.abs(job.cs[p + 2] - job.cb[p + 2])); cnt[g]++; } }
    for (const r of list) { const big = list[0].area, d = diff[r.id] / Math.max(1, cnt[r.id]); r.stray = r.id > 1 && (r.area < Math.min(150 * P, big * .002) || (r.area < big * .01 && d < 28 + 2 * job.info.noise) || (r.area < big * .1 && d < 14 + 2 * job.info.noise)); }
    job.reg = reg; job.regions = list;
  }
  const flip = off || new Set(); off = new Set(job.regions.filter(r => (!!opt.clean && r.stray) !== flip.has(r.id)).map(r => r.id));   // taps flip a piece from where it started
  for (let i = 0; i < n; i++) { const r = job.reg[i], hand = e && e[i] === 1; if (!hand && (r === 65535 || (r && off && off.has(r)))) L[i * 4 + 3] = 0; if (!L[i * 4 + 3]) L[i * 4] = L[i * 4 + 1] = L[i * 4 + 2] = 0; }
  for (let y = 0; y < ch; y++) layer.set(L.subarray(y * cw * 4, (y + 1) * cw * 4), ((y + y0) * w + x0) * 4);
  if (edit) for (let i = 0; i < w * h; i++) if (edit[i] === 1) { const p = i * 4; if (!layer[p + 3]) { layer[p] = S[p]; layer[p + 1] = S[p + 1]; layer[p + 2] = S[p + 2]; layer[p + 3] = 255; } }
  return { layer, regions: job.regions, stats: verify(S, base, layer, w, h) };
}

/* ---------- files ----------
   A canvas cannot save see-through pixels without rounding their colour, so the PNG is written here byte for byte. */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function chunk(type, data) { const o = new Uint8Array(12 + data.length), v = new DataView(o.buffer); v.setUint32(0, data.length); for (let i = 0; i < 4; i++) o[4 + i] = type.charCodeAt(i); o.set(data, 8); let c = 0xFFFFFFFF; for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ o[i]) & 255] ^ (c >>> 8); v.setUint32(8 + data.length, (c ^ 0xFFFFFFFF) >>> 0); return o; }
async function png(px, w, h, alpha) {
  const bpp = alpha ? 4 : 3, row = w * bpp, raw = new Uint8Array((row + 1) * h), cur = new Uint8Array(row), prev = new Uint8Array(row);
  for (let y = 0; y < h; y++) {
    if (alpha) cur.set(px.subarray(y * row, (y + 1) * row)); else for (let x = 0, p = y * w * 4, q = 0; x < w; x++, p += 4) { cur[q++] = px[p]; cur[q++] = px[p + 1]; cur[q++] = px[p + 2]; }
    const o = y * (row + 1); let a = 0, b = 0;
    for (let i = 0; i < row; i += 3) { let s = (cur[i] - (i >= bpp ? cur[i - bpp] : 0)) & 255, u = (cur[i] - prev[i]) & 255; a += s < 128 ? s : 256 - s; b += u < 128 ? u : 256 - u; }
    if (a < b) { raw[o] = 1; for (let i = 0; i < row; i++) raw[o + 1 + i] = cur[i] - (i >= bpp ? cur[i - bpp] : 0); } else { raw[o] = 2; for (let i = 0; i < row; i++) raw[o + 1 + i] = cur[i] - prev[i]; }
    prev.set(cur);
  }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const head = new Uint8Array(13), v = new DataView(head.buffer); v.setUint32(0, w); v.setUint32(4, h); head[8] = 8; head[9] = alpha ? 6 : 2;
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('sRGB', new Uint8Array([0])), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}
function packbits(s, a, b, out, o) {               // PSD's row compression
  while (a < b) { let n = 1; while (a + n < b && n < 128 && s[a + n] === s[a]) n++;
    if (n > 2) { out[o++] = 257 - n; out[o++] = s[a]; a += n; continue; }
    let k = a + 1; while (k < b && k - a < 128 && !(k + 2 < b && s[k] === s[k + 1] && s[k] === s[k + 2])) k++;
    out[o++] = k - a - 1; for (let i = a; i < k; i++) out[o++] = s[i]; a = k; }
  return o;
}
function psd(base, layer, w, h) {                  // two layers, full canvas: base below, layer on top
  const plane = (X, c) => { const p = new Uint8Array(w * h); if (c < 0) p.fill(255); else for (let i = 0; i < p.length; i++) p[i] = X[i * 4 + c]; return p; };
  const rle = p => { const len = new Uint8Array(h * 2), out = new Uint8Array(w * h + h * (2 + (w >> 6)) + 64); let o = 0; for (let y = 0; y < h; y++) { const e = packbits(p, y * w, (y + 1) * w, out, o), n = e - o; len[y * 2] = n >> 8; len[y * 2 + 1] = n; o = e; } return [len, out.slice(0, o)]; };
  const parts = [], u = (n, b) => { const a = new Uint8Array(b); for (let i = b - 1; i >= 0; i--) { a[i] = n & 255; n = Math.floor(n / 256); } return a; }, s = t => Uint8Array.from(t, c => c.charCodeAt(0)), size = a => a.reduce((n, x) => n + x.length, 0);
  const ly = [['Without', base, [-1, 0, 1, 2]], ['Difference layer', layer, [3, 0, 1, 2]]].map(([name, X, ch]) => ({ name, data: ch.map(c => rle(plane(X, c))) }));
  const recs = [u(2, 2)], body = [];
  for (const l of ly) { recs.push(u(0, 4), u(0, 4), u(h, 4), u(w, 4), u(4, 2)); l.data.forEach((d, i) => { recs.push(u(i ? i - 1 : 65535, 2), u(2 + size(d), 4)); body.push(u(1, 2), ...d); });
    const nm = s(l.name), pad = new Uint8Array(Math.ceil((nm.length + 1) / 4) * 4); pad[0] = nm.length; pad.set(nm, 1); recs.push(s('8BIMnorm'), new Uint8Array([255, 0, 0, 0]), u(8 + pad.length, 4), u(0, 4), u(0, 4), pad); }
  const li = [...recs, ...body]; if (size(li) & 1) li.push(u(0, 1)); const L = size(li);
  const flat = [0, 1, 2].map(c => { const p = new Uint8Array(w * h); for (let i = 0; i < p.length; i++) { const a = layer[i * 4 + 3] / 255; p[i] = Math.round(layer[i * 4 + c] * a + base[i * 4 + c] * (1 - a)); } return rle(p); });
  parts.push(s('8BPS'), u(1, 2), u(0, 6), u(3, 2), u(h, 4), u(w, 4), u(8, 2), u(3, 2), u(0, 4), u(0, 4), u(4 + L + 4, 4), u(L, 4), ...li, u(0, 4), u(1, 2), ...flat.map(f => f[0]), ...flat.map(f => f[1]));
  return new Blob(parts, { type: 'image/vnd.adobe.photoshop' });
}

if (module) module.exports = { partsOf, splitOpen, splitLabel, splitCut, tidy, detect, compose, verify, blockNoise, components, distance, windows, localMovement, align, resample, exposure, analyse, finish, png, psd };
else {
  let job = null, last = null, pics = null, cut = null;
  self.onmessage = async ({ data: m }) => {
    const say = (t, x, tr) => self.postMessage({ t, id: m.id, ...x }, tr || []);
    try {
      if (m.t === 'tidy') { const L = new Uint8ClampedArray(m.px), gone = tidy(L, m.w, m.h); return say('tidy', { px: L.buffer, gone }, [L.buffer]); }
      if (m.t === 'splitOpen') { cut = splitOpen(new Uint8ClampedArray(m.px), m.w, m.h); return say('splitOpen', { W: cut.W, H: cut.H, n: cut.n, on: cut.on.slice().buffer }); }
      if (m.t === 'partOpen') { const c = splitOpen(new Uint8ClampedArray(m.px), m.w, m.h); return say('partOpen', { W: c.W, H: c.H, part: partsOf(c).buffer }); }
      if (m.t === 'partCut') { const parts = []; for (const p of splitCut({ px: new Uint8ClampedArray(m.px), w: m.w, h: m.h, W: m.W, H: m.H }, new Uint8Array(m.lab))) { parts.push({ n: p.n, x: p.x, y: p.y, w: p.w, h: p.h, blob: await png(p.px, p.w, p.h, true) }); p.px = null; } return say('partCut', { parts }); }
      if (m.t === 'splitLabel') { cut.lab = splitLabel(cut, new Uint8Array(m.marks), m.auto); return say('splitLabel', { lab: cut.lab.slice().buffer }); }
      if (m.t === 'splitCut') { const parts = []; for (const p of splitCut(cut, cut.lab)) { parts.push({ n: p.n, x: p.x, y: p.y, w: p.w, h: p.h, blob: await png(p.px, p.w, p.h, true) }); p.px = null; } return say('splitCut', { parts }); }
      if (m.t === 'load') pics = { src: new Uint8ClampedArray(m.src), sw: m.sw, sh: m.sh, base: new Uint8ClampedArray(m.base), w: m.w, h: m.h };
      if (m.t === 'swap') pics = { src: pics.base, sw: pics.w, sh: pics.h, base: pics.src, w: pics.sw, h: pics.sh };
      const fresh = m.t === 'load' || m.t === 'detect' || m.t === 'swap';
      if (fresh) { job = last = null; job = analyse(pics.src, pics.sw, pics.sh, pics.base, pics.w, pics.h, m.opt, (msg, f) => say('tick', { msg, f })); }
      if (fresh || m.t === 'compose') {
        if (!job) return; if (fresh) say('tick', { msg: 'Lifting the layer', f: .92 });
        const r = finish(job, m.edit ? new Uint8Array(m.edit) : null, new Set(m.off || []), m.opt); last = r.layer; const c = r.layer.slice();
        say('layer', { layer: c.buffer, regions: r.regions, stats: r.stats, info: job.info, box: job.box, fresh, reg: fresh && job.reg ? job.reg.slice().buffer : null, base: fresh ? job.base.slice().buffer : null }, [c.buffer]);
      }
      if (m.t === 'file') { const blob = m.kind === 'layer' ? await png(last, job.w, job.h, true) : m.kind === 'psd' ? psd(job.base, last, job.w, job.h) : await png(job.base, job.w, job.h, false); say('file', { kind: m.kind, blob }); }
    } catch (e) { say('fail', { msg: String(e && e.message || e), kind: m.kind }); }
  };
}
}
if (typeof window === 'undefined' && typeof module !== 'undefined') layerCore(null, module);
