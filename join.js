'use strict';
/* Combine: pick bits from any layers, or whole ones, and put them together as one layer.
   window.layerJoin({ base, layers }) takes the background and the layers front first, each { id, name, el, x, y, w, h, op, on }.
   It resolves with null, or { into, name, copy, x, y, w, h, blob, slot, took: [id], left: [{ id, blob, x, y, w, h } or { id, gone }] }.
   What is picked is what can be seen: the brush takes from the frontmost layer under it, and a layer switched off here is out of the way. */
{
const $ = id => document.getElementById('join-' + id), root = document.getElementById('join'), sheet = document.getElementById('joinBox'), view = $('view'), vx = view.getContext('2d');
const canvas = (w, h, read) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return [c, c.getContext('2d', { willReadFrequently: !!read })]; };
let base = null, all = [], cam = null, tool = 'part', worker = null, waiting = null, done = null, past = [], stroke = null, only = false, busy = false, sure = false;

/* ---------- the helper: one question at a time ---------- */
let line = Promise.resolve(); const ask = (msg, move) => line = line.catch(() => {}).then(() => new Promise((ok, no) => { if (!worker) return no(Error('closed')); waiting = { ok, no }; worker.postMessage(msg, move || []); }));
function pixels(q) { const k = Math.min(1, Math.sqrt(self.layerRoom.canvas / (q.el.naturalWidth * q.el.naturalHeight))), w = Math.floor(q.el.naturalWidth * k), h = Math.floor(q.el.naturalHeight * k), [c, x] = canvas(w, h, true); x.drawImage(q.el, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data; c.width = c.height = 0; return { px: d.buffer, w, h }; }
async function ready(q) { // find the parts in a layer the first time it is needed
  if (q.part) return; if (q.busy) return q.busy; return q.busy = (async () => { const p = pixels(q), m = await ask({ t: 'partOpen', ...p }, [p.px]); q.W = m.W; q.H = m.H; q.part = new Uint16Array(m.part); q.sel = new Uint8Array(m.W * m.H); q.size = 0; for (const v of q.part) if (v) q.size++; q.got = 0; })();
}

/* ---------- words and buttons ---------- */
const HELP = { part: 'Tap each bit you want, in any layer. Tap it again to leave it out.', whole: 'Tap a layer in the picture to take all of it. Tap again to leave it out.', brush: 'Paint over what you want. It takes from the layer you can see.', unpick: 'Paint over anything you don’t want.', move: 'Drag to move around, pinch to zoom.' };
const used = () => all.filter(q => q.got > 0), listed = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '';
const say = t => { $('note').textContent = t || (used().length ? `Picked from ${listed(used().map(q => q.name))}. ` : '') + (used().length && tool !== 'move' ? 'Keep going, or tap Next.' : HELP[tool]); };
function tools() {
  const box = $('from'), lead = document.createElement('span'); lead.className = 'small soft'; lead.textContent = 'Showing'; box.replaceChildren(lead); for (const q of all) { const b = document.createElement('button'); b.textContent = q.name; b.setAttribute('aria-pressed', q.use); b.onclick = () => use(q, !q.use); box.append(b); }
  for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.t === tool); $('sizeRow').style.visibility = tool === 'brush' || tool === 'unpick' ? '' : 'hidden'; $('undo').disabled = busy || !past.length; $('only').disabled = !used().length; $('only').setAttribute('aria-pressed', only); $('next').disabled = busy || !used().length; view.style.cursor = tool === 'move' ? 'grab' : tool === 'brush' || tool === 'unpick' ? 'crosshair' : 'pointer';
}
async function use(q, on) { if (busy) return; q.use = on; tools(); draw(); if (on && !q.part) { say(`Looking at ${q.name}…`); try { await ready(q); } catch { if (done) say('That layer could not be read.'); return; } } say(on ? '' : `${q.name} is out of the way, so you can reach what’s behind it.`); draw(); }
$('tools').onclick = e => { const t = e.target.dataset.t; if (t) { tool = t; say(''); tools(); } }; $('only').onclick = () => { only = !only; tools(); draw(); };

