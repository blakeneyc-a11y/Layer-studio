'use strict';
/* Clean up one layer by hand: rub parts out, bring them back, or tap a stray bit to remove it whole.
   window.layerClean({ name, img, under }) resolves with a PNG blob, or null when nothing was kept.
   under = { img, x, y, w, h }: the base picture and where it sits, in the layer's own pixels. */
{
const $ = id => document.getElementById('clean-' + id), root = document.getElementById('clean'), view = $('view'), vx = view.getContext('2d');
const canvas = (w, h, read) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return [c, c.getContext('2d', { willReadFrequently: !!read })]; };
const TILE = 256, ROOM = 120e6;                    // undo keeps up to this many bytes
let W = 0, H = 0, cur = null, cx = null, old = null, under = null, cam = null, tool = 'erase', look = 'base', steps = [], redone = [], open = null, step = null, stroke = null, busy = false, trimmed = false, glow = null, stale = true;

/* ---------- undo: only the tiles a change touched are remembered ---------- */
const begin = () => { step = new Map(); };
function guard(x0, y0, x1, y1) { // call before changing this area
  for (let ty = Math.max(0, Math.floor(y0 / TILE)); ty * TILE < Math.min(H, y1); ty++) for (let tx = Math.max(0, Math.floor(x0 / TILE)); tx * TILE < Math.min(W, x1); tx++) {
    const k = ty * 100000 + tx; if (!step.has(k)) step.set(k, cx.getImageData(tx * TILE, ty * TILE, Math.min(TILE, W - tx * TILE), Math.min(TILE, H - ty * TILE))); } }
function commit() { if (step && step.size) { steps.push(step); redone = []; let n = 0; for (let i = steps.length - 1; i >= 0; i--) { for (const t of steps[i].values()) n += t.data.length; if (n > ROOM && i < steps.length - 1) { steps.splice(0, i + 1); trimmed = true; break; } } } step = null; tools(); }
function put(s) { const back = new Map(); for (const [k, t] of s) { const x = k % 100000 * TILE, y = Math.floor(k / 100000) * TILE; back.set(k, cx.getImageData(x, y, t.width, t.height)); cx.putImageData(t, x, y); } stale = true; return back; }
const undo = () => { if (steps.length && !busy && !stroke) { redone.push(put(steps.pop())); say(''); tools(); draw(); } }, redo = () => { if (redone.length && !busy && !stroke) { steps.push(put(redone.pop())); say(''); tools(); draw(); } };

/* ---------- the brush sits above a finger, so the finger doesn't cover it; a mouse or pencil works right at its tip ---------- */
const touchy = matchMedia('(any-pointer:coarse)').matches; $('gapRow').hidden = !touchy; try { const g = localStorage.getItem('layer-gap'); if (g !== null) $('gap').value = g; } catch {}
const lift = () => { const g = touchy ? +$('gap').value : 0; return g + $('size').value / 2 * Math.min(1, g / 20); }; // screen px from the fingertip to the middle of the brush: the gap is measured from the brush's edge
let demo = 0; const show = () => { clearTimeout(demo); demo = setTimeout(() => { demo = 0; draw(); }, 1500); draw(); }; // moving a slider shows the brush and a fingertip for a moment
$('size').oninput = show; $('gap').oninput = () => { try { localStorage.setItem('layer-gap', $('gap').value); } catch {} say(''); show(); };

/* ---------- words and buttons ---------- */
const HELP = { erase: 'Rub out anything that shouldn’t be there. Pinch to zoom in for fine edges.', back: 'Paint over a part to bring it back.', eraseUp: 'The brush sits just above your finger. Pinch to zoom in for fine edges.', backUp: 'Paint over a part to bring it back. The brush sits just above your finger.', tap: 'Tap a shadow, smudge or stray bit to take it off whole.', move: 'Drag to move around, pinch to zoom.' };
const say = t => { $('note').textContent = t || (lift() && HELP[tool + 'Up']) || HELP[tool]; };
function tools() {
  for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.t === tool); for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === look);
  $('undo').disabled = busy || !steps.length; $('redo').disabled = busy || !redone.length; $('auto').disabled = $('done').disabled = busy; $('sizeRow').style.visibility = tool === 'erase' || tool === 'back' ? '' : 'hidden'; view.style.cursor = tool === 'move' ? 'grab' : tool === 'tap' ? 'pointer' : 'crosshair';
}
$('tools').onclick = e => { const t = e.target.dataset.t; if (t) { tool = t; say(''); tools(); draw(); } };
$('views').onclick = e => { const v = e.target.dataset.v; if (v) { look = v; tools(); draw(); } };
$('undo').onclick = undo; $('redo').onclick = redo;

