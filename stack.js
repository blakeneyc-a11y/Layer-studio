'use strict';
{
const $ = id => document.getElementById(id), doll = $('doll'), stage = $('stage');
let base = null, layers = [], current = null, dirty = false, cam = { s: 1, x: 0, y: 0, fit: 1 }, next = 1, gone = null, busy = 0;   // layers[0] is the front
let editing = null, trouble = '';
const note = (t, undo) => { const n = $('note'); t = [trouble, t].filter(Boolean).join(' '); trouble = ''; n.textContent = $('firstNote').textContent = t; if (undo) { const b = document.createElement('button'); b.className = 'link small'; b.style.marginLeft = '8px'; b.textContent = 'Undo'; b.onclick = undo; n.append(b); } };

/* ---------- keeping things in this browser ---------- */
let link = null;
const connect = () => link || (link = new Promise(res => { try { const r = indexedDB.open('layer-stacker', 2); r.onupgradeneeded = () => { for (const n of ['pics', 'meta', 'sets', 'setpics']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); }; r.onsuccess = () => { r.result.onclose = () => { link = null; }; res(r.result); }; r.onerror = r.onblocked = () => res(null); } catch { res(null); } }));
async function store(name, fn, mode = 'readwrite', again = true) { // a phone can drop the connection while the app is in the background, so reopen it and try once more
  const d = await connect(), got = d && await new Promise(res => { try { const t = d.transaction(name, mode), q = fn(t.objectStore(name)); t.oncomplete = () => res({ v: q && q.result }); t.onerror = t.onabort = () => res(null); } catch { res(null); } });
  if (got) return got.v; link = null; if (again) return store(name, fn, mode, false);
  if (mode === 'readwrite') { trouble = 'This device would not store that, so the newest changes may be missing next time.'; setTimeout(() => trouble && note(''), 1500); }
}
// While something is being stored or opened nothing else can be changed, so two jobs can never mix up each other's layers.
let locks = 0, held = null; const main = document.querySelector('main');
async function alone(fn) { if (!locks++) { held = document.activeElement; main.inert = true; } try { return await fn(); } finally { if (!--locks) { main.inert = false; if (held && held.isConnected && document.activeElement === document.body && !document.querySelector('dialog[open]')) held.focus({ preventScroll: true }); held = null; } } }
const plain = p => ({ id: p.id, name: p.name, x: p.x, y: p.y, w: p.w, h: p.h, on: p.on, op: p.op, wait: p.wait || 0, stay: !!p.stay, turn: p.turn ?? null, icon: p.icon || null, asset: p.asset || null }); let timer = 0;
let edits = 0; const touch = () => { note(''); dirty = true; edits++; bar(); remember(); };
const flush = () => { clearTimeout(timer); if (!timer) return; timer = 0; if (!base) return; const m = { base: plain(base), layers: layers.map(plain), next, current, dirty, title: $('setName').value, fade: $('fade').checked, secs: +$('secs').value, way, tune: { ...fx.tune }, play: playSet(), at: Date.now() };
  try { localStorage.setItem('layer-doll', JSON.stringify(m)); } catch {} store('meta', s => s.put(m, 'doll')); }; // the first is finished before the page can close, the second may not be
const remember = () => { clearTimeout(timer); timer = setTimeout(flush, 250); };
for (const [w, t] of [[window, 'pagehide'], [document, 'visibilitychange']]) w.addEventListener(t, () => flush()); // a phone may close the app the moment it is left
const keepPic = async p => { const buf = await p.blob.arrayBuffer(); await store('pics', s => s.put({ buf, type: p.blob.type }, p.id)); };

/* ---------- reading a picture ---------- */
async function open(file) { const url = URL.createObjectURL(file), im = new Image(); im.src = url; try { await im.decode(); } catch { URL.revokeObjectURL(url); throw Error(`${file.name || 'That file'} could not be opened as a picture.`); } return { im, url }; }
const toBlob = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(Error('This device ran out of room for that picture.')), 'image/png'));
function bounds(im, w, h) { // where the layer really has something in it, ignoring faint haze; null when it is solid
  const k = Math.min(1, 700 / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, W, H); const d = x.getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = -1, y1 = -1, clear = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const a = d[(j * W + i) * 4 + 3]; if (a < 250) clear++; if (a > 20) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; } }
  if (clear < W * H * .002) return null; if (x1 < 0) return { empty: true };
  const m = 24 * k + 2; x0 = Math.max(0, Math.floor((x0 - m) / k)); y0 = Math.max(0, Math.floor((y0 - m) / k)); return { x: x0, y: y0, w: Math.min(w, Math.ceil((x1 + m) / k)) - x0, h: Math.min(h, Math.ceil((y1 + m) / k)) - y0 };
}
const tidy = f => (typeof f === 'string' ? f : f.name || 'Picture').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s*\blayer\b\s*$/i, '').trim() || 'Layer';
function element(p) { p.url = p.url || URL.createObjectURL(p.blob); p.el = new Image(); p.el.alt = ''; p.el.draggable = false; p.el.src = p.url; return p; }

async function setBase(file, im) {
  const w = im.naturalWidth, h = im.naturalHeight, old = base; base = element({ id: 'base', name: old ? old.name : 'Background', blob: file, x: 0, y: 0, w, h, on: true, op: 1, wait: old ? old.wait || 0 : 0 });
  if (old) { URL.revokeObjectURL(old.url); const kx = w / old.w, ky = h / old.h; if (kx !== 1 || ky !== 1) for (const l of layers) { l.x *= kx; l.w *= kx; l.y *= ky; l.h *= ky; if (l.fit) { l.fit.k *= kx; l.fit.ox *= kx; l.fit.ky *= ky; l.fit.oy *= ky; } } }
  await keepPic(base);
}
async function makeLayer(file, im, b, fit) {
  const w = im.naturalWidth, h = im.naturalHeight; b = b || { x: 0, y: 0, w, h };
  const same = Math.abs((w / h) / (base.w / base.h) - 1) < .01, k = same ? base.w / w : Math.min(1, base.w / w, base.h / h), ky = same ? base.h / h : k;
  const f = fit || { k, ky, ox: same ? 0 : (base.w - w * k) / 2, oy: same ? 0 : (base.h - h * ky) / 2 }; let blob = file;
  if (b.w * b.h < w * h * .9 && b.w * b.h < self.layerRoom.canvas) { const c = document.createElement('canvas'); c.width = b.w; c.height = b.h; c.getContext('2d').drawImage(im, -b.x, -b.y); blob = await toBlob(c); c.width = c.height = 0; } // keep only the part that matters, so many layers stay light
  const p = element({ id: 'l' + next++, name: tidy(file), blob, x: f.ox + b.x * f.k, y: f.oy + b.y * f.ky, w: b.w * f.k, h: b.h * f.ky, on: true, op: 1 }); p.odd = !same; p.fit = { ...f, w, h }; await keepPic(p); return p;
}
const take = (files, want) => alone(() => takeIn(files, want));
async function takeIn(files, want) {
  files = [...files].filter(f => !f.type || f.type.startsWith('image/')); if (!files.length || busy || saving || opening) return; busy = 1; const got = [], bad = [];
  try {
    for (const [i, f] of files.entries()) { note(files.length > 1 ? `Reading picture ${i + 1} of ${files.length}…` : 'Reading the picture…'); try { const o = await open(f); got.push({ f, ...o, b: bounds(o.im, o.im.naturalWidth, o.im.naturalHeight) }); } catch (e) { bad.push(e.message); } }
    let first = null; if (want === 'base') first = got[0]; else if (!base) first = got.find(g => !g.b) || got[0];
    if (first) await setBase(first.f, first.im);
    const fresh = [], solid = []; for (const g of got) if (g !== first) { if (g.b && g.b.empty) { bad.push(`${g.f.name} has nothing in it.`); continue; } if (!g.b) solid.push(g.f.name); fresh.push(await makeLayer(g.f, g.im, g.b)); }
    for (const g of got) URL.revokeObjectURL(g.url); layers = [...fresh, ...layers];
    if (base) { draw(); if (first) fit(); touch(); }
    const odd = fresh.filter(l => l.odd).length;
    note([fresh.length ? `Added ${fresh.length} ${fresh.length === 1 ? 'layer' : 'layers'}. Tap one to edit it.` : '', solid.length ? `${solid.join(', ')} has no see-through parts, so it covers everything beneath it.` : '', odd ? `${odd} ${odd === 1 ? 'is a different shape from the background and was' : 'are a different shape from the background and were'} centred.` : '', ...bad].filter(Boolean).join(' '));
  } catch (e) { note(e.message || 'That did not work.'); }
  busy = 0;
}

/* ---------- the stack ---------- */
/* ---------- how layers come and go ----------
   A layer part-way through an effect is drawn on a canvas that sits exactly over the picture, and its own image is hidden until the effect ends. */
