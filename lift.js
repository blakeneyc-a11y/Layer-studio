'use strict';
{
const $ = id => document.getElementById('lift-' + id), page = document.getElementById('lift');
const pics = { A: null, B: null }, view = $('view'), vx = view.getContext('2d'), scratch = document.createElement('canvas');
let W = 0, H = 0, ds = 1, cBase = null, cLayer = null, reg = null, box = null, regions = [], actions = [], undone = [], mode = 'stack', tool = 'move', stroke = null, hover = null;
let cam = { s: 1, x: 0, y: 0, fit: 1 }, worker = null, seq = 0, busy = false, again = null, files = {}, waiting = {}, stamp = 0;

/* ---------- worker ---------- */
function hire() {
  worker = new Worker(URL.createObjectURL(new Blob([`(${layerCore})(self)`], { type: 'text/javascript' })));
  worker.onmessage = e => hear(e.data); worker.onerror = () => { worker.terminate(); worker = null; again = null; fail('The comparison stopped. The pictures may be too large for this device; try smaller copies.'); };
}
const opt = () => ({ sens: +$('sens').value, holes: +$('holes').value, shadows: $('shadows').checked, move: $('move').checked });
function progress(text, f) { $('busy').hidden = !text; $('toStack').disabled = $('toNew').disabled = !!text; if (text) { $('busyText').textContent = text; $('busyBar').style.width = Math.round(f * 100) + '%'; } }
function fail(t) { busy = false; progress(''); $('warn').hidden = false; $('warn').textContent = t; }

function send(msg, tr) { // one job at a time; the latest request waits its turn
  if (busy) { if (!again || msg.t !== 'compose' || again[0].t === 'compose') again = [msg, tr]; return; }
  busy = true; stamp++; files = {}; msg.id = ++seq;
  if (msg.t === 'compose' || msg.t === 'detect') { msg.edit = editMap(); msg.off = offList(); }
  worker.postMessage(msg, tr || []);
}
function hear(m) {
  if (m.t === 'tick') return progress(m.msg, m.f);
  if (m.t === 'file') { const k = m.kind, w = waiting[k]; delete waiting[k]; if (w && w.stamp !== stamp) return w.redo(); files[k] = m.blob; if (w) w.go(m.blob); return; }
  if (m.t === 'fail') { if (m.kind) { delete waiting[m.kind]; note('That file could not be made: ' + m.msg); return; } return fail('That did not work: ' + m.msg); }
  busy = false; progress('');
  if (m.fresh) { W = m.info.w; H = m.info.h; ds = Math.min(1, Math.sqrt(8.5e6 / (W * H))); cBase = toCanvas(new Uint8ClampedArray(m.base), W, H); reg = m.reg && new Uint16Array(m.reg); box = m.box; }
  cLayer = toCanvas(new Uint8ClampedArray(m.layer), W, H); regions = m.regions;
  if (m.fresh) { fit(); $('brush').max = Math.round(Math.min(W, H) / 5); }
  tell(m); tools(); draw();
  if (again) { const [a, t] = again; again = null; send(a, t); }
  else { const s = stamp; setTimeout(() => { if (s === stamp && !files.layer && !waiting.layer) { waiting.layer = { stamp, go() {}, redo() {} }; worker.postMessage({ t: 'file', kind: 'layer' }); } }, 350); } // have the PNG ready before the tap
}
function toCanvas(px, w, h) {
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * ds)); c.height = Math.max(1, Math.round(h * ds)); const x = c.getContext('2d');
  if (ds === 1) { x.putImageData(new ImageData(px, w, h), 0, 0); return c; }
  const t = document.createElement('canvas'), n = 1024; t.width = w; t.height = n; const tx = t.getContext('2d');
  for (let y = 0; y < h; y += n) { const k = Math.min(n, h - y); tx.clearRect(0, 0, w, n); tx.putImageData(new ImageData(px.subarray(y * w * 4, (y + k) * w * 4), w, k), 0, 0); x.drawImage(t, 0, 0, w, k, 0, y * ds, w * ds, k * ds); }
  return c;
}

