import { S, save } from './store.js';
import { play, stop, hasTTS, zhVoices, rankVoice, ODD, currentVoice, setVoice, pickVoice } from './speech.js';
import { recognize, loadHanziLookup } from './recognizer.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const CJK = /^[㐀-鿿]$/;
const HW_JS = 'https://cdn.jsdelivr.net/npm/hanzi-writer@3.5/dist/hanzi-writer.min.js';
const SPK = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

let C = [], byC = new Map(), P = {};
const say = (key, btn) => play([{ common: key, text: P[key] || '' }], btn);
const nameLine = x => `这个字念${x.c}，${x.w[0][0]}的${x.c}。`;
const qLine = x => `哪个是${x.c}？${x.w[0][0]}的${x.c}。`;

function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 1700); }

/* ---------- tabs ---------- */
function show(v) {
  stop();
  document.querySelectorAll('#nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  document.querySelectorAll('.view').forEach(s => (s.hidden = s.id !== 'v-' + v));
  if (v === 'box') renderBox();
  if (v === 'game') renderGame();
  if (v === 'parent') renderParent();
  if (v === 'write') fit();
  window.scrollTo(0, 0);
}
document.querySelectorAll('#nav button').forEach(b => (b.onclick = () => show(b.dataset.v)));

/* ---------- chalkboard ---------- */
const cv = $('#board'), ctx = cv.getContext('2d');
let strokes = [], cur = null, asked = false, timer = 0, t0 = 0, reqId = 0;
function fit() {
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const d = window.devicePixelRatio || 1, old = cv.dataset.w ? +cv.dataset.w : r.width;
  if (old !== r.width) { const k = r.width / old; strokes = strokes.map(s => s.map(p => [p[0] * k, p[1] * k, p[2]])); }
  cv.dataset.w = r.width; cv.width = r.width * d; cv.height = r.height * d; ctx.setTransform(d, 0, 0, d, 0, 0); redraw();
}
const ro = new ResizeObserver(fit); ro.observe(cv);
function redraw() {
  const w = cv.clientWidth, h = cv.clientHeight; ctx.clearRect(0, 0, w, h);
  ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 2; ctx.setLineDash([10, 10]);
  ctx.beginPath(); ctx.moveTo(w / 2, 12); ctx.lineTo(w / 2, h - 12); ctx.moveTo(12, h / 2); ctx.lineTo(w - 12, h / 2); ctx.stroke(); ctx.restore();
  ctx.strokeStyle = '#fff'; ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(7, w * 0.032);
  for (const s of cur ? strokes.concat([cur]) : strokes) {
    ctx.beginPath(); s.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    if (s.length < 2) ctx.lineTo(s[0][0] + 0.1, s[0][1]); ctx.stroke();
  }
}
const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, Date.now() - t0]; };
cv.addEventListener('pointerdown', e => {
  if (e.button > 0) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); clearTimeout(timer);
  if (!strokes.length) t0 = Date.now(); cur = [pt(e)]; redraw();
});
cv.addEventListener('pointermove', e => { if (!cur) return; (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).forEach(k => cur.push(pt(k))); redraw(); });
const end = () => { if (!cur) return; strokes.push(cur); cur = null; redraw(); clearTimeout(timer); timer = setTimeout(runRecognition, 500); };
cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
cv.addEventListener('touchstart', e => e.preventDefault(), { passive: false }); // stops iOS magnifier / scrolling
$('#undo').onclick = () => { strokes.pop(); redraw(); runRecognition(); };
$('#clear').onclick = clearBoard;
function clearBoard() { strokes = []; asked = false; redraw(); runRecognition(); }
$('#askSay').innerHTML = SPK;
$('#askSay').onclick = e => play([{ text: $('#askText').textContent, common: $('#askText').dataset.k }], e.currentTarget);

