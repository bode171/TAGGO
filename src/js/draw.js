// Zeichenwerkzeuge auf dem Video (Pfeil, Linie, Kreis, Rechteck, Freihand, Text, Spotlight)
// Formen werden relativ zum Videobild gespeichert (0..1), Strichstärken relativ zu 720 px Bildhöhe.

const REF_H = 720;
// Werkzeuge, bei denen Spieler im Video angetippt werden (Follow, Raum A, Raum B)
export const FOLLOW_TOOLS = ['follow', 'area1', 'area2'];

export function videoRect(video, boxW, boxH) {
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const s = Math.min(boxW / vw, boxH / vh);
  const w = vw * s, h = vh * s;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

function hexToRgba(hex, a) {
  const h = String(hex || '#ffffff').replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return `rgba(${parseInt(f.slice(0, 2), 16)},${parseInt(f.slice(2, 4), 16)},${parseInt(f.slice(4, 6), 16)},${a})`;
}

const clampN = (v, a, b) => Math.min(b, Math.max(a, isNaN(v) ? a : v));
function textOnColor(hex) {
  const h = String(hex || '#ffffff').replace('#', '').padEnd(6, '0');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111418' : '#ffffff';
}

// Mögliche Trennstellen eines Wortes (einfache deutsche Silbenregel): vor einem Mitlaut, auf den ein Selbstlaut folgt
// („Tor-wart-be-we-gungs-ab-lauf“); ch, ck, sch, ph, qu bleiben zusammen; je Seite mindestens 2 Buchstaben
const VOW = /[aeiouäöüyAEIOUÄÖÜY]/;
export function hyphenPoints(w) {
  const out = [];
  const v = (i) => VOW.test(w[i] || '');
  for (let k = 2; k <= w.length - 2; k++) {
    let c = k;
    if (v(c) || !v(c + 1)) continue;                       // Trennung vor Mitlaut + Selbstlaut
    const lc = w.slice(c - 2, c + 1).toLowerCase();
    if (lc === 'sch') c -= 2;
    else if (/^(ch|ck|ph|qu|sh|th)$/.test(w.slice(c - 1, c + 1).toLowerCase())) c -= 1;
    // Silbenanfang mit zwei/drei Mitlauten nach einem Selbstlaut: „be-spre-chung“, „Ka-bri-o“
    else if (/^(spr|str|sch)$/i.test(w.slice(c - 2, c + 1)) && v(c - 3)) c -= 2;
    else if (/^(pr|br|tr|dr|kr|gr|fr)$/i.test(w.slice(c - 1, c + 1)) && c - 1 >= 2) c -= 1;
    else if (/^(sp|st)$/i.test(w.slice(c - 1, c + 1)) && c - 1 >= 2 && !/[sS]/.test(w[c - 2])) c -= 1;
    // Fugen-s („gungs-ab“): nach dem s trennen, wenn davor „ung“, „ngs“, „ts“, „ks“ steht
    if (w[c] === 's' && /(ung|ion|heit|keit|ts|ks)$/i.test(w.slice(0, c)) && v(c + 1)) c += 1;
    if (c < 2 || c > w.length - 2) continue;
    if (!w.slice(0, c).split('').some((_, i) => v(i))) continue;   // vorne muss ein Selbstlaut sein
    if (out[out.length - 1] !== c) out.push(c);
  }
  return out;
}

// Text in Zeilen der Breite maxW umbrechen: an Leerzeichen; ein Wort, das allein zu lang ist, wird mit Bindestrich getrennt
export function wrapText(ctx, text, maxW) {
  const out = [];
  const W = (t) => ctx.measureText(t).width;
  for (const para of text.split('\n')) {
    const words = para.split(/ +/);
    let line = '';
    for (let w of words) {
      const cand = line ? line + ' ' + w : w;
      if (W(cand) <= maxW) { line = cand; continue; }
      if (line) { out.push(line); line = ''; }
      // Wort zu lang für eine Zeile: nach Silben trennen (sonst notfalls an der letzten Stelle, die passt)
      while (W(w) > maxW && w.length > 1) {
        let k = w.length - 1;
        while (k > 1 && W(w.slice(0, k) + '-') > maxW) k--;
        const cuts = hyphenPoints(w).filter((c) => c <= k);
        if (cuts.length) k = cuts[cuts.length - 1];
        else if (k > 2 && w.length - k === 1) k--;
        out.push(w.slice(0, k) + '-');
        w = w.slice(k);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

// Zeichnet eine Liste von Formen in einen Kontext. rect = Videobild-Bereich in Pixeln.
export function drawShapes(ctx, shapes, rect, selectedIndex = -1) {
  const X = (p) => rect.x + p.x * rect.w;
  const Y = (p) => rect.y + p.y * rect.h;
  const k = rect.h / REF_H;
  shapes.forEach((s, i) => {
    ctx.save();
    const lw = Math.max(1, (s.w || 4) * k);
    ctx.lineWidth = lw;
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 3 * k;
    if (s.dash) ctx.setLineDash([lw * 2.5, lw * 2]);
    const [a, b] = s.pts;
    switch (s.type) {
      case 'line': {
        ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b)); ctx.stroke();
        break;
      }
      case 'arrow': {
        const x1 = X(a), y1 = Y(a), x2 = X(b), y2 = Y(b);
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(10 * k, lw * 3.2);
        const bx = x2 - Math.cos(ang) * head * 0.8, by = y2 - Math.sin(ang) * head * 0.8;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(bx, by); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - Math.cos(ang - 0.42) * head, y2 - Math.sin(ang - 0.42) * head);
        ctx.lineTo(x2 - Math.cos(ang + 0.42) * head, y2 - Math.sin(ang + 0.42) * head);
        ctx.closePath(); ctx.fill();
        break;
      }
      case 'ellipse': {
        const cx = (X(a) + X(b)) / 2, cy = (Y(a) + Y(b)) / 2;
        const rx = Math.abs(X(b) - X(a)) / 2, ry = Math.abs(Y(b) - Y(a)) / 2;
        ctx.beginPath(); ctx.ellipse(cx, cy, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2); ctx.stroke();
        break;
      }
      case 'rect': {
        ctx.beginPath(); ctx.rect(Math.min(X(a), X(b)), Math.min(Y(a), Y(b)), Math.abs(X(b) - X(a)), Math.abs(Y(b) - Y(a))); ctx.stroke();
        break;
      }
      case 'free': {
        ctx.beginPath();
        s.pts.forEach((p, j) => (j ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p))));
        ctx.stroke();
        break;
      }
      case 'text': {
        // Textfeld: mehrzeilig, Stil dark (dunkler Kasten), light (heller Kasten), color (farbiger Kasten), none (nur Schrift),
        // custom (eigene Farben: Kasten bg oder 'none' = durchsichtig, Deckkraft op 0…1, Schriftfarbe fg)
        const size = Math.max(10, (s.size || 34) * k);
        const style = s.style || 'dark';
        ctx.font = `700 ${size}px "Segoe UI", system-ui, sans-serif`;
        ctx.textBaseline = 'top';
        const pad = size * 0.32;
        const custom0 = style === 'custom';
        const bar0 = style === 'none' || custom0 ? 0 : Math.max(3, size * 0.14);
        // feste Breite (an den Ecken gezogen): Text bricht an Wortgrenzen um, zu lange Wörter werden getrennt
        let fixW = s.boxW > 0 ? Math.max(size * 1.5, s.boxW * rect.w - pad * 2 - bar0) : 0;
        // ohne feste Breite: höchstens bis zum rechten Bildrand, dann umbrechen
        if (!fixW) {
          const avail = rect.x + rect.w - X(a) - pad - 6;
          const natural = Math.max(...String(s.text || '').split('\n').map((l) => ctx.measureText(l).width));
          if (natural > avail && avail > size * 3) fixW = avail;
        }
        const lines = fixW ? wrapText(ctx, String(s.text || ''), fixW) : String(s.text || '').split('\n');
        const lineH = size * 1.22;
        const tw = fixW || Math.max(...lines.map((l) => ctx.measureText(l).width), size * 0.5);
        const th = lineH * (lines.length - 1) + size;
        // Zeilen linksbündig oder zentriert im Kasten
        const lx = (l) => X(a) + (s.align === 'center' ? (tw - ctx.measureText(l).width) / 2 : 0);
        const custom = style === 'custom';
        const bar = style === 'none' || custom ? 0 : Math.max(3, size * 0.14);
        const bx = X(a) - pad - bar, by = Y(a) - pad;
        const bw = tw + pad * 2 + bar, bh = th + pad * 1.9;
        ctx.shadowBlur = 0;
        let textColor = s.color;
        if (style === 'dark') {
          ctx.fillStyle = 'rgba(8,10,14,0.78)'; ctx.fillRect(bx, by, bw, bh);
          ctx.fillStyle = s.color; ctx.fillRect(bx, by, bar, bh);
          textColor = '#ffffff';
        } else if (style === 'light') {
          ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(bx, by, bw, bh);
          ctx.fillStyle = s.color; ctx.fillRect(bx, by, bar, bh);
          textColor = '#111418';
        } else if (custom) {
          textColor = s.fg || s.color;
          const op = s.op == null ? 0.92 : clampN(+s.op, 0, 1);
          if (s.bg && s.bg !== 'none' && op > 0) { ctx.fillStyle = hexToRgba(s.bg, op); ctx.fillRect(bx, by, bw, bh); }
          if (!s.bg || s.bg === 'none' || op < 0.35) {
            // ohne (deutlichen) Kasten: dünner Rand um die Schrift, damit sie auf dem Eis lesbar bleibt
            ctx.lineWidth = Math.max(2, size * 0.12);
            ctx.strokeStyle = textOnColor(textColor) === '#ffffff' ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.85)';
            lines.forEach((l, j) => ctx.strokeText(l, lx(l), Y(a) + j * lineH));
          }
        } else if (style === 'color') {
          ctx.fillStyle = hexToRgba(s.color, 0.92); ctx.fillRect(bx, by, bw, bh);
          textColor = textOnColor(s.color);
        } else {
          ctx.lineWidth = Math.max(2, size * 0.12);
          ctx.strokeStyle = 'rgba(0,0,0,0.85)';
          lines.forEach((l, j) => ctx.strokeText(l, lx(l), Y(a) + j * lineH));
        }
        ctx.fillStyle = textColor;
        lines.forEach((l, j) => ctx.fillText(l, lx(l), Y(a) + j * lineH));
        // Umriss merken (für Auswählen/Verschieben), wird nicht gespeichert
        Object.defineProperty(s, '_box', {
          value: { x1: (bx - rect.x) / rect.w, y1: (by - rect.y) / rect.h, x2: (bx + bw - rect.x) / rect.w, y2: (by + bh - rect.y) / rect.h },
          enumerable: false, configurable: true, writable: true
        });
        break;
      }
      case 'area': {
        drawArea(ctx, s.pts.map((p) => ({ x: X(p), y: Y(p) })), s.color, k, s.w, s.dash);
        break;
      }
      case 'spot': {
        // Transparenter Lichtkegel von oben auf den Spieler + Ring am Boden
        const cx = (X(a) + X(b)) / 2, cy = (Y(a) + Y(b)) / 2;
        const rx = Math.max(Math.abs(X(b) - X(a)) / 2, 4), ry = Math.max(Math.abs(Y(b) - Y(a)) / 2, 2);
        const topY = rect.y;
        const apexHalf = rx * 0.35;
        ctx.shadowBlur = 0;
        const g = ctx.createLinearGradient(0, topY, 0, cy);
        g.addColorStop(0, hexToRgba(s.color, 0.03));
        g.addColorStop(1, hexToRgba(s.color, 0.28));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(cx - apexHalf, topY);
        ctx.lineTo(cx + apexHalf, topY);
        ctx.lineTo(cx + rx, cy);
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);
        ctx.lineTo(cx - rx, cy);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = hexToRgba(s.color, 0.22);
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = Math.max(1.5, lw * 0.8);
        ctx.strokeStyle = hexToRgba(s.color, 0.95);
        ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
        break;
      }
    }
    ctx.restore();
    if (i === selectedIndex) {
      const bb = shapeBox(s, ctx);
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.strokeRect(rect.x + bb.x1 * rect.w - 6, rect.y + bb.y1 * rect.h - 6, (bb.x2 - bb.x1) * rect.w + 12, (bb.y2 - bb.y1) * rect.h + 12);
      // Anfasser zum Größer-/Kleinerziehen
      ctx.setLineDash([]);
      for (const h of shapeHandles(s)) {
        const hx = rect.x + h.x * rect.w, hy = rect.y + h.y * rect.h;
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#111418'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.rect(hx - 6, hy - 6, 12, 12); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  });
}

// Anfasser des ausgewählten Elements (Anteile des Videobildes): Ecken bzw. Enden
// kind: 'p0'/'p1' = Endpunkt einer Linie/eines Pfeils; 'nw','ne','sw','se' = Ecke
function shapeHandles(s) {
  const [a, b] = s.pts;
  if (s.type === 'line' || s.type === 'arrow') return [{ x: a.x, y: a.y, kind: 'p0' }, { x: b.x, y: b.y, kind: 'p1' }];
  if (s.type === 'area') return s.pts.map((p, i) => ({ x: p.x, y: p.y, kind: 'p' + i }));
  let x1, y1, x2, y2;
  if (s.type === 'text') { const bb = shapeBox(s); ({ x1, y1, x2, y2 } = bb); }
  else if (s.type === 'rect' || s.type === 'ellipse' || s.type === 'spot') { x1 = Math.min(a.x, b.x); x2 = Math.max(a.x, b.x); y1 = Math.min(a.y, b.y); y2 = Math.max(a.y, b.y); }
  else return [];
  return [{ x: x1, y: y1, kind: 'nw' }, { x: x2, y: y1, kind: 'ne' }, { x: x1, y: y2, kind: 'sw' }, { x: x2, y: y2, kind: 'se' }];
}

function shapeBox(s) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of s.pts) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
  if (s.type === 'text') {
    if (s._box) return { ...s._box };
    const lines = String(s.text || '').split('\n');
    const f = (s.size || 34) / 34;
    x2 = x1 + Math.max(0.05, Math.max(...lines.map((l) => l.length)) * 0.018 * f);
    y2 = y1 + 0.06 * f * lines.length;
  }
  if (s.type === 'spot') { y1 = 0; }
  return { x1, y1, x2, y2 };
}

