'use strict';
{
const $ = id => document.getElementById('lift-' + id), page = document.getElementById('lift');
const pics = { A: null, B: null }, view = $('view'), vx = view.getContext('2d'), scratch = document.createElement('canvas');
let W = 0, H = 0, ds = 1, cBase = null, cLayer = null, reg = null, box = null, regions = [], actions = [], undone = [], mode = 'stack', tool = 'move', stroke = null, hover = null, tip = null;
let cam = { s: 1, x: 0, y: 0, fit: 1 }, worker = null, seq = 0, busy = false, again = null, files = {}, waiting = {}, stamp = 0;

/* ---------- worker ---------- */
const helper = () => { const u = URL.createObjectURL(new Blob([`(${layerCore})(self)`], { type: 'text/javascript' })), w = new Worker(u); setTimeout(() => URL.revokeObjectURL(u), 10000); return w; };
function hire() {
  worker = helper();
  worker.onmessage = e => hear(e.data); worker.onerror = () => { worker.terminate(); worker = null; again = null; fail('The comparison stopped. The pictures may be too large for this device; try smaller copies.'); };
}
const opt = () => ({ sens: +$('sens').value, holes: +$('holes').value, shadows: $('shadows').checked, clean: $('clean').checked, move: $('move').checked });
function progress(text, f) { $('busy').hidden = !text; $('toStack').disabled = $('toNew').disabled = !!text; if (text) { $('busyText').textContent = text; $('busyBar').style.width = Math.round(f * 100) + '%'; } }
function fail(t) { busy = false; progress(''); $('warn').hidden = false; $('warn').textContent = t; }

function send(msg, tr) { // one job at a time; the latest request waits its turn
  if (!worker) { if (pics.A && pics.B && msg.t !== 'load') start(); return; }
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
    out.push(`Placed on the plain photo, ${pc(s.layer.le1)} of the layer's pixels match the first picture to within 1 step out of 255.`);
    const rest = 1 - s.all.le8; out.push(rest < .0005 ? 'The rest of the picture matches too.' : `Across the whole picture, ${pc(rest)} still differs visibly${!$('shadows').checked || $('clean').checked ? ', mostly the shadow and smudges that were cleaned off' : $('move').checked ? ', mostly things left out because they only slid a little' : ''}.`);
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
  const flip = new Set(offList()), off = regions.filter(r => ($('clean').checked && !!r.stray) !== flip.has(r.id)).length, n = regions.length; NOTES.piece = n ? `${n} separate ${n === 1 ? 'piece' : 'pieces'} found${off ? `, ${off} dropped` : ''}. Tap one to drop it, or tap a dashed box to bring that one back.` : 'No pieces found.';
  $('toolNote').textContent = NOTES[tool] + (brushing() && touchy && +$('gap').value ? ' The brush sits just above your finger. To reach the bottom edge, slide the picture up with two fingers.' : ''); $('brushRow').hidden = !brushing(); $('gapRow').hidden = !brushing() || !touchy; $('brushOut').textContent = $('brush').value + ' px';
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
// The brush sits above the fingertip, as it does in Clean up, and the two screens share the setting. raise() is how far up, in canvas px; the gap is measured from the brush's edge
const touchy = matchMedia('(any-pointer:coarse)').matches, twin = document.getElementById('clean-gap'); $('gap').value = twin.value;
const brushing = () => tool === 'add' || tool === 'erase', raise = () => { const g = touchy ? +$('gap').value : 0; return g * Math.min(3, devicePixelRatio || 1) + $('brush').value / 2 * cam.s * Math.min(1, g / 20); };
const act = a => { actions.push(a); undone = []; redo(); };

/* ---------- drawing the stage ---------- */
function size() { const r = $('stage').getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1); view.width = scratch.width = Math.max(1, Math.round(r.width * d)); view.height = scratch.height = Math.max(1, Math.round(r.height * d)); }
function fit() { size(); cam.fit = Math.min(view.width / W, view.height / H); cam.s = cam.fit; cam.x = (view.width - W * cam.s) / 2; cam.y = (view.height - H * cam.s) / 2; }
function keep() { const w = W * cam.s, h = H * cam.s + (brushing() ? raise() : 0); // room for a finger under the bottom edge
  cam.x = w <= view.width ? (view.width - w) / 2 : Math.min(0, Math.max(view.width - w, cam.x)); cam.y = h <= view.height ? (view.height - h) / 2 : Math.min(0, Math.max(view.height - h, cam.y)); }
function zoom(f, px, py) { const s = Math.min(Math.max(cam.s * f, cam.fit), Math.max(12, cam.fit * 4)); cam.x = px - (px - cam.x) * s / cam.s; cam.y = py - (py - cam.y) * s / cam.s; cam.s = s; keep(); tools(); draw(); }
let queued = false; const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
function paint() {
  queued = false; if (!cBase) return; const put = (x, c) => { x.setTransform(cam.s / ds, 0, 0, cam.s / ds, cam.x, cam.y); x.imageSmoothingEnabled = cam.s < 3; x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0); x.setTransform(1, 0, 0, 1, 0, 0); };
  vx.clearRect(0, 0, view.width, view.height); const on = $('on').checked;
  if (mode !== 'layer') put(vx, cBase); if (mode === 'layer' ? true : on) put(vx, cLayer);
  if (mode === 'mask') { const x = scratch.getContext('2d'); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, scratch.width, scratch.height); put(x, cLayer); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#e0162f'; x.fillRect(0, 0, scratch.width, scratch.height); vx.globalAlpha = .62; vx.drawImage(scratch, 0, 0); vx.globalAlpha = 1; }
  if (tool === 'piece' && regions.length) { const flip = new Set(offList()), d = Math.min(3, devicePixelRatio || 1); vx.setLineDash([6 * d, 5 * d]); for (const r of regions) if (($('clean').checked && !!r.stray) !== flip.has(r.id)) { const g = 5 * d, a = [r.x0 * cam.s + cam.x - g, r.y0 * cam.s + cam.y - g, (r.x1 - r.x0 + 1) * cam.s + 2 * g, (r.y1 - r.y0 + 1) * cam.s + 2 * g]; vx.lineWidth = 3 * d; vx.strokeStyle = '#fff'; vx.strokeRect(...a); vx.lineWidth = 1.5 * d; vx.strokeStyle = '#c4152d'; vx.strokeRect(...a); } vx.setLineDash([]); }
  if (stroke) { vx.strokeStyle = vx.fillStyle = stroke.add ? 'rgba(224,22,47,.5)' : 'rgba(255,255,255,.6)'; vx.lineCap = vx.lineJoin = 'round'; vx.lineWidth = stroke.r * 2 * cam.s; vx.beginPath(); stroke.pts.forEach(([x, y], i) => vx[i ? 'lineTo' : 'moveTo'](x * cam.s + cam.x, y * cam.s + cam.y)); if (stroke.pts.length === 1) vx.lineTo(stroke.pts[0][0] * cam.s + cam.x + .1, stroke.pts[0][1] * cam.s + cam.y); vx.stroke(); }
  if (tip) { const d = Math.min(3, devicePixelRatio || 1); vx.beginPath(); vx.arc(...tip, 22 * d, 0, 7); vx.fillStyle = 'rgba(255,255,255,.6)'; vx.fill(); vx.lineWidth = d; vx.strokeStyle = 'rgba(0,0,0,.45)'; vx.stroke(); }
  if (hover && brushing()) { vx.beginPath(); vx.arc(hover[0], hover[1], $('brush').value / 2 * cam.s, 0, 7); vx.lineWidth = 3; vx.strokeStyle = '#fff'; vx.stroke(); vx.lineWidth = 1.5; vx.strokeStyle = '#111'; vx.stroke(); }
}