/* ---------- picking ---------- */
const open = () => all.filter(q => q.use && q.part), cell = (q, x, y) => { const i = Math.floor((x - q.x) * q.W / q.w), j = Math.floor((y - q.y) * q.H / q.h); return i < 0 || j < 0 || i >= q.W || j >= q.H ? -1 : j * q.W + i; };
let step = null; const begin = () => { step = new Map(); }, touch = q => { if (!step.has(q)) step.set(q, q.sel.slice()); q.tint = q.lone = null; };
function commit() { for (const [q] of step) { let n = 0; for (const v of q.sel) n += v; q.got = n; } if (step.size) { past.push(step); if (past.length > 40) past.shift(); } step = null; if (!used().length) only = false; tools(); draw(); }
const undo = () => { if (busy || stroke || !past.length) return; for (const [q, s] of past.pop()) { q.sel = s; q.tint = q.lone = null; let n = 0; for (const v of s) n += v; q.got = n; } if (!used().length) only = false; say(''); tools(); draw(); }; $('undo').onclick = undo;
function under(x, y) { // the frontmost layer here, or the closest thing within a fingertip
  const L = open(), R = 12 * cam.d / cam.s; for (const r of [0, .35, .7, 1]) for (const q of L) for (let a = 0; a < (r ? 12 : 1); a++) { const i = cell(q, x + Math.cos(a * Math.PI / 6) * r * R, y + Math.sin(a * Math.PI / 6) * r * R); if (i >= 0 && q.part[i]) return { q, i }; } return null; }
function tap(x, y) {
  const hit = under(x, y); if (!hit) return say(open().length ? 'Nothing there. Tap right on a layer.' : 'Still looking at your layers…'); const { q, i } = hit, id = q.part[i]; let n = 0, on = 0; for (let k = 0; k < q.part.length; k++) if (tool === 'whole' ? q.part[k] : q.part[k] === id) { n++; on += q.sel[k]; }
  const v = on > n * .6 ? 0 : 1; begin(); touch(q); for (let k = 0; k < q.part.length; k++) if (tool === 'whole' ? q.part[k] : q.part[k] === id) q.sel[k] = v; commit(); say(v ? '' : used().length ? '' : HELP[tool]);
}
function rub(p) {
  const [x1, y1] = img(p), [x0, y0] = stroke.last || [x1, y1], r = stroke.r, L = open(), n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (r * .4)));
  for (let s = 1; s <= n; s++) { const x = x0 + (x1 - x0) * s / n, y = y0 + (y1 - y0) * s / n; L.forEach((q, z) => { const kx = q.w / q.W, ky = q.h / q.H, i0 = Math.max(0, Math.floor((x - r - q.x) / kx)), i1 = Math.min(q.W - 1, Math.floor((x + r - q.x) / kx)), j0 = Math.max(0, Math.floor((y - r - q.y) / ky)), j1 = Math.min(q.H - 1, Math.floor((y + r - q.y) / ky));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * q.W + i; if (!q.part[k] || q.sel[k] === (tool === 'brush' ? 1 : 0)) continue; const X = q.x + (i + .5) * kx, Y = q.y + (j + .5) * ky; if ((X - x) ** 2 + (Y - y) ** 2 > r * r) continue;
      if (tool === 'brush') { let hid = false; for (let a = 0; a < z && !hid; a++) { const c = cell(L[a], X, Y); hid = c >= 0 && L[a].part[c] > 0; } if (hid) continue; } touch(q); q.sel[k] = tool === 'brush' ? 1 : 0; } }); }
  stroke.last = [x1, y1]; stroke.at = p;
}

