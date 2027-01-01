// Lining layers up by eye: drag, or nudge by an exact number of picture pixels. Works on copies, and hands back what changed when Done is pressed.
window.layerAlign = (() => {
  const $ = id => document.getElementById('align-' + id), root = document.getElementById('align'), view = $('view'), vx = view.getContext('2d'), stage = view.parentElement;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), dpr = () => Math.min(3, devicePixelRatio || 1), half = v => Math.round(v * 2) / 2;
  let base = null, all = [], cur = null, cam = { s: 1, x: 0, y: 0, fit: 1 }, look = 'solid', step = 1, done = null, past = [], ahead = [], last = null, queued = false, blink = 0, lit = true, edge = null;

  /* drawing */
  function size() { const r = stage.getBoundingClientRect(), d = dpr(); view.width = Math.max(1, Math.round(r.width * d)); view.height = Math.max(1, Math.round(r.height * d)); edge = document.createElement('canvas'); edge.width = view.width; edge.height = view.height; }
  function fit() { cam.fit = cam.s = Math.min(view.width / base.w, view.height / base.h) * .98; cam.x = cam.y = -1e9; keep(); draw(); }
  function keep() { for (const [k, n, v] of [['x', base.w, view.width], ['y', base.h, view.height]]) { const w = n * cam.s, spare = v * .3; cam[k] = w <= v ? (v - w) / 2 : clamp(cam[k], v - w - spare, spare); } }
  function zoom(f, x, y) { const s = clamp(cam.s * f, cam.fit, Math.max(cam.fit * 12, 8)); cam.x = x - (x - cam.x) * s / cam.s; cam.y = y - (y - cam.y) * s / cam.s; cam.s = s; keep(); draw(); }
  const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };
  function paint() {
    queued = false; if (!base) return; vx.setTransform(1, 0, 0, 1, 0, 0); vx.globalAlpha = 1; vx.clearRect(0, 0, view.width, view.height); const at = x => x.setTransform(cam.s, 0, 0, cam.s, cam.x, cam.y); at(vx); vx.imageSmoothingEnabled = cam.s < 4; vx.imageSmoothingQuality = 'high'; vx.drawImage(base.el, base.x, base.y, base.w, base.h);
    for (const q of [...all].reverse()) { if (q !== cur) { if (q.on && $('others').checked) { vx.globalAlpha = q.op; vx.drawImage(q.el, q.x, q.y, q.w, q.h); } continue; } if (look === 'line' || (look === 'blink' && !lit)) continue; vx.globalAlpha = look === 'thin' ? .5 : Math.max(q.op, .3); vx.drawImage(q.el, q.x, q.y, q.w, q.h); }
    vx.globalAlpha = 1; if (look === 'line') { const e = edge.getContext('2d'), t = 1.1 * dpr(); e.setTransform(1, 0, 0, 1, 0, 0); e.globalCompositeOperation = 'source-over'; e.clearRect(0, 0, edge.width, edge.height); for (let a = 0; a < 8; a++) { e.setTransform(cam.s, 0, 0, cam.s, cam.x + Math.cos(a * Math.PI / 4) * t, cam.y + Math.sin(a * Math.PI / 4) * t); e.drawImage(cur.el, cur.x, cur.y, cur.w, cur.h); } at(e); e.globalCompositeOperation = 'destination-out'; e.drawImage(cur.el, cur.x, cur.y, cur.w, cur.h); e.setTransform(1, 0, 0, 1, 0, 0); e.globalCompositeOperation = 'source-in'; e.fillStyle = '#ff2450'; e.fillRect(0, 0, edge.width, edge.height); vx.setTransform(1, 0, 0, 1, 0, 0); vx.drawImage(edge, 0, 0); }
    $('zfit').hidden = cam.s <= cam.fit * 1.01;
  }

  /* changes */
  const spot = q => ({ q, x: q.x, y: q.y, w: q.w, h: q.h }), put = s => { const now = spot(s.q); Object.assign(s.q, { x: s.x, y: s.y, w: s.w, h: s.h }); if (cur !== s.q) choose(s.q); return now; };
  function mark(why) { const t = performance.now(); if (!(why && last && last.why === why && last.q === cur && t - last.t < 900)) { past.push(spot(cur)); if (past.length > 200) past.shift(); } ahead = []; last = { why, q: cur, t }; } // a run of taps the same way is one step to undo
  function nudge(dx, dy, times = 1) { mark('n' + Math.sign(dx) + Math.sign(dy)); cur.x += dx * step * times; cur.y += dy * step * times; told(); }
  function grow(dir, times = 1) { const long = Math.max(cur.w, cur.h), s = Math.max(.1, (long + dir * step * times * 2) / long), cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2; mark('g' + dir); cur.w *= s; cur.h *= s; cur.x = cx - cur.w / 2; cur.y = cy - cur.h / 2; told(); } // the same distance out from the middle on both sides
  const tidyUp = v => String(+Math.abs(v).toFixed(1));
  function told() {
    const o = cur.was, dx = cur.x + cur.w / 2 - o.x - o.w / 2, dy = cur.y + cur.h / 2 - o.y - o.h / 2, s = cur.w / o.w * 100, far = v => Math.abs(v) > .04, said = [far(dx) && `${dx > 0 ? 'Right' : 'Left'} ${tidyUp(dx)} px`, far(dy) && `${dy > 0 ? 'down' : 'up'} ${tidyUp(dy)} px`, Math.abs(s - 100) > .004 && `size ${s.toFixed(2).replace(/\.?0+$/, '')}%`].filter(Boolean).join(', ');
    $('note').textContent = said ? said[0].toUpperCase() + said.slice(1) : 'Drag the layer, or tap the arrows. Pinch to zoom in.'; $('reset').disabled = !said; $('undo').disabled = !past.length; $('redo').disabled = !ahead.length; draw();
  }
  function choose(q) { cur = q; $('which').value = q.id; last = null; told(); }
  const undo = () => { if (past.length) { ahead.push(put(past.pop())); last = null; told(); } }, redo = () => { if (ahead.length) { past.push(put(ahead.pop())); last = null; told(); } };
  $('undo').onclick = undo; $('redo').onclick = redo; $('reset').onclick = () => { mark(); Object.assign(cur, cur.was); told(); }; $('which').onchange = () => choose(all.find(q => q.id === $('which').value)); $('others').onchange = draw;

  /* arrows and size: tap for one step, hold to keep going */
  const DO = { up: n => nudge(0, -1, n), down: n => nudge(0, 1, n), left: n => nudge(-1, 0, n), right: n => nudge(1, 0, n), less: n => grow(-1, n), more: n => grow(1, n) };
  for (const b of root.querySelectorAll('[data-do]')) { let wait = 0, every = 0; const act = DO[b.dataset.do], stop = () => { clearTimeout(wait); clearInterval(every); wait = every = 0; };
    b.addEventListener('pointerdown', e => { if (e.button > 0) return; stop(); act(1); try { b.setPointerCapture(e.pointerId); } catch {} wait = setTimeout(() => { every = setInterval(() => { if (!root.open) return stop(); act(1); }, 70); }, 380); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, stop); b.addEventListener('click', e => { if (e.detail === 0) act(1); }); b.addEventListener('contextmenu', e => e.preventDefault()); }
  const pick = (box, key, f) => { box.onclick = e => { const b = e.target.closest('button'); if (!b) return; for (const o of box.children) o.setAttribute('aria-pressed', o === b); f(b.dataset[key]); }; };
  pick($('steps'), 's', v => { step = +v; }); pick($('looks'), 'v', v => { look = v; clearInterval(blink); lit = true; if (v === 'blink') blink = setInterval(() => { lit = !lit; draw(); }, 550); draw(); });
  root.addEventListener('keydown', e => { e.stopPropagation(); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo(); } if (e.target === $('which') || e.metaKey || e.ctrlKey || e.altKey) return; const k = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', '+': 'more', '=': 'more', '-': 'less', _: 'less' }[e.key]; if (k) { e.preventDefault(); DO[k](e.shiftKey && k.length > 1 && e.key.startsWith('Arrow') ? 10 : 1); } });

  /* one finger moves the layer, two fingers move and zoom the view */
  const ptr = new Map(), at = e => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) * view.width / r.width, (e.clientY - r.top) * view.height / r.height]; }; let drag = null, pinch = null;
  view.addEventListener('pointerdown', e => { if (e.button > 0 || ptr.size > 1) return; e.preventDefault(); const p = at(e); ptr.set(e.pointerId, p); try { view.setPointerCapture(e.pointerId); } catch {} if (ptr.size === 1) drag = { p, x: cur.x, y: cur.y, on: false }; else { if (drag && drag.on) { Object.assign(cur, { x: drag.x, y: drag.y }); past.pop(); told(); } drag = null; pinch = null; } });
  view.addEventListener('pointermove', e => { if (!ptr.has(e.pointerId)) return; const p = at(e); ptr.set(e.pointerId, p);
    if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (pinch) { cam.x += m[0] - pinch.m[0]; cam.y += m[1] - pinch.m[1]; zoom(d / Math.max(1, pinch.d), ...m); } pinch = { d, m }; return; }
    if (!drag) return; const dx = p[0] - drag.p[0], dy = p[1] - drag.p[1]; if (!drag.on) { if (Math.hypot(dx, dy) < 4 * dpr()) return; drag.on = true; drag.p = p; mark(); return; } cur.x = drag.x + half(dx / cam.s); cur.y = drag.y + half(dy / cam.s); told(); });
  for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, e => { ptr.delete(e.pointerId); pinch = null; drag = null; });
  view.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-clamp(e.deltaY, -60, 60) / 200), ...at(e)); }, { passive: false }); $('zfit').onclick = fit;
  new ResizeObserver(() => { if (!root.open || !base) return; const was = cam.s / cam.fit; size(); fit(); if (was > 1.01) zoom(was, view.width / 2, view.height / 2); }).observe(stage);

  const close = out => { const f = done; done = null; clearInterval(blink); blink = 0; ptr.clear(); drag = pinch = null; if (root.open) root.close(); const list = all; all = []; base = cur = null; past = []; ahead = []; edge = null; f && f(out && list.filter(q => ['x', 'y', 'w', 'h'].some(k => Math.abs(q[k] - q.was[k]) > 1e-6)).map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))); };
  $('done').onclick = () => close(true); $('cancel').onclick = () => close(false); root.addEventListener('cancel', e => { e.preventDefault(); close(false); });
  return ({ base: b, layers, id }) => new Promise(ok => { done = ok; base = b; all = layers.map(q => ({ ...q, was: { x: q.x, y: q.y, w: q.w, h: q.h } })); past = []; ahead = []; last = null; $('which').replaceChildren(...all.map(q => new Option(q.name, q.id))); root.showModal(); size(); $('looks').querySelector('[data-v=solid]').click(); choose(all.find(q => q.id === id) || all[0]); fit(); $('done').focus({ preventScroll: true }); });
})();
