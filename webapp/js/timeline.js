// Zeitleiste: eine Spur pro Tag, Zeichnungs-Marker, Zoom mit Mausrad
import { fmtTime, clamp } from './util.js?v=my7pbrlx';

const LABEL_W = 118;
const RULER_H = 20;

// Farben für dunkles und helles Design
const PAL = {
  dark: { bg: '#12151b', laneA: '#1a1f27', laneB: '#161a21', label: '#c9d1dc', hint: '#5d6776', ruler: '#0e1014', grid: '#2a313c', rulerText: '#7f8a99', mark: '#ffffff', accent: '#ff7a1a' },
  light: { bg: '#f7f8fa', laneA: '#ffffff', laneB: '#eef1f5', label: '#2a313c', hint: '#8b95a5', ruler: '#e3e8ef', grid: '#d2d8e1', rulerText: '#5b6472', mark: '#111418', accent: '#f26b0f' }
};
const pal = () => (document.body.classList.contains('light') ? PAL.light : PAL.dark);

export class Timeline {
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.o = opts;
    this.view = null; // {start, end}
    this.hits = [];
    this.scrubbing = false;
    this._bind();
    new ResizeObserver(() => this.render()).observe(canvas.parentElement);
  }

  range() {
    const d = this.o.getDuration() || 1;
    if (!this.view) {
      // zugeschnittenes Video: zeigt nur den Spielbereich (Warm-up und Ehrung bleiben draußen)
      const cuts = this.o.getCuts ? this.o.getCuts() : [];
      let start = 0, end = d;
      for (const c of cuts) { if (c.s <= 0.05) start = Math.max(start, c.e); if (c.e >= d - 0.05) end = Math.min(end, c.s); }
      return end - start > 1 ? { start, end } : { start: 0, end: d };
    }
    return { start: clamp(this.view.start, 0, d), end: clamp(this.view.end, 0, d) };
  }

  resetZoom() { this.view = null; this.render(); }

  xOf(t, W) {
    const r = this.range();
    return LABEL_W + ((t - r.start) / Math.max(0.001, r.end - r.start)) * (W - LABEL_W - 8);
  }

  tOf(x, W) {
    const r = this.range();
    return r.start + ((x - LABEL_W) / Math.max(1, W - LABEL_W - 8)) * (r.end - r.start);
  }

  ensureVisible(t) {
    if (!this.view) return;
    const r = this.range();
    if (t < r.start || t > r.end) {
      const span = r.end - r.start;
      const d = this.o.getDuration() || 1;
      const start = clamp(t - span * 0.1, 0, Math.max(0, d - span));
      this.view = { start, end: start + span };
    }
  }

  render() {
    const box = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const W = box.width, H = box.height;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
      this.canvas.style.width = W + 'px';
      this.canvas.style.height = H + 'px';
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const P = pal();
    c.fillStyle = P.bg;
    c.fillRect(0, 0, W, H);

    const dur = this.o.getDuration();
    const lanes = this.o.getLanes();
    const events = this.o.getEvents();
    const sel = this.o.getSelectedId();
    this.hits = [];

    // Spuren
    const laneH = lanes.length ? clamp((H - RULER_H - 4) / lanes.length, 9, 24) : 20;
    c.font = '11px "Segoe UI", system-ui, sans-serif';
    c.textBaseline = 'middle';
    lanes.forEach((lane, i) => {
      const y = RULER_H + 2 + i * laneH;
      if (y > H) return;
      c.fillStyle = i % 2 ? P.laneB : P.laneA;
      c.fillRect(0, y, W, laneH);
      c.fillStyle = lane.color;
      c.fillRect(6, y + laneH / 2 - 4, 8, 8);
      c.fillStyle = P.label;
      c.save();
      c.beginPath(); c.rect(0, y, LABEL_W - 6, laneH); c.clip();
      c.fillText(lane.label, 20, y + laneH / 2);
      c.restore();
      lane._y = y;
    });
    if (!lanes.length) {
      c.fillStyle = P.hint;
      c.fillText('Noch keine Tags – tippe rechts auf einen Tag-Button.', LABEL_W, RULER_H + 22);
    }

    if (dur > 0) {
      // Lineal
      const r = this.range();
      const span = r.end - r.start;
      const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
      const step = steps.find((s) => (W - LABEL_W) / (span / s) >= 70) || 3600;
      c.fillStyle = P.ruler;
      c.fillRect(LABEL_W, 0, W - LABEL_W, RULER_H);
      c.strokeStyle = P.grid;
      c.fillStyle = P.rulerText;
      c.lineWidth = 1;
      for (let t = Math.ceil(r.start / step) * step; t <= r.end; t += step) {
        const x = Math.round(this.xOf(t, W)) + 0.5;
        c.beginPath(); c.moveTo(x, RULER_H - 6); c.lineTo(x, H); c.stroke();
        c.fillText(fmtTime(t, step < 1), x + 3, RULER_H / 2);
      }

      // Ereignisse
      for (const ev of events) {
        const lane = lanes.find((l) => l.key === ev.tagId + '|' + ev.label);
        if (!lane || lane._y === undefined) continue;
        const end = ev.end > ev.start ? ev.end : ev.start + 0.4;
        if (end < r.start || ev.start > r.end) continue;
        const x1 = Math.max(LABEL_W, this.xOf(ev.start, W));
        const x2 = Math.min(W - 4, Math.max(x1 + 3, this.xOf(end, W)));
        const y = lane._y + 2, h = laneH - 4;
        c.fillStyle = ev.color;
        c.globalAlpha = ev.id === sel ? 1 : 0.78;
        c.fillRect(x1, y, x2 - x1, h);
        c.globalAlpha = 1;
        if (ev.open) {
          c.fillStyle = '#ffffff';
          c.fillRect(x2 - 2, y, 2, h);
        }
        if (ev.id === sel) {
          c.strokeStyle = P.mark;
          c.lineWidth = 2;
          c.strokeRect(x1 + 1, y + 1, x2 - x1 - 2, h - 2);
        }
        // Tag-Moment
        const xt = this.xOf(ev.t, W);
        if (xt >= x1 && xt <= x2) { c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(xt - 0.5, y, 1.5, h); }
        this.hits.push({ x1, x2, y1: y, y2: y + h, id: ev.id });
      }

      // weggeschnittene Teile (Pausen) abgedunkelt und schraffiert
      for (const cu of (this.o.getCuts ? this.o.getCuts() : [])) {
        if (cu.e < r.start || cu.s > r.end) continue;
        const x1 = Math.max(LABEL_W, this.xOf(cu.s, W)), x2 = Math.min(W, this.xOf(cu.e, W));
        if (x2 - x1 < 1) continue;
        c.save();
        c.fillStyle = 'rgba(0,0,0,0.55)';
        c.fillRect(x1, RULER_H, x2 - x1, H - RULER_H);
        c.beginPath(); c.rect(x1, RULER_H, x2 - x1, H - RULER_H); c.clip();
        c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = 1;
        for (let x = x1 - H; x < x2; x += 8) { c.beginPath(); c.moveTo(x, H); c.lineTo(x + H, RULER_H); c.stroke(); }
        if (x2 - x1 > 60) { c.fillStyle = 'rgba(255,255,255,0.6)'; c.fillText('✂ ausgeblendet', x1 + 6, RULER_H + 10); }
        c.restore();
      }

      // Zeichnungs-Marker
      for (const m of this.o.getMarks()) {
        if (m < r.start || m > r.end) continue;
        const x = this.xOf(m, W);
        c.fillStyle = P.mark;
        c.beginPath(); c.moveTo(x, RULER_H - 9); c.lineTo(x + 5, RULER_H - 4); c.lineTo(x, RULER_H + 1); c.lineTo(x - 5, RULER_H - 4); c.closePath(); c.fill();
      }

      // Rücksprung-Marker (grün, „↩“)
      const rs = this.o.getResume ? this.o.getResume() : null;
      if (rs !== null && rs >= r.start && rs <= r.end) {
        const x = Math.round(this.xOf(rs, W)) + 0.5;
        c.save();
        c.strokeStyle = '#2ecc71'; c.lineWidth = 2; c.setLineDash([4, 3]);
        c.beginPath(); c.moveTo(x, RULER_H); c.lineTo(x, H); c.stroke();
        c.setLineDash([]);
        c.fillStyle = '#2ecc71';
        c.fillRect(x, 1, 18, RULER_H - 4);
        c.fillStyle = '#ffffff'; c.font = 'bold 11px "Segoe UI", system-ui, sans-serif';
        c.fillText('↩', x + 4, RULER_H / 2 - 1);
        c.restore();
      }

      // Abspielkopf
      const t = this.o.getTime();
      if (t >= r.start && t <= r.end) {
        const x = Math.round(this.xOf(t, W)) + 0.5;
        c.strokeStyle = P.accent;
        c.lineWidth = 2;
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
        c.fillStyle = P.accent;
        c.beginPath(); c.moveTo(x - 6, 0); c.lineTo(x + 6, 0); c.lineTo(x, 8); c.closePath(); c.fill();
      }

      if (this.view) {
        c.fillStyle = P.accent;
        c.fillText('Zoom ' + Math.round(dur / span) + '×  (Doppelklick = alles)', 8, RULER_H / 2);
      } else {
        c.fillStyle = P.hint;
        c.fillText('Mausrad = Zoom', 8, RULER_H / 2);
      }
    }
  }

  _bind() {
    const cv = this.canvas;
    const W = () => cv.getBoundingClientRect().width;
    const local = (e) => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };

    cv.addEventListener('pointerdown', (e) => {
      const p = local(e);
      if (p.x < LABEL_W || !this.o.getDuration()) return;
      const hit = [...this.hits].reverse().find((h) => p.x >= h.x1 && p.x <= h.x2 && p.y >= h.y1 && p.y <= h.y2);
      if (hit && p.y > RULER_H) { this.o.onSelectEvent(hit.id); return; }
      this.scrubbing = true;
      cv.setPointerCapture(e.pointerId);
      this.o.onSeek(clamp(this.tOf(p.x, W()), 0, this.o.getDuration()));
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.scrubbing) return;
      const p = local(e);
      this.o.onSeek(clamp(this.tOf(p.x, W()), 0, this.o.getDuration()));
    });
    const stop = () => { this.scrubbing = false; };
    cv.addEventListener('pointerup', stop);
    cv.addEventListener('pointercancel', stop);
    cv.addEventListener('dblclick', () => this.resetZoom());
    cv.addEventListener('wheel', (e) => {
      const d = this.o.getDuration();
      if (!d) return;
      e.preventDefault();
      const p = local(e);
      const r = this.range();
      const span = r.end - r.start;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const shift = (e.deltaX || e.deltaY) / 600 * span;
        const start = clamp(r.start + shift, 0, d - span);
        this.view = { start, end: start + span };
      } else {
        const tm = clamp(this.tOf(p.x, W()), 0, d);
        const f = e.deltaY > 0 ? 1.25 : 0.8;
        const ns = clamp(span * f, Math.min(2, d), d);
        if (ns >= d - 0.001) { this.view = null; this.render(); return; }
        const ratio = (tm - r.start) / span;
        let start = tm - ratio * ns;
        start = clamp(start, 0, d - ns);
        this.view = { start, end: start + ns };
      }
      this.render();
    }, { passive: false });
  }
}
