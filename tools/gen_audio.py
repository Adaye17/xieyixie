#!/usr/bin/env python3
"""用微软 Azure 语音服务，把每个字的讲解提前生成成 mp3。

准备：
  1. 在 Azure 门户创建一个 “Speech（语音服务）” 资源，记下 Key 和 Region（比如 eastus）。
  2. 设置环境变量：
       export AZURE_SPEECH_KEY=你的key
       export AZURE_SPEECH_REGION=eastus
运行：
  python3 tools/gen_audio.py                 # 生成全部（已经生成过的会跳过，可以随时中断、再接着跑）
  python3 tools/gen_audio.py --only 猫狗      # 只生成这几个字
  python3 tools/gen_audio.py --voice zh-CN-XiaoyiNeural --style gentle
  python3 tools/gen_audio.py --force --only 猫   # 改了内容后重新生成

只用到 Python 自带的库，不需要安装别的东西。
免费档（F0）每分钟只能请求 20 次，全部 800 个字大约要跑 5 个多小时；
付费档（S0）快得多，800 个字的全部文字加起来大约 12 万字，费用大约 2 美元。
"""
import argparse, json, os, re, sys, time, urllib.request, urllib.error
from xml.sax.saxutils import escape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AUDIO = os.path.join(ROOT, 'audio')
TONES = {'ā': ('a', 1), 'á': ('a', 2), 'ǎ': ('a', 3), 'à': ('a', 4), 'ē': ('e', 1), 'é': ('e', 2), 'ě': ('e', 3), 'è': ('e', 4),
         'ī': ('i', 1), 'í': ('i', 2), 'ǐ': ('i', 3), 'ì': ('i', 4), 'ō': ('o', 1), 'ó': ('o', 2), 'ǒ': ('o', 3), 'ò': ('o', 4),
         'ū': ('u', 1), 'ú': ('u', 2), 'ǔ': ('u', 3), 'ù': ('u', 4), 'ǖ': ('v', 1), 'ǘ': ('v', 2), 'ǚ': ('v', 3), 'ǜ': ('v', 4), 'ü': ('v', 0)}


def sapi(py):
    """māo -> 'mao 1'（微软 SAPI 拼音格式，用来保证多音字念对）"""
    tone, out = 5, ''
    for ch in py.strip().split()[0]:
        if ch in TONES:
            base, t = TONES[ch]; out += base
            if t: tone = t
        else:
            out += ch
    return f'{out} {tone}'


def ssml_segments(segments, opts):
    """segments: [(lang, [parts...]), ...] -> one SSML document; each language gets its own voice."""
    xml = ''
    for lang, parts in segments:
        voice, style = (opts.voice, opts.style) if lang == 'zh' else (opts.en_voice, opts.en_style)
        body = ''.join(p if isinstance(p, Raw) else escape(p) for p in parts)
        inner = f'<prosody rate="{opts.rate}">{body}</prosody>'
        if style:
            inner = f'<mstts:express-as style="{style}">{inner}</mstts:express-as>'
        xml += f'<voice name="{voice}">{inner}</voice>'
    return ('<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="zh-CN">'
            + xml + '</speak>')


def split_en(text):
    """English text may mention Chinese characters; read those with the Mandarin voice."""
    segs = []
    for m in re.finditer(r'([\u3400-\u9fff]+)|([^\u3400-\u9fff]+)', text):
        t = m.group(0)
        lang = 'zh' if m.group(1) else 'en'
        if not t.strip(): continue
        if segs and segs[-1][0] == lang: segs[-1][1].append(t)
        else: segs.append((lang, [t]))
    return segs


def strip_tags(parts):
    return [re.sub('<[^>]+>', '', p) if isinstance(p, Raw) else p for p in parts]


class Raw(str):
    """已经是 SSML 的片段，不再转义"""


def char_ssml_parts(text, c, py, use_phoneme):
    # 把句子里单独念这个字的地方（“念X”“的X”“是X”）标上拼音，避免多音字念错
    if not use_phoneme:
        return [text]
    tag = Raw(f'<phoneme alphabet="sapi" ph="{sapi(py)}">{escape(c)}</phoneme>')
    parts, i = [], 0
    for m in re.finditer(re.escape(c) + r'(?=[，。？！])', text):
        parts.append(text[i:m.start()]); parts.append(tag); i = m.end()
    parts.append(text[i:])
    return parts