/* ---------- drawing ---------- */
function fit() { const r = view.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); view.width = Math.max(1, Math.round(r.width * d)); view.height = Math.max(1, Math.round(r.height * d)); const m = 10 * d, s = Math.min((view.width - 2 * m) / base.w, (view.height - 2 * m) / base.h); cam = { s, fit: s, d, x: (view.width - base.w * s) / 2, y: (view.height - base.h * s) / 2 }; }
function keep() { const lim = (p, size, room) => Math.min(room / 2, Math.max(room / 2 - size, p)); cam.x = lim(cam.x, base.w * cam.s, view.width); cam.y = lim(cam.y, base.h * cam.s, view.height); }
function zoom(f, x, y) { const s = Math.min(Math.max(cam.s * f, cam.fit * .8), Math.max(8, cam.fit * 8)); cam.x = x - (x - cam.x) * s / cam.s; cam.y = y - (y - cam.y) * s / cam.s; cam.s = s; keep(); draw(); }
function tint(q) { if (q.tint) return q.tint; const { W, H, sel } = q, [c, x] = canvas(W, H), d = x.createImageData(W, H), p = d.data; for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) { const k = y * W + i; if (!sel[k]) continue; const e = !i || !y || i === W - 1 || y === H - 1 || !sel[k - 1] || !sel[k + 1] || !sel[k - W] || !sel[k + W]; p[k * 4] = e ? 255 : 31; p[k * 4 + 1] = e ? 255 : 119; p[k * 4 + 2] = 255; p[k * 4 + 3] = e ? 255 : 130; } x.putImageData(d, 0, 0); return q.tint = c; }
function lone(q) { if (q.lone) return q.lone; const k = Math.min(1, 1200 / Math.max(q.el.naturalWidth, q.el.naturalHeight)), [c, x] = canvas(Math.round(q.el.naturalWidth * k), Math.round(q.el.naturalHeight * k)), [m, y] = canvas(q.W, q.H), d = y.createImageData(q.W, q.H); for (let i = 0; i < q.sel.length; i++) d.data[i * 4 + 3] = q.sel[i] * 255; y.putImageData(d, 0, 0); x.drawImage(q.el, 0, 0, c.width, c.height); x.globalCompositeOperation = 'destination-in'; x.drawImage(m, 0, 0, c.width, c.height); return q.lone = c; }
let queued = false; const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
function paint() {
  queued = false; if (!base) return; vx.setTransform(1, 0, 0, 1, 0, 0); vx.clearRect(0, 0, view.width, view.height); vx.setTransform(cam.s, 0, 0, cam.s, cam.x, cam.y); vx.imageSmoothingEnabled = cam.s < 3; vx.imageSmoothingQuality = 'high'; vx.drawImage(base.el, base.x, base.y, base.w, base.h);
  const L = [...all].reverse(); if (only) { for (const q of L) if (q.got) vx.drawImage(lone(q), q.x, q.y, q.w, q.h); } else { for (const q of L) if (q.use) { vx.globalAlpha = Math.max(.25, q.op); vx.drawImage(q.el, q.x, q.y, q.w, q.h); } vx.globalAlpha = 1; for (const q of L) if (q.use && q.part) vx.drawImage(tint(q), q.x, q.y, q.w, q.h); }
  vx.setTransform(1, 0, 0, 1, 0, 0); if (stroke) { vx.beginPath(); vx.arc(...stroke.at, stroke.r * cam.s, 0, 7); vx.lineWidth = 2 * cam.d; vx.strokeStyle = '#fff'; vx.stroke(); vx.lineWidth = cam.d; vx.strokeStyle = '#111'; vx.stroke(); }
}

/* ---------- fingers, mouse, keys ---------- */
const ptr = new Map(); let pinch = null, dab = null; const pos = e => { const r = view.getBoundingClientRect(), k = view.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }, img = ([x, y]) => [(x - cam.x) / cam.s, (y - cam.y) / cam.s];
view.addEventListener('pointerdown', e => { if (!base || busy || e.button > 0) return; e.preventDefault(); const p = pos(e); ptr.set(e.pointerId, p); try { view.setPointerCapture(e.pointerId); } catch {}
  if (ptr.size > 1) { if (stroke) { for (const [q, s] of step) { q.sel = s; q.tint = q.lone = null; } step = stroke = null; } dab = null; const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; return draw(); }
  if (tool === 'brush' || tool === 'unpick') { only = false; begin(); stroke = { r: $('size').value / 2 * cam.d / cam.s, at: p }; rub(p); draw(); } else if (tool !== 'move') dab = p; });
