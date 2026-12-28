// Test der Lizenzprüfung der Web-App (web/lizenz-web.js):  npm test
// Prüft, dass die Web-App genau dieselben Keys annimmt wie das Programm (lizenz.js).
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const W = require('../web/lizenz-web.js');
const L = require('../lizenz.js');

const DEV = 'HMY7-9PYZ-BXHD';
const V2 = '0944T-P9Q75-85JPJ-2B144-83QS1-7KH6G-K5D5S-Q0TB5-DGG58-SBKEH-KPAWP-3MHT4-7D7F8-1FR9F-FY0Z7-D1DCR-X64DD-TZ1D0-QQ3Z4-7Q531-98C9W-XFHV3-17EQC-9MY4M-CQZFX-WW0YW-8BGN3-FG58E-69PSQ-0NHZX-Q0A81-WTF1W-1G';
const V2_FOREVER = '0944T-P9Q75-85JPJ-2B144-9ZZZ1-7KGYN-BEC9J-PEWK5-DSX78-82MCN-SQ9AR-KDPX7-76Z98-SWA18-058CJ-DP7FJ-NZVN6-H2DAR-8R737-47BK7-W57KN-T84CF-8F9FV-RPT5W-74GRD-RRGHF-JHEJM-QCJTV-772F3-HHX18-M10W2-G';
const OLD_V1 = 'RP1.eyJuIjoiQWx0IFZlcmVpbiIsImUiOiIyMDI2LTEyLTAxIiwiaSI6IjIwMjYtMTItMDciLCJpZCI6IjZlNzMzMzRmIn0.ZQiBrZ2pCR7mGc3rfx5-Kma0wT0PpTFhXPIwoi2TgxVkVYfORumreM1jMFPXiSh-HH2zNRw1zogvpkgjA6lhDw';

// Browser-Speicher nachbilden
const ls = {};
global.localStorage = { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } };
let idb = null;
const store = { get: async () => idb && JSON.parse(idb), set: async (o) => { idb = JSON.stringify(o); } };

let n = 0;
async function t(name, fn) { await fn(); n++; console.log('  ok  ' + name); }

