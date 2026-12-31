'use strict';
/* Split one layer into the separate things in it. The pieces are guessed first; drawing on one corrects the guess.
   window.layerSplit({ name, img, under }) resolves with [{ blob, name, x, y, w, h }] front first, in the layer's own pixels, or null.
   under = { img, x, y, w, h }: the background and where it sits, in the layer's own pixels. */
{
const $ = id => document.getElementById('split-' + id), root = document.getElementById('split'), view = $('view'), vx = view.getContext('2d'), MOST = 6;
const INK = [[], [31, 119, 255], [255, 140, 0], [20, 170, 90], [200, 60, 210], [225, 45, 60], [0, 170, 190]];
const canvas = (w, h, read) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return [c, c.getContext('2d', { willReadFrequently: !!read })]; };
let W = 0, H = 0, w = 0, h = 0, pic = null, under = null, cam = null, worker = null, done = null, on = null, lab = null, marks = [], pieces = [], at = 1, auto = true, found = 1, tool = 'draw', look = 'all', stroke = null, busy = true, again = false, tint = null, mask = null, sure = false, share = [], scale = 1;

/* ---------- words and buttons ---------- */
const HELP = () => tool === 'move' ? 'Drag to move around, pinch to zoom.' : look === 'one' ? `This is ${pieces[at - 1]} on its own.` : filled() > 1 ? `Not right? Pick a piece, then draw on whatever belongs to it.` : pieces.length < 2 ? 'This looks like one piece. Tap Add piece, then draw a line on each thing you want separated.' : `Draw a line on ${pieces[at - 1]}. Then pick the other piece and draw on that.`;
const say = t => { $('note').textContent = t || HELP(); }, filled = () => share.filter(n => n > 0).length;
function tools() {
  const box = $('pieces'); box.textContent = ''; pieces.forEach((name, i) => { const b = document.createElement('button'), dot = document.createElement('i'); dot.style.background = `rgb(${INK[i + 1]})`; b.append(dot, name); b.setAttribute('aria-pressed', at === i + 1); b.classList.toggle('none', !share[i + 1]); b.onclick = () => { at = i + 1; $('name').value = pieces[i]; say(''); tools(); draw(); }; box.append(b); });
  if (pieces.length < MOST) { const b = document.createElement('button'); b.textContent = '+ Add piece'; b.disabled = busy && !lab; b.onclick = () => { let n = pieces.length + 1; pieces.push(`Piece ${n}`); at = n; tool = 'draw'; look = 'all'; $('name').value = pieces[n - 1]; say(`Now draw on whatever should be ${pieces[n - 1]}.`); tools(); draw(); }; box.append(b); }
  for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.t === tool); for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === look);
  $('undo').disabled = !marks.length; $('scratch').hidden = found < 2; $('scratch').textContent = auto ? 'Start from scratch' : 'Find the pieces for me'; $('done').disabled = busy || filled() < 2; view.style.cursor = tool === 'move' ? 'grab' : 'crosshair';
}
$('tools').onclick = e => { const t = e.target.dataset.t; if (t) { tool = t; say(''); tools(); } }; $('views').onclick = e => { const v = e.target.dataset.v; if (v) { look = v; say(''); tools(); draw(); } };
$('name').oninput = () => { pieces[at - 1] = $('name').value.trim() || `Piece ${at}`; tools(); }; $('name').onkeydown = e => { if (e.key === 'Enter') $('name').blur(); };
const undo = () => { if (marks.length && !stroke) { marks.pop(); ask(); tools(); draw(); } }; $('undo').onclick = undo;
$('scratch').onclick = () => { auto = !auto; marks = []; pieces = auto ? named(found) : ['Piece 1', 'Piece 2']; at = 1; $('name').value = pieces[0]; look = 'all'; tool = 'draw'; share = []; ask(); tools(); say(''); };
const named = n => Array.from({ length: n }, (_, i) => `Piece ${i + 1}`);