/* ---------- words ---------- */
const pc = v => v >= .9995 && v < 1 ? '99.9%' : (v * 100).toFixed(v === 1 ? 0 : 1) + '%';
function tell(m) {
  const i = m.info, a = i.align, s = m.stats, out = [];
  let w = '';
  if (!m.regions.length && !actions.length) w = 'No difference found. Try a higher sensitivity, or check that these are the two pictures you meant.';
  else if (i.noise > 7) w = 'These two pictures differ almost everywhere, so the outline will be rough. It works best on two versions of the same shot, not two separate photos.';
  $('warn').hidden = !w; $('warn').textContent = w;
  if (s.covered) {
    out.push(`Stacked on the second picture, ${pc(s.layer.le1)} of the layer's pixels match the first picture to within 1 step out of 255.`);
    const rest = 1 - s.all.le8; out.push(rest < .0005 ? 'The rest of the picture matches too.' : `Across the whole picture, ${pc(rest)} still differs visibly${$('move').checked ? ', mostly things left out because they only slid a little' : ''}.`);
  }
  if (a.mode === 'same') out.push('The two pictures were already lined up.');
  else if (a.mode === 'shift') out.push(`The first picture was moved ${Math.abs(a.M[2])} px sideways and ${Math.abs(a.M[5])} px up or down to line up.`);
  else out.push(`The first picture was resized or turned to line up (scale ${(1 / a.scale).toFixed(3)}, ${Math.abs(a.turn).toFixed(1)}° turn), which softens the layer very slightly.`);
  if (i.matched) out.push('Its brightness was matched to the second picture.');
  $('report').textContent = out.join(' ');
}
const note = t => { $('saveNote').textContent = t; };
const NOTES = { move: 'Drag to move around, pinch or scroll to zoom.', piece: '', add: 'Paint over anything the layer missed.', erase: 'Paint over anything that should not be in the layer.' };
function tools() {
  const off = offList().length, n = regions.length; NOTES.piece = n ? `${n} separate ${n === 1 ? 'piece' : 'pieces'} found${off ? `, ${off} dropped` : ''}. Tap one to drop it, tap again to bring it back.` : 'No pieces found.';
  $('toolNote').textContent = NOTES[tool]; $('brushRow').hidden = tool !== 'add' && tool !== 'erase'; $('brushOut').textContent = $('brush').value + ' px';
  $('undo').disabled = $('clear').disabled = !actions.length; $('redo').disabled = !undone.length;
  for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.t === tool); for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === mode);
  view.style.touchAction = tool === 'move' && cam.s <= cam.fit * 1.01 ? 'pan-y' : 'none'; view.style.cursor = tool === 'move' ? 'grab' : tool === 'piece' ? 'pointer' : 'crosshair';
}

/* ---------- touch-ups are a list of actions, replayed on demand ---------- */
function editMap() {
  const st = actions.filter(a => a.k === 'stroke'); if (!st.length) return null; const e = new Uint8Array(W * H);
  for (const { add, r, pts } of st) for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x0, y0] = pts[Math.max(0, i - 1)], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, r / 4)));
    for (let k = 1; k <= n; k++) { const cx = x0 + (x1 - x0) * k / n, cy = y0 + (y1 - y0) * k / n;
      for (let y = Math.max(0, Math.ceil(cy - r)); y <= Math.min(H - 1, cy + r); y++) { const q = Math.sqrt(Math.max(0, r * r - (y - cy) ** 2)), a = Math.max(0, Math.ceil(cx - q)), b = Math.min(W - 1, Math.floor(cx + q)); if (b >= a) e.fill(add ? 1 : 2, y * W + a, y * W + b + 1); } } }
  return e.buffer;
}
function offList() { const s = new Set(); for (const a of actions) if (a.k === 'piece') s.has(a.id) ? s.delete(a.id) : s.add(a.id); return [...s]; }
const redo = () => { tools(); send({ t: 'compose', opt: opt() }); };
const act = a => { actions.push(a); undone = []; redo(); };