/* ---------- drawing ---------- */
function fit() { const r = view.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); view.width = Math.max(1, Math.round(r.width * d)); view.height = Math.max(1, Math.round(r.height * d)); const m = 14 * d, under = Math.max(0, $('note').getBoundingClientRect().bottom - r.bottom), low = Math.max(0, lift() - 14 - ($('note').getBoundingClientRect().left < r.right ? under : 0)) * d, s = Math.min((view.width - 2 * m) / W, (view.height - 2 * m - low) / H); cam = { s, fit: s, d, x: (view.width - W * s) / 2, y: (view.height - low - H * s) / 2 }; } // low: room for a finger under the bottom edge
function keep() { const lim = (p, size, room) => { const e = room * .5; return Math.min(room - e + 0, Math.max(e - size, p)); }; cam.x = lim(cam.x, W * cam.s, view.width); cam.y = lim(cam.y, H * cam.s, view.height); }
function zoom(f, x, y) { const s = Math.min(Math.max(cam.s * f, cam.fit * .8), Math.max(12, cam.fit * 6)); cam.x = x - (x - cam.x) * s / cam.s; cam.y = y - (y - cam.y) * s / cam.s; cam.s = s; keep(); draw(); }
function traces() { // every pixel the layer has, faint ones made obvious
  if (!stale && glow) return glow; const k = Math.min(1, 1400 / Math.max(W, H)), [c, x] = canvas(Math.round(W * k), Math.round(H * k), true); x.drawImage(cur, 0, 0, c.width, c.height); const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) { const a = p[i + 3]; if (!a) continue; const f = a < 235; p[i] = f ? 226 : 70; p[i + 1] = f ? 20 : 74; p[i + 2] = f ? 50 : 84; p[i + 3] = f ? Math.min(255, 110 + a) : 255; } x.putImageData(d, 0, 0); stale = false; return glow = c;
}
let queued = false; const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
function paint() {
  queued = false; if (!cur) return; vx.setTransform(1, 0, 0, 1, 0, 0); vx.clearRect(0, 0, view.width, view.height); vx.setTransform(cam.s, 0, 0, cam.s, cam.x, cam.y); vx.imageSmoothingEnabled = cam.s < 3; vx.imageSmoothingQuality = 'high';
  if (look === 'traces') { vx.fillStyle = '#fff'; vx.fillRect(0, 0, W, H); vx.drawImage(traces(), 0, 0, W, H); } else { if (look === 'base' && under) vx.drawImage(under.img, under.x, under.y, under.w, under.h); vx.drawImage(cur, 0, 0); }
  vx.setTransform(1, 0, 0, 1, 0, 0); const ring = (x, y, r) => { vx.beginPath(); vx.arc(x, y, r, 0, 7); vx.lineWidth = 3.5 * cam.d; vx.strokeStyle = '#fff'; vx.stroke(); vx.lineWidth = 1.5 * cam.d; vx.strokeStyle = '#111'; vx.stroke(); };
  if (stroke) ring(...stroke.at, stroke.r * cam.s); else if (demo) { const x = view.width / 2, y = view.height / 2, u = lift() * cam.d; if (touchy) { vx.beginPath(); vx.arc(x, y + u / 2, 22 * cam.d, 0, 7); vx.fillStyle = 'rgba(255,255,255,.6)'; vx.fill(); vx.lineWidth = cam.d; vx.strokeStyle = 'rgba(0,0,0,.45)'; vx.stroke(); } ring(x, y - u / 2, $('size').value / 2 * cam.d); }
}

/* ---------- the brush ---------- */
function stamp(x, y, r, back) {
  const q = Math.ceil(r) + 1, x0 = Math.floor(x - q), y0 = Math.floor(y - q), n = 2 * q + 1; if (x0 >= W || y0 >= H || x0 + n <= 0 || y0 + n <= 0) return; guard(x0, y0, x0 + n, y0 + n);
  const soft = c => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, '#000'); g.addColorStop(.75, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)'); return g; };
  cx.globalCompositeOperation = 'destination-out'; cx.fillStyle = soft(cx); cx.fillRect(x0, y0, n, n);
  if (back) { const [c, t] = stroke.pad && stroke.pad[0].width === n ? stroke.pad : (stroke.pad = canvas(n, n)); t.setTransform(1, 0, 0, 1, 0, 0); t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, n, n); t.drawImage(old, -x0, -y0); t.setTransform(1, 0, 0, 1, -x0, -y0); t.globalCompositeOperation = 'destination-in'; t.fillStyle = soft(t); t.fillRect(x0, y0, n, n); cx.globalCompositeOperation = 'lighter'; cx.drawImage(c, x0, y0); }
  cx.globalCompositeOperation = 'source-over'; stale = true;
}
function rub(q) { const p = [q[0], q[1] - stroke.up], [x1, y1] = img(p), [x0, y0] = stroke.last || [x1, y1], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(.5, stroke.r / 4))); for (let i = 1; i <= n; i++) stamp(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, stroke.r, tool === 'back'); stroke.last = [x1, y1]; stroke.at = p; }