/* ---------- working out who gets what ---------- */
function ask() { // the newest drawing always wins, so ask again if something changed meanwhile
  if (busy) { again = true; return; } busy = true; again = false; const m = new Uint8Array(w * h), kx = w / W, ky = h / H;
  for (const s of marks) { const r = Math.max(.7, s.r * kx); for (let q = 0; q < s.pts.length; q++) { const [x1, y1] = s.pts[q], [x0, y0] = s.pts[Math.max(0, q - 1)], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * kx)); for (let u = 1; u <= n; u++) { const x = (x0 + (x1 - x0) * u / n) * kx, y = (y0 + (y1 - y0) * u / n) * ky; for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(w - 1, x + r); i++) if ((i + .5 - x) ** 2 + (j + .5 - y) ** 2 <= r * r + .5) m[j * w + i] = s.n; } } }
  worker.postMessage({ t: 'splitLabel', marks: m.buffer, auto }, [m.buffer]);
}
function got(m) {
  if (m.t === 'fail') { busy = false; tools(); return say('That didn’t work. Try again, or cancel.'); }
  if (m.t === 'splitOpen') { w = m.W; h = m.H; found = Math.min(MOST, m.n); on = new Uint8Array(m.on); pieces = named(found); auto = true; $('name').value = pieces[0]; busy = false; return ask(); }
  if (m.t === 'splitLabel') { lab = new Uint8Array(m.lab); share = Array(MOST + 1).fill(0); for (const l of lab) if (l) share[l]++; busy = false; colour(); if (again) return ask(); tools(); say(found > 1 && auto && !marks.length ? `Found ${found} pieces. ${HELP()}` : ''); draw(); return; }
  if (m.t === 'splitCut') close(m.parts.map(p => ({ blob: p.blob, name: pieces[p.n - 1], x: p.x / scale, y: p.y / scale, w: p.w / scale, h: p.h / scale })));
}
function colour() { // every piece in its own colour with a line between them, and a plain mask of each
  const [c, x] = canvas(w, h), d = x.createImageData(w, h), p = d.data; for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { const q = y * w + i, l = lab[q]; if (!l) continue; const edge = (i + 1 < w && lab[q + 1] && lab[q + 1] !== l) || (y + 1 < h && lab[q + w] && lab[q + w] !== l), k = INK[l]; p[q * 4] = edge ? 255 : k[0]; p[q * 4 + 1] = edge ? 255 : k[1]; p[q * 4 + 2] = edge ? 255 : k[2]; p[q * 4 + 3] = edge ? 255 : 125; } x.putImageData(d, 0, 0); tint = c; mask = null;
}
function alone() { if (mask && mask.n === at) return mask.c; const k = Math.min(1, 1200 / Math.max(W, H)), [c, x] = canvas(Math.round(W * k), Math.round(H * k)), [m, y] = canvas(w, h), d = y.createImageData(w, h); for (let i = 0; i < lab.length; i++) d.data[i * 4 + 3] = lab[i] === at ? 255 : 0; y.putImageData(d, 0, 0); x.drawImage(pic, 0, 0, c.width, c.height); x.globalCompositeOperation = 'destination-in'; x.drawImage(m, 0, 0, c.width, c.height); mask = { n: at, c }; return c; }

/* ---------- drawing ---------- */
function fit() { const r = view.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); view.width = Math.max(1, Math.round(r.width * d)); view.height = Math.max(1, Math.round(r.height * d)); const m = 14 * d, s = Math.min((view.width - 2 * m) / W, (view.height - 2 * m) / H); cam = { s, fit: s, d, x: (view.width - W * s) / 2, y: (view.height - H * s) / 2 }; }
function keep() { const lim = (p, size, room) => Math.min(room / 2, Math.max(room / 2 - size, p)); cam.x = lim(cam.x, W * cam.s, view.width); cam.y = lim(cam.y, H * cam.s, view.height); }
function zoom(f, x, y) { const s = Math.min(Math.max(cam.s * f, cam.fit * .8), Math.max(8, cam.fit * 6)); cam.x = x - (x - cam.x) * s / cam.s; cam.y = y - (y - cam.y) * s / cam.s; cam.s = s; keep(); draw(); }
let queued = false; const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
function trail(s, c, extra) { vx.strokeStyle = c; vx.lineWidth = s.r * 2 + extra; vx.lineCap = vx.lineJoin = 'round'; vx.beginPath(); s.pts.forEach(([x, y], i) => i ? vx.lineTo(x, y) : vx.moveTo(x, y)); if (s.pts.length === 1) vx.lineTo(s.pts[0][0] + .01, s.pts[0][1]); vx.stroke(); }
function paint() {
  queued = false; if (!pic) return; vx.setTransform(1, 0, 0, 1, 0, 0); vx.clearRect(0, 0, view.width, view.height); vx.setTransform(cam.s, 0, 0, cam.s, cam.x, cam.y); vx.imageSmoothingEnabled = cam.s < 3; vx.imageSmoothingQuality = 'high';
  if (under) vx.drawImage(under.img, under.x, under.y, under.w, under.h);
  if (look === 'one' && lab) vx.drawImage(alone(), 0, 0, W, H); else { vx.drawImage(pic, 0, 0, W, H); if (look === 'all' && tint) vx.drawImage(tint, 0, 0, W, H); if (look === 'all') for (const s of stroke ? [...marks, stroke] : marks) { trail(s, '#fff', 3 * cam.d / cam.s); trail(s, `rgb(${INK[s.n]})`, 0); } }
  vx.setTransform(1, 0, 0, 1, 0, 0);
}