(async () => {
  await t('Sperrliste: neuer Stand sofort, unveränderter nicht neu, veralteter vom Ausweichweg ignoriert', async () => {
    const A = 'a'.repeat(40), B = 'b'.repeat(40), id = '0123456789abcdef';
    let sha = A, refsOk = true, raw = { stand: '2026-01-01', gesperrt: [] };
    const byShasum = { [A]: { stand: '2026-01-01', gesperrt: [] }, [B]: { stand: '2026-01-02', gesperrt: [id, 'müll'] } };
    const fake = async (url) => {
      if (url.includes('info/refs')) return { ok: refsOk, text: async () => `0050${sha} refs/heads/sperrliste\n` };
      const m = /TAGGO\/([0-9a-f]{40})\//.exec(url);
      return { ok: true, json: async () => (m ? byShasum[m[1]] : raw) };
    };
    const read = L.blocklistReader(fake);
    assert.deepStrictEqual(await read(), []);
    assert.strictEqual(await read(), null);
    sha = B; assert.deepStrictEqual(await read(), [id]);
    refsOk = false; assert.strictEqual(await read(), null);            // alte Fassung hebt die Sperre nicht auf
    raw = { stand: '2026-01-03', gesperrt: [] }; assert.deepStrictEqual(await read(), []);   // Entsperren geht
    assert.strictEqual(await L.blocklistReader(async () => { throw new Error('offline'); })(), null);
  });
  await t('Web-App liest dieselben Keys wie das Programm', async () => {
    for (const k of [V2, V2_FOREVER]) {
      const w = await W.decodeKey(k), d = L.decodeKey(k);
      assert.ok(w.ok, w.reason);
      assert.strictEqual(w.name, d.name);
      assert.strictEqual(w.device, DEV);
      assert.strictEqual(w.expiresText, d.expiresText);
      assert.strictEqual(w.key, d.key);
    }
    assert.strictEqual((await W.decodeKey(V2_FOREVER)).expiresText, '');
  });
  await t('Tippfehler, abgeschnittene und veränderte Keys werden abgelehnt', async () => {
    assert.ok(!(await W.decodeKey(V2.replace('P9Q75', 'P9Q76'))).ok);
    assert.ok(!(await W.decodeKey(V2.slice(0, -4))).ok);
    assert.ok(!(await W.decodeKey('')).ok);
    assert.ok(!(await W.decodeKey('Hallo')).ok);
  });
  await t('Key übersteht Messenger (klein, O statt 0, Text drumherum)', async () => {
    assert.ok((await W.decodeKey(V2.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o'))).ok);
    assert.ok((await W.decodeKey('Dein Key:\n' + V2.replace(/-/g, '\n') + '\nViel Spaß!')).ok);
  });
  await t('alter RP1-Key wird in der Web-App nicht angenommen', async () => {
    assert.ok(!(await W.decodeKey(OLD_V1)).ok);
  });
  await t('Signaturprüfung stimmt mit Node überein (200 Zufallsfälle)', async () => {
    for (let i = 0; i < 200; i++) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const pub = new Uint8Array(publicKey.export({ format: 'der', type: 'spki' }).subarray(12));
      const msg = crypto.randomBytes(1 + (i % 90));
      const sig = new Uint8Array(crypto.sign(null, msg, privateKey));
      assert.ok(await W.verify(new Uint8Array(msg), sig, pub), 'gültig ' + i);
      const bad = sig.slice(); bad[i % 64] ^= 1 << (i % 8);
      assert.strictEqual(await W.verify(new Uint8Array(msg), bad, pub), crypto.verify(null, msg, publicKey, bad), 'verändert ' + i);
      const msg2 = Buffer.from(msg); msg2[0] ^= 1;
      assert.ok(!(await W.verify(new Uint8Array(msg2), sig, pub)), 'andere Nachricht ' + i);
    }
  });

  await t('Sperrlisten-Kennung ist im Browser und im Programm gleich', async () => {
    for (const k of [V2, V2_FOREVER]) assert.strictEqual(await W.keyId((await W.decodeKey(k)).key), L.keyId(L.decodeKey(k).key));
    assert.deepStrictEqual(W.parseBlocklist({ gesperrt: ['0123456789abcdef', 'kaputt', 5] }), ['0123456789abcdef']);
    assert.strictEqual(W.parseBlocklist({}), null);
  });

  const lic = W.createLicense(store);
  const st0 = await lic.status();
  const mine = st0.device;
  await t('Geräte-ID wird erzeugt, ist gültig und bleibt gleich', async () => {
    assert.ok(st0.none && !st0.ok);
    assert.strictEqual(L.normDeviceCode(mine), mine);
    assert.strictEqual((await W.createLicense(store).status()).device, mine);
    const save = ls['taggo-lizenz']; delete ls['taggo-lizenz'];
    assert.strictEqual((await W.createLicense(store).status()).device, mine, 'nur IndexedDB');
    ls['taggo-lizenz'] = save; const save2 = idb; idb = null;
    assert.strictEqual((await W.createLicense(store).status()).device, mine, 'nur localStorage');
    idb = save2;
  });
  await t('Key für ein anderes Gerät wird abgelehnt', async () => {
    const r = await lic.activate(V2);
    assert.ok(!r.ok && r.wrongDevice && r.reason.includes(mine));
  });

  const priv = (() => {
    const f = path.join(process.env.RP_LIZENZ_ORDNER || path.join(os.homedir(), 'Documents', 'Reifenplatzer-Lizenz'), 'privater-schluessel.pem');
    try { return crypto.createPrivateKey(fs.readFileSync(f)); } catch (e) { return null; }
  })();
  if (priv) {
    await t('Key für diese Web-App: freischalten, Neustart, Ablauf, Uhr zurückgestellt', async () => {
      const key = L.makeKeyV2(priv, { name: 'Web-Test', device: mine, until: new Date(Date.now() + 30 * 864e5) });
      const r = await lic.activate(key.toLowerCase());
      assert.ok(r.ok, r.reason);
      assert.strictEqual(r.name, 'Web-Test');
      assert.ok(r.daysLeft >= 29 && r.daysLeft <= 30);
      assert.ok((await W.createLicense(store).status()).ok, 'nach Neustart');
      const later = await W.createLicense(store).status(Date.now() + 40 * 864e5);
      assert.ok(!later.ok && later.expired, 'abgelaufen');
      const back = await W.createLicense(store).status(Date.now() - 10 * 864e5);
      assert.ok(!back.ok, 'Uhr zurückgestellt');
      const forever = L.makeKeyV2(priv, { name: 'Web-Test', device: mine, until: null });
      const f = await lic.activate(forever);
      assert.ok(f.ok && f.expires === '' && f.daysLeft === 99999);
      // gesperrt -> abgelehnt, auch nach Neustart; entsperrt -> geht wieder
      const id = L.keyId(L.decodeKey(forever).key);
      const b = await lic.applyBlocklist(['0000000000000000', id]);
      assert.ok(!b.ok && b.blocked, 'gesperrt');
      assert.ok((await W.createLicense(store).status()).blocked, 'gesperrt nach Neustart');
      assert.ok(!(await W.createLicense(store).activate(forever)).ok, 'gesperrten Key nicht neu annehmen');
      assert.ok((await W.createLicense(store).applyBlocklist([])).ok, 'entsperrt');
    });
  } else {
    console.log('  --  Test mit eigenem Key übersprungen (kein privater Schlüssel auf diesem PC)');
  }
  console.log(`\n  ${n} Web-Tests bestanden.`);
})().catch((e) => { console.error(e); process.exit(1); });
