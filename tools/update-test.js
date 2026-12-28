// Prüft den Update-Hinweis (ohne Internet)
'use strict';
const assert = require('assert');
const { findUpdate, newer } = require('../update');
const D = 'https://github.com/bode171/TAGGO/releases/download/';
const rel = (v, names, x = {}) => ({ tag_name: 'v' + v, assets: names.map((name) => ({ name, browser_download_url: D + 'v' + v + '/' + name })), ...x });
const net = (list, ok = true) => async () => ({ ok, json: async () => list });
const win = { platform: 'win32', arch: 'x64' }, m1 = { platform: 'darwin', arch: 'arm64' }, intel = { platform: 'darwin', arch: 'x64' };
let n = 0; const t = async (name, f) => { await f(); n++; console.log('  ok  ' + name); };
(async () => {
  await t('1.13.10 ist neuer als 1.13.9, gleiche und ältere nicht', () => { assert(newer('v1.13.10', '1.13.9')); assert(!newer('1.13.1', '1.13.1')); assert(!newer('1.12.9', '1.13.0')); assert(!newer('quatsch', '1.0.0')); });
  const list = [rel('1.14.0', ['TAGGO-Setup-1.14.0.exe']), rel('1.13.1', ['TAGGO-Setup-1.13.1.exe', 'TAGGO-1.13.1-arm64.dmg', 'TAGGO-1.13.1-x64.dmg'])];
  await t('Windows bekommt die neueste Setup-Datei', async () => assert.strictEqual((await findUpdate('1.13.0', { ...win, fetchFn: net(list) })).url, D + 'v1.14.0/TAGGO-Setup-1.14.0.exe'));
  await t('Mac: nur Versionen mit Mac-Datei, passend zum Chip', async () => {
    assert((await findUpdate('1.13.0', { ...m1, fetchFn: net(list) })).url.endsWith('1.13.1-arm64.dmg'));
    assert((await findUpdate('1.13.0', { ...intel, fetchFn: net(list) })).url.endsWith('1.13.1-x64.dmg'));
    assert.strictEqual(await findUpdate('1.13.1', { ...m1, fetchFn: net(list) }), null);
  });
  await t('kein Hinweis: aktuelle Version, Entwurf, fremde Adresse', async () => {
    assert.strictEqual(await findUpdate('1.14.0', { ...win, fetchFn: net(list) }), null);
    assert.strictEqual(await findUpdate('1.13.0', { ...win, fetchFn: net([rel('2.0.0', ['a.exe'], { draft: true })]) }), null);
    assert.strictEqual(await findUpdate('1.13.0', { ...win, fetchFn: net([{ tag_name: 'v2.0.0', assets: [{ name: 'a.exe', browser_download_url: 'https://example.com/a.exe' }] }]) }), null);
  });
  await t('ohne Internet oder bei GitHub-Fehler: kein Hinweis, kein Absturz', async () => {
    assert.strictEqual(await findUpdate('1.0.0', { ...win, fetchFn: async () => { throw new Error('offline'); } }), null);
    assert.strictEqual(await findUpdate('1.0.0', { ...win, fetchFn: net({}, false) }), null);
  });
  console.log(`  ${n} Update-Tests bestanden.`);
})().catch((e) => { console.error(e); process.exit(1); });