/* ---------- fingers, mouse, keys ---------- */
const ptr = new Map(); let pinch = null; const pos = e => { const r = view.getBoundingClientRect(), k = view.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }, img = ([x, y]) => [(x - cam.x) / cam.s, (y - cam.y) / cam.s];
view.addEventListener('pointerdown', e => { if (!pic || !lab || e.button > 0) return; e.preventDefault(); const p = pos(e); ptr.set(e.pointerId, p); try { view.setPointerCapture(e.pointerId); } catch {}
  if (ptr.size > 1) { stroke = null; const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return draw(); }
  if (tool === 'draw') { if (look !== 'all') { look = 'all'; tools(); } stroke = { n: at, r: 5 * cam.d / cam.s, pts: [img(p)] }; draw(); } });
view.addEventListener('pointermove', e => { const q = ptr.get(e.pointerId); if (!q) return; const p = pos(e); ptr.set(e.pointerId, p);
  if (pinch) { if (ptr.size < 2) return; const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); pinch = { d, m }; return; }
  if (stroke) { stroke.pts.push(img(p)); draw(); } else if (tool === 'move') { cam.x += p[0] - q[0]; cam.y += p[1] - q[1]; keep(); draw(); } });
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, e => { if (!ptr.delete(e.pointerId)) return; if (stroke) { const s = stroke; stroke = null; if (t === 'pointerup') { marks.push(s); ask(); tools(); } draw(); } if (!ptr.size) pinch = null; });
view.addEventListener('wheel', e => { if (!pic) return; e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 200), ...pos(e)); }, { passive: false }); $('zfit').onclick = () => { fit(); draw(); };
root.addEventListener('keydown', e => { e.stopPropagation(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && e.target !== $('name')) { e.preventDefault(); undo(); } }); new ResizeObserver(() => { if (pic && root.open) { fit(); draw(); } }).observe(view);

/* ---------- open and close ---------- */
function close(out) { const f = done; done = null; if (worker) worker.terminate(); worker = null; ptr.clear(); if (pic && pic.getContext) pic.width = pic.height = 0; pic = under = lab = on = tint = mask = stroke = pinch = null; marks = []; root.close(); f && f(out); }
const leave = () => { if (marks.length && !sure) { sure = true; $('cancel').textContent = 'Discard'; return say('This hasn’t been split yet. Tap Split to keep it as separate layers.'); } close(null); }; $('cancel').onclick = leave; root.addEventListener('cancel', e => { e.preventDefault(); leave(); });
$('done').onclick = () => { if (busy || filled() < 2) return; busy = true; tools(); $('done').disabled = true; say('Splitting…'); worker.postMessage({ t: 'splitCut' }); };
window.layerSplit = ({ name, img: from, under: u }) => new Promise(ok => {
  done = ok; const k = Math.min(1, Math.sqrt(self.layerRoom.canvas / (from.naturalWidth * from.naturalHeight))); W = Math.floor(from.naturalWidth * k); H = Math.floor(from.naturalHeight * k); let x; [pic, x] = canvas(W, H, true); x.drawImage(from, 0, 0, W, H); under = u && { img: u.img, x: u.x * k, y: u.y * k, w: u.w * k, h: u.h * k };
  lab = tint = mask = null; share = []; marks = []; pieces = ['Piece 1']; at = 1; found = 1; auto = true; tool = 'draw'; look = 'all'; busy = true; again = sure = false; $('cancel').textContent = 'Cancel'; $('title').textContent = `Split ${name}`; $('name').value = pieces[0]; root.showModal(); fit(); tools(); say('Looking for separate pieces…'); draw();
  const url = URL.createObjectURL(new Blob([`(${layerCore})(self)`], { type: 'text/javascript' })), mine = worker = new Worker(url), d = x.getImageData(0, 0, W, H); setTimeout(() => URL.revokeObjectURL(url), 10000);
  worker.onmessage = ({ data }) => { if (worker === mine) got(data); }; worker.onerror = () => { if (worker === mine) { busy = true; tools(); say('This device ran out of room for that. Cancel, then try with fewer layers open.'); } };
  worker.postMessage({ t: 'splitOpen', px: d.data.buffer, w: W, h: H }, [d.data.buffer]); scale = k;
});
}
