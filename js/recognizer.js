// Handwriting recognition with three layers:
// 1. Google's handwriting input service (most tolerant of messy writing; unofficial, may change)
// 2. HanziLookup (open source, runs in the browser, ~9,000 characters)
// 3. Shape matching against the app's own characters (always available, least accurate)
import { S } from './store.js';

const CJK = /^[㐀-鿿]$/;
const GOOGLE = 'https://inputtools.google.com/request?ime=handwriting&app=mobilesearch&cs=1&oe=UTF-8';
const HL_JS = 'https://cdn.jsdelivr.net/gh/gugray/HanziLookupJS@master/dist/hanzilookup.min.js';
const HL_DATA = 'https://cdn.jsdelivr.net/gh/gugray/HanziLookupJS@master/dist/mmah.json';

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function google(strokes, w, h) {
  const ink = strokes.map(s => [s.map(p => Math.round(p[0])), s.map(p => Math.round(p[1])), s.map(p => Math.round(p[2]))]);
  const body = { options: 'enable_pre_space', requests: [{ writing_guide: { writing_area_width: Math.round(w), writing_area_height: Math.round(h) }, ink, language: 'zh_CN', max_num_results: 10, max_completions: 0 }] };
  const r = await withTimeout(fetch(GOOGLE, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) }), 3500);
  const j = await r.json();
  if (j[0] !== 'SUCCESS') throw new Error('google failed');
  const out = (j[1][0][1] || []).filter(c => CJK.test(c));
  if (!out.length) throw new Error('no result');
  return out;
}

let hl = null;
export function loadHanziLookup() {
  if (hl) return hl;
  hl = withTimeout(new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = HL_JS; s.async = true;
    s.onload = () => { try { window.HanziLookup.init('mmah', HL_DATA, ok => (ok === false ? rej(new Error('data')) : res())); } catch (e) { rej(e); } };
    s.onerror = rej;
    document.head.append(s);
  }), 20000);
  hl.catch(() => { hl = null; });
  return hl;
}
async function hanziLookup(strokes) {
  await withTimeout(loadHanziLookup(), 4000);
  const H = window.HanziLookup;
  const a = new H.AnalyzedCharacter(strokes.map(s => s.map(p => [p[0], p[1]])));
  return withTimeout(new Promise(res => new H.Matcher('mmah').match(a, 10, m => res(m.map(x => x.character)))), 3000);
}

// ---- shape matching (offline last resort) ----
const N = 64, BOX = 50;
const sm = document.createElement('canvas'); sm.width = sm.height = N;
const sg = sm.getContext('2d', { willReadFrequently: true });
function bitmap(draw) {
  sg.clearRect(0, 0, N, N); sg.fillStyle = sg.strokeStyle = '#000'; draw(sg);
  const a = sg.getImageData(0, 0, N, N).data, b = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) b[i] = a[i * 4 + 3] > 100 ? 1 : 0;
  return b;
}
function dt(b) {
  const d = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) d[i] = b[i] ? 0 : 1e6;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; let v = d[i]; if (x) v = Math.min(v, d[i - 1] + 1); if (y) { v = Math.min(v, d[i - N] + 1); if (x) v = Math.min(v, d[i - N - 1] + 1.41); if (x < N - 1) v = Math.min(v, d[i - N + 1] + 1.41); } d[i] = v; }
  for (let y = N - 1; y >= 0; y--) for (let x = N - 1; x >= 0; x--) { const i = y * N + x; let v = d[i]; if (x < N - 1) v = Math.min(v, d[i + 1] + 1); if (y < N - 1) { v = Math.min(v, d[i + N] + 1); if (x < N - 1) v = Math.min(v, d[i + N + 1] + 1.41); if (x) v = Math.min(v, d[i + N - 1] + 1.41); } d[i] = v; }
  return d;
}
let T = null;
function templates(chars) {
  if (T) return T;
  const big = document.createElement('canvas'); big.width = big.height = 128;
  const g = big.getContext('2d', { willReadFrequently: true });
  T = chars.map(c => {
    g.clearRect(0, 0, 128, 128); g.fillStyle = '#000';
    g.font = '400 100px "Noto Sans SC","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(c, 64, 64);
    const a = g.getImageData(0, 0, 128, 128).data; let x0 = 128, y0 = 128, x1 = 0, y1 = 0;
    for (let y = 0; y < 128; y++) for (let k = 0; k < 128; k++) if (a[(y * 128 + k) * 4 + 3] > 110) { if (k < x0) x0 = k; if (k > x1) x1 = k; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const bw = Math.max(1, x1 - x0 + 1), bh = Math.max(1, y1 - y0 + 1), s = BOX / Math.max(bw, bh);
    const b = bitmap(q => q.drawImage(big, x0, y0, bw, bh, (N - bw * s) / 2, (N - bh * s) / 2, bw * s, bh * s));
    return { c, b, d: dt(b), ar: bw / bh };
  });
  return T;
}
function shapeMatch(strokes, size, chars) {
  const t = templates(chars);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  strokes.flat().forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
  const ua = Math.max(x1 - x0, size * 0.04) / Math.max(y1 - y0, size * 0.04);
  const s = BOX / Math.max(x1 - x0, y1 - y0, size * 0.12), ox = (N - (x1 - x0) * s) / 2 - x0 * s, oy = (N - (y1 - y0) * s) / 2 - y0 * s;
  const ub = bitmap(c => { c.lineWidth = 4.2; c.lineCap = c.lineJoin = 'round'; strokes.forEach(st => { c.beginPath(); st.forEach((p, i) => { const X = p[0] * s + ox, Y = p[1] * s + oy; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); if (st.length < 2) c.lineTo(st[0][0] * s + ox + 0.1, st[0][1] * s + oy); c.stroke(); }); });
  const ud = dt(ub);
  return t.map(o => { let a = 0, na = 0, b = 0, nb = 0; for (let i = 0; i < N * N; i++) { if (ub[i]) { a += o.d[i]; na++; } if (o.b[i]) { b += ud[i]; nb++; } } return { c: o.c, s: a / Math.max(na, 1) + b / Math.max(nb, 1) + 1.6 * Math.abs(Math.log(ua / o.ar)) }; })
    .sort((p, q) => p.s - q.s).slice(0, 8).map(o => o.c);
}

// strokes: [[[x, y, t], ...], ...] in CSS pixels on a size×size board. Returns {chars, engine}.
export async function recognize(strokes, size, knownChars) {
  if (S.google !== false) {
    try { return { chars: await google(strokes, size, size), engine: 'google' }; } catch (e) {}
  }
  try { const r = await hanziLookup(strokes); if (r.length) return { chars: r, engine: 'hanzilookup' }; } catch (e) {}
  return { chars: shapeMatch(strokes, size, knownChars), engine: 'shape' };
}