/* ---------- drawing the stage ---------- */
function size() { const r = $('stage').getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); view.width = scratch.width = Math.max(1, Math.round(r.width * d)); view.height = scratch.height = Math.max(1, Math.round(r.height * d)); }
function fit() { size(); cam.fit = Math.min(view.width / W, view.height / H); cam.s = cam.fit; cam.x = (view.width - W * cam.s) / 2; cam.y = (view.height - H * cam.s) / 2; }
function keep() { const w = W * cam.s, h = H * cam.s; cam.x = w <= view.width ? (view.width - w) / 2 : Math.min(0, Math.max(view.width - w, cam.x)); cam.y = h <= view.height ? (view.height - h) / 2 : Math.min(0, Math.max(view.height - h, cam.y)); }
function zoom(f, px, py) { const s = Math.min(Math.max(cam.s * f, cam.fit), Math.max(12, cam.fit * 4)); cam.x = px - (px - cam.x) * s / cam.s; cam.y = py - (py - cam.y) * s / cam.s; cam.s = s; keep(); tools(); draw(); }
let queued = false; const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
function paint() {
  queued = false; if (!cBase) return; const put = (x, c) => { x.setTransform(cam.s / ds, 0, 0, cam.s / ds, cam.x, cam.y); x.imageSmoothingEnabled = cam.s < 3; x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0); x.setTransform(1, 0, 0, 1, 0, 0); };
  vx.clearRect(0, 0, view.width, view.height); const on = $('on').checked;
  if (mode !== 'layer') put(vx, cBase); if (mode === 'layer' ? true : on) put(vx, cLayer);
  if (mode === 'mask') { const x = scratch.getContext('2d'); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, scratch.width, scratch.height); put(x, cLayer); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#e0162f'; x.fillRect(0, 0, scratch.width, scratch.height); vx.globalAlpha = .62; vx.drawImage(scratch, 0, 0); vx.globalAlpha = 1; }
  if (stroke) { vx.strokeStyle = vx.fillStyle = stroke.add ? 'rgba(224,22,47,.5)' : 'rgba(255,255,255,.6)'; vx.lineCap = vx.lineJoin = 'round'; vx.lineWidth = stroke.r * 2 * cam.s; vx.beginPath(); stroke.pts.forEach(([x, y], i) => vx[i ? 'lineTo' : 'moveTo'](x * cam.s + cam.x, y * cam.s + cam.y)); if (stroke.pts.length === 1) vx.lineTo(stroke.pts[0][0] * cam.s + cam.x + .1, stroke.pts[0][1] * cam.s + cam.y); vx.stroke(); }
  if (hover && (tool === 'add' || tool === 'erase')) { vx.beginPath(); vx.arc(hover[0], hover[1], $('brush').value / 2 * cam.s, 0, 7); vx.lineWidth = 3; vx.strokeStyle = '#fff'; vx.stroke(); vx.lineWidth = 1.5; vx.strokeStyle = '#111'; vx.stroke(); }
}

