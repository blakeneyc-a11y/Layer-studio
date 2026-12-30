'use strict';
// The stand-alone version: saving goes through the phone's share sheet, or a normal download on a computer.
self.layerStudioHome = true;
{
  const fail = code => Object.assign(Error(code), { code });
  const touch = matchMedia('(pointer: coarse)').matches;
  // A share must start from a fresh tap, and making a big picture can outlast the first one, so ask for a second when needed.
  const tap = (file, text) => new Promise((ok, no) => {
    const d = document.createElement('dialog'), p = document.createElement('p'), bar = document.createElement('div'), go = document.createElement('button'), stop = document.createElement('button');
    p.textContent = text; p.style.margin = 0; bar.className = 'bar'; go.className = 'main'; go.textContent = 'Save'; stop.textContent = 'Cancel'; bar.append(go, stop); d.append(p, bar); document.body.append(d); let how = null;
    go.onclick = () => { how = navigator.share({ files: [file] }); how.catch(() => {}); d.close(); }; stop.onclick = () => d.close();
    d.onclose = () => { d.remove(); how ? how.then(ok, no) : no(fail('declined')); }; d.showModal();
  });
  const save = async ({ filename, data }) => {
    const file = new File([data], filename, { type: data.type || 'application/octet-stream' });
    if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) {
        if (e.name === 'AbortError') throw fail('declined');
        if (e.name === 'InvalidStateError') throw fail('rate_limited');
      }
      try { await tap(file, `${filename} is ready.`); return; } catch (e) { if (e.name === 'AbortError' || e.code === 'declined') throw fail('declined'); }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  self.claude = { use: async name => name === 'downloads' ? { save } : null };
  // Ask the browser not to clear the saved sets when space runs low.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
}