view.addEventListener('pointermove', e => { const q = ptr.get(e.pointerId); if (!q) return; const p = pos(e); ptr.set(e.pointerId, p);
  if (pinch) { if (ptr.size < 2) return; const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); pinch = { d, m }; return; }
  if (stroke) { rub(p); draw(); } else if (dab && Math.hypot(p[0] - dab[0], p[1] - dab[1]) > 10 * cam.d) dab = null; else if (tool === 'move') { cam.x += p[0] - q[0]; cam.y += p[1] - q[1]; keep(); draw(); } });
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, e => { if (!ptr.delete(e.pointerId)) return; if (stroke) { stroke = null; commit(); say(''); } else if (dab && !pinch && t === 'pointerup') tap(...img(dab)); dab = null; if (!ptr.size) pinch = null; });
view.addEventListener('wheel', e => { if (!base) return; e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 200), ...pos(e)); }, { passive: false }); $('zfit').onclick = () => { fit(); draw(); };
root.addEventListener('keydown', e => { e.stopPropagation(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); } }); new ResizeObserver(() => { if (base && root.open) { fit(); draw(); } }).observe(view);

/* ---------- where it goes ---------- */
const whole = q => q.got >= q.size * .998, most = () => used().reduce((a, b) => b.got * b.w * b.h / (b.W * b.H) > a.got * a.w * a.h / (a.W * a.H) ? b : a); // the layer giving the most decides the place in the order
$('next').onclick = () => { if (busy || !used().length) return; const into = $('into'), m = most(); into.replaceChildren(new Option('A new layer', ''), ...all.map(q => new Option(q.name, q.id))); into.value = ''; $('name').value = whole(m) ? m.name : ''; $('copy').checked = false; step2(); sheet.showModal(); };
function step2() { const to = all.find(q => q.id === $('into').value); $('nameRow').hidden = !!to; $('plan').textContent = `${$('copy').checked ? 'Copies' : 'Moves'} what you picked from ${listed(used().filter(q => q !== to).map(q => q.name)) || 'your layers'} into ${to ? to.name : 'a layer of its own'}.${!$('copy').checked && used().some(q => q !== to && whole(q)) ? ` ${listed(used().filter(q => q !== to && whole(q)).map(q => q.name))} will be used up.` : ''}`; $('done').disabled = !!to && !used().some(q => q !== to); }
$('into').onchange = $('copy').onchange = step2; $('back').onclick = () => sheet.close(); sheet.onclick = e => { if (e.target === sheet && !busy) sheet.close(); }; sheet.addEventListener('cancel', e => { if (busy) e.preventDefault(); }); $('name').onkeydown = e => { if (e.key === 'Enter') $('name').blur(); };
$('done').onclick = async () => {
  if (busy) return; busy = true; const mine = done, to = all.find(q => q.id === $('into').value), copy = $('copy').checked, name = $('name').value.trim() || 'Combined', slot = to || most(), parts = []; let left = []; $('done').disabled = $('back').disabled = true; $('plan').textContent = 'Combining…'; tools();
  try {
    if (to) await ready(to); for (const q of all) { if (!(q.got > 0) && q !== to) continue; const s = { x: q.x, y: q.y, w: q.w, h: q.h };
      if (q === to || whole(q)) { parts.push({ q, el: q.el, ...s }); if (q !== to) left.push({ id: q.id, gone: true }); continue; }
      const front = all.indexOf(slot) <= all.indexOf(q), lab = new Uint8Array(q.sel.length); for (let i = 0; i < lab.length; i++) if (q.part[i]) lab[i] = q.sel[i] ? (front ? 1 : 2) : (front ? 2 : 1); // whichever half ends up in front gets the soft edge
      const p = pixels(q), kx = p.w / q.w, ky = p.h / q.h, m = await ask({ t: 'partCut', ...p, W: q.W, H: q.H, lab: lab.buffer }, [p.px, lab.buffer]);
      for (const c of m.parts) { const at = { x: q.x + c.x / kx, y: q.y + c.y / ky, w: c.w / kx, h: c.h / ky }; if ((c.n === 1) === front) { const el = new Image(), url = URL.createObjectURL(c.blob); el.src = url; await el.decode(); parts.push({ q, el, url, ...at }); } else left.push({ id: q.id, blob: c.blob, ...at }); } }
    let s = Math.max(...parts.map(p => p.el.naturalWidth / p.w)); const x0 = Math.floor(Math.min(...parts.map(p => p.x)) * s + .001) / s, y0 = Math.floor(Math.min(...parts.map(p => p.y)) * s + .001) / s, x1 = Math.max(...parts.map(p => p.x + p.w)), y1 = Math.max(...parts.map(p => p.y + p.h)); s *= Math.min(1, Math.sqrt(self.layerRoom.canvas / ((x1 - x0) * s * (y1 - y0) * s)));
    const [c, x] = canvas(Math.ceil((x1 - x0) * s - .001), Math.ceil((y1 - y0) * s - .001)); x.imageSmoothingQuality = 'high'; const whole1 = v => Math.abs(v - Math.round(v)) < .002;
    for (const p of parts.reverse()) { const r = [(p.x - x0) * s, (p.y - y0) * s, p.w * s, p.h * s], same = r.every(whole1) && Math.round(r[2]) === p.el.naturalWidth && Math.round(r[3]) === p.el.naturalHeight; x.imageSmoothingEnabled = !same; x.globalAlpha = Math.min(1, p.q.op / (slot.op || 1)); x.drawImage(p.el, ...(same ? r.map(Math.round) : r)); if (p.url) URL.revokeObjectURL(p.url); }
    const blob = await new Promise(r => c.toBlob(r, 'image/png')), size = { x: x0, y: y0, w: c.width / s, h: c.height / s }; c.width = c.height = 0; if (!blob) throw Error('room'); if (done !== mine) return; if (copy) left = [];
    const names = used().filter(q => q !== to).map(q => q.name); sheet.close(); close({ into: to ? to.id : null, name: to ? to.name : name, copy, blob, ...size, slot: slot.id, left, from: names });
  } catch (e) { if (done !== mine) return; busy = false; $('back').disabled = false; step2(); tools(); $('plan').textContent = 'That didn’t work. This device may be short of room, so close other apps and try again.'; }
};