async function runRecognition() {
  const my = ++reqId;
  if (!strokes.length) return showCands([]);
  $('#cands').classList.add('busy');
  const { chars } = await recognize(strokes, cv.clientWidth, C.map(x => x.c));
  if (my !== reqId) return;
  $('#cands').classList.remove('busy');
  showCands([...new Set(chars)].slice(0, 4));
}
function setAsk(key) { $('#askText').textContent = P[key] || ''; $('#askText').dataset.k = key; }
function showCands(list) {
  $('#cands').classList.remove('busy');
  if (!list.length) { setAsk('start'); $('#cands').innerHTML = '<div class="empty">看到不认识的字？<br>照着书上的样子，写在黑板上！</div>'; return; }
  setAsk('ask');
  $('#cands').innerHTML = '<div class="cands">' + list.map((c, i) => `<button class="cand${i ? '' : ' top'}${byC.has(c) ? '' : ' nodata'}" data-c="${esc(c)}" aria-label="${esc(c)}">${i ? '' : '<small>最像</small>'}${esc(c)}</button>`).join('') + '</div><button class="none" id="none">都不是</button>';
  if (!asked) { asked = true; say('ask'); }
}
$('#cands').onclick = e => {
  if (e.target.closest('#none')) return notKnown();
  const b = e.target.closest('.cand'); if (b) openCard(b.dataset.c);
};
function notKnown() {
  try {
    const k = document.createElement('canvas'); k.width = k.height = 96; const g = k.getContext('2d');
    g.fillStyle = '#1d5a45'; g.fillRect(0, 0, 96, 96); g.drawImage(cv, 0, 0, 96, 96);
    S.unk = [k.toDataURL('image/png'), ...(S.unk || [])].slice(0, 30); save();
  } catch (e) {}
  setAsk('unknown');
  $('#cands').innerHTML = '<div class="empty">这个字我还不认识。<br>请爸爸妈妈帮忙看看吧！<br><small>已经帮你记下来了</small></div>';
  say('unknown');
}

/* ---------- stroke-order library (loaded on demand) ---------- */
let hwP = null;
function hanziWriter() {
  if (hwP) return hwP;
  hwP = new Promise((res, rej) => { const s = document.createElement('script'); s.src = HW_JS; s.onload = () => res(window.HanziWriter); s.onerror = rej; document.head.append(s); });
  hwP.catch(() => { hwP = null; });
  return hwP;
}

