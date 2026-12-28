// TAGGO – sieht auf GitHub nach, ob es eine neuere Version zum Herunterladen gibt.
// Es wird nichts installiert und nichts übertragen, nur die öffentliche Liste der Versionen gelesen.
'use strict';
const RELEASES = 'https://api.github.com/repos/bode171/TAGGO/releases?per_page=20';
const DOWNLOAD = 'https://github.com/bode171/TAGGO/releases/download/';

const parts = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim()); return m ? m.slice(1).map(Number) : null; };
function newer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
// passende Datei für dieses Gerät (Mac: Apple-Chip oder Intel)
function fileFor(assets, platform, arch) {
  const ok = (assets || []).filter((a) => a && String(a.browser_download_url || '').startsWith(DOWNLOAD));
  if (platform === 'win32') return ok.find((a) => /\.exe$/i.test(a.name));
  if (platform !== 'darwin') return undefined;
  const dmg = ok.filter((a) => /\.dmg$/i.test(a.name)), arm = (a) => /arm64|apple/i.test(a.name);
  return dmg.find((a) => arm(a) === (arch === 'arm64'));
}
// neueste Version mit passender Datei oder null (auch ohne Internet: null)
async function findUpdate(current, { fetchFn = fetch, platform = process.platform, arch = process.arch } = {}) {
  try {
    const res = await fetchFn(RELEASES, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TAGGO' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    let best = null;
    for (const r of await res.json()) {
      if (r.draft || r.prerelease || !newer(r.tag_name, best ? best.version : current)) continue;
      const f = fileFor(r.assets, platform, arch);
      if (f) best = { version: String(r.tag_name).replace(/^v/, ''), url: f.browser_download_url };
    }
    return best;
  } catch (e) { return null; }
}
module.exports = { findUpdate, newer };
