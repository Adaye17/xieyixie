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


def ssml(parts, voice, style, rate):
    body = ''.join(p if isinstance(p, Raw) else escape(p) for p in parts)
    inner = f'<prosody rate="{rate}">{body}</prosody>'
    if style:
        inner = f'<mstts:express-as style="{style}">{inner}</mstts:express-as>'
    return ('<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="zh-CN">'
            f'<voice name="{voice}">{inner}</voice></speak>')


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
    ap.add_argument('--voice', default='zh-CN-XiaoxiaoNeural')
    ap.add_argument('--style', default='cheerful', help='语气，比如 cheerful / gentle / affectionate；留空不用')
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
    chars = json.load(open(os.path.join(ROOT, 'data/chars.json'), encoding='utf-8'))
    phrases = json.load(open(os.path.join(ROOT, 'data/phrases.json'), encoding='utf-8'))
    jobs = []
    if not a.only:
        for k, t in phrases.items():
            jobs.append((os.path.join(AUDIO, 'common', k + '.mp3'), [t]))
    for x in chars:
        if a.only and x['c'] not in a.only: continue
        d = os.path.join(AUDIO, format(ord(x['c']), 'x'))
        for k, t in lines_for(x).items():
            parts = char_ssml_parts(t, x['c'], x['py'], not a.no_phoneme and k in ('name', 'q'))
            jobs.append((os.path.join(d, k + '.mp3'), parts))
    todo = [j for j in jobs if a.force or not os.path.exists(j[0])]
    print(f'共 {len(jobs)} 段，需要生成 {len(todo)} 段')
    for i, (path, parts) in enumerate(todo, 1):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        body = [p if isinstance(p, Raw) else escape(p) for p in parts]
        xml = ssml([Raw(''.join(body))], a.voice, a.style, a.rate)
        try:
            data = synth(key, region, xml)
        except RuntimeError as e:
            if any(isinstance(p, Raw) for p in parts):  # 拼音标注出错时，退回不标注
                data = synth(key, region, ssml([Raw(escape(''.join(str(p) if not isinstance(p, Raw) else re.sub('<[^>]+>', '', p) for p in parts)))], a.voice, a.style, a.rate))
            else:
                print('✗', path, e); continue
        open(path, 'wb').write(data)
        print(f'[{i}/{len(todo)}] {os.path.relpath(path, ROOT)}')
        if i % 25 == 0: write_manifest()
    write_manifest()


if __name__ == '__main__':
    main()
