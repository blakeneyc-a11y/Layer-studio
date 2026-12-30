# Layer studio

A picture layer tool that runs in the browser and installs to a phone's home screen.

- **Lift:** give it a plain picture and any number of near-identical ones with something added. It compares them and takes off each addition as a see-through layer.
- **Stack:** set a base picture, add as many layers as you like, name them, reorder them, and switch or fade each one.
- **Sets:** save a base with its layers, names, order and settings, and open it again later.

Pictures and sets stay on the device. The page has no server, and its security policy blocks it from sending anything to another site.

## Put it on an iPhone

1. Open the page in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Leave **Open as Web App** on and tap **Add**.

Sets live inside that home-screen app, so deleting the app deletes them.

## Files

`index.html` is the page, `core.js` does the comparison and masking, `lift.js` runs the Lift tab, `stack.js` runs Stack and Sets, `home.js` handles saving files on a phone or computer, and `sw.js` keeps the app available offline. There is no build step.

The Archivo font is under the SIL Open Font License (see `archivo-license.txt`).