const fx = window.layerFx; let way = 'fade'; const moving = new Map(); let fxFrame = 0;
// Layers on the graphics chip share one canvas. live: what it is showing. Changes made together are drawn once, at the end.
const live = new Map(); let batch = 0, lean = 1; const together = fn => { batch++; try { fn(); } finally { if (!--batch) present(); } };
const pin = (c, z, op) => { if (c.parentNode !== doll) { c.style.cssText = `position:absolute;pointer-events:none;left:${base.x}px;top:${base.y}px;width:${base.w}px;height:${base.h}px`; doll.append(c); } c.style.opacity = op; c.style.zIndex = z; };
function present() {
  if (batch) return; if (!live.size) { window.layerGl?.rest(); return; }
  const z = p => +p.el.style.zIndex, all = [...live.keys()].sort((a, b) => z(a) - z(b)), lo = z(all[0]), hi = z(all[all.length - 1]), now = performance.now(), one = all[0].fx, go = p => [p.fx, live.get(p).h, live.get(p).group];
  try {
    if (all.every(p => p.op === 1 && p.fx.W === one.W && p.fx.H === one.H) && layers.every(q => live.has(q) || z(q) < lo || z(q) > hi || (!q.fx && +q.el.style.opacity === 0))) { pin(layerGl.frame(all.map(p => fx.plan(...go(p))), now), hi, 1); for (const p of all) if (p.fx.key === 'knit') pin(p.fx.c, hi, 1); else p.fx.c.remove(); }
    else { window.layerGl.rest(); for (const p of all) { pin(p.fx.c, z(p), p.op); fx.paint(...go(p), now); } }
  } catch (e) { console.error(e); const was = all.map(p => [p, live.get(p)]); batch++; for (const [p, o] of was) { still(p); p.el.style.opacity = p.op * (1 - o.h); } batch--; window.layerGl?.rest(); } // never leave a layer stuck: fade instead
}
addEventListener('layer-lost', () => { if (live.size) requestAnimationFrame(present); }); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && live.size) requestAnimationFrame(present); });
const still = p => { if (live.delete(p)) present(); if (p.fx) { p.fx.c.remove(); fx.free(p.fx); p.fx.c.width = p.fx.src.width = 0; p.fx = null; } }, union = ps => { const b = ps.map(p => p.fx && p.fx.area).filter(Boolean); if (b.length < 2) return null; const x = Math.min(...b.map(q => q.x)), y = Math.min(...b.map(q => q.y)); return { x, y, w: Math.max(...b.map(q => q.x + q.w)) - x, h: Math.max(...b.map(q => q.y + q.h)) - y }; };
function ready(p, key, many, add) { // false when the effect cannot be drawn just now, and a plain fade is used
  if (p.fx && p.fx.key === key && p.fx.add === !!add && p.fx.of === p.el.src && p.fx.at === `${p.x},${p.y},${p.w}`) return true; still(p); if (!p.el.complete || !p.el.naturalWidth || !base) return false;
  const k = Math.min(cam.s * Math.min(3, devicePixelRatio || 1), (fx.sharp() ? many ? 1350 : 2600 : many ? 1000 : 1600) / Math.max(base.w, base.h)) * lean; if (!(k > 0)) return false;
  try { p.fx = fx.make({ img: p.el, x: p.x - base.x, y: p.y - base.y, w: p.w, h: p.h }, base, k, key, add); } catch { return false; } p.fx.of = p.el.src; p.fx.at = `${p.x},${p.y},${p.w}`; return true;
}
function look(p, shown, key, group, many, add) { // shown: 0 gone, 1 all there. add: it is on its way in, which has a drawing of its own
  const s = p.el.style; if (key === 'fade' || shown <= 0 || shown >= 1 || !ready(p, key, many, add)) { still(p); s.transitionDuration = '0s'; s.opacity = p.op * shown; return; }
  s.transitionDuration = '0s'; s.opacity = 0; if (p.fx.gl) { live.set(p, { h: 1 - shown, group }); return present(); }
  pin(p.fx.c, s.zIndex, p.op); try { fx.paint(p.fx, 1 - shown, group, performance.now()); } catch (e) { console.error(e); still(p); s.opacity = p.op * shown; }
}
function settleFx(p) { const m = moving.get(p); if (!m) return; moving.delete(p); look(p, m.to, 'fade'); }
function roll(now) { fxFrame = 0; together(() => step(now)); if (moving.size && !fxFrame) fxFrame = requestAnimationFrame(roll); }
function step(now) {
  const fresh = [...moving].filter(([, m]) => !m.t0); // get every new one ready before the clock starts, so nothing skips
  if (fresh.length) { for (const [p, m] of fresh) if (m.key !== 'fade') ready(p, m.key, m.pals > 3, m.add); for (const [, m] of fresh) if (m.pals > 1 && !m.group && m.key !== 'fade') m.group = union([...moving].filter(([, q]) => q.pack === m.pack).map(q => q[0])); const t = performance.now(); for (const [, m] of fresh) m.t0 = t; }
  for (const [p, m] of [...moving]) { const u = clamp((now - m.t0) / m.ms, 0, 1); m.v = m.from + (m.to - m.from) * u; // a steady pace: 10 seconds means the same speed all the way through
    if (u >= 1) { moving.delete(p); look(p, m.to, 'fade'); m.done?.(); } else look(p, m.v, m.key, m.group, m.pals > 3, m.add); }
}
function turn(ps, on, secs, key, done) { // animate these layers together
  fx.pace(secs); const pack = {}, go = ps.filter(p => { const m = moving.get(p), v = m ? m.v ?? m.from : p.seen ?? (on ? 0 : 1); return m || v !== (on ? 1 : 0); }); key = fx.pick(key);
  for (const p of go) { const m = moving.get(p), from = m ? m.v ?? m.from : on ? 0 : 1, to = on ? 1 : 0; moving.set(p, { from, v: from, to, ms: Math.max(1, secs * 1000 * Math.abs(to - from)), key: m ? m.key : key, add: m ? m.add : on, group: m ? m.group : null, pals: m ? m.pals : go.length, pack: m ? m.pack : pack, done }); }
  if (moving.size && !fxFrame) fxFrame = requestAnimationFrame(roll);
}
function draw() {
  for (const p of [...moving.keys()]) settleFx(p); for (const p of layers) if (!run) still(p);
  halt();
  document.body.classList.toggle('has', !!base); $('first').hidden = !!base; if (!base) $('tab-stack').textContent = 'Layers'; $('work').hidden = !base; if (!base) return;
  const want = [base, ...[...layers].reverse()]; // back to front
  want.forEach((p, i) => { const s = p.el.style; s.left = p.x + 'px'; s.top = p.y + 'px'; s.width = p.w + 'px'; s.height = p.h + 'px'; s.zIndex = i; if (p.el.parentNode !== doll) { s.transitionDuration = '0s'; s.opacity = p.on ? p.op : 0; doll.append(p.el); } });
  for (const e of [...doll.children]) if (!want.some(p => p.el === e)) e.remove();
  doll.style.width = base.w + 'px'; doll.style.height = base.h + 'px'; $('baseThumb').src = base.url; if (document.activeElement !== $('baseName')) $('baseName').value = base.name; list();
}
function show(p, on) { showAll([p], on); }
function showAll(ps, on) {
  settle(); halt(); const secs = $('fade').checked ? +$('secs').value : 0, fancy = secs && way !== 'fade';
  for (const p of ps) { const was = p.on; p.seen = was ? 1 : 0; p.on = on; if (!fancy) { settleFx(p); still(p); p.el.style.transitionDuration = secs + 's'; p.el.style.opacity = on ? p.op : 0; } if (p.box) p.box.checked = on; if (p.chip) p.chip.setAttribute('aria-pressed', on); }
  if (fancy) turn(ps, on, secs, way); playBar(); touch();
}
const ICON = { go: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>', grip: '<svg width="16" height="20" viewBox="0 0 16 20" fill="currentColor" aria-hidden="true"><path d="M2 4h12v2H2zM2 9h12v2H2zM2 14h12v2H2z"/></svg>' };
const icons = window.layerIcons, label = (b, pic, say) => { if (b.dataset.say === say) return; b.dataset.say = say; b.replaceChildren(pic); b.setAttribute('aria-label', say); b.title = say; };
const make = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
function list() {
  const ol = $('list'); ol.textContent = ''; ol.classList.toggle('iconed', layers.some(p => icons.of(p))); ajar = null; $('chips').textContent = '';
  for (const p of layers) { const pic = icons.svg(icons.of(p)); p.chip = make('button', { className: pic ? 'pic' : '', title: p.name, onclick: () => show(p, !p.on) }, pic || p.name); p.chip.setAttribute('aria-label', p.name); p.chip.setAttribute('aria-pressed', p.on); $('chips').append(p.chip); }
  layers.forEach((p, i) => {
    const li = make('li', {}), grip = make('button', { className: 'grip', innerHTML: ICON.grip }), box = make('input', { type: 'checkbox', checked: p.on }), go = make('button', { className: 'edit', innerHTML: ICON.go, onclick: () => edit(p) });
    const tap = make('button', { className: 'tap', tabIndex: -1, onclick: () => edit(p) }, icons.svg(icons.of(p)) || make('i', { className: 'slot0' }), make('span', { textContent: p.name })); tap.setAttribute('aria-hidden', 'true'); // the same as Edit, only bigger
    grip.setAttribute('aria-label', `Move ${p.name}. Drag, or use the up and down arrow keys`); go.setAttribute('aria-label', `Edit ${p.name}`); box.setAttribute('aria-label', `Show ${p.name}`);
    p.box = box; box.setAttribute('role', 'switch'); box.onchange = () => show(p, box.checked);
    const row = make('div', { className: 'row' }, grip, tap, go, make('label', { className: 'sw' }, box)), del = make('button', { className: 'wipe main', tabIndex: -1, onclick: () => remove(p) }, make('span', { textContent: 'Delete' })); del.setAttribute('aria-label', `Delete ${p.name}`); li.append(del, row); swipe(li, row, p);
    grip.onkeydown = e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return remove(p); } const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); if (shift(i, i + d)) $('list').children[i + d].querySelector('.grip').focus(); } };
    grip.onpointerdown = e => { halt(); shut(); dragRow(e, li, { rows: [...ol.children], scroll: () => scrollY, by: d => scrollBy(0, d), top: () => innerWidth < 860 ? $('stage').getBoundingClientRect().bottom + 30 : 50, low: () => innerHeight - 50, drop: to => { const was = layers.indexOf(p); if (was >= 0 && to !== was) { layers.splice(to, 0, ...layers.splice(was, 1)); draw(); touch(); } else draw(); } }); }; ol.append(li);
  });
  $('tab-stack').textContent = layers.length ? `Layers (${layers.length})` : 'Layers'; $('listHelp').hidden = !layers.length; $('combine').hidden = layers.length < 2; $('alignAll').hidden = !layers.length; $('extras').hidden = !base; if (editing) panel();
  playBar(); $('allOn').disabled = $('allOff').disabled = !layers.length; if (!layers.length) ol.append(make('li', {}, make('p', { className: 'small soft', style: 'padding:14px 0;margin:0', textContent: 'No layers yet. Add some from photos, or pick cut-outs you already have.' })));
}
/* ---------- one layer's own panel ---------- */
function panel() { // fill it in from the layer as it is now
  const p = editing, i = layers.indexOf(p); if (i < 0) { $('layer').close(); return; } was = i; $('layerThumb').src = p.url; $('layerTitle').textContent = `Edit ${p.name}`; if (document.activeElement !== $('layerName')) $('layerName').value = p.name;
  const k = icons.of(p); $('layerIconPic').replaceChildren(icons.svg(k) || make('span', { className: 'aa', textContent: 'Aa' })); $('layerIconName').textContent = icons.has(p.icon) ? icons.name(k) : p.icon === 'none' ? 'Off, shows its name' : k ? `${icons.name(k)}, matched to its name` : 'No match, shows its name';
  $('layerShow').checked = p.on; $('layerOp').value = Math.round(p.op * 100); $('layerOpOut').textContent = Math.round(p.op * 100) + '%'; $('layerOp').setAttribute('aria-valuetext', $('layerOpOut').textContent); $('layerUp').disabled = i === 0; $('layerDown').disabled = i === layers.length - 1; $('layerCutWhy').hidden = !($('layerCut').disabled = !(window.layerLift && window.layerLift.has(p.id)));
}
/* choosing a picture for the layer's button in full screen */
// p.icon is null to follow the layer's name, 'none' to always show the name, or the pictogram picked by hand
$('iconGrid').append(...['', 'none', ...icons.keys].map(k => { const b = make('button', { onclick: () => { editing.icon = k || null; $('icons').close(); list(); touch(); } }, icons.svg(k) || make('span', { className: 'aa', textContent: 'Aa' }), make('span', { textContent: icons.name(k) || (k ? 'No icon' : 'Match its name') })); b.dataset.k = k; return b; }));
$('layerIcon').onclick = () => { const now = icons.has(editing.icon) || editing.icon === 'none' ? editing.icon : '', auto = $('iconGrid').firstChild; auto.firstChild.replaceWith(icons.svg(icons.guess(editing.name)) || make('span', { className: 'aa', textContent: '?' })); for (const b of $('iconGrid').children) b.setAttribute('aria-pressed', b.dataset.k === now); $('iconFind').value = ''; sift(); $('icons').showModal(); $('icons').scrollTop = 0; const on = $('iconGrid').querySelector('[aria-pressed=true]'); on.focus(); on.scrollIntoView({ block: 'nearest' }); };
function sift() { const hit = icons.find($('iconFind').value); for (const b of $('iconGrid').children) b.hidden = !!hit && !hit.includes(b.dataset.k); $('iconNone').hidden = !hit || hit.length > 0; $('icons').scrollTop = 0; }
$('iconFind').oninput = sift; $('iconFind').onkeydown = e => { if (e.key !== 'Enter') return; e.preventDefault(); const hit = icons.find($('iconFind').value); if (hit && hit.length === 1) $('iconGrid').querySelector(`[data-k="${hit[0]}"]`).click(); else $('iconFind').blur(); }; // Enter takes the only match, otherwise it just puts the keyboard away
$('iconsDone').onclick = () => $('icons').close(); $('icons').onclick = e => { if (e.target === $('icons')) $('icons').close(); }; $('icons').onclose = () => $('layerIcon').focus();
function edit(p) { halt(); editing = p; panel(); if (innerWidth < 860) stage.scrollIntoView({ block: 'start' }); $('layer').showModal(); $('layerDone').focus(); }
let was = 0; $('layer').onclose = () => { editing = null; const e = $('list').querySelectorAll('.edit'); (e[Math.min(was, e.length - 1)] || $('fileLayers')).focus({ preventScroll: true }); }; $('layer').onclick = e => { if (e.target === $('layer')) $('layer').close(); }; $('layerDone').onclick = () => $('layer').close();
$('layerName').oninput = () => { editing.name = $('layerName').value.trim() || 'Layer'; list(); touch(); }; $('layerName').onkeydown = e => { if (e.key === 'Enter') $('layerName').blur(); };
$('layerShow').onchange = () => show(editing, $('layerShow').checked);
$('layerOp').oninput = () => { const p = editing; halt(); settleFx(p); p.op = $('layerOp').value / 100; $('layerOpOut').textContent = $('layerOp').value + '%'; $('layerOp').setAttribute('aria-valuetext', $('layerOpOut').textContent); p.el.style.transitionDuration = '0s'; if (p.on) p.el.style.opacity = p.op; touch(); };
$('layerUp').onclick = () => { const i = layers.indexOf(editing); shift(i, i - 1); }; $('layerDown').onclick = () => { const i = layers.indexOf(editing); shift(i, i + 1); };
for (const [id, f] of [['layerAlign', p => lineUp(p)], ['layerClean', cleanUp], ['layerSplit', splitUp], ['layerDel', remove], ['layerCut', p => { go('lift'); window.layerLift.adjust(p.id); }]]) $(id).onclick = () => { const p = editing; $('layer').close(); editing = null; f(p); };
$('fromPhotos').onclick = () => go('lift'); $('morePhotos').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) { go('lift'); window.layerLift.more(f); } };

