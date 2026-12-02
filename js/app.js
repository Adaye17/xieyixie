import { S, save } from './store.js';
import { play, stop, hasTTS, voiceList, currentVoice, setVoice, pickVoice } from './speech.js';
import { recognize, loadHanziLookup } from './recognizer.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const CJK = /^[㐀-鿿]$/;
const HW_JS = 'https://cdn.jsdelivr.net/npm/hanzi-writer@3.5/dist/hanzi-writer.min.js';
const SPK = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

/* ---------- language: Chinese explanations, or English explanations for children who don't speak Chinese ---------- */
// ?lang=en (or ?lang=zh) in the address sets it, so a parent can share an English link.
// (#en / #zh works too, for hosts that drop the query string)
try { const q = new URLSearchParams(location.search).get('lang') || location.hash.slice(1); if (q === 'en' || q === 'zh') { S.lang = q; save(); } } catch (e) {}
const L = S.lang === 'en' ? 'en' : 'zh';
const EN = L === 'en';
const UI = {
  zh: {
    title: '写一写 · 认一认', write: '写字', box: '字宝箱', game: '玩游戏', parent: '给家长', undo: '擦一笔', clear: '全擦掉',
    emptyBoard: '看到不认识的字？<br>照着书上的样子，写在黑板上！', best: '最像', none: '都不是',
    unknownBox: '这个字我还不认识。<br>请爸爸妈妈帮忙看看吧！<br><small>已经帮你记下来了</small>',
    secEx: '是什么意思', secW: '词语', secS: '说一句话', secSt: '小故事', again: '再听一遍', how: '看看怎么写', trace: '描一描', next: '写下一个字',
    traceTitle: c => `跟着描一描「${c}」`, traceAgain: '再描一次', traceDone: '好啦', great: '写得真棒！🌟', hwFail: '笔顺数据加载失败，请检查网络。', hwOffline: '笔顺功能需要联网。',
    boxTitle: n => `我的字宝箱 · ${n} 个字`, looked: n => `查了${n}次`, boxEmpty: '宝箱还是空的。<br>去黑板上写一个字，它就会住进来！', allChars: n => `所有有小故事的字（${n} 个）`,
    gameTitle: '听一听，选一选', gameIntro: mine => `念一个字，你来找到它！${mine ? '题目来自你的字宝箱。' : '字宝箱里的字多了，就会考你查过的字。'}`,
    go: '开始！', whichOne: '哪个是「？」', nextQ: '下一题', option: '选项', listen: '听一听', loadFail: '内容加载失败，请刷新',
  },
  en: {
    title: '写一写 · Write & Learn', write: 'Write', box: 'My box', game: 'Play', parent: 'Grown-ups', undo: 'Undo', clear: 'Clear',
    emptyBoard: 'Found a character you don’t know?<br>Copy it from your book onto the board!', best: 'Best', none: 'None of these',
    unknownBox: 'I don’t know this one yet.<br>Ask a grown-up to help!<br><small>I saved it for them</small>',
    secEx: 'What it means', secW: 'Words', secS: 'In a sentence', secSt: 'Fun story', again: 'Hear it again', how: 'How to write it', trace: 'Trace it', next: 'Write another',
    traceTitle: c => `Trace 「${c}」`, traceAgain: 'Again', traceDone: 'Done', great: 'Great job! 🌟', hwFail: 'Couldn’t load the strokes. Check the internet.', hwOffline: 'Stroke order needs the internet.',
    boxTitle: n => `My treasure box · ${n}`, looked: n => `${n}×`, boxEmpty: 'Your box is empty.<br>Write a character on the board and it will move in!', allChars: n => `All characters with stories (${n})`,
    gameTitle: 'Listen and find', gameIntro: mine => `Listen, then tap the right character! ${mine ? 'Questions come from your treasure box.' : 'Once your box has more characters, you’ll get quizzed on those.'}`,
    go: 'Start!', whichOne: 'Which one is it?', nextQ: 'Next', option: 'option', listen: 'Listen', loadFail: 'Couldn’t load. Please refresh.',
  },
}[L];
document.title = EN ? '写一写 · Write & Learn Chinese' : '写一写 认一认';
document.querySelectorAll('[data-t]').forEach(el => (el.textContent = UI[el.dataset.t]));