def synth(key, region, xml):
    url = f'https://{region}.tts.speech.microsoft.com/cognitiveservices/v1'
    req = urllib.request.Request(url, data=xml.encode('utf-8'), method='POST', headers={
        'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'xieyixie-audio'})
    for attempt in range(8):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 429 or e.code >= 500:
                wait = min(60, 4 * 2 ** attempt); print(f'   服务繁忙（{e.code}），等 {wait} 秒…'); time.sleep(wait); continue
            raise RuntimeError(f'HTTP {e.code}: {e.read()[:300]!r}')
        except urllib.error.URLError as e:
            time.sleep(5)
    raise RuntimeError('多次重试后仍然失败')


def lines_for(x):
    w0 = x['w'][0][0]
    out = {'name': f"这个字念{x['c']}，{w0}的{x['c']}。", 'ex': x['ex'], 's': x['s'], 'st': x['st'],
           'q': f"哪个是{x['c']}？{w0}的{x['c']}。"}
    for i, w in enumerate(x['w']):
        out[f'w{i}'] = w[0]
    return out


def en_lines(x, e, use_phoneme):
    """English-mode audio. Chinese words/sentences reuse the Mandarin files (w0..w2, s)."""
    c, gloss = x['c'], x['en'].split('·')[0].strip()
    tag = Raw(f'<phoneme alphabet="sapi" ph="{sapi(x["py"])}">{escape(c)}</phoneme>') if use_phoneme else c
    out = {
        'en_name': [('en', ['This character is']), ('zh', [tag]), ('en', [f'It means {gloss}.'])],
        'en_q': [('en', ['Can you find']), ('zh', [tag]), ('en', [f'It means {gloss}.'])],
    }
    if e:
        out['en_ex'] = split_en(e['ex']); out['en_s'] = split_en(e['s']); out['en_st'] = split_en(e['st'])
        for i, w in enumerate(e['w']):
            out[f'en_w{i}'] = split_en(w)
    return out


def write_manifest():
    chars, common = {}, []
    for d in sorted(os.listdir(AUDIO)):
        p = os.path.join(AUDIO, d)
        if not os.path.isdir(p): continue
        keys = sorted(f[:-4] for f in os.listdir(p) if f.endswith('.mp3'))
        if d == 'common': common = keys
        elif keys: chars[d] = keys
    json.dump({'chars': chars, 'common': common}, open(os.path.join(AUDIO, 'manifest.json'), 'w'), separators=(',', ':'))
    print(f'manifest：{len(chars)} 个字，{len(common)} 句通用语')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lang', default='both', choices=['zh', 'en', 'both'], help='生成中文版、英文版还是两个都要（英文版也要用到中文的词语和句子录音）')
    ap.add_argument('--voice', default='zh-CN-XiaoxiaoNeural', help='普通话声音')
    ap.add_argument('--style', default='cheerful', help='普通话语气，比如 cheerful / gentle / affectionate；留空不用')
    ap.add_argument('--en-voice', default='en-US-JennyNeural', help='英文声音，比如 en-US-AnaNeural（童声）、en-US-AvaNeural')
    ap.add_argument('--en-style', default='cheerful', help='英文语气；留空不用（不是每个声音都支持）')
    ap.add_argument('--rate', default='-10%')
    ap.add_argument('--only', default='', help='只生成这些字')
    ap.add_argument('--force', action='store_true', help='已经有的文件也重新生成')
    ap.add_argument('--no-phoneme', action='store_true', help='不标拼音（如果服务报 SSML 错误可以试试）')
    ap.add_argument('--manifest-only', action='store_true')
    a = ap.parse_args()
    os.makedirs(AUDIO, exist_ok=True)
    if a.manifest_only:
        return write_manifest()
    key, region = os.environ.get('AZURE_SPEECH_KEY'), os.environ.get('AZURE_SPEECH_REGION')
    if not key or not region:
        sys.exit('请先设置 AZURE_SPEECH_KEY 和 AZURE_SPEECH_REGION 环境变量（见文件开头的说明）')
    load = lambda f: json.load(open(os.path.join(ROOT, f), encoding='utf-8'))
    chars = load('data/chars.json')
    en_map = {e['c']: e for e in load('data/chars_en.json')} if os.path.exists(os.path.join(ROOT, 'data/chars_en.json')) else {}
    zh_on, en_on = a.lang in ('zh', 'both'), a.lang in ('en', 'both')
    jobs = []  # (path, [(lang, parts), ...])
    if not a.only:
        if zh_on:
            for k, t in load('data/phrases.json').items():
                jobs.append((os.path.join(AUDIO, 'common', k + '.mp3'), [('zh', [t])]))
        if en_on:
            for k, t in load('data/phrases_en.json').items():
                jobs.append((os.path.join(AUDIO, 'common', 'en_' + k + '.mp3'), split_en(t)))
    for x in chars:
        if a.only and x['c'] not in a.only: continue
        d = os.path.join(AUDIO, format(ord(x['c']), 'x'))
        for k, t in lines_for(x).items():
            if not zh_on and k not in ('s', 'w0', 'w1', 'w2'): continue  # English mode still reads these in Mandarin
            parts = char_ssml_parts(t, x['c'], x['py'], not a.no_phoneme and k in ('name', 'q'))
            jobs.append((os.path.join(d, k + '.mp3'), [('zh', parts)]))
        if en_on:
            for k, segs in en_lines(x, en_map.get(x['c']), not a.no_phoneme).items():
                jobs.append((os.path.join(d, k + '.mp3'), segs))
    todo = [j for j in jobs if a.force or not os.path.exists(j[0])]
    print(f'共 {len(jobs)} 段，需要生成 {len(todo)} 段')
    for i, (path, segs) in enumerate(todo, 1):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        try:
            data = synth(key, region, ssml_segments(segs, a))
        except RuntimeError as e:
            if any(isinstance(p, Raw) for _, parts in segs for p in parts):  # 拼音标注出错时，退回不标注
                try:
                    data = synth(key, region, ssml_segments([(l, strip_tags(p)) for l, p in segs], a))
                except RuntimeError as e2:
                    print('✗', path, e2); continue
            else:
                print('✗', path, e); continue
        open(path, 'wb').write(data)
        print(f'[{i}/{len(todo)}] {os.path.relpath(path, ROOT)}')
        if i % 25 == 0: write_manifest()
    write_manifest()


if __name__ == '__main__':
    main()
