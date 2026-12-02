#!/usr/bin/env python3
"""合并并检查字的内容：data/src/*.json -> data/chars.json

用法：python3 tools/build_data.py
每个字的格式：
  {"c":"猫","py":"māo","en":"cat","pic":"🐱","ex":"意思","w":[["小猫","xiǎo māo"],...3个],"s":"句子","st":"小故事"}
"""
import json, glob, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TONE = re.compile(r'[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]')
target = open(os.path.join(ROOT, 'data/src/target.txt'), encoding='utf-8').read().strip()
out, seen, problems = [], set(), []
for f in sorted(glob.glob(os.path.join(ROOT, 'data/src/*.json'))):
    for d in json.load(open(f, encoding='utf-8')):
        c = d.get('c', '')
        where = f'{os.path.basename(f)} {c}'
        for k in ('c', 'py', 'en', 'pic', 'ex', 'w', 's', 'st'):
            if not d.get(k): problems.append(f'{where}: 缺少 {k}')
        if c in seen: problems.append(f'{where}: 重复'); continue
        if len(d.get('w', [])) != 3: problems.append(f'{where}: 词语不是 3 个')
        for w in d.get('w', []):
            if len(w) != 2 or c not in w[0]: problems.append(f'{where}: 词语 {w} 里没有这个字')
        if c not in d.get('s', ''): problems.append(f'{where}: 句子里没有这个字')
        if not TONE.search(d.get('py', '')) and d.get('py') not in ('de', 'le', 'ma', 'ne', 'ba', 'a', 'zhe', 'men', 'me', 'ya', 'o'):
            problems.append(f'{where}: 拼音没有声调 {d.get("py")}')
        seen.add(c); out.append(d)
json.dump(out, open(os.path.join(ROOT, 'data/chars.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
missing = [c for c in target if c not in seen]
print(f'已写好 {len(out)} 个字；目标 {len(target)} 个，还差 {len(missing)} 个')
if missing: print('还没写的：' + ''.join(missing))
extra = [c for c in seen if c not in target]
if extra: print('目标表以外的字：' + ''.join(extra))

# ---- English explanations: data/src_en/*.json -> data/chars_en.json ----
# 格式：{"c":"猫","ex":"...","w":["kitten","kitty","panda"],"s":"英文翻译","st":"英文小故事"}
# 英文里提到汉字没关系（朗读时会自动换成普通话声音），但不要写拼音，英文声音念不好。
en_out, en_seen = [], set()
zh = {d['c']: d for d in out}
for f in sorted(glob.glob(os.path.join(ROOT, 'data/src_en/*.json'))):
    for d in json.load(open(f, encoding='utf-8')):
        c = d.get('c', ''); where = f'{os.path.basename(f)} {c}'
        if c not in zh: problems.append(f'{where}: 中文字库里没有这个字'); continue
        if c in en_seen: problems.append(f'{where}: 重复'); continue
        for k in ('ex', 'w', 's', 'st'):
            if not d.get(k): problems.append(f'{where}: 缺少 {k}')
        if len(d.get('w', [])) != 3: problems.append(f'{where}: 词语解释不是 3 个')
        for k in ('ex', 's', 'st'):
            if TONE.search(d.get(k, '')): problems.append(f'{where}: {k} 里有拼音，英文声音念不好')
        en_seen.add(c); en_out.append(d)
if en_out:
    json.dump(en_out, open(os.path.join(ROOT, 'data/chars_en.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f'英文讲解：已写好 {len(en_out)} 个字，还差 {len(out) - len(en_out)} 个')
    miss = [c for c in zh if c not in en_seen]
    if miss: print('还没写英文的：' + ''.join(miss))
for p in problems: print('⚠', p)
sys.exit(1 if problems else 0)