/* ---------- fingers and mouse ---------- */
const ptr = new Map(); let pinch = null, tap = null, up = 0;
const pos = e => { const r = view.getBoundingClientRect(), k = view.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; }, img = ([x, y]) => [(x - cam.x) / cam.s, (y - cam.y) / cam.s];
view.addEventListener('pointerdown', e => {
  if (!cBase || e.button > 0) return; const p = pos(e); ptr.set(e.pointerId, p); try { view.setPointerCapture(e.pointerId); } catch {}
  if (ptr.size === 2) { stroke = tap = null; const [a, b] = [...ptr.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; draw(); return; }
  tap = p; if (tool === 'add' || tool === 'erase') { up = e.pointerType === 'touch' ? raise() : 0; tip = null; hover = [p[0], p[1] - up]; stroke = { k: 'stroke', add: tool === 'add', r: $('brush').value / 2, pts: [img(hover)] }; draw(); }
});
view.addEventListener('pointermove', e => {
  const p = pos(e); if (!ptr.has(e.pointerId)) { hover = e.pointerType === 'mouse' ? p : null; if (tool === 'add' || tool === 'erase') draw(); return; }
  const q = ptr.get(e.pointerId); ptr.set(e.pointerId, p);
  if (pinch && ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); pinch = { d, m }; return; }
  if (tap && Math.hypot(p[0] - tap[0], p[1] - tap[1]) > 12) tap = null;
  if (stroke) { for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const [x, y] = pos(c); stroke.pts.push(img([x, y - up])); } hover = [p[0], p[1] - up]; draw(); }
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
$('tools').onclick = e => { const t = e.target.dataset.t; if (t) { tool = t; if (cBase) keep(); tools(); draw(); } };
const demo = () => { const x = view.width / 2, y = view.height / 2, u = raise() / 2; tools(); tip = touchy ? [x, y + u] : null; hover = [x, y - u]; draw(); }, still = () => { hover = tip = null; if (cBase) keep(); draw(); }; // moving a slider shows the brush and a fingertip
$('brush').oninput = demo; $('brush').onchange = still; $('gap').onchange = still;
$('gap').oninput = () => { twin.value = $('gap').value; try { localStorage.setItem('layer-gap', $('gap').value); } catch {} demo(); }; twin.addEventListener('input', () => { $('gap').value = twin.value; });
$('undo').onclick = () => { undone.push(actions.pop()); redo(); }; $('redo').onclick = () => { actions.push(undone.pop()); redo(); }; $('clear').onclick = () => { actions = []; undone = []; redo(); };
document.addEventListener('keydown', e => { if (page.hidden) return; if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && cBase && !e.target.matches('.field')) { e.preventDefault(); const b = $(e.shiftKey ? 'redo' : 'undo'); if (!b.disabled) b.click(); } else if (e.key === 'Escape') $('pic').hidden = true; });
const SENS = ['Lowest', 'Lower', 'Low', 'Normal', 'High', 'Higher', 'Highest'], labels = () => { $('sensOut').textContent = SENS[+$('sens').value + 3]; $('holesOut').textContent = $('holes').value + ' px'; };
$('sens').oninput = $('holes').oninput = labels; labels();
const rerun = () => { actions = actions.filter(a => a.k === 'stroke'); undone = []; send({ t: 'detect', opt: opt() }); };
$('sens').onchange = $('holes').onchange = $('move').onchange = $('clean').onchange = $('shadows').onchange = () => { same(); rerun(); };
// one switch on the batch page stands for both clean-up settings
const same = () => { $('manyClean').checked = $('clean').checked && !$('shadows').checked; }; $('manyClean').onchange = () => { $('clean').checked = $('manyClean').checked; $('shadows').checked = !$('manyClean').checked; }; same();