function shift(a, b) { if (b < 0 || b >= layers.length) return false; layers.splice(b, 0, ...layers.splice(a, 1)); draw(); touch(); return true; }
function place(p, q) { // put a layer somewhere else, and remember it for when its cut-out is redone
  const kx = q.w / p.w, ky = q.h / p.h; if (p.fit) p.fit = { ...p.fit, k: p.fit.k * kx, ky: p.fit.ky * ky, ox: q.x - (p.x - p.fit.ox) * kx, oy: q.y - (p.y - p.fit.oy) * ky }; p.x = q.x; p.y = q.y; p.w = q.w; p.h = q.h; }
async function lineUp(p) {
  if (busy || saving || opening || !layers.length) return; halt(); full(false); try { await Promise.all([base, ...layers].map(l => l.el.decode())); } catch {} const moved = await window.layerAlign({ base, layers: layers.map(({ id, name, el, x, y, w, h, op, on }) => ({ id, name, el, x, y, w, h, op, on })), id: p && p.id }); if (!moved || !moved.length) return;
  const set = list => { for (const q of list) { const l = layers.find(o => o.id === q.id); if (l) place(l, q); } draw(); touch(); }, was = moved.map(q => layers.find(l => l.id === q.id)).map(({ id, x, y, w, h }) => ({ id, x, y, w, h })); set(moved);
  note(moved.length === 1 ? `Moved ${layers.find(l => l.id === moved[0].id).name}.` : `Moved ${moved.length} layers.`, () => { note(''); set(was); });
}
$('alignAll').onclick = () => lineUp();
async function cleanUp(p) {
  if (busy || saving || opening) return; halt(); full(false); try { await p.el.decode(); await base.el.decode(); } catch {} const w = p.el.naturalWidth, h = p.el.naturalHeight; if (!w) return note(`${p.name} could not be opened to clean.`);
  const kx = w / p.w, ky = h / p.h, blob = await window.layerClean({ name: p.name, img: p.el, under: { img: base.el, x: (base.x - p.x) * kx, y: (base.y - p.y) * ky, w: base.w * kx, h: base.h * ky } }); if (!blob || !layers.includes(p)) return;
  const was = p.blob, set = async b => { const o = p.url; p.blob = b; p.asset = null; p.url = URL.createObjectURL(b); p.el.src = p.url; try { await p.el.decode(); } catch {} URL.revokeObjectURL(o); await keepPic(p); draw(); touch(); };
  await alone(() => set(blob)); note(`Cleaned up ${p.name}.`, () => { note(''); if (layers.includes(p)) alone(() => set(was)); });
}
async function combine() { // bits of several layers become one, and the layers they came from keep the rest
  if (busy || saving || opening || layers.length < 2) return; halt(); full(false); try { await Promise.all([base, ...layers].map(p => p.el.decode())); } catch {} const r = await window.layerJoin({ base, layers: layers.map(({ id, name, el, x, y, w, h, op, on }) => ({ id, name, el, x, y, w, h, op, on })) }); if (!r) return;
  await alone(async () => {
    const was = [...layers], made = [], out = new Set(), fresh = (p, q) => { const n = element({ id: 'l' + next++, name: p.name, on: p.on, op: p.op, wait: p.wait || 0, icon: p.icon || null, ...q }); made.push(n); return n; }, slot = was.find(p => p.id === r.slot), swap = new Map();
    for (const q of r.left) { const p = was.find(l => l.id === q.id); out.add(p); swap.set(p, q.gone ? [] : [fresh(p, { blob: q.blob, x: q.x, y: q.y, w: q.w, h: q.h })]); }
    const used = !!r.into || (swap.has(slot) && !swap.get(slot).length), one = fresh(slot, { name: r.name, icon: r.name === slot.name ? slot.icon || null : null, blob: r.blob, x: r.x, y: r.y, w: r.w, h: r.h, on: true, wait: used ? slot.wait || 0 : 0, stay: used && !!slot.stay, turn: used ? slot.turn ?? null : null }); if (r.into) { out.add(slot); swap.set(slot, [one]); } else swap.set(slot, [one, ...(swap.get(slot) || [slot])]);
    for (const n of made) { await n.el.decode().catch(() => {}); await keepPic(n); } layers = was.flatMap(p => swap.get(p) || [p]); if (gone) clearGone(); const mine = gone = { all: [...out] }; draw(); touch();
    note(r.into ? `Added to ${r.name}.` : `Made ${r.name}.`, () => { if (gone !== mine) return; layers = was; gone = null; made.forEach(forget); draw(); touch(); });
  });
}
$('combine').onclick = combine;
async function splitUp(p) { // one layer becomes several, in the same place in the order
  if (busy || saving || opening) return; halt(); full(false); try { await p.el.decode(); await base.el.decode(); } catch {} const w = p.el.naturalWidth, h = p.el.naturalHeight; if (!w) return note(`${p.name} could not be opened to split.`);
  const kx = w / p.w, ky = h / p.h, parts = await window.layerSplit({ name: p.name, img: p.el, under: { img: base.el, x: (base.x - p.x) * kx, y: (base.y - p.y) * ky, w: base.w * kx, h: base.h * ky } }); if (!parts || parts.length < 2 || !layers.includes(p)) return;
  await alone(async () => {
    const made = parts.map((q, n) => element({ id: 'l' + next++, name: q.name, blob: q.blob, x: p.x + q.x / kx, y: p.y + q.y / ky, w: q.w / kx, h: q.h / ky, on: p.on, op: p.op, wait: n ? 0 : p.wait || 0, stay: !!p.stay, turn: p.turn ?? null, icon: n ? null : p.icon || null })); for (const q of made) { await q.el.decode().catch(() => {}); await keepPic(q); }
    const i = layers.indexOf(p); layers.splice(i, 1, ...made); if (gone) clearGone(); const mine = gone = { p, i }; draw(); touch();
    note(`Split into ${made.map(q => q.name).join(' and ')}.`.replace(/ and (?=.* and )/g, ', '), () => { if (gone !== mine) return; const at = layers.findIndex(q => made.includes(q)); layers = layers.filter(q => !made.includes(q)); layers.splice(at < 0 ? Math.min(i, layers.length) : at, 0, p); gone = null; made.forEach(forget); draw(); touch(); });
  });
}
function remove(p) {
  const i = layers.indexOf(p); if (i < 0) return; layers.splice(i, 1); if (gone) clearGone(); gone = { p, i }; draw(); touch();
  note(`Removed ${p.name}.`, () => { if (!gone) return; layers.splice(Math.min(gone.i, layers.length), 0, gone.p); gone = null; note(''); draw(); touch(); });
}
const clearGone = () => { (gone.all || [gone.p]).forEach(forget); gone = null; };
const forget = p => { URL.revokeObjectURL(p.url); store('pics', s => s.delete(p.id)); };
/* Slide a row left: a short slide shows Delete, a long one deletes. Up and down still scrolls the page. */
let ajar = null; const shut = () => { if (ajar) { ajar.classList.remove('ajar'); ajar.lastElementChild.style.transform = ''; ajar = null; } };
document.addEventListener('pointerdown', e => { if (ajar && !ajar.contains(e.target)) shut(); }, true);
function swipe(li, row, p) {
  const SHOW = 92; let id = null, x0 = 0, y0 = 0, from = 0, x = 0, on = false, mute = false;
  row.addEventListener('pointerdown', e => { mute = false; if (id !== null || e.button > 0 || e.target.closest('.grip')) return; id = e.pointerId; x0 = e.clientX; y0 = e.clientY; from = x = ajar === li ? -SHOW : 0; on = false; });
  row.addEventListener('pointermove', e => { if (e.pointerId !== id) return; const dx = e.clientX - x0, dy = e.clientY - y0;
    if (!on) { if (Math.hypot(dx, dy) < 10) return; if (Math.abs(dx) < Math.abs(dy) * 1.3 || (dx > 0 && !from)) { id = null; return; } on = mute = true; if (ajar !== li) shut(); li.classList.add('slide'); try { row.setPointerCapture(id); } catch {} }
    x = Math.max(-li.clientWidth, Math.min(0, from + dx)); row.style.transform = `translateX(${x}px)`; li.classList.toggle('sure', -x > li.clientWidth * .55); });
  const end = e => { if (e.pointerId !== id) return; id = null; if (!on) return; li.classList.remove('slide', 'sure'); setTimeout(() => { mute = false; }, 350);
    if (e.type === 'pointerup' && -x > li.clientWidth * .55) { li.classList.add('ajar'); row.style.transform = 'translateX(-100%)'; setTimeout(() => remove(p), 170); }
    else if (e.type === 'pointerup' && -x > SHOW * .5) { li.classList.add('ajar'); ajar = li; row.style.transform = `translateX(${-SHOW}px)`; }
    else { ajar = li; shut(); } };
  for (const t of ['pointerup', 'pointercancel']) row.addEventListener(t, end);
  row.addEventListener('dragstart', e => e.preventDefault()); row.addEventListener('click', e => { if (!mute && ajar !== li) return; e.preventDefault(); e.stopPropagation(); if (!mute) shut(); mute = false; }, true); // the end of a slide is not a tap, and a tap on an open row only closes it
}
function dragRow(e, li, o) { // the row follows the finger and the others slide out of its way. Nothing moves in the page itself until it is let go: moving a held row makes the browser drop the drag
  const ol = li.parentNode, rows = o.rows; if (e.button > 0 || ol.querySelector('.drag')) return; e.preventDefault(); const g = e.currentTarget, id = e.pointerId, from = rows.indexOf(li), tall = li.offsetHeight; try { g.setPointerCapture(id); } catch {}
  const tops = rows.map(r => r.offsetTop - rows[0].offsetTop), mids = rows.map((r, i) => tops[i] + r.offsetHeight / 2), room = tops[rows.length - 1] + rows[rows.length - 1].offsetHeight - tall, y0 = e.clientY + o.scroll(); let last = e.clientY, raf = 0, to = from, moved = false; li.classList.add('drag'); ol.classList.add('sorting');
  const place = () => { const top = clamp(tops[from] + last + o.scroll() - y0, 0, room); li.style.transform = `translateY(${top - tops[from]}px)`; to = from; while (to < rows.length - 1 && top + tall > mids[to + 1]) to++; while (to > 0 && top < mids[to - 1]) to--;
    rows.forEach((r, i) => { if (r !== li) r.style.transform = i > from && i <= to ? `translateY(${-tall}px)` : i < from && i >= to ? `translateY(${tall}px)` : ''; }); };
  const creep = () => { const top = o.top(), r = ol.getBoundingClientRect(), low = o.low(), d = !moved ? 0 : last < top && r.top < top - 20 ? -clamp(Math.ceil((top - last) / 7), 1, 8) : last > low && r.bottom > low + 30 ? clamp(Math.ceil((last - low) / 7), 1, 8) : 0; if (d) { o.by(d); place(); } raf = requestAnimationFrame(creep); }; raf = requestAnimationFrame(creep); // near an edge the page scrolls, faster the closer the finger gets, so any place can be reached
  const move = v => { if (v.pointerId !== id) return; last = v.clientY; moved = moved || Math.abs(last + o.scroll() - y0) > 6; place(); };
  const ends = ['pointerup', 'pointercancel', 'lostpointercapture'], end = v => { if (v.pointerId !== id) return; cancelAnimationFrame(raf); g.removeEventListener('pointermove', move); for (const t of ends) g.removeEventListener(t, end); ol.classList.remove('sorting'); if (!li.isConnected) return; o.drop(to); };
  g.addEventListener('pointermove', move); for (const t of ends) g.addEventListener(t, end);
}

