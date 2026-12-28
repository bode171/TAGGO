// Baut die TAGGO-Web-App (iPad/Android) aus derselben Oberfläche wie das Windows-Programm.
//   node tools/webapp-bauen.js        -> Ergebnis im Ordner webapp/
// Quellen: src/ (gemeinsame Oberfläche) + web/ (Browser-Brücke, Touch-Styles, Icons)
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const WEB = path.join(ROOT, 'web');
const OUT = path.join(ROOT, 'webapp');
const version = require(path.join(ROOT, 'package.json')).version;
// Stand der Web-App (Datum/Uhrzeit des Bauens) – steht in der Hilfe, damit man sieht, ob das iPad die neueste Fassung hat
const stand = new Date().toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const bust = Date.now().toString(36);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'js'), { recursive: true });

const copy = (from, to) => fs.copyFileSync(from, path.join(OUT, to));

// gemeinsame Oberfläche
copy(path.join(SRC, 'styles.css'), 'styles.css');
copy(path.join(SRC, 'icon.png'), 'icon.png');
for (const f of fs.readdirSync(path.join(SRC, 'js'))) if (f.endsWith('.js')) copy(path.join(SRC, 'js', f), path.join('js', f));
// auch die Teile untereinander mit Stand laden, sonst mischt der Browser nach einem Update alte und neue Dateien
for (const f of fs.readdirSync(path.join(OUT, 'js'))) {
  const p = path.join(OUT, 'js', f);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/(from ')(\.\/[\w-]+\.js)(')/g, '$1$2?v=' + bust + '$3'));
}
// fremde Bausteine (Skelett-Erkennung: MediaPipe + Modell)
fs.cpSync(path.join(SRC, 'vendor'), path.join(OUT, 'vendor'), { recursive: true });

// Web-Teile
fs.writeFileSync(path.join(OUT, 'js', 'web-api.js'), fs.readFileSync(path.join(WEB, 'web-api.js'), 'utf8').replace('__VERSION__', version + ' · Stand ' + stand).replace('__BUILD__', bust));
fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({ version, build: bust }));
copy(path.join(WEB, 'web.css'), 'web.css');
copy(path.join(WEB, 'lizenz-web.js'), path.join('js', 'lizenz-web.js'));
for (const f of fs.readdirSync(path.join(WEB, 'icons'))) copy(path.join(WEB, 'icons', f), f);

// index.html anpassen
let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
html = html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
const head = [
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-title" content="TAGGO">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="theme-color" content="#0e1014">',
  '<link rel="manifest" href="manifest.json">',
  '<link rel="apple-touch-icon" href="icon-180.png">',
  '<link rel="icon" type="image/png" href="icon-192.png">'
].map((l) => '  ' + l).join('\n');
html = html.replace(/(<meta charset="utf-8">)/, '$1\n' + head);
html = html.replace(/(<title>TAGGO<\/title>)/, '$1\n  <meta name="claude:search" content="TAGGO is a video analysis app for ice hockey coaches, like Dartfish: tag scenes while a game video plays, draw and add text on the video, review clips sorted by tag, present them beside a large video, compare two videos side by side and see statistics. Dark or light look, works on tablet, phone and computer.">');
html = html.replace(/(<link rel="stylesheet" href="styles.css">)/, '$1\n  <link rel="stylesheet" href="web.css">');
html = html.replace(/(\s*)<script type="module" src="js\/app.js"><\/script>/, '$1<script src="js/lizenz-web.js"></script>$1<script src="js/web-api.js"></script>$1<script type="module" src="js/app.js"></script>');
if (!html.includes('web-api.js') || !html.includes('web.css')) throw new Error('index.html konnte nicht angepasst werden');
html = html.replace(/(href|src)="((?:js\/)?[\w.-]+\.(?:css|js))"/g, '$1="$2?v=' + bust + '"');
fs.writeFileSync(path.join(OUT, 'index.html'), html);

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
  name: 'TAGGO', short_name: 'TAGGO', start_url: './index.html', scope: './', display: 'standalone', orientation: 'any',
  background_color: '#0e1014', theme_color: '#0e1014',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }
  ]
}, null, 2));

console.log('Web-App gebaut (Version ' + version + '):');
for (const f of fs.readdirSync(OUT, { recursive: true })) console.log('  ' + f);