/* ---------- saving ---------- */
let downloads = null, name = 'picture'; try { self.claude?.use?.('downloads').then(d => { downloads = d; }).catch(() => {}); } catch {}
const FILE = { layer: () => name + '-layer.png', psd: () => name + '-layers.psd', base: () => name + '-bottom.png' };
function make(kind, go) {
  if (files[kind]) return go(files[kind]); if (!worker) { note('Choose the photos again first.'); return; } if (busy) { note('One moment, still working on the layer.'); return; }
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
    if (kind === 'psd') return note('The PSD could not be saved here. The two PNGs will line up the same way.'); show(blob);
  }
}
$('savePng').onclick = () => make('layer', b => save('layer', b)); $('savePsd').onclick = () => make('psd', b => save('psd', b)); $('saveBase').onclick = () => make('base', b => save('base', b));
$('showPic').onclick = () => make('layer', show); $('picClose').onclick = () => { $('pic').hidden = true; };

/* ---------- on to the stack ---------- */
const arrive = (said, undo) => { $('sent').textContent = ''; page.classList.remove('redo'); window.layerStudio.go('stack'); window.layerStudio.note(said, undo); }; // straight to where it can be edited
let handing = false;
const hand = fresh => { if (handing) return; handing = true; setTimeout(() => { handing = false; }, 700); // two quick taps count as one
 make('layer', async blob => {
  note(''); $('sent').textContent = 'Adding…'; const label = $('layerName').value.trim() || 'Layer', under = pics.B.small < 1 ? await new Promise(r => { worker.addEventListener('message', function f(e) { if (e.data.t === 'file' && e.data.kind === 'base') { worker.removeEventListener('message', f); r(e.data.blob); } }); worker.postMessage({ t: 'file', kind: 'base' }); }) : pics.B.file;
  if (target) { const said = await window.layerStudio.swap(target.id, blob, label); if (said.startsWith('Updated')) { target = null; many(true); return arrive(said, window.layerStudio.undo); } if (said) { $('sent').textContent = said; return; }
    target = null; $('toStack').textContent = 'Add to my layers'; $('sent').textContent = 'The layer this came from is no longer open, so nothing was changed. You can add it as a new layer instead.'; return; }
  const said = await window.layerStudio.add(blob, label, under, fresh); if (said.startsWith('Added') || said.startsWith('“')) arrive(said); else $('sent').textContent = said;
}); };
$('toStack').onclick = () => hand(false); $('toNew').onclick = () => hand(true);