// Punkte rund um ihre Mitte ordnen: die Fläche überschlägt sich nie, egal in welcher Reihenfolge getippt wurde
export function areaOrder(pts, aspect = 16 / 9) {
  if (pts.length < 4) return pts.slice();
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  return pts.map((p) => [Math.atan2(p.y - cy, (p.x - cx) * aspect), p]).sort((a, b) => a[0] - b[0]).map((q) => q[1]);
}

// Raum: durchsichtige, leicht schraffierte Fläche. xy = Ecken in Pixeln (geordnet), k = Maßstab (Bildhöhe / 720)
export function drawArea(ctx, xy, color, k, w = 5, dash = false) {
  if (!xy.length) return;
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const path = () => { ctx.beginPath(); xy.forEach((q, j) => (j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); if (xy.length > 2) ctx.closePath(); };
  if (xy.length > 2) {
    ctx.save();
    path(); ctx.fillStyle = hexToRgba(color, 0.2); ctx.fill(); ctx.clip();
    // Schraffur
    const x1 = Math.min(...xy.map((q) => q.x)), x2 = Math.max(...xy.map((q) => q.x)), y1 = Math.min(...xy.map((q) => q.y)), y2 = Math.max(...xy.map((q) => q.y));
    const gap = Math.max(5, 16 * k), h = y2 - y1;
    ctx.strokeStyle = hexToRgba(color, 0.32); ctx.lineWidth = Math.max(1, 2 * k);
    ctx.beginPath();
    for (let x = Math.floor((x1 - h) / gap) * gap; x < x2; x += gap) { ctx.moveTo(x, y2); ctx.lineTo(x + h, y1); }
    ctx.stroke();
    ctx.restore();
  }
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 3 * k;
  ctx.strokeStyle = hexToRgba(color, 0.95); ctx.lineWidth = Math.max(1.5, w * 0.7 * k);
  if (dash) ctx.setLineDash([ctx.lineWidth * 2.5, ctx.lineWidth * 2]);
  path(); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  for (const q of xy) { ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(3, 6 * k), 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

export class Drawer {
  constructor({ canvas, video, onBegin, onChange, requestText, onFollow }) {
    this.onFollow = onFollow || null;
    this.canvas = canvas;
    this.video = video;
    this.ctx = canvas.getContext('2d');
    this.onBegin = onBegin || (() => {});
    this.onChange = onChange || (() => {});
    this.requestText = requestText;
    this.tool = 'none';
    this.color = '#ff7a1a';
    this.width = 5;
    this.dash = false;
    this.shapes = [];
    this.visible = true;
    this.selected = -1;
    this.drag = null;
    this._bind();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  resize() {
    const box = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(box.width * dpr));
    this.canvas.height = Math.max(1, Math.round(box.height * dpr));
    this.canvas.style.width = box.width + 'px';
    this.canvas.style.height = box.height + 'px';
    this.render();
  }

  rect() {
    const box = this.canvas.parentElement.getBoundingClientRect();
    return videoRect(this.video, box.width, box.height);
  }

  setTool(t) {
    this.tool = t;
    this.selected = -1;
    this.canvas.style.pointerEvents = t === 'none' ? 'none' : 'auto';
    this.canvas.style.cursor = t === 'select' ? 'default' : t === 'text' ? 'text' : 'crosshair';
    this.drag = null;
    this.render();
  }

  setShapes(shapes, visible = true) {
    if ((shapes || []) !== this.shapes) this.selected = -1;
    this.shapes = shapes || [];
    this.visible = visible;
    if (this.selected >= this.shapes.length) this.selected = -1;
    this.render();
  }

  render() {
    const dpr = window.devicePixelRatio || 1;
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if ((!this.visible && !(this.drag && this.drag.mode === 'follow')) || !this.video.videoWidth) { this._placeBar(); return; }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawShapes(c, this.shapes, this.rect(), this.selected);
    this._placeBar();
    // Rahmen beim Aufziehen mit dem Follow-Werkzeug
    if (this.drag && this.drag.mode === 'follow') {
      const r = this.rect(), a = this.drag.a, b = this.drag.b;
      c.save();
      c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.setLineDash([6, 4]);
      c.strokeRect(r.x + Math.min(a.x, b.x) * r.w, r.y + Math.min(a.y, b.y) * r.h, Math.abs(b.x - a.x) * r.w, Math.abs(b.y - a.y) * r.h);
      c.restore();
    }
  }

  _pt(e) {
    const box = this.canvas.getBoundingClientRect();
    const r = this.rect();
    return { x: (e.clientX - box.left - r.x) / r.w, y: (e.clientY - box.top - r.y) / r.h };
  }

  _hit(p) {
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const bb = shapeBox(this.shapes[i]);
      const tol = 0.02;
      if (p.x >= bb.x1 - tol && p.x <= bb.x2 + tol && p.y >= bb.y1 - tol && p.y <= bb.y2 + tol) return i;
    }
    return -1;
  }

  // Genauer Treffer (für die Zeichenwerkzeuge): nur auf der Form selbst, nicht irgendwo in ihrem Umriss –
  // sonst könnte man in einem Rechteck oder Kreis keinen neuen Pfeil mehr anfangen
  _hitExact(p) {
    const r = this.rect(), ax = r.w / r.h;
    const tol = 14 / r.h;   // etwa 14 Bildschirmpunkte
    const dSeg = (a, b) => {
      const vx = (b.x - a.x) * ax, vy = b.y - a.y, wx = (p.x - a.x) * ax, wy = p.y - a.y;
      const L = vx * vx + vy * vy, t = L ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / L)) : 0;
      return Math.hypot(wx - vx * t, wy - vy * t);
    };
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i], [a, b] = s.pts;
      let hit = false;
      if (s.type === 'text') { const bb = shapeBox(s); hit = p.x >= bb.x1 && p.x <= bb.x2 && p.y >= bb.y1 && p.y <= bb.y2; }
      else if (s.type === 'line' || s.type === 'arrow') hit = dSeg(a, b) < tol;
      else if (s.type === 'free') { for (let j = 1; j < s.pts.length && !hit; j++) hit = dSeg(s.pts[j - 1], s.pts[j]) < tol; }
      else if (s.type === 'area') { for (let j = 0; j < s.pts.length && !hit; j++) hit = dSeg(s.pts[j], s.pts[(j + 1) % s.pts.length]) < tol; }
      else if (s.type === 'rect') {
        const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
        hit = [[{ x: x1, y: y1 }, { x: x2, y: y1 }], [{ x: x2, y: y1 }, { x: x2, y: y2 }], [{ x: x2, y: y2 }, { x: x1, y: y2 }], [{ x: x1, y: y2 }, { x: x1, y: y1 }]].some(([u, v]) => dSeg(u, v) < tol);
      } else if (s.type === 'ellipse' || s.type === 'spot') {
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.max(Math.abs(b.x - a.x) / 2, 1e-4), ry = Math.max(Math.abs(b.y - a.y) / 2, 1e-4);
        const q = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
        // Kreis: auf dem Rand; Lichtkegel: im Ring am Boden
        hit = s.type === 'spot' ? q <= 1.15 : Math.abs(q - 1) * Math.min(rx * ax, ry) < tol;
      }
      if (hit) return i;
    }
    return -1;
  }

  _hitHandle(p) {
    const s = this.selected >= 0 && this.visible ? this.shapes[this.selected] : null;
    if (!s) return null;
    const r = this.rect();
    for (const h of shapeHandles(s)) if (Math.hypot((p.x - h.x) * r.w, (p.y - h.y) * r.h) <= 11) return h.kind;
    return null;
  }
  // Größe ändern: Ecke bzw. Ende an Punkt p ziehen
  _resize(s, kind, p) {
    const [a, b] = s.pts;
    if (kind[0] === 'p') { const q = s.pts[+kind.slice(1)]; if (q) { q.x = p.x; q.y = p.y; } return; }
    const west = kind[1] === 'w', north = kind[0] === 'n';
    if (s.type === 'text') {
      // nur die Breite: der Text bricht um, die Höhe ergibt sich aus den Zeilen
      const bb = shapeBox(s), r = this.rect();
      const minW = ((s.size || 34) * (r.h / REF_H) * 3) / r.w;
      if (west) {
        const right = bb.x2, nx1 = Math.min(p.x, right - minW);
        a.x += nx1 - bb.x1; s.boxW = right - nx1;
      } else s.boxW = Math.max(minW, p.x - bb.x1);
      return;
    }
    // Rechteck, Kreis, Kegel: die Ecke, die gezogen wird, folgt dem Punkt
    const minX = a.x <= b.x ? a : b, maxX = minX === a ? b : a;
    const minY = a.y <= b.y ? a : b, maxY = minY === a ? b : a;
    if (west) minX.x = Math.min(p.x, maxX.x - 0.005); else maxX.x = Math.max(p.x, minX.x + 0.005);
    if (north) minY.y = Math.min(p.y, maxY.y - 0.005); else maxY.y = Math.max(p.y, minY.y + 0.005);
  }

  // Kleine Leiste am ausgewählten Element: Entfernen, Mittig, (Text) zentriert / bearbeiten
  _bar() {
    if (this.barEl) return this.barEl;
    const b = this.barEl = document.createElement('div');
    b.className = 'draw-selbar hidden';
    const btn = (text, title, fn) => {
      const x = document.createElement('button');
      x.className = 'btn small'; x.textContent = text; x.title = title;
      x.addEventListener('pointerdown', (e) => e.stopPropagation());
      x.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      b.append(x); return x;
    };
    this.barBtns = {
      del: btn('🗑 Entfernen', 'Dieses Element entfernen (Entf)', () => this.deleteSelected()),
      mid: btn('↔ Mittig', 'Waagerecht in die Bildmitte schieben', () => this._center()),
      smaller: btn('A−', 'Schrift kleiner', () => this._resizeText(1 / 1.15)),
      bigger: btn('A+', 'Schrift größer', () => this._resizeText(1.15)),
      align: btn('≡ Text zentriert', 'Zeilen im Textfeld zentrieren / linksbündig', () => this._toggleAlign()),
      edit: btn('✎ Text ändern', 'Text, Größe und Farben ändern', () => { const i = this.selected; if (i >= 0) { this.onBegin(); this.editText(i); } })
    };
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.canvas.parentElement.append(b);
    return b;
  }
  _placeBar() {
    const b = this._bar();
    const s = this.selected >= 0 && this.visible ? this.shapes[this.selected] : null;
    if (!s || (this.drag && (this.drag.mode === 'move' || this.drag.mode === 'resize') && this.drag.moved)) { b.classList.add('hidden'); return; }
    const isText = s.type === 'text';
    this.barBtns.align.style.display = isText ? '' : 'none';
    this.barBtns.smaller.style.display = isText ? '' : 'none';
    this.barBtns.bigger.style.display = isText ? '' : 'none';
    this.barBtns.edit.style.display = isText ? '' : 'none';
    this.barBtns.align.textContent = s.align === 'center' ? '≡ Linksbündig' : '≡ Text zentriert';
    b.classList.remove('hidden');
    const r = this.rect(), bb = shapeBox(s), box = this.canvas.parentElement.getBoundingClientRect();
    const bw = b.offsetWidth || 200, bh = b.offsetHeight || 30;
    let x = r.x + ((bb.x1 + bb.x2) / 2) * r.w - bw / 2;
    let y = r.y + Math.max(0, bb.y1) * r.h - bh - 12;
    if (y < 4) y = r.y + Math.min(1, bb.y2) * r.h + 12;
    x = Math.max(4, Math.min(box.width - bw - 4, x));
    y = Math.max(4, Math.min(box.height - bh - 4, y));
    b.style.left = x + 'px'; b.style.top = y + 'px';
  }
  // Änderung am ausgewählten Element beginnen (Rückgängig-Schritt); liefert das Element oder null
  _beginSel() {
    const s = this.shapes[this.selected]; if (!s) return null;
    this.onBegin();
    const i = this.shapes.indexOf(s);
    this.selected = i;
    return i >= 0 ? s : null;
  }
  _center() {
    const s = this._beginSel(); if (!s) return;
    const bb = shapeBox(s), dx = 0.5 - (bb.x1 + bb.x2) / 2;
    s.pts.forEach((q) => { q.x += dx; });
    this.render(); this.onChange();
  }
  _resizeText(f) {
    if (this.shapes[this.selected]?.type !== 'text') return;
    const s = this._beginSel(); if (!s) return;
    s.size = Math.round(Math.max(14, Math.min(140, (s.size || 34) * f)));
    this.render(); this.onChange();
  }
  _toggleAlign() {
    if (this.shapes[this.selected]?.type !== 'text') return;
    const s = this._beginSel(); if (!s) return;
    if (s.align === 'center') delete s.align; else s.align = 'center';
    this.render(); this.onChange();
  }
  // Element anfassen: ziehen = verschieben; nur antippen = auswählen (Textfeld mit dem Text-Werkzeug: bearbeiten)
  _grab(i, p, e) {
    this.selected = i;
    this.drag = { mode: 'move', last: p, start: p, moved: false, shape: this.shapes[i], tool: this.tool };
    this.canvas.setPointerCapture(e.pointerId);
    this.render();
  }

  _bind() {
    const cv = this.canvas;
    cv.addEventListener('pointerdown', async (e) => {
      if (this.tool === 'none' || e.button !== 0) return;
      if (!this.video.videoWidth) return;
      const p = this._pt(e);
      if (FOLLOW_TOOLS.includes(this.tool)) {
        this.drag = { mode: 'follow', a: p, b: { ...p } };
        cv.setPointerCapture(e.pointerId);
        return;
      }
      // Anfasser des ausgewählten Elements: Größe ändern
      const hd = this._hitHandle(p);
      if (hd) {
        this.drag = { mode: 'resize', h: hd, shape: this.shapes[this.selected], moved: false, start: p };
        cv.setPointerCapture(e.pointerId);
        return;
      }
      if (this.tool === 'select') {
        const i = this._hit(p);
        if (i >= 0) this._grab(i, p, e); else { this.selected = -1; this.render(); }
        return;
      }
      // mit jedem Zeichenwerkzeug: auf ein vorhandenes Element tippen = anfassen (verschieben), sonst neu zeichnen
      if (this.visible) {
        const i = this._hitExact(p);
        if (i >= 0) { this._grab(i, p, e); return; }
      }
      if (this.selected >= 0) { this.selected = -1; this.render(); }
      this.onBegin();
      if (!this.visible) { this.visible = true; }
      if (this.tool === 'text') {
        // neues Textfeld (ein vorhandenes wird oben schon angefasst)
        const r = this.requestText ? await this.requestText(this.lastText || null) : null;
        if (r && r.text) {
          this.lastText = { size: r.size, style: r.style, bg: r.bg, fg: r.fg, op: r.op };
          const sh = { type: 'text', pts: [p], color: this.color, size: r.size, style: r.style, text: r.text };
          if (r.style === 'custom') Object.assign(sh, { bg: r.bg, fg: r.fg, op: r.op });
          this.shapes.push(sh);
          this.render();
          this.onChange();
        }
        return;
      }
      const shape = { type: this.tool, pts: [p, { ...p }], color: this.color, w: this.width, dash: this.dash && ['line', 'arrow', 'free', 'ellipse', 'rect'].includes(this.tool) };
      if (this.tool === 'free') shape.pts = [p];
      this.shapes.push(shape);
      this.drag = { mode: 'draw', shape };
      cv.setPointerCapture(e.pointerId);
      this.render();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const p = this._pt(e);
      if (this.drag.mode === 'follow') { this.drag.b = p; this.render(); return; }
      if (this.drag.mode === 'draw') {
        const s = this.drag.shape;
        if (s.type === 'free') {
          const last = s.pts[s.pts.length - 1];
          if (Math.hypot(p.x - last.x, p.y - last.y) > 0.002) s.pts.push(p);
        } else {
          if (e.shiftKey && (s.type === 'line' || s.type === 'arrow')) {
            const a = s.pts[0];
            if (Math.abs(p.x - a.x) > Math.abs(p.y - a.y)) p.y = a.y; else p.x = a.x;
          }
          s.pts[1] = p;
        }
      } else if (this.drag.mode === 'resize') {
        const d = this.drag;
        if (!d.moved) {
          d.moved = true;
          this.onBegin();
          const i = this.shapes.indexOf(d.shape);
          if (i < 0) { this.drag = null; this.selected = -1; this.render(); return; }
          this.selected = i;
        }
        this._resize(d.shape, d.h, p);
      } else if (this.drag.mode === 'move' && this.selected >= 0) {
        const d = this.drag;
        if (!d.moved) {
          const r = this.rect();
          if (Math.hypot((p.x - d.start.x) * r.w, (p.y - d.start.y) * r.h) < 4) return;   // noch kein Ziehen, nur Antippen
          // erst beim Ziehen gilt es als Änderung (Rückgängig-Schritt, Zeichnung an dieser Stelle)
          d.moved = true;
          this.onBegin();
          const i = this.shapes.indexOf(d.shape);
          if (i < 0) { this.drag = null; this.selected = -1; this.render(); return; }
          this.selected = i;
        }
        const dx = p.x - d.last.x, dy = p.y - d.last.y;
        d.shape.pts.forEach((q) => { q.x += dx; q.y += dy; });
        d.last = p;
      }
      this.render();
    });
    const end = () => {
      if (!this.drag) return;
      const d = this.drag;
      this.drag = null;
      if (d.mode === 'follow') {
        this.render();
        const w = Math.abs(d.b.x - d.a.x), h = Math.abs(d.b.y - d.a.y);
        // Rahmen gezogen = Größe des Spielers, sonst nur angetippt
        const box = w > 0.012 && h > 0.02 ? { w, h } : null;
        const p = box ? { x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 } : d.a;
        if (this.onFollow) this.onFollow(p, box);
        return;
      }
      if (d.mode === 'resize') { this.render(); if (d.moved) this.onChange(); return; }
      if (d.mode === 'move') {
        this.render();
        if (d.moved) this.onChange();
        // Textfeld mit dem Text-Werkzeug nur angetippt = bearbeiten
        else if (d.tool === 'text' && d.shape.type === 'text') { const i = this.shapes.indexOf(d.shape); if (i >= 0) { this.onBegin(); this.editText(i); } }
        return;
      }
      if (d.mode === 'draw') {
        const s = d.shape;
        const tiny = s.type === 'free' ? s.pts.length < 2 : Math.hypot(s.pts[1].x - s.pts[0].x, s.pts[1].y - s.pts[0].y) < 0.006;
        if (tiny) this.shapes.pop();
      }
      this.render();
      this.onChange();
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    // Doppelklick auf ein Textfeld (Auswahl-Werkzeug) = Text bearbeiten
    cv.addEventListener('dblclick', async (e) => {
      if (this.tool === 'none' || FOLLOW_TOOLS.includes(this.tool) || this.tool === 'text') return;
      const p = this._pt(e), i = this.tool === 'select' ? this._hit(p) : this._hitExact(p);
      if (i >= 0 && this.shapes[i].type === 'text') { this.onBegin(); await this.editText(i); }
    });
  }

  async editText(i) {
    const s = this.shapes[i];
    if (!s || !this.requestText) return;
    const r = await this.requestText({ text: s.text, size: s.size || 34, style: s.style || 'dark', bg: s.bg, fg: s.fg, op: s.op, edit: true });
    if (!r) return;
    if (r.delete || !r.text) this.shapes.splice(i, 1);
    else {
      Object.assign(s, { text: r.text, size: r.size, style: r.style });
      if (r.style === 'custom') Object.assign(s, { bg: r.bg, fg: r.fg, op: r.op });
      else { delete s.bg; delete s.fg; delete s.op; }
    }
    this.selected = -1;
    this.render();
    this.onChange();
  }

  undo() {
    if (!this.shapes.length) return;
    this.shapes.pop();
    this.selected = -1;
    this.render();
    this.onChange();
  }

  deleteSelected() {
    if (this.selected < 0) return false;
    if (!this._beginSel()) return false;
    this.shapes.splice(this.selected, 1);
    this.selected = -1;
    this.render();
    this.onChange();
    return true;
  }

  clear() {
    this.shapes.length = 0;
    this.selected = -1;
    this.render();
    this.onChange();
  }

  // Standbild mit Zeichnung in Originalgröße
  snapshot() {
    const v = this.video;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0, c.width, c.height);
    drawShapes(ctx, this.shapes, { x: 0, y: 0, w: c.width, h: c.height });
    return c.toDataURL('image/png');
  }
}