/* ---------- fingers and mouse ---------- */
const ptr = new Map(); let pinch = null, tap = null;
const pos = e => { const r = view.getBoundingClientRect(), k = view.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }, img = ([x, y]) => [(x - cam.x) / cam.s, (y - cam.y) / cam.s];
view.addEventListener('pointerdown', e => {
  if (!cBase || e.button > 0) return; const p = pos(e); ptr.set(e.pointerId, p); try { view.setPointerCapture(e.pointerId); } catch {}
  if (ptr.size === 2) { stroke = tap = null; const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; draw(); return; }
  tap = p; if (tool === 'add' || tool === 'erase') { stroke = { k: 'stroke', add: tool === 'add', r: $('brush').value / 2, pts: [img(p)] }; hover = p; draw(); }
});
view.addEventListener('pointermove', e => {
  const p = pos(e); if (!ptr.has(e.pointerId)) { hover = e.pointerType === 'mouse' ? p : null; if (tool === 'add' || tool === 'erase') draw(); return; }
  const q = ptr.get(e.pointerId); ptr.set(e.pointerId, p);
  if (pinch && ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); pinch = { d, m }; return; }
  if (tap && Math.hypot(p[0] - tap[0], p[1] - tap[1]) > 12) tap = null;
  if (stroke) { for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) stroke.pts.push(img(pos(c))); hover = p; draw(); }
  else if (!pinch && (tool === 'move' || tool === 'piece') && cam.s > cam.fit * 1.01) { cam.x += p[0] - q[0]; cam.y += p[1] - q[1]; keep(); draw(); }
});
const lift = e => {
  if (!ptr.delete(e.pointerId)) return; if (e.type === 'pointercancel') { stroke = tap = null; draw(); }
  if (stroke) { const s = stroke; stroke = null; if (e.pointerType !== 'mouse') hover = null; act(s); }
  else if (tap && !pinch && tool === 'piece' && reg) { const [x, y] = img(tap).map(Math.floor), X = x - box[0], Y = y - box[1]; let id = 0;
    for (let r = 0; r <= 8 && !id; r++) for (let j = -r; j <= r && !id; j++) for (let i = -r; i <= r; i++) { const u = X + i, v = Y + j; if (u >= 0 && v >= 0 && u < box[2] && v < box[3]) { const g = reg[v * box[2] + u]; if (g && g !== 65535) { id = g; break; } } }
    if (id) act({ k: 'piece', id }); }
  if (!ptr.size) pinch = tap = null;
};
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, lift);
view.addEventListener('pointerleave', () => { if (hover && !stroke) { hover = null; draw(); } });
view.addEventListener('wheel', e => { if (!cBase || !(e.ctrlKey || e.metaKey || cam.s > cam.fit * 1.01 || document.activeElement === view)) return; e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 200), ...pos(e)); }, { passive: false });
for (const [id, f] of [['zin', 1.6], ['zout', 1 / 1.6]]) $(id).onclick = () => cBase && zoom(f, view.width / 2, view.height / 2); $('zfit').onclick = () => { if (cBase) { fit(); tools(); draw(); } };
const ro = new ResizeObserver(() => { if (cBase && !page.hidden) { fit(); tools(); draw(); } }); ro.observe($('stage'));

/* ---------- controls ---------- */
$('on').onchange = () => { $('onText').textContent = $('on').checked ? 'on' : 'off'; if (mode === 'layer') mode = 'stack'; tools(); draw(); };
$('views').onclick = e => { const v = e.target.dataset.v; if (v) { mode = v; if (v !== 'stack') { $('on').checked = true; $('onText').textContent = 'on'; } tools(); draw(); } };
$('tools').onclick = e => { const t = e.target.dataset.t; if (t) { tool = t; tools(); draw(); } };
$('brush').oninput = () => { tools(); hover = [view.width / 2, view.height / 2]; draw(); }; $('brush').onchange = () => { hover = null; draw(); };
$('undo').onclick = () => { undone.push(actions.pop()); redo(); }; $('redo').onclick = () => { actions.push(undone.pop()); redo(); }; $('clear').onclick = () => { actions = []; undone = []; redo(); };
document.addEventListener('keydown', e => { if (page.hidden) return; if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && cBase && !e.target.matches('.field')) { e.preventDefault(); const b = $(e.shiftKey ? 'redo' : 'undo'); if (!b.disabled) b.click(); } else if (e.key === 'Escape') $('pic').hidden = true; });
const SENS = ['Lowest', 'Lower', 'Low', 'Normal', 'High', 'Higher', 'Highest'], labels = () => { $('sensOut').textContent = SENS[+$('sens').value + 3]; $('holesOut').textContent = $('holes').value + ' px'; };
$('sens').oninput = $('holes').oninput = labels; labels();
const rerun = () => { actions = actions.filter(a => a.k === 'stroke'); undone = []; send({ t: 'detect', opt: opt() }); };
$('sens').onchange = $('holes').onchange = $('move').onchange = rerun; $('shadows').onchange = redo;