/* ---------- tap to take off ----------
   On something faint: everything faint joined to it goes, and solid parts stay. On something solid: that separate piece goes. */
function pluck(px, py) {
  const d = cx.getImageData(0, 0, W, H).data, A = i => d[i * 4 + 3], X0 = Math.floor(px), Y0 = Math.floor(py), R = Math.ceil(10 * cam.d / cam.s); let seed = -1;
  for (let r = 0; r <= R && seed < 0; r++) for (let j = -r; j <= r && seed < 0; j++) for (let i = -r; i <= r; i++) { if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue; const x = X0 + i, y = Y0 + j; if (x >= 0 && y >= 0 && x < W && y < H && A(y * W + x) > 3) { seed = y * W + x; break; } }
  if (seed < 0) return say('Nothing there. Tap right on the bit you want gone.');
  const faint = A(seed) < 200, hit = new Uint8Array(W * H), st = [seed]; hit[seed] = 1; let n = 0, all = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
  while (st.length) { const i = st.pop(), x = i % W, y = (i / W) | 0; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const X = x + k, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const q = Y * W + X, a = A(q); if (!hit[q] && (faint ? a > 0 && a < 200 : a > 20)) { hit[q] = 1; st.push(q); } } }
  for (let i = 0; i < W * H; i++) if (A(i) > 20) all++; if (!faint && n > all * .5) return say('That’s the main part of the layer. Use Erase for bits of it.');
  if (faint) { // leave the soft edge of solid parts alone, or cutting it would make them jagged
    const e = Math.max(1, Math.round(1.5 * Math.max(1, Math.max(W, H) / 1500))); let left = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * W + x; if (!hit[i]) continue; let near = false; for (let j = -e; j <= e && !near; j++) for (let k = -e; k <= e; k++) { const X = x + k, Y = y + j; if (X >= 0 && Y >= 0 && X < W && Y < H && A(Y * W + X) >= 200) { near = true; break; } } if (near) hit[i] = 0; else left++; }
    if (!left) return say('That’s the soft edge of the layer, so it was left. Use Erase if you want it gone.'); }
  begin(); guard(x0, y0, x1 + 1, y1 + 1); const w = x1 - x0 + 1, h = y1 - y0 + 1, o = cx.getImageData(x0, y0, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (hit[(y + y0) * W + x + x0]) o.data[(y * w + x) * 4 + 3] = 0; cx.putImageData(o, x0, y0); stale = true; commit(); say('Taken off.'); draw();
}

/* ---------- clean the lot ---------- */
$('auto').onclick = () => {
  if (busy) return; busy = true; tools(); say('Cleaning…'); const url = URL.createObjectURL(new Blob([`(${layerCore})(self)`], { type: 'text/javascript' })), w = new Worker(url), mine = open, d = cx.getImageData(0, 0, W, H);
  const end = t => { w.terminate(); URL.revokeObjectURL(url); if (open !== mine) return; busy = false; tools(); say(t); draw(); };
  w.onerror = () => end('This device ran out of room for that. Erase still works.');
  w.onmessage = ({ data: m }) => { if (m.t === 'fail') return end('That did not work. Erase still works.'); if (m.t !== 'tidy' || open !== mine) return; if (!m.gone) return end('Nothing obvious to clean. Try Leftovers to see faint marks.'); try { const px = new ImageData(new Uint8ClampedArray(m.px), W, H); begin(); guard(0, 0, W, H); cx.putImageData(px, 0, 0); stale = true; commit(); end('Cleaned. Undo if it took too much.'); } catch { step = null; end('That did not work. Erase still works.'); } };
  w.postMessage({ t: 'tidy', px: d.data.buffer, w: W, h: H }, [d.data.buffer]);
};