/* ---------- open and close ---------- */
function close(out) { const f = done; done = null; if (worker) worker.terminate(); worker = waiting = null; ptr.clear(); base = stroke = step = pinch = null; all = []; past = []; busy = false; root.close(); f && f(out); }
const leave = () => { if (busy) return; if (used().length && !sure) { sure = true; $('cancel').textContent = 'Discard'; return say('Nothing has been combined yet. Tap Next to carry on.'); } close(null); }; $('cancel').onclick = leave; root.addEventListener('cancel', e => { if (e.target !== root) return; e.preventDefault(); leave(); });
window.layerJoin = ({ base: b, layers }) => new Promise(async ok => {
  done = ok; const mine = ok; base = b; all = layers.map(q => ({ ...q, use: q.on, got: 0, sel: null, part: null })); if (!all.some(q => q.use)) all.forEach(q => { q.use = true; }); tool = 'part'; past = []; only = busy = sure = false; line = Promise.resolve(); $('cancel').textContent = 'Cancel'; $('back').disabled = false;
  const url = URL.createObjectURL(new Blob([`(${layerCore})(self)`], { type: 'text/javascript' })), w = worker = new Worker(url); setTimeout(() => URL.revokeObjectURL(url), 10000); w.onmessage = ({ data: m }) => { if (w !== worker || !waiting || m.t === 'tick') return; const f = waiting; waiting = null; m.t === 'fail' ? f.no(Error(m.msg)) : f.ok(m); }; w.onerror = () => { const f = waiting; waiting = null; f && f.no(Error('room')); };
  root.showModal(); fit(); tools(); say('Looking at your layers…'); draw(); for (const q of all.filter(q => q.use)) { try { await ready(q); } catch { q.use = false; } if (done !== mine) return; draw(); } tools(); if (!used().length) say('');
});
}