let C = [], byC = new Map(), E = new Map(), P = {};
// a common phrase in the current language
const phrase = key => (EN ? { common: 'en_' + key, text: P[key] || '', lang: 'en' } : { common: key, text: P[key] || '', lang: 'zh' });
const say = (key, btn) => play([phrase(key)], btn);
const gloss = x => (x.en || '').split('·')[0].trim();

// what gets spoken for each part of a character card
function lines(x) {
  const c = x.c, e = E.get(c);
  if (!EN) return {
    name: [{ c, key: 'name', lang: 'zh', text: `这个字念${c}，${x.w[0][0]}的${c}。` }],
    ex: [{ c, key: 'ex', lang: 'zh', text: x.ex }], s: [{ c, key: 's', lang: 'zh', text: x.s }], st: [{ c, key: 'st', lang: 'zh', text: x.st }],
    w: x.w.map((w, i) => [{ c, key: 'w' + i, lang: 'zh', text: w[0] }]),
    q: [{ c, key: 'q', lang: 'zh', text: `哪个是${c}？${x.w[0][0]}的${c}。` }],
  };
  const name = { c, key: 'en_name', parts: [{ lang: 'en', text: 'This character is' }, { lang: 'zh', text: c }, { lang: 'en', text: `It means ${gloss(x)}.` }] };
  return {
    name: [name],
    ex: e ? [{ c, key: 'en_ex', lang: 'en', text: e.ex }] : [],
    s: [{ c, key: 's', lang: 'zh', text: x.s }, ...(e ? [{ c, key: 'en_s', lang: 'en', text: e.s }] : [])],
    st: e ? [{ c, key: 'en_st', lang: 'en', text: e.st }] : [],
    w: x.w.map((w, i) => [{ c, key: 'w' + i, lang: 'zh', text: w[0] }, ...(e ? [{ c, key: 'en_w' + i, lang: 'en', text: e.w[i] }] : [])]),
    q: [{ c, key: 'en_q', parts: [{ lang: 'en', text: 'Can you find' }, { lang: 'zh', text: c }, { lang: 'en', text: `It means ${gloss(x)}.` }] }],
  };
}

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
$('#askSay').innerHTML = SPK; $('#askSay').setAttribute('aria-label', UI.listen);
$('#askSay').onclick = e => say($('#askText').dataset.k, e.currentTarget);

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
  if (!list.length) { setAsk('start'); $('#cands').innerHTML = `<div class="empty">${UI.emptyBoard}</div>`; return; }
  setAsk('ask');
  $('#cands').innerHTML = '<div class="cands">' + list.map((c, i) => `<button class="cand${i ? '' : ' top'}${byC.has(c) ? '' : ' nodata'}" data-c="${esc(c)}" aria-label="${esc(c)}">${i ? '' : `<small>${UI.best}</small>`}${esc(c)}</button>`).join('') + `</div><button class="none" id="none">${UI.none}</button>`;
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
  $('#cands').innerHTML = `<div class="empty">${UI.unknownBox}</div>`;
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
  const x = byC.get(c), e = E.get(c);
  const sec = (k, title, body) => `<div class="sec"><button class="speak" data-say="${k}" aria-label="${UI.listen}: ${title}">${SPK}</button><div><h3>${title}</h3>${body}</div></div>`;
  let body;
  if (x && !EN) body = `
      ${sec('ex', UI.secEx, `<p>${esc(x.ex)}</p>`)}
      ${sec('w', UI.secW, `<div class="words">${x.w.map((w, i) => `<button data-w="${i}"><b>${esc(w[0])}</b><i>${esc(w[1])}</i></button>`).join('')}</div>`)}
      ${sec('s', UI.secS, `<p>${esc(x.s)}</p>`)}
      ${sec('st', UI.secSt, `<p>${esc(x.st)}</p>`)}`;
  else if (x && EN) body = `
      ${e ? sec('ex', UI.secEx, `<p>${esc(e.ex)}</p>`) : ''}
      ${sec('w', UI.secW, `<div class="words">${x.w.map((w, i) => `<button data-w="${i}"><b>${esc(w[0])}</b><i>${esc(w[1])}</i>${e ? `<span class="wm">${esc(e.w[i])}</span>` : ''}</button>`).join('')}</div>`)}
      ${sec('s', UI.secS, `<p class="zh">${esc(x.s)}</p>${e ? `<p class="tr">${esc(e.s)}</p>` : ''}`)}
      ${e ? sec('st', UI.secSt, `<p>${esc(e.st)}</p>`) : ''}`;
  else body = `<div class="sec"><button class="speak" data-say="nocontent" aria-label="${UI.listen}">${SPK}</button><div><p>${esc(P.nocontent)}</p></div></div>`;
  const meaning = x && (EN || S.en) ? `<div class="${EN ? 'gloss' : 'en'}">${EN ? '' : 'English: '}${esc(x.en)}</div>` : '';
  $('#sheet').innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(c)}">
    <div class="hero"><div class="bigc" id="bigc">${esc(c)}</div><div>
      ${x ? `<div class="py">${esc(x.py)}</div>${meaning}<div class="pic" aria-hidden="true">${esc(x.pic)}</div>` : ''}
      <div class="acts"><button data-say="name">${UI.again}</button><button class="alt" id="anim">${UI.how}</button></div></div></div>
    ${body}
    <div class="acts"><button id="doTrace">${UI.trace}</button><button class="alt" id="close">${UI.next}</button></div></div>`;
  $('#sheet').hidden = false; document.body.style.overflow = 'hidden';
  const ln = x ? lines(x) : { name: [{ text: c, lang: 'zh' }], nocontent: [{ text: c, lang: 'zh' }, phrase('nocontent')] };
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
  $('#sheet').onclick = ev => {
    const t = ev.target;
    if (t.id === 'sheet' || t.closest('#close')) { closeCard(); clearBoard(); return; }
    if (t.closest('#doTrace')) { closeCard(); openTracer(c); return; }
    if (t.closest('#anim')) { if (writer) writer.animateCharacter(); return; }
    const w = t.closest('[data-w]'); if (w) return play(ln.w[+w.dataset.w]);
    const k = t.closest('[data-say]'); if (k) play(ln[k.dataset.say], k.classList.contains('speak') ? k : null);
  };
  play(x ? [...ln.name, ...ln.ex] : ln.nocontent);
}
function closeCard() { $('#sheet').hidden = true; document.body.style.overflow = ''; stop(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#sheet').hidden) closeCard(); if (!$('#tracer').hidden) closeTracer(); } });

/* ---------- tracing practice (HanziWriter quiz) ---------- */
function openTracer(c) {
  const size = Math.floor(Math.min(innerWidth * 0.86, innerHeight * 0.58, 460));
  $('#tracer').innerHTML = `<div class="tracebox" role="dialog" aria-modal="true" aria-label="${esc(UI.traceTitle(c))}">
    <div class="ask"><span>${esc(UI.traceTitle(c))}</span></div>
    <div id="traceTarget" style="width:${size}px;height:${size}px"></div>
    <div class="acts"><button id="tShow">${UI.how}</button><button class="alt" id="tAgain">${UI.traceAgain}</button><button class="alt" id="tDone">${UI.traceDone}</button></div></div>`;
  $('#tracer').hidden = false; document.body.style.overflow = 'hidden';
  let writer = null;
  const start = () => writer && writer.quiz({ leniency: 1.6, showHintAfterMisses: 2, onComplete: () => { toast(UI.great); say('great'); } });
  hanziWriter().then(HW => {
    writer = HW.create('traceTarget', c, {
      width: size, height: size, padding: size * 0.06, showCharacter: false, showOutline: true, outlineColor: 'rgba(255,255,255,.28)',
      strokeColor: '#ffffff', drawingColor: '#ffffff', drawingWidth: Math.max(10, size * 0.04), highlightColor: '#ffd23f', delayBetweenStrokes: 250,
      onLoadCharDataSuccess: start, onLoadCharDataError: () => { $('#traceTarget').textContent = UI.hwFail; },
    });
  }).catch(() => { $('#traceTarget').textContent = UI.hwOffline; });
  play([phrase('trace'), { text: c, lang: 'zh' }]);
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
  v.innerHTML = `<div class="big">${UI.boxTitle(S.seen.length)}</div>` +
    (S.seen.length ? `<div class="grid">${S.seen.map(c => `<button data-c="${esc(c)}" aria-label="${esc(c)}">${esc(c)}<i>${UI.looked(S.cnt[c] || 1)}</i></button>`).join('')}</div>`
      : `<div class="empty">${UI.boxEmpty}</div>`) +
    `<details class="all"><summary>${UI.allChars(C.length)}</summary><div class="allgrid">${C.map(x => `<button data-c="${esc(x.c)}" aria-label="${esc(x.c)}">${esc(x.c)}</button>`).join('')}</div></details>`;
  v.onclick = e => { const b = e.target.closest('[data-c]'); if (b) openCard(b.dataset.c); };
}

/* ---------- listening game ---------- */
let G = null;
const shuf = a => a.map(v => [Math.random(), v]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
function renderGame() {
  const v = $('#v-game');
  const mine = S.seen.map(c => byC.get(c)).filter(Boolean);
  if (!G) {
    v.innerHTML = `<div class="big">${UI.gameTitle}</div><p>${UI.gameIntro(mine.length >= 4)}</p><button class="pill" id="go">${UI.go}</button><span class="stars">⭐ × ${S.stars}</span>`;
    $('#go').onclick = nextQ; return;
  }
  v.innerHTML = `<div class="ask"><button class="speak" id="again" aria-label="${UI.again}">${SPK}</button><span>${UI.whichOne}</span></div>
    <div class="opts">${G.o.map(x => `<button data-c="${esc(x.c)}" aria-label="${UI.option}">${esc(x.c)}</button>`).join('')}</div>
    <button class="pill" id="next">${UI.nextQ}</button><span class="stars">⭐ × ${S.stars}</span>`;
  $('#again').onclick = e => ask(e.currentTarget); $('#next').onclick = nextQ;
  v.querySelector('.opts').onclick = e => {
    const b = e.target.closest('button'); if (!b || G.done) return;
    if (b.dataset.c === G.t.c) {
      b.classList.add('ok'); G.done = true; S.stars++; save(); v.querySelector('.stars').textContent = '⭐ × ' + S.stars;
      play([phrase('right'), ...lines(G.t).name]);
    } else { b.classList.add('no'); play([phrase('retry'), ...lines(G.t).q]); }
  };
}
function ask(btn) { play(lines(G.t).q, btn); }
function nextQ() {
  const mine = S.seen.map(c => byC.get(c)).filter(Boolean);
  const pool = mine.length >= 4 ? mine : C.slice(0, 60);
  const t = shuf(pool)[0];
  // distractors come from the same pool so a beginner isn't shown hard characters
  const from = pool.length >= 4 ? pool : C.slice(0, 100);
  const others = shuf(from.filter(x => x !== t)).slice(0, 3);
  G = { t, o: shuf([t, ...others]), done: false }; renderGame(); ask();
}

/* ---------- parents (this page stays bilingual: grown-ups may read either) ---------- */
function renderParent() {
  const v = $('#v-parent');
  const vsel = (lang, id, label) => {
    const vs = voiceList(lang), cur = currentVoice(lang);
    return vs.length ? `<div class="row"><span>${label}</span><select id="${id}" aria-label="${label}">${vs.map(x => `<option${cur && x.name === cur.name ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : '';
  };
  const unk = (S.unk || []).filter(u => /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(u));
  const t = EN ? {
    h: 'For grown-ups', lang: 'Explanation language', langNote: 'Children write Chinese characters either way. In English mode, meanings, stories and instructions are in English, and the characters, words and sentences are still read aloud in Mandarin.',
    share: 'Shareable English link', sound: 'Sound', rate: 'Speaking speed', vzh: 'Mandarin voice (backup)', ven: 'English voice (backup)', test: 'Test',
    soundNote: 'Recorded audio is used when available; otherwise the device’s built-in voices read aloud. On iPad, download an “Enhanced” or “Premium” voice in Settings → Accessibility → Spoken Content → Voices for a much more natural sound (one for Chinese, one for English).',
    gg: 'Use Google handwriting recognition', ggNote: 'Most accurate. Your child’s pen strokes (just coordinates, nothing personal) are sent to Google. When off, recognition runs on this device and is less accurate.',
    unk: 'Characters your child wrote that the app didn’t know', unkNote: 'Saved when your child taps “None of these”. Newest first.', unkNone: 'None yet.',
    about: 'About', aboutNote: n => `${n} characters have explanations and stories. Other characters can still be recognized, with stroke order and tracing.`, privacy: 'The treasure box, stars and settings stay in this browser on this device. Nothing is uploaded.',
    reset: 'Clear treasure box, stars and history', resetBtn: 'Clear', confirm: 'Tap again to confirm', done: 'Cleared',
  } : {
    h: '给家长', lang: '讲解语言', langNote: '孩子都是写中文字。选英文时，意思、小故事和提示用英文讲，字、词语和句子还是用普通话念。',
    share: '英文版分享链接', sound: '声音', rate: '说话速度', vzh: '备用普通话声音', ven: '备用英文声音', test: '试听',
    soundNote: '有录好的声音时会先用录音；没有录音的字，用设备自带的朗读。iPad 上可以去「设置 → 辅助功能 → 朗读内容 → 声音 → 中文」下载“婷婷”或“莉莉”的增强版，朗读会自然很多。',
    gg: '使用 Google 手写识别', ggNote: '认得最准。孩子写的笔画会发给 Google 识别，不包含任何个人信息。关掉后只在本机识别，准确度会低一些。',
    unk: '孩子写了、但还不认识的字', unkNote: '孩子点了“都不是”的字，最新的在前面。', unkNone: '还没有。孩子点“都不是”的时候，写的字会存在这里。',
    about: '关于', aboutNote: n => `现在有 ${n} 个字配了讲解和小故事；别的字也能认出来，可以看笔顺、描红。`, privacy: '字宝箱、星星和设置只存在这台设备的浏览器里，不会上传。',
    reset: '清空字宝箱、星星和记录', resetBtn: '清空', confirm: '再点一次确认', done: '已清空',
  };
  const enLink = location.origin + location.pathname + '?lang=en';
  v.innerHTML = `<div class="big">${t.h}</div>
  <div class="panel"><h3>${t.lang}</h3>
    <div class="seg" role="radiogroup" aria-label="${t.lang}"><button role="radio" data-lang="zh" aria-checked="${!EN}">中文</button><button role="radio" data-lang="en" aria-checked="${EN}">English</button></div>
    <p>${t.langNote}</p><p>${t.share}：<code>${esc(enLink)}</code></p></div>
  <div class="panel"><h3>${t.sound}</h3>
    <div class="row"><span>${t.rate}</span><input type="range" id="rate" min="0.6" max="1.1" step="0.05" value="${S.rate}" aria-label="${t.rate}"></div>
    ${vsel('zh', 'vzh', t.vzh)}${EN ? vsel('en', 'ven', t.ven) : ''}
    <div class="row"><span>${t.test}</span><button class="speak" id="test" aria-label="${t.test}">${SPK}</button></div>
    <p>${t.soundNote}</p></div>
  ${EN ? '' : `<div class="panel"><div class="row"><span><b>显示英文提示</b><br><small>字卡上加一行英文</small></span><button class="sw" id="en" role="switch" aria-checked="${S.en}" aria-label="显示英文提示"></button></div></div>`}
  <div class="panel"><div class="row"><span><b>${t.gg}</b><br><small>${t.ggNote}</small></span><button class="sw" id="gg" role="switch" aria-checked="${S.google !== false}" aria-label="${t.gg}"></button></div></div>
  <div class="panel"><h3>${t.unk}</h3>${unk.length ? `<p>${t.unkNote}</p><div class="unk">${unk.map(u => `<img src="${u}" alt="">`).join('')}</div>` : `<p>${t.unkNone}</p>`}</div>
  <div class="panel"><h3>${t.about}</h3><p>${t.aboutNote(C.length)}</p><p>${t.privacy}</p>
    <div class="row"><span>${t.reset}</span><button class="pill" id="reset" style="min-height:48px;font-size:18px">${t.resetBtn}</button></div></div>`;
  v.querySelectorAll('[data-lang]').forEach(b => (b.onclick = () => {
    if (b.dataset.lang === L) return;
    S.lang = b.dataset.lang; save();
    if (new URLSearchParams(location.search).get('lang') || /^#(en|zh)$/.test(location.hash)) location.href = location.pathname + '?lang=' + S.lang;
    else location.reload();
  }));
  $('#rate').oninput = e => { S.rate = +e.target.value; save(); };
  $('#test').onclick = e => play([phrase('test')], e.currentTarget);
  if ($('#vzh')) $('#vzh').onchange = e => { setVoice('zh', e.target.value); play([{ text: '小猫在沙发上睡大觉。', lang: 'zh' }]); };
  if ($('#ven')) $('#ven').onchange = e => { setVoice('en', e.target.value); play([{ text: 'The little cat is napping on the sofa.', lang: 'en' }]); };
  if ($('#en')) $('#en').onclick = e => { S.en = !S.en; save(); e.currentTarget.setAttribute('aria-checked', S.en); };
  $('#gg').onclick = e => { S.google = S.google === false; save(); e.currentTarget.setAttribute('aria-checked', S.google); if (!S.google) loadHanziLookup().catch(() => {}); };
  let armed = false;
  $('#reset').onclick = e => { if (!armed) { armed = true; e.target.textContent = t.confirm; return; } S.seen = []; S.cnt = {}; S.stars = 0; S.unk = []; save(); G = null; e.target.textContent = t.done; };
}

/* ---------- start ---------- */
(async () => {
  try {
    const jobs = [fetch('data/chars.json').then(r => r.json()), fetch(EN ? 'data/phrases_en.json' : 'data/phrases.json').then(r => r.json())];
    if (EN) jobs.push(fetch('data/chars_en.json').then(r => (r.ok ? r.json() : [])).catch(() => []));
    const [c, p, en] = await Promise.all(jobs);
    C = c; P = p; byC = new Map(C.map(x => [x.c, x])); E = new Map((en || []).map(x => [x.c, x]));
  } catch (e) { P = { start: EN ? 'Write a character on the board!' : '在黑板上写字吧！' }; toast(UI.loadFail); }
  showCands([]);
  if (S.google === false) loadHanziLookup().catch(() => {});
  else setTimeout(() => { if ('requestIdleCallback' in window) requestIdleCallback(() => hanziWriter().catch(() => {})); }, 2000);
  if (hasTTS) setTimeout(pickVoice, 500);
})();