/* ---------- fingers, mouse, keys ---------- */
const ptr = new Map(); let pinch = null, tap = null;
const pos = e => { const r = view.getBoundingClientRect(), k = view.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }, img = ([x, y]) => [(x - cam.x) / cam.s, (y - cam.y) / cam.s];
const down = e => { if (!cur || busy || e.button > 0) return; e.preventDefault(); const p = pos(e); ptr.set(e.pointerId, p); try { view.setPointerCapture(e.pointerId); } catch {}
  if (ptr.size > 1) { if (stroke) { put(step); step = null; stroke = null; } tap = null; const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return draw(); } // a second finger means zoom, so the mark it started is undone
  if (tool === 'erase' || tool === 'back') { begin(); clearTimeout(demo); demo = 0; stroke = { r: $('size').value / 2 * cam.d / cam.s, at: p, up: e.pointerType === 'touch' ? lift() * cam.d : 0 }; rub(p); draw(); } else if (tool === 'tap') tap = p; };
view.addEventListener('pointerdown', down); $('note').addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && lift() && (tool === 'erase' || tool === 'back')) down(e); }); // starting just under the picture reaches its bottom edge
view.addEventListener('pointermove', e => { const q = ptr.get(e.pointerId); if (!q) return; const p = pos(e); ptr.set(e.pointerId, p);
  if (pinch) { if (ptr.size < 2) return; const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); pinch = { d, m }; return; }
  if (stroke) { const c = e.getCoalescedEvents ? e.getCoalescedEvents() : []; for (const v of c.length ? c : [e]) rub(pos(v)); draw(); } else if (tap && Math.hypot(p[0] - tap[0], p[1] - tap[1]) > 10 * cam.d) tap = null; else if (tool === 'move') { cam.x += p[0] - q[0]; cam.y += p[1] - q[1]; keep(); draw(); } });
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, e => { if (!ptr.delete(e.pointerId)) return; if (stroke) { stroke = null; commit(); say(''); draw(); } else if (tap && !pinch && t === 'pointerup') pluck(...img(tap)); tap = null; if (!ptr.size) pinch = null; });
view.addEventListener('wheel', e => { if (!cur) return; e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 200), ...pos(e)); }, { passive: false });
$('zfit').onclick = () => { fit(); draw(); };
root.addEventListener('keydown', e => { e.stopPropagation(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } });
new ResizeObserver(() => { if (cur && root.open) { fit(); draw(); } }).observe(view);

/* ---------- open and close ---------- */
let sure = false; const close = out => { const f = open; open = null; ptr.clear(); stroke = step = pinch = tap = glow = under = null; for (const c of [cur, old]) if (c) c.width = c.height = 0; cur = cx = old = null; steps = []; redone = []; busy = false; root.close(); f && f(out); };
const leave = () => { if ((steps.length || trimmed) && !sure) { sure = true; $('cancel').textContent = 'Discard changes'; say('You have changes that aren’t kept yet. Tap Done to keep them.'); return; } close(null); };
$('cancel').onclick = leave; root.addEventListener('cancel', e => { e.preventDefault(); leave(); });
$('done').onclick = async () => {
  if (busy || !cur) return; if (!steps.length && !trimmed) return close(null); const d = cx.getImageData(0, 0, W, H).data; let any = false; for (let i = 3; i < d.length; i += 4) if (d[i] > 3) { any = true; break; } if (!any) return say('There’s nothing left in this layer. Undo, or cancel and use Remove instead.');
  busy = true; tools(); say('Keeping your changes…'); const b = await new Promise(r => cur.toBlob(r, 'image/png')); if (!b) { busy = false; tools(); return say('This device ran out of room to keep that. Try again.'); } close(b);
};
window.layerClean = ({ name, img: pic, under: u }) => new Promise(ok => {
  const k = Math.min(1, Math.sqrt(self.layerRoom.canvas / (pic.naturalWidth * pic.naturalHeight))); open = ok; W = Math.floor(pic.naturalWidth * k); H = Math.floor(pic.naturalHeight * k); [cur, cx] = canvas(W, H, true); cx.drawImage(pic, 0, 0, W, H); let ox; [old, ox] = canvas(W, H); ox.drawImage(pic, 0, 0, W, H); under = u && { img: u.img, x: u.x * k, y: u.y * k, w: u.w * k, h: u.h * k }; tool = 'erase'; look = 'base'; stale = true; sure = trimmed = false; $('cancel').textContent = 'Cancel'; $('title').textContent = name; root.showModal(); fit(); say(''); tools(); draw();
});
}
