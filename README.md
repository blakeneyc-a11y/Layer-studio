# Layer studio

A picture layer tool that runs in the browser and installs to a phone's home screen.

- **Photos:** give it a plain photo and the same shot with things added. It compares them and turns each added thing into a see-through layer, leaving out shadows, smudges and stray specks. Add more to the layers you have open at any time.
- **Layers:** see everything stacked on the background. Tap a layer to rename it, clean it up, split it into separate layers, combine bits of several into one, redo its cut-out, change its opacity or order, or remove it. Play fades layers off one after another: once, on a loop, or back and forth, with a pause on any layer you choose.
- **Saved:** keep a background with its layers, names, order and settings as a set, and open it again later.

Pictures and sets stay on the device. The page has no server, and its security policy blocks it from sending anything to another site.

## Put it on an iPhone

1. Open the page in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Leave **Open as Web App** on and tap **Add**.

Sets live inside that home-screen app, so deleting the app deletes them.

## Files

`index.html` is the page, `core.js` does the comparison and masking, `lift.js` runs Photos, `stack.js` runs Layers and Saved, `clean.js` is the layer clean-up screen, `split.js` and `join.js` are the screens for splitting and combining layers, `home.js` handles saving files on a phone or computer, and `sw.js` keeps the app available offline. There is no build step.

The Archivo font is under the SIL Open Font License (see `archivo-license.txt`).
