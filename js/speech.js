// Plays pre-generated audio (audio/<hex>/<key>.mp3) when it exists, otherwise falls back to the device's text-to-speech.
// Every spoken item has a language: 'zh' (Mandarin) or 'en' (English). An item may also have `parts`
// (several pieces in different languages, e.g. "This character is" + 猫) that TTS reads one by one
// when there is no recorded file.
import { S, save } from './store.js';

let manifest = { chars: {}, common: [] };
export const ready = fetch('audio/manifest.json', { cache: 'no-cache' })
  .then(r => (r.ok ? r.json() : null))
  .then(m => { if (m) manifest = { chars: m.chars || {}, common: m.common || [] }; })
  .catch(() => {});

export const hex = c => c.codePointAt(0).toString(16);
export const hasTTS = 'speechSynthesis' in window;

// Novelty voices on Apple devices that sound strange for children.
export const ODD = /eddy|flo\b|grandma|grandpa|reed|rocko|sandy|shelley|bells|bubbles|whisper|zarvox|bad news|good news|jester|organ|superstar|trinoids|wobble|cellos|boing|albert|bahh|fred|junior|ralph|kathy|hysterical|deranged|pipe|princess/i;
const all = () => (hasTTS ? speechSynthesis.getVoices() : []);
export const VOICES = {
  zh: {
    list: () => all().filter(v => (/^(zh|cmn)/i.test(v.lang) && !/HK|TW|yue/i.test(v.lang + v.name)) || /普通话|Mandarin/i.test(v.name)),
    rank: v => {
      let r = 0;
      if (/zh[-_]CN|cmn/i.test(v.lang)) r += 20;
      if (/xiaoxiao|xiaoyi|晓晓|晓伊/i.test(v.name)) r += 60;
      if (/natural|online|premium|enhanced|高品质|优化/i.test(v.name)) r += 40;
      if (/google/i.test(v.name)) r += 30;
      if (/tingting|婷婷|lili|莉莉|yu-?shu|语舒|meijia|huihui|yaoyao/i.test(v.name)) r += 25;
      return r;
    },
    key: 'voice', lang: 'zh-CN',
  },
  en: {
    list: () => all().filter(v => /^en/i.test(v.lang)),
    rank: v => {
      let r = 0;
      if (/en[-_]US/i.test(v.lang)) r += 20;
      if (/aria|jenny|ava|emma|ana\b/i.test(v.name)) r += 50;
      if (/natural|online|premium|enhanced/i.test(v.name)) r += 40;
      if (/google us english/i.test(v.name)) r += 35;
      if (/samantha|allison|susan|zoe|nicky/i.test(v.name)) r += 25;
      return r;
    },
    key: 'voiceEn', lang: 'en-US',
  },
};
const chosen = { zh: null, en: null };
export function pickVoice() {
  for (const k of ['zh', 'en']) {
    const V = VOICES[k], vs = V.list().filter(v => !ODD.test(v.name));
    chosen[k] = (S[V.key] && vs.find(v => v.name === S[V.key])) || vs.sort((a, b) => V.rank(b) - V.rank(a))[0] || null;
  }
}
export const voiceList = lang => VOICES[lang].list().filter(v => !ODD.test(v.name)).sort((a, b) => VOICES[lang].rank(b) - VOICES[lang].rank(a));
export const currentVoice = lang => chosen[lang];
export function setVoice(lang, name) { S[VOICES[lang].key] = name; save(); pickVoice(); }
if (hasTTS) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

let token = 0;
let audioEl = null;
export function stop() {
  token++;
  if (audioEl) { audioEl.pause(); audioEl = null; }
  if (hasTTS) try { speechSynthesis.cancel(); } catch (e) {}
  document.querySelectorAll('.speak.playing').forEach(b => b.classList.remove('playing'));
}

function fileFor(item) {
  if (item.common) return manifest.common.includes(item.common) ? `audio/common/${item.common}.mp3` : null;
  if (item.c && item.key) {
    const keys = manifest.chars[hex(item.c)];
    return keys && keys.includes(item.key) ? `audio/${hex(item.c)}/${item.key}.mp3` : null;
  }
  return null;
}
function playFile(url, my) {
  return new Promise(res => {
    const a = new Audio(url); audioEl = a;
    a.playbackRate = Math.max(0.75, Math.min(1.25, S.rate / 0.9));
    a.onended = a.onerror = () => res(true);
    a.play().catch(() => res(false));
    const t = setInterval(() => { if (my !== token) { clearInterval(t); a.pause(); res(true); } }, 200);
    a.addEventListener('ended', () => clearInterval(t));
  });
}
function speakTTS(text, lang, my) {
  return new Promise(res => {
    if (!hasTTS || my !== token || !text) return res();
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = VOICES[lang].lang; if (chosen[lang]) u.voice = chosen[lang]; u.rate = S.rate;
      u.onend = u.onerror = () => res();
      speechSynthesis.speak(u);
      setTimeout(res, 1500 + text.length * (lang === 'zh' ? 450 : 120)); // safety net: some browsers never fire onend
    } catch (e) { res(); }
  });
}

// English text may mention Chinese characters (e.g. "the right side 苗 sounds like a meow").
// Read those pieces with the Mandarin voice so neither voice stumbles.
function splitMixed(parts) {
  const out = [];
  for (const p of parts) {
    if ((p.lang || 'zh') !== 'en' || !/[\u3400-\u9fff]/.test(p.text || '')) { out.push(p); continue; }
    for (const m of p.text.matchAll(/([\u3400-\u9fff]+)|([^\u3400-\u9fff]+)/g)) {
      const t = m[0].replace(/^[\s“”"「」]+|[\s“”"「」]+$/g, '');
      if (t && /[\p{L}\p{N}]/u.test(t)) out.push({ text: t, lang: m[1] ? 'zh' : 'en' });
    }
  }
  return out;
}

// items: [{text, lang?, c?, key?, parts?} | {text, lang?, common}] — played one after another; a new call interrupts the old one.
export async function play(items, btn) {
  stop();
  const my = token;
  if (btn) btn.classList.add('playing');
  for (const it of items) {
    if (my !== token) break;
    const f = fileFor(it);
    let ok = false;
    if (f) ok = await playFile(f, my);
    if (!ok) for (const p of splitMixed(it.parts || [{ text: it.text, lang: it.lang }])) {
      if (my !== token) break;
      await speakTTS(p.text, p.lang || 'zh', my);
    }
  }
  if (btn && my === token) btn.classList.remove('playing');
}