/* ---------- looking closer ---------- */
const lay = () => { const r = stage.getBoundingClientRect(), w = base.w * cam.s, h = base.h * cam.s; cam.x = w <= r.width ? (r.width - w) / 2 : Math.min(0, Math.max(r.width - w, cam.x)); cam.y = h <= r.height ? (r.height - h) / 2 : Math.min(0, Math.max(r.height - h, cam.y)); doll.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`; const z = cam.s > cam.fit * 1.01; const more = document.body.classList.contains('full') && cover() > cam.fit * 1.03; $('zfit').hidden = !z && !more; label($('zfit'), z ? icons.fit() : icons.fill(), z ? 'Show the whole picture' : 'Fill the screen'); stage.style.touchAction = z || document.body.classList.contains('full') ? 'none' : 'pan-y'; };
const cover = () => { const r = stage.getBoundingClientRect(); return Math.max(r.width / base.w, r.height / base.h); }; // the scale at which the picture reaches every edge
function fit() { if (!base || $('stack').hidden) return; const r = stage.getBoundingClientRect(); if (!r.width) return; cam.fit = cam.s = Math.min(r.width / base.w, r.height / base.h); lay(); }
function zoom(f, x, y) { const s = clamp(cam.s * f, cam.fit, Math.max(6, cam.fit * 4)); cam.x = x - (x - cam.x) * s / cam.s; cam.y = y - (y - cam.y) * s / cam.s; cam.s = s; lay(); }
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ptr = new Map(), at = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }; let pinch = null;
stage.addEventListener('pointerdown', e => { if (e.target.closest('button,.chips') || e.button > 0) return; ptr.set(e.pointerId, at(e)); try { stage.setPointerCapture(e.pointerId); } catch {} pinch = null; });
stage.addEventListener('pointermove', e => { const q = ptr.get(e.pointerId); if (!q) return; const p = at(e); ptr.set(e.pointerId, p); if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (pinch) { cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); } pinch = { d, m }; } else if (cam.s > cam.fit * 1.01) { cam.x += p[0] - q[0]; cam.y += p[1] - q[1]; lay(); } });
for (const t of ['pointerup', 'pointercancel']) stage.addEventListener(t, e => { ptr.delete(e.pointerId); pinch = null; });
stage.addEventListener('wheel', e => { if (!base || !(e.ctrlKey || e.metaKey || cam.s > cam.fit * 1.01)) return; e.preventDefault(); zoom(Math.exp(-clamp(e.deltaY, -60, 60) / 200), ...at(e)); }, { passive: false });
stage.addEventListener('dblclick', e => { if (!e.target.closest('button')) cam.s > cam.fit * 1.01 ? fit() : zoom(2.5, ...at(e)); });
$('zfit').onclick = () => { if (!base) return; if (cam.s > cam.fit * 1.01) return fit(); const r = stage.getBoundingClientRect(); zoom(cover() / cam.s, r.width / 2, r.height / 2); };
const themes = [...document.querySelectorAll('meta[name=theme-color]')].map(m => [m, m.content]); // the strip behind the clock goes black with the rest
const full = on => { for (const [m, c] of themes) m.content = on ? '#000000' : c; if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {}); document.body.classList.remove('bare'); document.body.classList.toggle('full', on); document.body.style.overflow = on ? 'hidden' : ''; document.querySelector('header').inert = document.querySelector('#stack .side').inert = on; $('full').setAttribute('aria-pressed', on); $('full').textContent = on ? 'Close' : 'Full screen'; fit(); if (run && run.going) mark(); }; $('full').onclick = () => { const on = !document.body.classList.contains('full'); full(on); if (on && !matchMedia('(display-mode:standalone)').matches) document.documentElement.requestFullscreen?.().catch(() => {}); }; // in a browser tab, hide the browser's own bars too where it allows that
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('full')) full(false); });
const ro = new ResizeObserver(fit); ro.observe(stage);

/* ---------- playing: layers come off one after another, front first ----------
   pos counts layers taken off: 1.4 means the first is gone and the second is 40% faded. Switches show what is on screen while it
   plays, but a layer's own on/off setting only changes when a single run reaches its end. */
let run = null, frame = 0, awake = null, rest = 0;
const mode = () => $('playMode').querySelector('[aria-pressed=true]').dataset.m, playSet = () => ({ secs: +$('playSecs').value, mode: mode(), quick });
let quick = null; const share = () => quick == null ? 1 : Math.min(1, quick / $('playSecs').value); // quick: seconds the effect itself lasts, at the start of each layer's time. null: all of it
const setMode = m => { for (const b of $('playMode').children) b.setAttribute('aria-pressed', b.dataset.m === m); };
const usePlay = q => { $('playSecs').value = q && q.secs || 10; quick = q && q.quick > 0 ? +q.quick : null; pace(); setMode(q && ['once', 'loop', 'back'].includes(q.mode) ? q.mode : 'once'); };
const level = p => { const i = run ? run.cast.indexOf(p) : -1; if (i < 0) return p.on ? p.op : 0; const f = share(), part = v => clamp(v / f, 0, 1); return p.op * (run.fill != null ? part(run.fill) : run.dir > 0 ? 1 - part(run.pos - i) : part(i + 1 - run.pos)); };
function pace() { const t = +$('playSecs').value, r = $('playQuick'), all = quick == null || quick >= t, words = all ? 'the whole time' : `${quick} s, then waits ${+(t - quick).toFixed(1)} s`; r.max = t; r.value = all ? t : quick; $('playQuickOut').textContent = words; r.setAttribute('aria-valuetext', words); }
const lights = () => together(light);
function light() {
  for (const p of [...moving.keys()]) settleFx(p); const back = run && run.fill != null && way !== 'fade', many = run && run.cast.length > 3; if (back) { for (const p of run.cast) ready(p, run.all, many, true); if (!run.box) run.box = union(run.cast); } else if (run) run.box = null;
  for (const p of layers) { const v = level(p), on = v > 0; look(p, p.op ? v / p.op : 0, !run || way === 'fade' ? 'fade' : back ? run.all : run.ways.get(p) || 'fade', back ? run.box : null, back && many, back || (run && run.dir < 0)); if (p.box && p.box.checked !== on) p.box.checked = on; if (p.chip && p.chip.getAttribute('aria-pressed') !== String(on)) p.chip.setAttribute('aria-pressed', on); } }
// A pause belongs to a layer: it holds there, fully showing, before it fades out, and again once it has come back.
const lit = () => layers.some(l => level(l) > 0); // anything showing just now
const waits = cast => cast.reduce((s, l) => s + (l.wait || 0), 0), long = t => t < 60 ? `${t} s` : `${Math.floor(t / 60)} min${t % 60 ? ` ${t % 60} s` : ''}`, inTurn = () => { // turn: a layer's place in Play once an order has been set by hand. A layer added since goes next to its neighbour in the stack
  const out = layers.filter(l => l.turn != null).sort((a, b) => a.turn - b.turn); if (!out.length) return [...layers]; layers.forEach((l, i) => { if (l.turn == null) out.splice(i ? out.indexOf(layers[i - 1]) + 1 : 0, 0, l); }); return out; },
  asStacked = list => { const at = list.map(l => layers.indexOf(l)); return at.every((v, i) => !i || v > at[i - 1]); },
  due = () => { const all = inTurn(), on = all.filter(l => l.on); return on.length ? on : all; }, goes = () => due().filter(l => !l.stay); // stay: Play leaves this one alone
function reTurn(p, to) { // the rows on show swap places among themselves; layers that are off keep theirs
  const shown = due(), all = inTurn(), slots = shown.map(l => all.indexOf(l)); shown.splice(to, 0, ...shown.splice(shown.indexOf(p), 1)); slots.sort((a, b) => a - b).forEach((n, i) => { all[n] = shown[i]; }); const plainly = asStacked(all); all.forEach((l, i) => { l.turn = plainly ? null : i; }); pauses(); playBar(); touch();
}
let dropped = 0; $('playReset').onclick = () => { for (const l of layers) l.turn = null; pauses(); playBar(); touch(); $('playBox').querySelector('#playWaits .grip')?.focus({ preventScroll: true }); };
function pauses() { // one row for each layer that is on, then the background
  if (layers.some(l => l.turn != null)) inTurn().forEach((l, i) => { l.turn = i; }); // a new layer's place is settled once it has been seen here
  const box = $('playWaits'), sheet = $('playBox'), at = sheet.scrollTop, ends = mode() === 'once', list = due(), some = list.some(p => p.stay); box.textContent = ''; $('playReset').hidden = asStacked(list);
  const lead = p => { const g = make('button', { className: 'grip', innerHTML: ICON.grip }); g.setAttribute('aria-label', `Move ${p.name} in the playing order. Drag, or use the up and down arrow keys`); g.onkeydown = e => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, to = list.indexOf(p) + d; if (!d) return; e.preventDefault(); if (to < 0 || to >= list.length) return; reTurn(p, to); box.children[to].querySelector('.grip').focus(); }; return g; };
  const row = p => {
    const back = p === base, off = back && ends, hold = make('select', { disabled: off }, ...Array.from({ length: 61 }, (_, n) => make('option', { value: n, textContent: n ? `Pause ${n} s` : 'No pause' }))); hold.value = Math.round(p.wait || 0); hold.setAttribute('aria-label', `Pause on ${p.name}`); hold.classList.toggle('set', p.wait > 0 && !off); hold.onchange = () => { p.wait = +hold.value; hold.classList.toggle('set', p.wait > 0); playBar(); touch(); };
    const img = make('img', { className: 'thumb', src: p.url, alt: '' }), name = make('span', { textContent: p.name }); if (back) { name.append(make('small', { className: 'soft', textContent: ends ? 'Loop or Back and forth only' : some ? 'Once the others are off' : 'With every layer off' })); return make('li', { className: 'base' }, make('i'), make('div', { className: 'who' }, make('i'), img, name), hold); }
    const tick = make('input', { type: 'checkbox', checked: !p.stay, onchange: () => { p.stay = !tick.checked; pauses(); playBar(); touch(); box.children[list.indexOf(p)].querySelector('input').focus({ preventScroll: true }); } }); tick.setAttribute('aria-label', `Play ${p.name}`);
    const grip = lead(p), li = make('li', { className: p.stay ? 'stays' : '' }, grip, make('label', { className: 'who' }, tick, img, name), p.stay ? make('em', { textContent: 'Stays on' }) : hold);
    grip.onpointerdown = e => dragRow(e, li, { rows: [...box.children].slice(0, list.length), scroll: () => sheet.scrollTop, by: d => { sheet.scrollTop += d; }, top: () => sheet.getBoundingClientRect().top + 50, low: () => $('play2').getBoundingClientRect().top - 40, drop: to => { dropped = performance.now(); if (to !== list.indexOf(p)) reTurn(p, to); else pauses(); } });
    return li;
  };
  box.append(...list.map(row), ...(base ? [row(base)] : [])); sheet.scrollTop = at;
}
function playBar() {
  label($('allFlip'), lit() ? icons.bare() : icons.dressed(), lit() ? 'Undress: turn every layer off' : 'Dress: turn every layer on'); $('allFlip').disabled = !layers.length;
  const go = run && run.going; $('play').textContent = go ? 'Pause' : run ? (run.ended ? 'Play again' : 'Carry on') : 'Play'; $('playStop').textContent = run && run.ended ? 'Put layers back' : 'Stop'; $('play').disabled = !layers.length; $('playStop').hidden = !run; $('playNote').hidden = !run; $('playSecsOut').textContent = $('playSecs').value + ' s'; $('playSecs').setAttribute('aria-valuetext', `${$('playSecs').value} seconds`); document.body.classList.toggle('playing', !!go);
  if (!run) { const cast = goes(), n = cast.length, kept = due().length - n, rests = waits(cast) + (mode() === 'once' || !base ? 0 : base.wait || 0), t = n * $('playSecs').value + rests; $('play2').disabled = !n; $('playPlan').textContent = !layers.length ? 'Add a layer to play.' : !n ? 'Every layer is staying on. Tick at least one to play.' : `Takes ${n === 1 ? kept ? cast[0].name : 'the layer' : `${n} layers`} off ${n === 1 ? '' : `one at a time, ${asStacked(cast) ? 'front first' : 'in your order'}, `}in ${long(t)}${rests ? `, including ${long(rests)} of pauses` : ''}.${kept ? ` ${kept === 1 ? due().find(l => l.stay).name + ' stays' : `${kept} layers stay`} on.` : ''}`; return; }
  if (run.ended) { $('playNote').textContent = 'Finished.'; return; }
  const i = Math.min(run.cast.length - 1, Math.max(0, run.dir > 0 ? Math.floor(run.pos) : Math.ceil(run.pos) - 1)), t = run.hold > 0 ? `Pausing on ${run.held < 0 ? base.name : run.cast[run.held].name}.` : run.fill != null ? 'Bringing everything back.' : (run.dir > 0 ? run.pos - i : i + 1 - run.pos) > share() ? `${run.cast[i].name} is ${run.dir > 0 ? 'off' : 'back'}, ${i + 1} of ${run.cast.length}.` : `${run.dir > 0 ? 'Taking off' : 'Bringing back'} ${run.cast[i].name}, ${i + 1} of ${run.cast.length}.`; if ($('playNote').textContent !== t) $('playNote').textContent = t;
}
function tick(now) {
  const s = run; if (!s || !s.going) return; const dt = Math.min(250, Math.max(0, now - (s.at || now))) / 1000, n = s.cast.length; s.at = now;
  if (s.hold > 0) s.hold -= dt;
  else if (s.fill != null) { s.fill += dt / $('playSecs').value; if (s.fill >= 1) { s.fill = null; s.pos = 0; s.held = -1; } } // loop: everything fades back in together, over the same time
  else { const was = s.pos, m = mode(), here = i => { if (i < 0 || i >= n || s.held === i) return false; s.held = i; s.hold = s.cast[i].wait || 0; if (!s.hold) return false; s.pos = i; return true; }; // each layer is held once per visit
    if (Number.isInteger(was) && s.dir > 0 && here(was)) { lights(); tell(); frame = requestAnimationFrame(tick); return; }
    s.pos += s.dir * dt / $('playSecs').value; const line = s.dir > 0 ? Math.floor(s.pos) : Math.ceil(s.pos);
    if (s.dir > 0 ? line > was && line < n : line < was && line > 0) here(line);
    if (s.dir > 0 && s.pos >= n) { s.pos = n; if (m === 'once') return finish(); s.held = -1; s.hold = (base && base.wait) || 0; if (m === 'loop') s.fill = 0; else s.dir = -1; }
    else if (s.dir < 0 && s.pos <= 0) { s.pos = 0; if (m === 'once') { halt(); return; } here(0); s.dir = 1; } }
  lights(); tell(); frame = requestAnimationFrame(tick);
}
let told = ''; function tell() { const s = run, part = s.dir > 0 ? s.pos % 1 : Math.ceil(s.pos) - s.pos, k = [s.dir > 0 ? Math.floor(s.pos) : Math.ceil(s.pos), s.dir, s.fill != null, s.hold > 0, part > share(), s.held, lit()].join(); if (k !== told) { told = k; playBar(); mark(); } }
function finish() { run.going = false; run.ended = true; lights(); playBar(); sleepOk(); } // the layers' own on/off settings are untouched, so saving now still saves them on
function settle() { if (run && run.ended) { for (const p of run.cast) p.on = false; run = null; } } // switching one by hand accepts that the rest are off
const MARK = 'layer-playing', LEAN = 'layer-lean', kept = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, keepIt = (k, v) => { try { v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k); } catch {} };
const mark = () => keepIt(MARK, run && run.going && document.visibilityState === 'visible' ? { full: document.body.classList.contains('full'), at: Date.now() } : null); // only still there next time if the page was cut off while playing
addEventListener('pagehide', () => keepIt(MARK, null)); document.addEventListener('visibilitychange', mark);
function carryOn() { // a little smaller each time it happens, for a day
  const m = kept(MARK), l = kept(LEAN), fresh = l && Date.now() - l.at < 864e5; let n = fresh ? l.n : 0; keepIt(MARK, null); const cut = m && Date.now() - m.at < 36e5; if (cut) { n = Math.min(3, n + 1); keepIt(LEAN, { n, at: Date.now() }); } lean = [1, .75, .6, .5][n] || 1;
  if (!cut || !layers.length || $('stack').hidden) return; if (fresh && Date.now() - l.at < 40000) return note('The phone keeps restarting the app, probably to free up memory, so Play has been stopped. Closing other apps may help.'); if (m.full) full(true); note('The phone restarted the app, probably to free up memory, so effects are now drawn a little smaller.'); play();
}
const sleepOk = () => { mark(); try { awake?.release(); } catch {} awake = null; calm(); };
async function stayAwake() { try { const w = await navigator.wakeLock?.request('screen'); if (run && run.going) awake = w; else w?.release(); } catch {} }
const mix = () => { if (!run) return; let last = ''; run.ways = new Map(run.cast.map(p => { let k = fx.pick(way); for (let i = 0; i < 9 && way === 'any' && k === last; i++) k = fx.pick(way); last = k; return [p, k]; })); run.all = fx.pick(way); }; // Surprise me never repeats itself on the next layer
function play() {
  if (busy || saving || opening || !layers.length) return;
  if (run && run.ended) Object.assign(run, { pos: 0, dir: 1, fill: null, ended: false, hold: 0, held: -1 });
  if (!run) { const cast = goes(); if (!cast.length) return; if (!layers.some(l => l.on)) for (const p of layers) p.on = true; run = { cast, pos: 0, dir: 1, fill: null, hold: 0, held: -1 }; mix(); for (const p of layers) p.el.style.transitionDuration = '0s'; }
  fx.pace(share() * $('playSecs').value); run.going = true; run.at = 0; told = ''; cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); mark(); stayAwake(); playBar(); calm();
}
function pause() { if (!run || !run.going) return; run.going = false; cancelAnimationFrame(frame); sleepOk(); playBar(); }
function halt() { if (!run) return; cancelAnimationFrame(frame); run = null; for (const p of layers) p.el.style.transitionDuration = '0s'; lights(); sleepOk(); playBar(); } // everything goes back to how it was before Play
function calm() { clearTimeout(rest); document.body.classList.remove('quiet'); if (run && run.going) rest = setTimeout(() => document.body.classList.add('quiet'), 2500); } // full screen clears its buttons; a tap brings them back
$('play').onclick = () => { if (run) return run.going ? pause() : play(); if (!layers.length || busy) return; pace(); pauses(); playBar(); $('playBox').showModal(); $('playBox').scrollTop = 0; }; $('play2').onclick = () => { $('playBox').close(); note(''); play(); }; $('playStop').onclick = halt; $('playCancel').onclick = () => $('playBox').close(); $('playBox').onclick = e => { if (e.target === $('playBox') && performance.now() - dropped > 400) $('playBox').close(); };
$('playMode').onclick = e => { const m = e.target.dataset.m; if (m) { setMode(m); pauses(); playBar(); touch(); } }; $('playSecs').oninput = () => { pace(); playBar(); touch(); }; $('playQuick').oninput = () => { const v = +$('playQuick').value; quick = v >= $('playSecs').value ? null : v; pace(); touch(); };
stage.addEventListener('pointerdown', calm, true); stage.addEventListener('pointermove', calm, true); stage.addEventListener('focusin', calm); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && run && run.going) stayAwake(); });

/* full screen: everything on or off in one go, and a clean view with no buttons until the picture is tapped */
$('allFlip').onclick = () => { const on = !lit(); settle(); showAll(layers, on); };
const bare = on => { document.body.classList.toggle('bare', on); (on ? $('bareOff') : $('bareOn')).focus({ preventScroll: true }); }; $('bareOn').onclick = () => bare(true); $('bareOff').onclick = () => bare(false);
{ let from = null; const isBare = () => document.body.classList.contains('bare'); // a tap, not a drag or a pinch
  stage.addEventListener('pointerdown', e => { from = isBare() && !from && e.isPrimary ? [e.clientX, e.clientY] : null; }); stage.addEventListener('pointermove', e => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) from = null; }); stage.addEventListener('pointercancel', () => { from = null; }); stage.addEventListener('pointerup', () => { if (from) { from = null; calm(); bare(false); } });
  document.addEventListener('keydown', e => { if (isBare() && ['Tab', 'Enter', ' '].includes(e.key)) { e.preventDefault(); bare(false); } }); }

/* ---------- controls ---------- */
const words = () => { $('secs').setAttribute('aria-valuetext', `${$('secs').value} seconds`); $('secsOut').textContent = (+$('secs').value).toFixed(1).replace('.0', '') + ' s'; $('secsRow').hidden = !$('fade').checked; }; words();
$('fade').onchange = $('secs').oninput = () => { words(); remember(); };
/* how fine the marks are, and how much goes on */
const LOOKS = [['fine', 'fxFine', .75, ['Bold', 'Medium', 'Fine', 'Finest']], ['power', 'fxPower', .6, ['Calm', 'Gentle', 'Lively', 'Dramatic']]];
const tuneTo = t => { for (const [k, id, start, say] of LOOKS) { const v = t && typeof t[k] === 'number' ? clamp(t[k], 0, 1) : start, w = say[v < .25 ? 0 : v < .5 ? 1 : v < .85 ? 2 : 3]; fx.tune[k] = v; $(id).value = Math.round(v * 100); $(id + 'Out').textContent = w; $(id).setAttribute('aria-valuetext', w); } fx.tune.top = !!(t && t.top); for (const b of $('fxFrom').children) b.setAttribute('aria-pressed', (b.dataset.m === 'top') === fx.tune.top); };
for (const [k, id] of LOOKS) { $(id).oninput = () => { tuneTo({ ...fx.tune, [k]: $(id).value / 100 }); touch(); }; $(id).onchange = () => sample(); }
$('fxFrom').onclick = e => { const m = e.target.dataset.m; if (!m) return; tuneTo({ ...fx.tune, top: m === 'top' }); sample(); touch(); };
/* choosing an effect. Picking one shows it straight away on the front layer */
const useWay = k => { way = fx.has(k) ? k : 'fade'; for (const b of $('ways').children) b.setAttribute('aria-pressed', b.dataset.k === way); $('playWay').value = way; $('fxTune').hidden = way === 'fade'; $('fxFromRow').hidden = !fx.patchy(way); if (way !== 'fade' && way !== 'any') setTimeout(() => fx.warm(way), 60); mix(); };
function sample() { if (run || busy || !base) return; const p = layers.find(l => l.on && l.op) || layers.find(l => l.op); if (!p) return; settleFx(p); const key = way, back = p.on; p.seen = back ? 1 : 0; turn([p], !back, 1.4, key, () => { if (!layers.includes(p) || p.on !== back || run) return; p.seen = back ? 0 : 1; turn([p], back, 1.4, key); }); }
$('ways').append(...fx.LIST.map(([k, n]) => { const b = make('button', { textContent: n, onclick: () => { useWay(k); sample(); touch(); } }); b.dataset.k = k; return b; })); $('playWay').append(...fx.LIST.map(([k, n]) => make('option', { value: k, textContent: n }))); $('playWay').onchange = () => { useWay($('playWay').value); touch(); }; useWay('fade'); tuneTo();
label($('allOn'), icons.dressed(), 'Dress: turn every layer on'); label($('allOff'), icons.bare(), 'Undress: turn every layer off');
$('allOn').onclick = () => showAll(layers, true); $('allOff').onclick = () => showAll(layers, false);
$('baseName').oninput = () => { base.name = $('baseName').value.trim() || 'Background'; touch(); };
for (const [id, want] of [['fileFirst'], ['fileLayers'], ['fileBase', 'base']]) $(id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; take(f, want); };
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('over'); }); document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over'); }); document.addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('over'); if (!$('stack').hidden) take(e.dataTransfer.files); });
document.addEventListener('keydown', e => { if ($('stack').hidden) return; if (e.key === 'Escape') { full(false); $('pic')?.remove(); } if (/^[1-9]$/.test(e.key) && !e.target.matches('.name,.field') && layers[e.key - 1]) show(layers[e.key - 1], !layers[e.key - 1].on); });
$('reset').onclick = async () => { if (!busy && !saving && !opening && await safe()) { await empty(); note(''); } };

let downloads = null; try { self.claude?.use?.('downloads').then(d => { downloads = d; }).catch(() => {}); } catch {}
$('save').onclick = async () => {
  pause(); const seen = new Map([base, ...layers].map(p => [p, level(p)])); // what is on screen now, even part-way through a fade
  note('Making the picture…'); try { const k = Math.min(1, Math.sqrt(self.layerRoom.canvas / (base.w * base.h))), c = document.createElement('canvas'); c.width = Math.floor(base.w * k); c.height = Math.floor(base.h * k); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.scale(k, k);
    for (const p of [base, ...[...layers].reverse()]) if (seen.get(p) > 0) { x.globalAlpha = seen.get(p); await p.el.decode().catch(() => {}); x.drawImage(p.el, p.x, p.y, p.w, p.h); }
    const blob = await toBlob(c), name = (($('setName').value.trim() || base.name || 'picture').replace(/[^\w -]+/g, '') || 'picture') + '.png'; c.width = c.height = 0;
    if (downloads) try { note('Choose where to save it.'); await downloads.save({ filename: name, data: blob }); return note(`Saved ${name}.${k < 1 ? ' It was made a little smaller, because this phone can’t save a picture that large.' : ''}`); } catch (e) { if (e.code === 'declined') return note('Not saved.'); if (e.code === 'rate_limited') return note('A save is already open. Finish that one first.'); }
    const im = new Image(); im.src = URL.createObjectURL(blob); im.alt = 'The finished picture'; im.style = 'flex:1;min-height:0;object-fit:contain'; const shut = make('button', { textContent: 'Close', onclick: () => { URL.revokeObjectURL(im.src); $('pic').remove(); } });
    document.body.append(make('div', { id: 'pic', style: 'position:fixed;inset:0;z-index:30;background:var(--bg);display:flex;flex-direction:column;gap:12px;padding:16px' }, make('p', { style: 'margin:0', textContent: 'On a phone, press and hold the picture and choose Save to Photos. On a computer, right-click it and choose Save image.' }), im, shut)); shut.focus(); note('');
  } catch (e) { note(e.message || 'The picture could not be made.'); }
};
$('sample').onclick = async () => {
  const pic = (name, fn) => { const c = document.createElement('canvas'); c.width = 900; c.height = 1200; fn(c.getContext('2d')); return new Promise(r => c.toBlob(b => r(new File([b], name + '.png', { type: 'image/png' })))); }, rr = (x, ...a) => { x.beginPath(); x.roundRect(...a); x.fill(); };
  take(await Promise.all([
    pic('Glasses', x => { x.fillStyle = '#1d2230'; rr(x, 350, 440, 92, 70, 26); rr(x, 468, 440, 92, 70, 26); x.fillRect(436, 456, 38, 12); x.fillStyle = 'rgba(255,255,255,.35)'; rr(x, 364, 450, 26, 14, 7); rr(x, 482, 450, 26, 14, 7); }),
    pic('Party hat', x => { x.fillStyle = '#24344f'; x.beginPath(); x.moveTo(352, 372); x.lineTo(455, 100); x.lineTo(556, 372); x.fill(); x.fillStyle = '#f0b63c'; for (const [a, b, r] of [[440, 220, 16], [478, 290, 20], [412, 325, 15]]) { x.beginPath(); x.arc(a, b, r, 0, 7); x.fill(); } x.fillStyle = '#fff4e0'; x.beginPath(); x.arc(455, 100, 34, 0, 7); x.fill(); }),
    pic('Scarf', x => { x.fillStyle = '#c8324a'; rr(x, 330, 600, 244, 58, 28); rr(x, 500, 630, 60, 170, 12); x.fillStyle = '#f7d9c4'; for (const y of [690, 730, 770]) x.fillRect(500, y, 60, 12); }),
    pic('Cactus', x => { const g = x.createLinearGradient(0, 0, 0, 1200); g.addColorStop(0, '#f6d3bd'); g.addColorStop(1, '#e09a80'); x.fillStyle = g; x.fillRect(0, 0, 900, 1200); x.fillStyle = '#7a3f38'; x.fillRect(0, 1000, 900, 200); x.fillStyle = '#2f6b4f'; rr(x, 350, 340, 206, 540, 103); rr(x, 226, 560, 92, 200, 46); rr(x, 260, 690, 130, 72, 36); rr(x, 590, 500, 92, 210, 46); rr(x, 510, 640, 140, 72, 36); x.strokeStyle = '#8fc4a2'; x.lineWidth = 4; for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(383 + i * 35, 400); x.lineTo(383 + i * 35, 850); x.stroke(); } x.fillStyle = '#132a20'; for (const a of [400, 512]) { x.beginPath(); x.arc(a, 474, 13, 0, 7); x.fill(); } x.lineWidth = 7; x.strokeStyle = '#132a20'; x.beginPath(); x.arc(456, 530, 30, .3, 2.84); x.stroke(); x.fillStyle = '#b8472f'; x.beginPath(); x.moveTo(305, 850); x.lineTo(600, 850); x.lineTo(560, 1050); x.lineTo(345, 1050); x.fill(); x.fillStyle = '#cf5b40'; x.fillRect(290, 825, 325, 54); }),
  ]));
};

/* ---------- pick up where they left off ---------- */
(async () => { let m = await store('meta', s => s.get('doll'), 'readonly'); try { const q = JSON.parse(localStorage.getItem('layer-doll')); if (q && (!m || q.at > (m.at || 0))) m = q; } catch {} if (!m && !base && !busy && !location.hash) go('lift', true); if (!m || base || busy) return; busy = 1;
  const load = async q => { const r = await store('pics', s => s.get(q.id), 'readonly'); if (!r) return null; return element({ ...q, blob: new Blob([r.buf], { type: r.type }) }); }, b = await load(m.base); if (b) { base = b; const came = await Promise.all(m.layers.map(load)), lost = came.filter(x => !x).length; layers = came.filter(Boolean); next = m.next; const ids = new Set([base, ...layers].map(p => p.id)); if (!lost) store('pics', s => { const q = s.getAllKeys(); q.onsuccess = () => q.result.forEach(k => ids.has(k) || s.delete(k)); return null; }); current = lost ? null : m.current || null; dirty = !!m.dirty || !!lost; if (lost) setTimeout(() => note(`${lost} ${lost === 1 ? 'layer' : 'layers'} could not be read. Close the app and open it again before changing anything.`), 0); $('setName').value = m.title || ''; $('fade').checked = m.fade; $('secs').value = m.secs; useWay(m.way); tuneTo(m.tune); usePlay(m.play); words(); draw(); fit(); } busy = 0; bar(); if (!$('lift').hidden) window.layerLift?.refresh(); carryOn(); })();

/* ---------- saved sets ----------
   A set is a base, its layers and their names, order, strength and on/off state. Signed in to Claude, sets live in this
   page's own private storage (each person sees only theirs), so they open on any device. Otherwise they stay in this browser. */
const HOME = !!self.layerStudioHome; let cloud = null, cloudState = 'wait', shelf = { cloud: [], local: [] }, saving = false, shots = new Map();
const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), all = () => [...shelf.cloud, ...shelf.local].sort((a, b) => b.at - a.at);
const wait = ms => new Promise(r => setTimeout(r, ms)), setNote = t => { $('setNote').textContent = t || ''; };
const linking = (async () => { try { const c = self.claude; if (!c || !c.use) return null; const [db, files, user] = await Promise.all(['db', 'assets', 'user'].map(n => c.use(n))); if (!db || !files || !user) return null; const me = await user.id(); return me ? { files, col: db.collection('data/users/' + me) } : null; } catch { return null; } })();
linking.then(c => { cloud = c; if (!c) { cloudState = 'none'; return drawShelf(); }
  c.col.onSnapshot(s => { shelf.cloud = s.docs.filter(d => d.exists && d.data().base).map(d => ({ ...d.data(), id: d.id, where: 'cloud' })); if (!s.metadata.fromCache) cloudState = 'ready'; drawShelf(); }, () => { cloudState = 'lost'; drawShelf(); }); });
setTimeout(() => { if (cloudState === 'wait') { cloudState = 'slow'; drawShelf(); } }, 10000);
const readLocal = async () => { shelf.local = (await store('sets', s => s.getAll(), 'readonly') || []).map(x => ({ ...x, where: 'local' })); drawShelf(); }; readLocal();

function bar() {
  const known = current && all().find(s => s.id === current.id); $('saveNew').hidden = !current; $('saveSet').disabled = saving || !base; $('saveNew').disabled = $('reset').disabled = saving;
  $('saveSet').textContent = saving ? 'Saving…' : current && !dirty ? 'Saved' : current ? 'Save changes' : 'Save set'; $('saveSet').classList.toggle('main', !(current && !dirty)); if (!$('setName').placeholder) $('setName').placeholder = 'Untitled set'; return known;
}
$('setName').oninput = () => touch(); $('setName').onkeydown = e => { if (e.key === 'Enter') $('setName').blur(); };
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
async function fitForStore(p) { // storage takes four picture types up to 32 MB
  if (TYPES.includes(p.blob.type) && p.blob.size < 31e6) return p.blob; await p.el.decode().catch(() => {}); const c = document.createElement('canvas'); c.width = p.el.naturalWidth; c.height = p.el.naturalHeight; c.getContext('2d').drawImage(p.el, 0, 0);
  let b = p.id === 'base' ? null : await toBlob(c); if (!b || b.size > 31e6) b = await new Promise(r => c.toBlob(r, p.id === 'base' ? 'image/jpeg' : 'image/webp', .95)); c.width = c.height = 0; if (!b) throw Error(`${p.name} is too large to save.`); return b;
}
async function upload(blob) { for (let go = 0; ; go++) try { return (await cloud.files.upload(blob)).id; } catch (e) { if (e.code === 'store_unavailable' && !go) { await wait(900); continue; } throw e; } }
async function picture(max) { // small preview of the stack as it looks now
  const k = max / Math.max(base.w, base.h), c = document.createElement('canvas'); c.width = Math.round(base.w * k); c.height = Math.round(base.h * k); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  for (const p of [base, ...[...layers].reverse()]) if (p.on && p.op) { await p.el.decode().catch(() => {}); x.globalAlpha = p.op; x.drawImage(p.el, p.x * k, p.y * k, p.w * k, p.h * k); } return new Promise(r => c.toBlob(r, 'image/jpeg', .82));
}
const idsOf = s => [s.thumb, s.base && s.base.pic, ...(s.layers || []).map(l => l.pic)].filter(Boolean);
async function sweep(ids, but) { // remove stored pictures no other set uses
  if (!cloud || cloudState !== 'ready') return; const used = new Set(all().filter(s => s.where === 'cloud' && s.id !== but).flatMap(idsOf)); for (const id of new Set(ids)) if (!used.has(id)) { try { await cloud.files.delete(id); } catch {} for (const p of [base, ...layers]) if (p && p.asset === id) p.asset = null; }
}
const row = (p, pic) => ({ name: p.name, x: p.x, y: p.y, w: p.w, h: p.h, on: p.on, op: p.op, wait: p.wait || 0, stay: !!p.stay, turn: p.turn ?? null, icon: p.icon || null, pic });
const saveSet = asNew => alone(() => saveIn(asNew));
async function saveIn(asNew) {
  if (!base || saving || busy || opening) return false; saving = true; const e0 = edits; bar(); let title = $('setName').value.trim(); const mine = !asNew && current, at = Date.now();
  if (cloudState === 'wait') { setNote('Connecting to your saved sets…'); await Promise.race([linking, wait(10000)]); }
  if (!title) { let n = all().length + 1; while (all().some(s => s.name === 'Set ' + n)) n++; title = 'Set ' + n; $('setName').value = title; } else if (asNew && all().some(s => s.name === title)) { title += ' copy'; $('setName').value = title; }
  const parts = [base, ...layers], stack = [...layers], b = base, look = { name: title, at, fade: $('fade').checked, secs: +$('secs').value, way, tune: { ...fx.tune }, play: playSet() }; let ok = false;
  try {
    const thumb = await picture(480);
    if (cloud && !(mine && mine.where === 'local')) {
      const id = mine ? mine.id : newId(), old = mine && shelf.cloud.find(s => s.id === id), left = parts.filter(p => !p.asset); let i = 0;
      for (const p of left) { setNote(`Saving picture ${++i} of ${left.length}…`); p.asset = await upload(await fitForStore(p)); }
      const doc = { ...look, thumb: await upload(thumb), base: row(b, b.asset), layers: stack.map(p => row(p, p.asset)) }; await cloud.col.doc(id).set(doc); current = { id, where: 'cloud' };
      if (old) await sweep(idsOf(old).filter(x => !idsOf(doc).includes(x)), id); setNote(`Saved “${title}” with ${stack.length} ${stack.length === 1 ? 'layer' : 'layers'}.`);
    } else {
      const id = mine ? mine.id : newId(), bufs = []; for (const p of parts) bufs.push({ buf: await p.blob.arrayBuffer(), type: p.blob.type }); let bad = false; let d = await connect(); try { d && d.transaction('sets').abort(); } catch { link = null; d = await connect(); } if (!d) throw Error('This browser will not keep files, so the set could not be saved.');
      await new Promise((res, rej) => { const t = d.transaction(['sets', 'setpics'], 'readwrite'); t.onabort = t.onerror = () => { if (!bad) { bad = true; rej(Error('There is no room left for this set here, so it was not saved.')); } }; t.oncomplete = res; const s = t.objectStore('setpics'); s.delete(IDBKeyRange.bound(id + '/', id + '/\uffff')); bufs.forEach((x, i) => s.put(x, `${id}/${i}`)); t.objectStore('sets').put({ ...look, id, shot: thumb && null, base: row(b, `${id}/0`), layers: stack.map((p, i) => row(p, `${id}/${i + 1}`)) }, id); });
      const tb = { buf: await thumb.arrayBuffer(), type: thumb.type }; await store('setpics', s => s.put(tb, `${id}/t`)); shots.delete(id); current = { id, where: 'local' }; await readLocal(); setNote(HOME ? `Saved “${title}” with ${stack.length} ${stack.length === 1 ? 'layer' : 'layers'}.` : `Saved “${title}” in this browser only.`);
    }
    dirty = edits !== e0; ok = true; remember();
  } catch (e) { const full = e.code === 'quota_or_state' || e.code === 'quota_exceeded'; setNote(full ? 'Your set storage is full. Delete a set you no longer need, then save again.' : e.code ? 'The set could not be saved just now. Your layers are still here, so try again in a moment.' : e.message || 'The set could not be saved.'); }
  saving = false; bar(); drawShelf(); return ok;
}
$('saveSet').onclick = () => saveSet(false); $('saveNew').onclick = () => saveSet(true);

function ask(text, options) { return new Promise(res => { const d = $('ask'); let out = null; $('askText').textContent = text; $('askBar').replaceChildren(...options.map(([label, value, main]) => make('button', { textContent: label, className: main ? 'main' : '', onclick: () => { out = value; d.close(); } }))); d.onclose = () => res(out); d.showModal(); if (/be undone/.test(text)) $('askBar').lastElementChild.focus(); }); }
async function safe(why) { // never lose unsaved layers without asking
  if (!base || !dirty) return true; const a = await ask(why || (current ? 'Save the changes to this set first?' : 'Save these layers as a set first?'), [['Save', 'save', true], ['Don’t save', 'skip'], ['Cancel', null]]); return a === 'save' ? saveSet(false) : a === 'skip';
}
async function empty() { halt(); clearTimeout(timer); timer = 0; for (const p of [base, ...layers]) if (p) URL.revokeObjectURL(p.url); base = null; layers = []; gone = null; current = null; dirty = false; doll.textContent = ''; $('setName').value = ''; setNote(''); await store('pics', s => s.clear()); try { localStorage.removeItem('layer-doll'); } catch {} await store('meta', s => s.clear()); draw(); bar(); drawShelf(); }
async function getPic(s, pic) {
  if (s.where === 'local') { const r = await store('setpics', q => q.get(pic), 'readonly'); if (!r) throw Error('missing'); return new Blob([r.buf], { type: r.type }); }
  const r = await fetch('/_blob/' + pic); if (!r.ok) throw Error('missing'); return r.blob();
}
let opening = false;
async function openSet(s) { if (opening || saving || busy || !(await safe())) return; const now = all().find(x => x.id === s.id); return now && alone(() => openIn(now)); }
async function openIn(s) {
  opening = true; const lead = $('setsLead'); lead.textContent = `Opening “${s.name}”…`;
  try {
    const parts = [s.base, ...s.layers], blobs = await Promise.all(parts.map(p => getPic(s, p.pic))); await empty();
    const build = (p, i) => element({ id: i ? 'l' + next++ : 'base', name: p.name, x: p.x, y: p.y, w: p.w, h: p.h, on: i ? p.on : true, op: p.op, wait: p.wait || 0, stay: !!p.stay, turn: p.turn ?? null, icon: p.icon || null, blob: blobs[i], asset: s.where === 'cloud' ? p.pic : null });
    const made = parts.map(build); for (const p of made) await keepPic(p); base = made[0]; layers = made.slice(1); current = { id: s.id, where: s.where }; dirty = false; $('setName').value = s.name; $('fade').checked = s.fade !== false; $('secs').value = s.secs || 3; if (s.way) useWay(s.way); if (s.tune) tuneTo(s.tune); usePlay(s.play); words(); go('stack'); draw(); fit(); bar(); note(''); remember();
  } catch { lead.textContent = ''; opening = false; drawShelf(); lead.textContent = `“${s.name}” could not be opened just now. Check your connection and try again.`; return; }
  opening = false; drawShelf();
}
async function dropSet(s) {
  if (await ask(`Delete “${s.name}”? This can’t be undone.`, [['Delete', true, true], ['Keep it', null]]) !== true) return;
  try { if (s.where === 'cloud') { await cloud.col.doc(s.id).delete(); shelf.cloud = shelf.cloud.filter(x => x.id !== s.id); await sweep(idsOf(s), s.id); } else { await store('sets', q => q.delete(s.id)); await store('setpics', q => q.delete(IDBKeyRange.bound(s.id + '/', s.id + '/\uffff'))); await readLocal(); }
    if (current && current.id === s.id) { current = null; dirty = true; setNote(''); bar(); remember(); } drawShelf(); } catch { $('setsLead').textContent = 'That set could not be deleted just now.'; }
}
async function renameSet(s, name) { try { if (s.where === 'cloud') await cloud.col.doc(s.id).update({ name }); else { await store('sets', q => { const g = q.get(s.id); g.onsuccess = () => g.result && q.put({ ...g.result, name }, s.id); return g; }); await readLocal(); } if (current && current.id === s.id) { $('setName').value = name; remember(); } } catch { $('setsLead').textContent = 'That name could not be saved just now.'; } }
/* previews on the Saved page: every layer on, or none. Made from the set's own pictures the first time, then kept beside them */
let worn = true, odd = {}, line = Promise.resolve(); try { worn = localStorage.getItem('layer-shelf') !== 'bare'; odd = JSON.parse(localStorage.getItem('layer-shelf-odd')) || {}; } catch {} // odd: sets switched on their own, by id
const wears = s => Object.hasOwn(odd, s.id) ? odd[s.id] : worn;
async function preview(s, on) {
  const key = `${s.id}/${on ? 'dressed' : 'bare'}@${s.at}`, kept = await store('setpics', q => q.get(key), 'readonly'); if (kept) return new Blob([kept.buf], { type: kept.type });
  const parts = [s.base, ...(on ? [...s.layers].reverse().filter(l => l.op) : [])], k = 480 / Math.max(s.base.w, s.base.h), c = document.createElement('canvas'); c.width = Math.round(s.base.w * k); c.height = Math.round(s.base.h * k); const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  for (const p of parts) { const { im, url } = await open(await getPic(s, p.pic)); x.globalAlpha = p === s.base ? 1 : p.op; x.drawImage(im, p.x * k, p.y * k, p.w * k, p.h * k); URL.revokeObjectURL(url); }
  const made = await new Promise(r => c.toBlob(r, 'image/jpeg', .82)), now = all().find(q => q.id === s.id); if (made && now && now.at === s.at) { const buf = await made.arrayBuffer(); await store('setpics', q => q.put({ buf, type: made.type }, key)); } return made;
}
async function shot(s, img) {
  const on = wears(s), key = `${s.id}/${on}@${s.at}`; if (shots.has(key)) { img.src = shots.get(key); return; }
  if (s.where === 'cloud') img.src = '/_blob/' + s.thumb; else { if (!shots.has(s.id)) { try { shots.set(s.id, URL.createObjectURL(await getPic(s, s.id + '/t'))); } catch {} } if (!img.src && shots.has(s.id)) img.src = shots.get(s.id); } // the picture from when it was saved, until the right one is ready
  line = line.then(async () => { if (wears(s) !== on || !img.isConnected) return; try { if (!shots.has(key)) { const b = await preview(s, on); if (!b) return; shots.set(key, URL.createObjectURL(b)); } if (wears(s) === on) img.src = shots.get(key); } catch {} }); // one at a time, so a long shelf does not fill the memory
}
const wearing = () => { const l = all().map(wears); $('shelfOn').setAttribute('aria-pressed', l.every(v => v)); $('shelfOff').setAttribute('aria-pressed', l.every(v => !v)); }; // neither is lit while the sets differ
const keepWear = () => { try { localStorage.setItem('layer-shelf', worn ? 'dressed' : 'bare'); localStorage.setItem('layer-shelf-odd', JSON.stringify(odd)); } catch {} };
const wear = on => { worn = on; odd = {}; keepWear(); drawShelf(); };
function flip(s, img) { // the small button on one preview
  const b = make('button', { className: 'glass fig' }), say = () => label(b, wears(s) ? icons.bare() : icons.dressed(), `${wears(s) ? 'Undress' : 'Dress'} the preview of ${s.name}`); say();
  b.onclick = () => { const on = !wears(s); if (on === worn) delete odd[s.id]; else odd[s.id] = on; const ids = new Set(all().map(q => q.id)); if (cloudState !== 'wait' && cloudState !== 'slow') for (const id in odd) if (!ids.has(id)) delete odd[id]; keepWear(); say(); wearing(); shot(s, img); }; return b;
}
label($('shelfOn'), icons.dressed(), 'Show every set dressed'); label($('shelfOff'), icons.bare(), 'Show every set undressed'); $('shelfOn').onclick = () => wear(true); $('shelfOff').onclick = () => wear(false);
function drawShelf() {
  if (opening) return; const list = all(), ul = $('shelf'), typing = ul.contains(document.activeElement) && document.activeElement.matches('.field'); bar(); $('shelfWear').hidden = !list.length; wearing(); $('tab-sets').textContent = list.length ? `Saved (${list.length})` : 'Saved';
  $('setsLead').textContent = list.length ? 'Tap a set to open it.' : cloudState === 'wait' ? 'Looking for your saved sets…' : 'Nothing saved yet. In Layers, scroll to Save and press Save set. It will show up here.';
  $('setsWhere').textContent = cloudState === 'none' ? HOME ? 'Sets and pictures are kept on this device only. Deleting the app deletes them.' : 'Sets are being kept in this browser only.' : cloudState === 'slow' || cloudState === 'lost' ? 'Your saved sets can’t be reached right now, so this list may be out of date.' : 'Saving a set stores its pictures privately with this app in your Claude account, so you can open it on any device where you’re signed in.';
  if (typing) return; ul.replaceChildren(...list.map(s => { const im = make('img', { alt: '', loading: 'lazy' }); shot(s, im); const open = make('button', { className: 'open', onclick: () => openSet(s) }, im); open.setAttribute('aria-label', `Open ${s.name}`); const name = make('input', { className: 'field', value: s.name, maxLength: 80, autocomplete: 'off', enterKeyHint: 'done' }); name.setAttribute('aria-label', 'Set name'); name.onkeydown = e => { if (e.key === 'Enter') name.blur(); }; name.onblur = () => { const v = name.value.trim(); if (!v) name.value = s.name; else if (v !== s.name) { s.name = v; renameSet(s, v); } setTimeout(drawShelf, 0); };
    const n = s.layers.length, del = make('button', { textContent: 'Delete', className: 'small', onclick: () => dropSet(s) }); del.setAttribute('aria-label', `Delete ${s.name}`); return make('li', { className: 'card' }, make('div', { className: 'frame' }, open, flip(s, im)), name, make('div', { className: 'meta small soft' }, make('span', { textContent: `${n} ${n === 1 ? 'layer' : 'layers'}${s.where === 'local' && cloud ? ', this browser only' : ''}` }), del)); }));
}
$('setsNew').onclick = async () => { if (!busy && !saving && !opening && await safe()) { await empty(); note(''); go('stack'); } };

/* ---------- tabs ---------- */
const TABS = ['lift', 'stack', 'sets'];
function go(t, quiet) { if (!TABS.includes(t)) t = 'stack'; if (t !== 'stack') pause(); full(false); document.body.dataset.tab = t; for (const x of TABS) { $(x).hidden = x !== t; $('tab-' + x).setAttribute('aria-selected', x === t); $('tab-' + x).tabIndex = x === t ? 0 : -1; } if (!quiet && location.hash.slice(1) !== t) history.replaceState(null, '', '#' + t); // nothing to swipe back to by accident, and the header stays in view
  if (t === 'stack') fit(); if (t === 'sets') drawShelf(); if (t === 'lift') window.layerLift?.refresh(); scrollTo(0, 0); }
for (const x of TABS) { $('tab-' + x).onclick = () => go(x); $('tab-' + x).onkeydown = e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const n = TABS[(TABS.indexOf(x) + d + 3) % 3]; go(n); $('tab-' + n).focus(); } }; }
for (const ev of ['hashchange', 'popstate']) addEventListener(ev, () => { const t = location.hash.slice(1); if (TABS.includes(t) && $(t).hidden) go(t, true); }); go(location.hash.slice(1) || 'stack', true);

/* ---------- what the Lift tab uses ---------- */
const idle = async () => { while (busy || saving || opening || locks || document.querySelector('dialog[open]')) await wait(150); };
window.layerStudio = { edits: () => edits, go, tidy, note, ask, idle, find: id => layers.find(l => l.id === id), top: () => layers[0].id, base: () => base && base.blob, count: () => layers.length, undo: null, async clear() { return !busy && !saving && !opening && safe('These new layers will replace the ones you have open. Save those as a set first?'); }, batch: (under, items) => alone(async () => { // a fresh stack: the last picture ends up in front
  await empty(); busy = 1; try { const o = await open(under); await setBase(under, o.im); URL.revokeObjectURL(o.url); const ids = [];
    for (const it of items) { const q = await open(it.blob), p = await makeLayer(it.blob, q.im, bounds(q.im, q.im.naturalWidth, q.im.naturalHeight)); URL.revokeObjectURL(q.url); p.name = it.name; layers.unshift(p); ids.push(p.id); } draw(); fit(); touch(); return ids; } finally { busy = 0; }
}), swap: (id, blob, name) => alone(async () => { // a touched-up layer takes its old place, switch and strength
  const i = layers.findIndex(l => l.id === id); if (i < 0 || busy || saving) return ''; busy = 1; window.layerStudio.undo = null; try { const q = await open(blob), b = bounds(q.im, q.im.naturalWidth, q.im.naturalHeight), old = layers[i]; if (b && b.empty) { URL.revokeObjectURL(q.url); return 'There is nothing in this cut-out, so your layer was left as it was.'; }
  const like = old.fit && old.fit.w === q.im.naturalWidth && old.fit.h === q.im.naturalHeight ? old.fit : null, p = await makeLayer(blob, q.im, b, like); URL.revokeObjectURL(q.url); store('pics', s => s.delete(p.id)); p.id = id; await keepPic(p); Object.assign(p, { name, on: old.on, op: old.op, wait: old.wait, icon: old.icon || null }); layers[i] = p; URL.revokeObjectURL(old.url); draw(); touch();
  window.layerStudio.undo = () => alone(async () => { const n = layers.indexOf(p); if (n < 0) return; const o = p.url; Object.assign(p, { blob: old.blob, x: old.x, y: old.y, w: old.w, h: old.h, name: old.name, fit: old.fit, asset: null, url: URL.createObjectURL(old.blob) }); p.el.src = p.url; await p.el.decode().catch(() => {}); URL.revokeObjectURL(o); await keepPic(p); draw(); touch(); });
  return `Updated “${name}”.`; } finally { busy = 0; }
}), add: async (blob, name, under, fresh) => {
  if (busy || saving || opening) return 'Still busy. Try again in a moment.'; const o0 = await open(blob), b0 = bounds(o0.im, o0.im.naturalWidth, o0.im.naturalHeight); URL.revokeObjectURL(o0.url); if (b0 && b0.empty) return 'There is nothing in this cut-out to add.';
  if (fresh && !(await safe())) return ''; return alone(async () => { if (fresh) await empty(); busy = 1;
  try { const first = !base; if (first) { const o = await open(under); await setBase(under, o.im); URL.revokeObjectURL(o.url); }
    const o = await open(blob), p = await makeLayer(blob, o.im, bounds(o.im, o.im.naturalWidth, o.im.naturalHeight)); URL.revokeObjectURL(o.url); p.name = name; layers.unshift(p); draw(); touch(); busy = 0;
    return first ? `“${name}” is ready. Tap it to edit it.` : `Added “${name}” in front. Tap it to edit it.${p.odd ? ' It is a different shape from the background, so it was centred.' : ''}`;
  } catch (e) { busy = 0; return e.message || 'That layer could not be added.'; } }); } };

}