/* ---------- getting pictures in ---------- */
const MAX = self.layerRoom ? self.layerRoom.read : 40e6;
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
  list = [...list].filter(f => !f.type || f.type.startsWith('image/')); if (!list.length) return; if (list.length > 2) { many(true); return pick(list); } $('warn').hidden = true;
  try { place(k, await read(list[0])); if (list[1]) place(k === 'A' ? 'B' : 'A', await read(list[1])); } catch (e) { return fail(e.message); }
  if (pics.A && pics.B) start();
}
function start() {
  if (!worker) { busy = false; again = null; waiting = {}; hire(); } const { A, B } = pics; actions = []; undone = []; name = A.name; $('layerName').value = window.layerStudio.tidy(A.name); $('sent').textContent = ''; cBase = null; reg = null; target = null; $('toStack').textContent = 'Add to my layers'; $('toNew').hidden = false;
  page.classList.add('ready'); $('lead').hidden = true; $('work').hidden = false; $('swap').hidden = false; $('intro').hidden = true; tools(); progress('Reading the pictures', .01);
  const a = A.px.slice().buffer, b = B.px.slice().buffer; send({ t: 'load', src: a, sw: A.w, sh: A.h, base: b, w: B.w, h: B.h, opt: opt() }, [a, b]);
  if (A.small < 1 || B.small < 1) note(`A picture was over ${Math.round(MAX / 1e6)} megapixels, so it was made smaller to fit this device.`); else note('Full size, so it lines up when you place it over the original.');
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

/* ---------- several at once ----------
   Everything is measured against the base. A picture that still shows another picture's layer (a jacket worn over the
   T-shirt from a different photo) is compared with that photo instead, so only what is new comes off. */
let ground = null; const past = new Map(); // finished cut-outs by layer, so any of them can be redone
const shelfB = { items: [], root: null, run: 0, busy: false, done: false }, el = (t, p, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const plainName = n => { const t = window.layerStudio.tidy(n); return /^(img|image|photo|picture|pxl|dsc[fn]?|screenshot|fullsizerender|chatgpt|generated)?[\s\d()_.,:-]*$/i.test(t) || /^[0-9a-f -]{16,}$/i.test(t) ? '' : t; };
let target = null;
function many(on) { $('pair').hidden = on; $('batch').hidden = !on; if (!on) fit(); }
function blank() { // an empty pair, so nothing is left over from the last one
  target = null; cBase = cLayer = reg = null; actions = []; undone = []; regions = []; again = null; place('A', null); place('B', null); page.classList.remove('ready'); $('work').hidden = $('swap').hidden = $('warn').hidden = true; $('intro').hidden = false; if (worker) { worker.terminate(); worker = null; } busy = false; waiting = {}; files = {}; stamp++; progress('');
}
$('modeOne').onclick = () => { page.classList.remove('redo'); $('modeMany').textContent = '← Back to choosing photos'; $('title').textContent = 'Compare two photos'; blank(); many(false); }; $('modeMany').onclick = () => { const back = !!target; target = null; page.classList.remove('redo'); many(true); if (back) window.layerStudio.go('stack'); };

const LO = 256, wait0 = () => new Promise(r => setTimeout(r, 0));
async function glance(file) { // a small, slightly softened copy is enough to work out who wears what
  const im = new Image(), url = URL.createObjectURL(file); im.src = url; try { await im.decode(); } catch { URL.revokeObjectURL(url); throw Error(`${file.name || 'One file'} could not be opened as a picture, so it was left out.`); }
  const w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, 700 / Math.max(w, h)), t = document.createElement('canvas'); t.width = Math.max(1, Math.round(w * k)); t.height = Math.max(1, Math.round(h * k)); const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, t.width, t.height); URL.revokeObjectURL(url); return { file, w, h, thumb: t };
}
function small(it, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(it.thumb, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; }
const gap = (a, b, i) => Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
const skin = (d, i) => { const r = d[i], g = d[i + 1], b = d[i + 2]; return r > 70 && r > g + 8 && g > b - 4 && r - b > 18 && r - b < 130 && r - g < 75; };
function lowres() { const f = shelfB.items[0], k = Math.min(1, LO / Math.max(f.w, f.h)), w = Math.max(8, Math.round(f.w * k)), h = Math.max(8, Math.round(f.h * k)); for (const it of shelfB.items) it.lo = small(it, w, h); return w * h; }
function guessBase() { // the plain picture: the one where the most bare skin shows, or failing that the one closest to all the others
  const L = shelfB.items, n = lowres(), bare = L.map(() => 0), sum = L.map(() => 0); let moving = 0;
  for (let p = 0; p < n; p++) { const i = p * 4; let hi = 0; for (let a = 1; a < L.length; a++) hi = Math.max(hi, gap(L[0].lo, L[a].lo, i)); if (hi < 24) continue; moving++; L.forEach((it, a) => { if (skin(it.lo, i)) bare[a]++; }); for (let a = 0; a < L.length; a++) for (let b = 0; b < a; b++) if (gap(L[a].lo, L[b].lo, i) > 24) { sum[a]++; sum[b]++; } }
  const order = bare.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]); if (moving && order[0][0] > order[1][0] * 1.08 && order[0][0] - order[1][0] > moving * .015) return L[order[0][1]]; return L[sum.indexOf(Math.min(...sum))];
}
function plan() { // which pictures already contain which others' layers
  const root = shelfB.root, n = lowres(), L = shelfB.items.filter(it => it !== root), B = root.lo; root.has = [];
  for (const it of L) { it.area = 0; for (let p = 0; p < n; p++) if (gap(it.lo, B, p * 4) > 24) it.area++; }
  for (const it of L) it.has = L.filter(q => { if (q === it || q.area < n * .0008) return false; let on = 0, off = 0, all = 0; for (let p = 0; p < n; p++) { const i = p * 4; if (gap(q.lo, B, i) <= 30) continue; all++; const a = gap(it.lo, q.lo, i), b = gap(it.lo, B, i); if (a <= 6 && b > 24) on++; else if (b <= 6) off++; } return on > all * .12 && on > off * 4; });
  for (const it of L) it.has = it.has.filter(q => !(q.has.includes(it) && (q.area > it.area || (q.area === it.area && L.indexOf(q) > L.indexOf(it))))); // two of the same: keep one direction
  const away = (a, b) => { let c = 0; for (let p = 0; p < n; p++) if (gap(a.lo, b.lo, p * 4) > 24) c++; return c; };
  for (const it of L) { it.under = it.has.reduce((m, q) => { const d = away(it, q); return !m || d < m.d ? { q, d } : m; }, null)?.q || root; if (it.under.old) it.under = root; }
  const out = [], seen = new Set(), visit = it => { if (seen.has(it)) return; seen.add(it); for (const q of it.has) visit(q); out.push(it); }; for (const it of L) visit(it); return out;
}