/* ---------- saving ---------- */
let downloads = null, name = 'picture'; try { self.claude?.use?.('downloads').then(d => { downloads = d; }).catch(() => {}); } catch {}
const FILE = { layer: () => name + '-layer.png', psd: () => name + '-layers.psd', base: () => name + '-bottom.png' };
function make(kind, go) {
  if (files[kind]) return go(files[kind]); if (busy) { note('One moment, still working on the layer.'); return; }
  note('Getting the file ready…'); const had = waiting[kind]; waiting[kind] = { stamp, go, redo: () => make(kind, go) }; if (!had) worker.postMessage({ t: 'file', kind });
}
function show(blob) { const i = $('picImg'); if (i.src) URL.revokeObjectURL(i.src); i.src = URL.createObjectURL(blob); $('pic').hidden = false; $('picClose').focus(); note(''); }
async function save(kind, blob) {
  const mb = (blob.size / 1048576).toFixed(1) + ' MB';
  if (!downloads) { if (kind === 'psd') return note('This view cannot save a PSD. Open the page in a browser, or save the two PNGs.'); return show(blob); }
  try { note(`Choose where to save it (${mb}).`); await downloads.save({ filename: FILE[kind](), data: blob }); note(`Saved ${FILE[kind]()}.`); }
  catch (e) {
    if (e.code === 'declined') return note('Not saved. Tap again when you want it.');
    if (e.code === 'rate_limited') return note('A save is already open. Finish that one, then try again.');
    if (kind === 'psd') return note('The PSD could not be saved here. The two PNGs will stack the same way.'); show(blob);
  }
}
$('savePng').onclick = () => make('layer', b => save('layer', b)); $('savePsd').onclick = () => make('psd', b => save('psd', b)); $('saveBase').onclick = () => make('base', b => save('base', b));
$('showPic').onclick = () => make('layer', show); $('picClose').onclick = () => { $('pic').hidden = true; };

/* ---------- on to the stack ---------- */
const hand = fresh => make('layer', async blob => {
  note(''); $('sent').textContent = 'Adding…'; const label = $('layerName').value.trim() || 'Layer', under = pics.B.small < 1 ? await new Promise(r => { worker.addEventListener('message', function f(e) { if (e.data.t === 'file' && e.data.kind === 'base') { worker.removeEventListener('message', f); r(e.data.blob); } }); worker.postMessage({ t: 'file', kind: 'base' }); }) : pics.B.file;
  const said = await window.layerStudio.add(blob, label, under, fresh); $('sent').textContent = said; if (said.startsWith('Added') || said.startsWith('Started')) { const b = document.createElement('button'); b.className = 'link small'; b.textContent = 'Open the stack'; b.style.marginLeft = '8px'; b.onclick = () => window.layerStudio.go('stack'); $('sent').append(b); }
});
$('toStack').onclick = () => hand(false); $('toNew').onclick = () => hand(true);

/* ---------- getting pictures in ---------- */
const MAX = 40e6;
async function read(file) {
  const im = new Image(), url = URL.createObjectURL(file);
  try { im.src = url; await im.decode(); } catch { throw Error(`${file.name || 'That file'} could not be opened as a picture. Try a JPEG, PNG or WebP.`); }
  let w = im.naturalWidth, h = im.naturalHeight, small = 1; if (w * h > MAX) { small = Math.sqrt(MAX / (w * h)); w = Math.round(w * small); h = Math.round(h * small); }
  const px = new Uint8ClampedArray(w * h * 4), n = Math.min(h, 1024), c = document.createElement('canvas'); c.width = w; c.height = n; const x = c.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < h; y += n) { const k = Math.min(n, h - y); x.fillStyle = '#fff'; x.fillRect(0, 0, w, n); x.drawImage(im, 0, -y, w, h); px.set(x.getImageData(0, 0, w, k).data, y * w * 4); }
  const t = document.createElement('canvas'), f = Math.min(1, 700 / Math.max(w, h)); t.width = w * f; t.height = h * f; t.getContext('2d').drawImage(im, 0, 0, t.width, t.height); URL.revokeObjectURL(url);
  return { file, px, w, h, thumb: t, name: (file.name || 'picture').replace(/\.[^.]+$/, ''), small };
}
function place(k, p) { pics[k] = p; const s = $('slot' + k); s.querySelector('canvas')?.remove(); if (p) s.prepend(p.thumb); s.classList.toggle('full', !!p); }
async function take(k, list) {
  list = [...list].filter(f => !f.type || f.type.startsWith('image/')); if (!list.length) return; $('warn').hidden = true;
  try { place(k, await read(list[0])); if (list[1]) place(k === 'A' ? 'B' : 'A', await read(list[1])); } catch (e) { return fail(e.message); }
  if (pics.A && pics.B) start();
}
function start() {
  if (!worker) hire(); const { A, B } = pics; actions = []; undone = []; name = A.name; $('layerName').value = window.layerStudio.tidy(A.name); $('sent').textContent = ''; cBase = null; reg = null;
  page.classList.add('ready'); $('lead').hidden = true; $('work').hidden = false; $('swap').hidden = false; $('intro').hidden = true; tools(); progress('Reading the pictures', .01);
  const a = A.px.slice().buffer, b = B.px.slice().buffer; send({ t: 'load', src: a, sw: A.w, sh: A.h, base: b, w: B.w, h: B.h, opt: opt() }, [a, b]);
  if (A.small < 1 || B.small < 1) note('One picture was over 40 megapixels, so it was reduced to fit.'); else note('Full size, so it lines up when you stack it at the same position.');
}
for (const k of ['A', 'B']) { const f = $('file' + k), s = $('slot' + k); f.onchange = () => { take(k, f.files); f.value = ''; };
  s.ondragover = e => { e.preventDefault(); s.classList.add('over'); }; s.ondragleave = () => s.classList.remove('over'); s.ondrop = e => { e.preventDefault(); s.classList.remove('over'); take(k, e.dataTransfer.files); }; }
