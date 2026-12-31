'use strict';
// The stand-alone version: saving goes through the phone's share sheet, or a normal download on a computer.
self.layerStudioHome = true;
{
  const fail = code => Object.assign(Error(code), { code });
  const touch = matchMedia('(pointer: coarse)').matches, apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  // Phones close a page that uses too much memory, and iPhones cannot draw a canvas over about 16.7 megapixels.
  self.layerRoom = touch ? { read: 12.6e6, canvas: 16.5e6 } : { read: 40e6, canvas: 2e8 };
  // A share must start from a fresh tap, and making a big picture can outlast the first one, so ask for a second when needed.
  const tap = (file, text) => new Promise((ok, no) => {
    const d = document.createElement('dialog'), p = document.createElement('p'), bar = document.createElement('div'), go = document.createElement('button'), stop = document.createElement('button');
    p.textContent = text; p.style.margin = 0; bar.className = 'bar'; go.className = 'main'; go.textContent = 'Save'; stop.textContent = 'Cancel'; bar.append(go, stop); d.append(p, bar); document.body.append(d); let how = null;
    go.onclick = () => { how = navigator.share({ files: [file] }); how.catch(() => {}); d.close(); }; stop.onclick = () => d.close();
    d.onclose = () => { d.remove(); how ? how.then(ok, no) : no(fail('declined')); }; d.showModal();
  });
  const save = async ({ filename, data }) => {
    const file = new File([data], filename, { type: data.type || 'application/octet-stream' });
    if (apple && touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) {
        if (e.name === 'AbortError') throw fail('declined');
        if (e.name === 'InvalidStateError') throw fail('rate_limited');
      }
      try { await tap(file, `${filename} is ready.`); return; } catch (e) { if (e.name === 'AbortError' || e.code === 'declined') throw fail('declined'); }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  self.claude = { use: async name => name === 'downloads' ? { save } : null };
  // How to put it on the home screen, shown only in a browser tab. Safari and the home-screen app keep separate storage.
  addEventListener('DOMContentLoaded', () => {
    const box = document.getElementById('install'), text = document.getElementById('install-text'), go = document.getElementById('install-go'); let hidden = false; try { hidden = !!localStorage.getItem('layer-hint'); } catch {}
    if (hidden || matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
    document.getElementById('install-hide').onclick = () => { box.hidden = true; try { localStorage.setItem('layer-hint', '1'); } catch {} };
    if (apple && touch) { text.innerHTML = '<b>Put this on your Home Screen:</b> tap Share (it may be under •••), then <b>Add to Home Screen</b>. Do it before you save any sets, because sets saved in the browser don’t move across.'; box.hidden = false; }
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); text.textContent = 'Install Layer studio to open it like any other app.'; go.hidden = box.hidden = false; go.onclick = async () => { box.hidden = true; e.prompt(); }; }); addEventListener('appinstalled', () => { box.hidden = true; });
  });
  // The app opens from its own saved copy, so a newer version waits until it is opened again. Offer it straight away instead.
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { const box = document.getElementById('update'); if (box) box.hidden = false; }, { once: true });
  addEventListener('DOMContentLoaded', () => { document.getElementById('update-go').onclick = async () => { if (!window.layerLift?.waiting() || await window.layerStudio.ask('Updating clears the photos you’ve chosen but not cut out yet.', [['Update', true, true], ['Not now', null]])) location.reload(); }; });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') navigator.serviceWorker?.getRegistration().then(r => r && r.update()).catch(() => {}); });
  // Ask the browser not to clear the saved sets when space runs low.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
}