async function more(files) { // photos of the background that is already open, with something new in them
  if (shelfB.busy) return; const b = window.layerStudio.base(); many(true); shelfB.items = []; shelfB.root = null; shelfB.done = false; shelfB.ready = null; shelfB.adding = b; if (!b) return pick(files);
  const it = await glance(new File([b], 'background', { type: b.type })); it.name = 'Background'; shelfB.root = it; shelfB.chosen = true;
  const known = ground === b ? [...past.values()].filter(q => window.layerStudio.find(q.id) && q.blob).map(q => ({ ...q, name: window.layerStudio.find(q.id).name, label: window.layerStudio.find(q.id).name, old: true })) : []; // so a hat you already have is not lifted twice
  shelfB.items = [it, ...known]; await pick(files);
}
async function pick(files) {
  files = [...files].filter(f => !f.type || f.type.startsWith('image/')); if (!files.length || shelfB.busy) return; const bad = [], old = shelfB.done ? [] : shelfB.items, add = []; if (shelfB.done) shelfB.adding = null; $('manyNote').textContent = 'Reading the pictures…';
  for (const f of files) try { add.push(await glance(f)); } catch (e) { bad.push(e.message); }
  shelfB.items = [...old, ...add]; shelfB.done = false; shelfB.ready = null; let k = 0; for (const it of shelfB.items) if (it.name == null) it.name = plainName(it.file.name || '');
  if (shelfB.items.length > 1 && !(old.length && shelfB.chosen)) { shelfB.root = guessBase(); shelfB.chosen = false; }
  $('manyNote').textContent = bad.join(' '); cards();
}
function drop(it) { // take one chosen photo back out
  if (shelfB.busy) return; const was = { items: shelfB.items, root: shelfB.root, chosen: shelfB.chosen, ready: shelfB.ready, adding: shelfB.adding }, at = shelfB.items.filter(q => !q.old).indexOf(it);
  shelfB.items = shelfB.items.filter(q => q !== it); const left = shelfB.items.filter(q => !q.old);
  if (shelfB.ready) { const made = shelfB.ready.made.filter(q => q !== it); shelfB.ready = it !== was.root && made.length ? { ...shelfB.ready, made } : null; }
  if (!left.length || (shelfB.adding && left.length === 1)) Object.assign(shelfB, { items: [], root: null, chosen: false, ready: null, adding: null }); // nothing left to work with
  else if (it === was.root || left.length === 1) { shelfB.chosen = false; shelfB.root = left.length > 1 ? guessBase() : null; }
  cards(); const n = $('manyNote'), b = el('button', { className: 'link small', textContent: 'Undo', onclick: () => { Object.assign(shelfB, was); n.textContent = ''; cards(); } }); b.style.marginLeft = '8px'; n.replaceChildren(`Removed ${it.name || 'that photo'}.`, b);
  const x = $('manyList').querySelectorAll('.off'); (x[Math.min(at, x.length - 1)] || b).focus({ preventScroll: true });
}
function cards() {
  const L = shelfB.done ? [] : shelfB.items.filter(it => !it.old), open = window.layerStudio.count(), n = L.length - 1, ul = $('manyList'); let k = 0; $('goMany').hidden = n < 1; $('goMany').disabled = shelfB.busy; $('goMany').textContent = shelfB.ready ? 'Use these layers' : shelfB.adding ? `Add ${n} ${n === 1 ? 'layer' : 'layers'}` : `Make ${n} ${n === 1 ? 'layer' : 'layers'}`; $('manyClear').hidden = !L.length || shelfB.busy;
  $('manyPick').classList.toggle('main', !L.length && !open); $('manyPick').hidden = shelfB.busy; $('manyCleanRow').hidden = n < 1 || shelfB.busy || shelfB.done; $('manyPickText').textContent = L.length && !shelfB.done ? 'Add more photos' : L.length ? 'Choose new photos' : open ? 'Start again with new photos' : 'Choose photos'; $('addRow').hidden = !!L.length || !open || shelfB.busy; $('oneRow').hidden = !!L.length;
  $('manyLead').textContent = shelfB.adding && L.length > 1 ? 'These will be added in front of the layers you already have.' : !L.length && open ? `You have ${open} ${open === 1 ? 'layer' : 'layers'} open in Layers. Add to them with more photos of the same scene, or start again with different ones.` : L.length === 1 ? 'Now add the same shot with something extra in it.' : L.length > 1 ? 'Check the photo marked Background is the plain one. If not, tap the right one.' : 'Choose your photos together: one plain photo, plus the same shot with each thing added. Every added thing becomes its own layer.';
  ul.replaceChildren(...L.map(it => { const isRoot = it === shelfB.root; if (!isRoot) k++; const pic = el('button', { className: 'shot', disabled: shelfB.busy || !!shelfB.adding, onclick: () => { $('manyNote').textContent = ''; shelfB.root = it; shelfB.chosen = true; cards(); } }); pic.setAttribute('aria-pressed', isRoot); pic.setAttribute('aria-label', isRoot ? 'This is the background' : `Use photo ${L.indexOf(it) + 1} as the background`); const c = el('canvas', { width: it.thumb.width, height: it.thumb.height }); c.getContext('2d').drawImage(it.thumb, 0, 0); pic.append(c); if (isRoot) pic.append(el('span', { className: 'tag', textContent: 'Background' }));
    const li = el('li', {}, pic); it.label = it.name || `Layer ${k}`;
    if (!shelfB.busy && !(shelfB.adding && isRoot)) { const x = el('button', { className: 'off', onclick: () => drop(it) }, el('i', { textContent: '×' })); x.setAttribute('aria-label', `Remove photo ${L.indexOf(it) + 1}${it.name ? `, ${it.name}` : ''}`); li.append(x); }
    if (!isRoot) { const f = el('input', { className: 'field', value: it.name || '', placeholder: `Layer ${k}`, maxLength: 80, autocomplete: 'off', enterKeyHint: 'done' }); f.setAttribute('aria-label', 'Layer name'); f.disabled = shelfB.busy || shelfB.done; f.oninput = () => { it.name = f.value.trim(); it.label = it.name || f.placeholder; }; f.onkeydown = e => { if (e.key === 'Enter') f.blur(); }; li.append(f); }
    if (it.said && !isRoot) li.append(el('p', { className: 'small soft', textContent: it.said })); return li; }));
}
const listed = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0];
const reveal = async f => { const p = await read(f); p.thumb.width = p.thumb.height = 0; return p; };
function liftPair(job, tick) { // one pair on its own helper, which is let go afterwards so memory is handed back between pictures
  return new Promise((ok, no) => { const w = helper(); let got = null; shelfB.stop = () => { w.terminate(); no(Error('stopped')); };
    w.onerror = () => { w.terminate(); no(Error('This device ran out of room for that picture.')); };
    w.onmessage = ({ data: m }) => { if (m.t === 'tick') tick(m.msg, m.f); else if (m.t === 'fail') { w.terminate(); no(Error(m.msg)); } else if (m.t === 'layer') { got = m; if (!m.regions.length) { w.terminate(); ok({ none: true }); } else w.postMessage({ t: 'file', kind: 'layer' }); } else if (m.t === 'file') { w.terminate(); ok({ blob: m.blob, info: got.info, stats: got.stats, layer: got.layer }); } };
    w.postMessage(job, [job.src, job.base]); });
}
const asFile = async (px, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); const b = await new Promise(r => c.toBlob(r, 'image/png')); c.width = c.height = 0; return new File([b], 'under.png', { type: 'image/png' }); };
async function goMany() {
  if (shelfB.ready) return deliver(true); if (shelfB.done) return window.layerStudio.go('stack'); if (shelfB.busy || shelfB.items.length < 2) return; if (!shelfB.adding && !(await window.layerStudio.clear())) return; shelfB.agreed = window.layerStudio.edits(); shelfB.busy = true; shelfB.halt = false; for (const it of shelfB.items) if (!it.old) { it.said = ''; it.id = null; it.blob = null; it.base = null; } cards(); $('manyBusy').hidden = false; $('manyText').textContent = 'Getting ready…'; $('manyBar').style.width = '1%'; $('manyNote').textContent = '';
  const full = plan(), run = full.filter(it => !it.old), root = shelfB.root, made = []; let lock = null, stopped = false; try { lock = await navigator.wakeLock?.request('screen'); } catch {} const awake = async () => { if (document.visibilityState === 'visible') try { lock = await navigator.wakeLock?.request('screen'); } catch {} }; document.addEventListener('visibilitychange', awake);
  const bar = (i, t, f) => { $('manyBusy').hidden = false; $('manyText').textContent = `${run[i].label}, ${i + 1} of ${run.length}: ${t.charAt(0).toLowerCase() + t.slice(1)}`; $('manyBar').style.width = Math.round((i + f) / run.length * 100) + '%'; };
  try {
    let rootFile = root.file; const first = await reveal(root.file), W0 = first.w, H0 = first.h; if (first.small < 1) rootFile = await asFile(first.px, W0, H0); first.px = null;
    for (const [i, it] of run.entries()) { if (shelfB.halt) throw Error('stopped'); bar(i, 'reading', .02); await wait0();
      try {
        const up = it.under, src = await reveal(it.file); let under = await reveal(up === root ? rootFile : up.lined || rootFile), px = under.px, mixed = up !== root;
        const kin = new Set(), climb = q => { if (q === root || kin.has(q)) return; kin.add(q); climb(q.under); }; climb(up);
        for (const q of full) if (it.has.includes(q) && !kin.has(q) && q.blob) { const c = document.createElement('canvas'); c.width = W0; c.height = H0; const x = c.getContext('2d', { willReadFrequently: true }), url = URL.createObjectURL(q.blob), im = new Image(); im.src = url; await im.decode(); x.putImageData(new ImageData(px, W0, H0), 0, 0); x.drawImage(im, 0, 0); px = x.getImageData(0, 0, W0, H0).data; URL.revokeObjectURL(url); c.width = c.height = 0; mixed = true; }
        if (mixed) it.base = await asFile(px, W0, H0); under = null; const needed = run.some(q => q.under === it), keep = needed ? px.slice() : null;
        if (shelfB.halt) throw Error('stopped'); const r = await liftPair({ t: 'load', id: 1, src: src.px.buffer, sw: src.w, sh: src.h, base: px.buffer, w: W0, h: H0, opt: opt() }, (t, f) => bar(i, t, f));
        const over = it.has.map(q => q.label); if (r.none) { it.said = over.length ? `Nothing new beyond ${listed(over)}.` : 'No difference from the background.'; it.lined = up === root ? null : up.lined; }
        else { it.blob = r.blob; made.push(it); it.said = over.length ? `Done, without ${listed(over)}.` : r.info.noise > 7 ? 'Done, but this photo differs from the background almost everywhere, so check its edge.' : 'Done.';
          if (needed) { const L = new Uint8ClampedArray(r.layer); for (let p = 0; p < keep.length; p += 4) { const a = L[p + 3]; if (a) for (let c = 0; c < 3; c++) keep[p + c] = (L[p + c] * a + keep[p + c] * (255 - a)) / 255; } it.lined = await asFile(keep, W0, H0); } }
      } catch (e) { if (e.message === 'stopped') throw e; it.said = e.message || 'This one could not be cut out.'; }
      cards(); }
    if (shelfB.halt) throw Error('stopped'); if (made.length) { shelfB.ready = { made, rootFile }; $('manyBusy').hidden = true; await deliver(false); }
    const lost = run.length - made.length; $('manyNote').textContent = made.length ? `${made.length} ${made.length === 1 ? 'layer is' : 'layers are'} ready${lost ? `, but ${lost} ${lost === 1 ? 'photo' : 'photos'} had nothing new in ${lost === 1 ? 'it' : 'them'}` : ''}.` : 'None of these pictures gave a layer. Check that the plain one is marked Background.';
  } catch (e) { stopped = e.message === 'stopped'; $('manyNote').textContent = stopped ? 'Stopped. No layers were added.' : e.message || 'That did not work.'; }
  for (const it of run) it.lined = null; document.removeEventListener('visibilitychange', awake); try { lock?.release(); } catch {} shelfB.busy = false; $('manyBusy').hidden = true; cards(); if (shelfB.ready) $('manyNote').textContent = 'Your cut-outs are ready and waiting here.'; if (made.length && !stopped && shelfB.done && !page.hidden && made.length === run.length) { window.layerStudio.go('stack'); window.layerStudio.note(`${made.length === 1 ? 'Your layer is' : `Your ${made.length} layers are`} ready. Tap one to edit it.`); }
}
// Hand the finished cut-outs over. Layers may have been opened or made meanwhile, so ask about those first rather than replace them.
async function deliver(tapped) {
  const { made, rootFile } = shelfB.ready; await window.layerStudio.idle();
  if (shelfB.adding && window.layerStudio.base() === shelfB.adding) { // same background as before: put them in front of what is there
    for (const it of made) { const said = await window.layerStudio.add(it.blob, it.label, rootFile); if (said.startsWith('Added')) { it.id = window.layerStudio.top(); it.rootFile = rootFile; past.set(it.id, it); } else it.said = said; }
    shelfB.done = true; shelfB.ready = null; if (tapped) { cards(); window.layerStudio.go('stack'); } return; } if (shelfB.agreed !== window.layerStudio.edits() && !(await window.layerStudio.clear())) { $('manyNote').textContent = 'Your cut-outs are ready and waiting here.'; if (tapped) cards(); return; }
  const ids = await window.layerStudio.batch(rootFile, made.map(it => ({ blob: it.blob, name: it.label }))); past.clear(); ground = window.layerStudio.base(); made.forEach((it, i) => { it.id = ids[i]; it.rootFile = rootFile; past.set(it.id, it); }); shelfB.done = true; shelfB.rootFile = rootFile; shelfB.ready = null; if (tapped) { cards(); window.layerStudio.go('stack'); }
}
async function touchUp(it) { if (busy) return; blank(); const now = window.layerStudio.find(it.id); if (!now) return cards(); target = { id: it.id, name: now.name }; many(false); $('warn').hidden = true; const keep = target; try { place('A', null); place('B', null); place('A', await read(it.file)); place('B', await read(it.base || it.rootFile)); } catch (e) { return fail(e.message); } start(); target = keep; $('layerName').value = keep.name; $('toStack').textContent = 'Keep this cut-out'; page.classList.add('redo'); $('title').textContent = `Redo cut-out: ${keep.name}`; $('modeMany').textContent = '← Back without changing it'; $('toNew').hidden = true; }
window.layerLift = { refresh: () => { if (shelfB.done) $('manyNote').textContent = ''; cards(); }, waiting: () => shelfB.busy || (shelfB.items.length > 0 && !shelfB.done), has: id => !busy && past.has(id), adjust: id => touchUp(past.get(id)), more };
$('addFile').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) more(f); };
$('manyFile').onchange = e => { const f = [...e.target.files]; e.target.value = ''; pick(f); }; $('goMany').onclick = goMany; $('manyStop').onclick = () => { shelfB.halt = true; $('manyText').textContent = 'Stopping…'; shelfB.stop?.(); }; $('manyClear').onclick = () => { Object.assign(shelfB, { ready: null, adding: null, items: [], root: null, chosen: false, done: false }); $('manyNote').textContent = ''; cards(); };
$('batch').ondragover = e => { e.preventDefault(); }; $('batch').ondrop = e => { e.preventDefault(); pick(e.dataTransfer.files); }; cards();
}