$('swap').onclick = () => { if (busy) return; const { A, B } = pics; place('A', null); place('B', null); place('A', B); place('B', A); start(); };
$('sample').onclick = async () => {
  const paintOne = hat => { const c = document.createElement('canvas'); c.width = 900; c.height = 1100; const x = c.getContext('2d'); let g = x.createLinearGradient(0, 0, 0, 1100); g.addColorStop(0, '#f3c9b5'); g.addColorStop(1, '#d98f7c'); x.fillStyle = g; x.fillRect(0, 0, 900, 1100);
    x.fillStyle = '#7a3f38'; x.fillRect(0, 880, 900, 220); x.fillStyle = 'rgba(60,20,20,.35)'; x.beginPath(); x.ellipse(470, 935, 190, 26, 0, 0, 7); x.fill();
    x.fillStyle = '#2f6b4f'; x.beginPath(); x.roundRect(350, 330, 200, 440, 100); x.fill(); x.beginPath(); x.roundRect(230, 470, 90, 190, 45); x.fill(); x.beginPath(); x.roundRect(260, 590, 130, 70, 35); x.fill(); x.beginPath(); x.roundRect(580, 420, 90, 200, 45); x.fill(); x.beginPath(); x.roundRect(510, 550, 130, 70, 35); x.fill();
    x.strokeStyle = '#8fc4a2'; x.lineWidth = 4; for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(380 + i * 35, 380); x.lineTo(380 + i * 35, 740); x.stroke(); }
    x.fillStyle = '#b8472f'; x.beginPath(); x.moveTo(310, 740); x.lineTo(590, 740); x.lineTo(550, 930); x.lineTo(350, 930); x.fill(); x.fillStyle = '#cf5b40'; x.fillRect(295, 715, 310, 50);
    if (hat) { x.save(); x.shadowColor = 'rgba(20,30,20,.5)'; x.shadowBlur = 26; x.shadowOffsetY = 16; x.fillStyle = '#24344f'; x.beginPath(); x.moveTo(355, 372); x.lineTo(470, 110); x.lineTo(560, 372); x.closePath(); x.fill(); x.restore(); x.fillStyle = '#f0b63c'; for (const [a, b, r] of [[450, 220, 16], [485, 290, 20], [420, 325, 15], [520, 345, 13]]) { x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); } x.fillStyle = '#fff4e0'; x.beginPath(); x.arc(470, 108, 34, 0, 7); x.fill(); }
    return new Promise(r => c.toBlob(b => r(new File([b], hat ? 'cactus-hat.jpg' : 'cactus.jpg', { type: 'image/jpeg' })), 'image/jpeg', .93)); };
  take('A', [await paintOne(true), await paintOne(false)]);
};
tools();
}
