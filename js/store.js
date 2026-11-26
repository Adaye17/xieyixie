// Per-device settings and progress, kept in localStorage (never sent anywhere).
const KEY = 'xieyixie.v1';
let data = {};
try { data = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
export const S = Object.assign({ seen: [], cnt: {}, rate: 0.85, stars: 0, en: false, unk: [], voice: '', google: true }, data);
export function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
