// Plays pre-generated audio (audio/<hex>/<key>.mp3) when it exists, otherwise falls back to the device's text-to-speech.
import { S, save } from './store.js';

let manifest = { chars: {}, common: [] };
export const ready = fetch('audio/manifest.json', { cache: 'no-cache' })
  .then(r => (r.ok ? r.json() : null))
  .then(m => { if (m) manifest = { chars: m.chars || {}, common: m.common || [] }; })
  .catch(() => {});

export const hex = c => c.codePointAt(0).toString(16);
export const hasTTS = 'speechSynthesis' in window;

// Novelty voices on Apple devices that sound strange for children.
export const ODD = /eddy|flo\b|grandma|grandpa|reed|rocko|sandy|shelley|bells|bubbles|whisper|zarvox|bad news|good news|jester|organ|superstar|trinoids|wobble|cellos|boing|albert|bahh/i;
export function zhVoices() {
  if (!hasTTS) return [];
  return speechSynthesis.getVoices().filter(v => (/^(zh|cmn)/i.test(v.lang) && !/HK|TW|yue/i.test(v.lang + v.name)) || /普通话|Mandarin/i.test(v.name));
}
export function rankVoice(v) {
  let r = 0;
  if (/zh[-_]CN|cmn/i.test(v.lang)) r += 20;
  if (/xiaoxiao|xiaoyi|晓晓|晓伊/i.test(v.name)) r += 60;
  if (/natural|online|premium|enhanced|高品质|优化/i.test(v.name)) r += 40;
  if (/google/i.test(v.name)) r += 30;
  if (/tingting|婷婷|lili|莉莉|yu-?shu|语舒|meijia|huihui|yaoyao/i.test(v.name)) r += 25;
  if (ODD.test(v.name)) r -= 200;
  return r;
}
let voice = null;
export function pickVoice() {
  const vs = zhVoices().filter(v => !ODD.test(v.name));
  voice = (S.voice && vs.find(v => v.name === S.voice)) || vs.sort((a, b) => rankVoice(b) - rankVoice(a))[0] || null;
  return voice;
}
export const currentVoice = () => voice;
if (hasTTS) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
export function setVoice(name) { S.voice = name; save(); pickVoice(); }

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
function speakTTS(text, my) {
  return new Promise(res => {
    if (!hasTTS || my !== token) return res();
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN'; if (voice) u.voice = voice; u.rate = S.rate;
      u.onend = u.onerror = () => res();
      speechSynthesis.speak(u);
      setTimeout(res, 1500 + text.length * 450); // safety net: some browsers never fire onend
    } catch (e) { res(); }
  });
}

// items: [{text, c?, key?} | {text, common}] — played one after another; a new call interrupts the old one.
export async function play(items, btn) {
  stop();
  const my = token;
  if (btn) btn.classList.add('playing');
  for (const it of items) {
    if (my !== token) break;
    const f = fileFor(it);
    let ok = false;
    if (f) ok = await playFile(f, my);
    if (!ok && my === token) await speakTTS(it.text, my);
  }
  if (btn && my === token) btn.classList.remove('playing');
}