/* ---------- character card ---------- */
function remember(c) { S.seen = [c, ...S.seen.filter(x => x !== c)]; S.cnt[c] = (S.cnt[c] || 0) + 1; save(); }
function openCard(c) {
  if (!CJK.test(c)) return;
  remember(c);
  const x = byC.get(c);
  const sec = (k, title, body) => `<div class="sec"><button class="speak" data-say="${k}" aria-label="听：${title}">${SPK}</button><div><h3>${title}</h3>${body}</div></div>`;
  const body = x ? `
      ${sec('ex', '是什么意思', `<p>${esc(x.ex)}</p>`)}
      ${sec('w', '词语', `<div class="words">${x.w.map((w, i) => `<button data-w="${i}"><b>${esc(w[0])}</b><i>${esc(w[1])}</i></button>`).join('')}</div>`)}
      ${sec('s', '说一句话', `<p>${esc(x.s)}</p>`)}
      ${sec('st', '小故事', `<p>${esc(x.st)}</p>`)}`
    : `<div class="sec"><button class="speak" data-say="nocontent" aria-label="听一听">${SPK}</button><div><p>${esc(P.nocontent)}</p></div></div>`;
  $('#sheet').innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(c)}">
    <div class="hero"><div class="bigc" id="bigc">${esc(c)}</div><div>
      ${x ? `<div class="py">${esc(x.py)}</div><div class="pic" aria-hidden="true">${esc(x.pic)}</div>${S.en ? `<div class="en">English: ${esc(x.en)}</div>` : ''}` : ''}
      <div class="acts"><button data-say="name">再听一遍</button><button class="alt" id="anim">看看怎么写</button></div></div></div>
    ${body}
    <div class="acts"><button id="doTrace">描一描</button><button class="alt" id="close">写下一个字</button></div></div>`;
  $('#sheet').hidden = false; document.body.style.overflow = 'hidden';
  const lines = x ? {
    name: [{ c, key: 'name', text: nameLine(x) }], ex: [{ c, key: 'ex', text: x.ex }], s: [{ c, key: 's', text: x.s }], st: [{ c, key: 'st', text: x.st }],
    w: x.w.map((w, i) => ({ c, key: 'w' + i, text: w[0] })),
  } : { name: [{ text: c }], nocontent: [{ text: c }, { common: 'nocontent', text: P.nocontent }] };
  let writer = null;
  hanziWriter().then(HW => {
    const box = $('#bigc'); if (!box || $('#sheet').hidden) return;
    const size = box.clientWidth;
    writer = HW.create(box, c, {
      width: size, height: size, padding: size * 0.08, strokeColor: '#ffffff', outlineColor: 'rgba(255,255,255,.18)', radicalColor: '#ffd23f',
      delayBetweenStrokes: 250, strokeAnimationSpeed: 0.9, showCharacter: true,
      onLoadCharDataSuccess: () => { if (box.firstChild && box.firstChild.nodeType === 3) box.firstChild.remove(); },
      onLoadCharDataError: () => { writer = null; $('#anim') && ($('#anim').hidden = true); },
    });
  }).catch(() => { $('#anim') && ($('#anim').hidden = true); });
  $('#sheet').onclick = e => {
    const t = e.target;
    if (t.id === 'sheet' || t.closest('#close')) { closeCard(); clearBoard(); return; }
    if (t.closest('#doTrace')) { closeCard(); openTracer(c); return; }
    if (t.closest('#anim')) { if (writer) writer.animateCharacter(); return; }
    const w = t.closest('[data-w]'); if (w) return play([lines.w[+w.dataset.w]]);
    const k = t.closest('[data-say]'); if (k) play(lines[k.dataset.say], k.classList.contains('speak') ? k : null);
  };
  play(x ? [...lines.name, ...lines.ex] : lines.nocontent);
}
function closeCard() { $('#sheet').hidden = true; document.body.style.overflow = ''; stop(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#sheet').hidden) closeCard(); if (!$('#tracer').hidden) closeTracer(); } });

/* ---------- tracing practice (HanziWriter quiz) ---------- */
function openTracer(c) {
  const size = Math.floor(Math.min(innerWidth * 0.86, innerHeight * 0.58, 460));
  $('#tracer').innerHTML = `<div class="tracebox" role="dialog" aria-modal="true" aria-label="描一描 ${esc(c)}">
    <div class="ask"><span>跟着描一描「${esc(c)}」</span></div>
    <div id="traceTarget" style="width:${size}px;height:${size}px"></div>
    <div class="acts"><button id="tShow">看看怎么写</button><button class="alt" id="tAgain">再描一次</button><button class="alt" id="tDone">好啦</button></div></div>`;
  $('#tracer').hidden = false; document.body.style.overflow = 'hidden';
  let writer = null;
  const start = () => writer && writer.quiz({ leniency: 1.6, showHintAfterMisses: 2, onComplete: () => { toast('写得真棒！🌟'); say('great'); } });
  hanziWriter().then(HW => {
    writer = HW.create('traceTarget', c, {
      width: size, height: size, padding: size * 0.06, showCharacter: false, showOutline: true, outlineColor: 'rgba(255,255,255,.28)',
      strokeColor: '#ffffff', drawingColor: '#ffffff', drawingWidth: Math.max(10, size * 0.04), highlightColor: '#ffd23f', delayBetweenStrokes: 250,
      onLoadCharDataSuccess: start, onLoadCharDataError: () => { $('#traceTarget').textContent = '笔顺数据加载失败，请检查网络。'; },
    });
  }).catch(() => { $('#traceTarget').textContent = '笔顺功能需要联网。'; });
  play([{ common: 'trace', text: P.trace }, { text: c }]);
  $('#tracer').onclick = e => {
    if (e.target.id === 'tracer' || e.target.closest('#tDone')) return closeTracer();
    if (e.target.closest('#tShow') && writer) { writer.cancelQuiz(); writer.animateCharacter({ onComplete: start }); }
    if (e.target.closest('#tAgain')) start();
  };
}
function closeTracer() { $('#tracer').hidden = true; $('#tracer').innerHTML = ''; document.body.style.overflow = ''; stop(); clearBoard(); }

/* ---------- treasure box ---------- */
function renderBox() {
  const v = $('#v-box');
  v.innerHTML = `<div class="big">我的字宝箱 · ${S.seen.length} 个字</div>` +
    (S.seen.length ? `<div class="grid">${S.seen.map(c => `<button data-c="${esc(c)}" aria-label="${esc(c)}">${esc(c)}<i>查了${S.cnt[c] || 1}次</i></button>`).join('')}</div>`
      : '<div class="empty">宝箱还是空的。<br>去黑板上写一个字，它就会住进来！</div>') +
    `<details class="all"><summary>所有有小故事的字（${C.length} 个）</summary><div class="allgrid">${C.map(x => `<button data-c="${esc(x.c)}" aria-label="${esc(x.c)}">${esc(x.c)}</button>`).join('')}</div></details>`;
  v.onclick = e => { const b = e.target.closest('[data-c]'); if (b) openCard(b.dataset.c); };
}

/* ---------- listening game ---------- */
let G = null;
const shuf = a => a.map(v => [Math.random(), v]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
function renderGame() {
  const v = $('#v-game');
  const mine = S.seen.map(c => byC.get(c)).filter(Boolean);
  if (!G) {
    v.innerHTML = `<div class="big">听一听，选一选</div><p>念一个字，你来找到它！${mine.length >= 4 ? '题目来自你的字宝箱。' : '字宝箱里的字多了，就会考你查过的字。'}</p><button class="pill" id="go">开始！</button><span class="stars">⭐ × ${S.stars}</span>`;
    $('#go').onclick = nextQ; return;
  }
  v.innerHTML = `<div class="ask"><button class="speak" id="again" aria-label="再听一遍">${SPK}</button><span>哪个是「？」</span></div>
    <div class="opts">${G.o.map(x => `<button data-c="${esc(x.c)}" aria-label="选项">${esc(x.c)}</button>`).join('')}</div>
    <button class="pill" id="next">下一题</button><span class="stars">⭐ × ${S.stars}</span>`;
  $('#again').onclick = e => ask(e.currentTarget); $('#next').onclick = nextQ;
  v.querySelector('.opts').onclick = e => {
    const b = e.target.closest('button'); if (!b || G.done) return;
    if (b.dataset.c === G.t.c) {
      b.classList.add('ok'); G.done = true; S.stars++; save(); v.querySelector('.stars').textContent = '⭐ × ' + S.stars;
      play([{ common: 'right', text: P.right }, { c: G.t.c, key: 'name', text: nameLine(G.t) }]);
    } else { b.classList.add('no'); play([{ common: 'retry', text: P.retry }, { c: G.t.c, key: 'q', text: qLine(G.t) }]); }
  };
}
function ask(btn) { play([{ c: G.t.c, key: 'q', text: qLine(G.t) }], btn); }
function nextQ() {
  const mine = S.seen.map(c => byC.get(c)).filter(Boolean);
  const pool = mine.length >= 4 ? mine : C.slice(0, 60);
  const t = shuf(pool)[0];
  // distractors come from the same pool so a beginner isn't shown hard characters
  const from = pool.length >= 4 ? pool : C.slice(0, 100);
  const others = shuf(from.filter(x => x !== t)).slice(0, 3);
  G = { t, o: shuf([t, ...others]), done: false }; renderGame(); ask();
}

/* ---------- parents ---------- */
function renderParent() {
  const v = $('#v-parent');
  const voices = zhVoices().filter(x => !ODD.test(x.name)).sort((a, b) => rankVoice(b) - rankVoice(a));
  const cur = currentVoice();
  const unk = (S.unk || []).filter(u => /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(u));
  v.innerHTML = `<div class="big">给家长</div>
  <div class="panel"><h3>声音</h3>
    <div class="row"><span>说话速度</span><input type="range" id="rate" min="0.6" max="1.1" step="0.05" value="${S.rate}" aria-label="说话速度"></div>
    ${voices.length ? `<div class="row"><span>备用朗读声音</span><select id="voice" aria-label="备用朗读声音">${voices.map(x => `<option${cur && x.name === cur.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}
    <div class="row"><span>试听</span><button class="speak" id="test" aria-label="试听">${SPK}</button></div>
    <p>有录好的声音时会先用录音；没有录音的字，用设备自带的朗读。iPad 上可以去「设置 → 辅助功能 → 朗读内容 → 声音 → 中文」下载“婷婷”或“莉莉”的增强版，朗读会自然很多。</p></div>
  <div class="panel"><div class="row"><span><b>显示英文提示</b><br><small>字卡上加一行英文</small></span><button class="sw" id="en" role="switch" aria-checked="${S.en}" aria-label="显示英文提示"></button></div></div>
  <div class="panel"><div class="row"><span><b>使用 Google 手写识别</b><br><small>认得最准。孩子写的笔画会发给 Google 识别，不包含任何个人信息。关掉后只在本机识别，准确度会低一些。</small></span><button class="sw" id="gg" role="switch" aria-checked="${S.google !== false}" aria-label="使用 Google 手写识别"></button></div></div>
  <div class="panel"><h3>孩子写了、但还不认识的字</h3>${unk.length ? `<p>孩子点了“都不是”的字，最新的在前面。</p><div class="unk">${unk.map(u => `<img src="${u}" alt="孩子写的字">`).join('')}</div>` : '<p>还没有。孩子点“都不是”的时候，写的字会存在这里。</p>'}</div>
  <div class="panel"><h3>关于</h3><p>现在有 ${C.length} 个字配了讲解和小故事；别的字也能认出来，可以看笔顺、描红。</p><p>字宝箱、星星和设置只存在这台设备的浏览器里，不会上传。</p>
    <div class="row"><span>清空字宝箱、星星和记录</span><button class="pill" id="reset" style="min-height:48px;font-size:18px">清空</button></div></div>`;
  $('#rate').oninput = e => { S.rate = +e.target.value; save(); };
  $('#test').onclick = e => play([{ common: 'test', text: P.test }], e.currentTarget);
  if ($('#voice')) $('#voice').onchange = e => { setVoice(e.target.value); play([{ text: P.test }]); };
  $('#en').onclick = e => { S.en = !S.en; save(); e.currentTarget.setAttribute('aria-checked', S.en); };
  $('#gg').onclick = e => { S.google = S.google === false; save(); e.currentTarget.setAttribute('aria-checked', S.google); if (!S.google) loadHanziLookup().catch(() => {}); };
  let armed = false;
  $('#reset').onclick = e => { if (!armed) { armed = true; e.target.textContent = '再点一次确认'; return; } S.seen = []; S.cnt = {}; S.stars = 0; S.unk = []; save(); G = null; e.target.textContent = '已清空'; };
}

/* ---------- start ---------- */
(async () => {
  try {
    const [c, p] = await Promise.all([fetch('data/chars.json').then(r => r.json()), fetch('data/phrases.json').then(r => r.json())]);
    C = c; P = p; byC = new Map(C.map(x => [x.c, x]));
  } catch (e) { P = { start: '在黑板上写字吧！' }; toast('内容加载失败，请刷新'); }
  showCands([]);
  if (S.google === false) loadHanziLookup().catch(() => {});
  else setTimeout(() => { if ('requestIdleCallback' in window) requestIdleCallback(() => hanziWriter().catch(() => {})); }, 2000);
  if (hasTTS) setTimeout(pickVoice, 500);
})();
