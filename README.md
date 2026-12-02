# 写一写 · 认一认

给小朋友的识字网页：读书遇到不认识的字，照着写在小黑板上，就能听到这个字的读音、意思、词语、句子和一个好记的小故事。手机、平板、电脑都能用，可以“添加到主屏幕”当 App 用。

- 800 个常用字配了讲解（`data/chars.json`）；别的字也能认出来，可以看笔顺、描红
- 手写识别三层：Google 手写识别 → HanziLookup（开源，在浏览器里识别）→ 本地比形状（离线也能用）
- 笔顺动画和描红：Hanzi Writer
- 声音：优先播放提前生成的录音（`audio/`），没有录音时用设备自带的朗读
- 字宝箱、听音选字游戏、家长设置；所有记录只存在本机浏览器里
- **英文版**：给不会中文的孩子。孩子照样写中文字，意思、小故事、提示都用英文讲，字、词语和句子用普通话念（适合在海外学中文的孩子）

## 英文版

- 打开 `你的网址/?lang=en` 就是英文版，可以直接把这个链接发给别人；也可以在“给家长 / For grown-ups”里切换。
- 英文内容在 `data/src_en/*.json`，合并后是 `data/chars_en.json`（`tools/build_data.py` 会一起处理）。格式：
  ```json
  {"c":"猫","ex":"英文解释","w":["kitten","kitty","panda"],"s":"例句的英文翻译","st":"英文小故事"}
  ```
  `w` 是三个中文词语各自的英文意思（顺序和中文一样）。英文里可以出现汉字（比如讲偏旁时写“the right side 苗”），朗读时会自动换成普通话声音；但不要写拼音，英文声音念不好。
- 字卡上：大字、拼音、英文意思、图；词语显示中文 + 拼音 + 英文；句子显示中文 + 英文翻译。点喇叭先用普通话念中文，再用英文解释。

## 在自己电脑上试

这是纯静态网页，不需要安装任何东西，但要用一个本地服务器打开（直接双击 `index.html` 不行）：

```bash
cd xieyixie
python3 -m http.server 8000
# 浏览器打开 http://localhost:8000
```

## 发布到 GitHub Pages（免费，得到一个可以分享的网址）

1. 在 GitHub 新建一个仓库，比如 `xieyixie`，把这个文件夹里的所有文件推上去：
   ```bash
   cd xieyixie
   git remote add origin https://github.com/你的用户名/xieyixie.git
   git push -u origin main
   ```
2. 仓库页面 → Settings → Pages → Source 选 “Deploy from a branch”，Branch 选 `main`、`/ (root)`，保存。
3. 等一两分钟，网址就是 `https://你的用户名.github.io/xieyixie/`。

也可以用 Netlify / Vercel / Cloudflare Pages，直接把整个文件夹拖上去就行，不需要构建命令。

## 生成高质量语音（微软 Azure）

1. 在 [Azure 门户](https://portal.azure.com) 创建 “Speech（语音服务）” 资源，记下 Key 和 Region。
2. 运行：
   ```bash
   export AZURE_SPEECH_KEY=你的key
   export AZURE_SPEECH_REGION=eastus
   python3 tools/gen_audio.py
   ```
3. 生成的 mp3 在 `audio/` 里，`audio/manifest.json` 会自动更新。把它们一起提交、发布即可。

默认中文版、英文版一起生成（`--lang both`）。只要中文版用 `--lang zh`；只要英文版用 `--lang en`（英文版也会生成它要用的中文词语、句子录音）。英文声音默认 `en-US-JennyNeural`，可以用 `--en-voice en-US-AnaNeural`（童声）等替换。英文版里“这个字是 X”这种中英混合的句子，会在一段录音里自动切换英文和普通话两个声音。

说明：
- 默认声音是 `zh-CN-XiaoxiaoNeural`，语气 `cheerful`，语速 -10%。可以用 `--voice`、`--style`、`--rate` 换，比如 `--voice zh-CN-XiaoyiNeural`。先用 `--only 猫狗鱼` 生成几个字试听，满意了再全部生成。
- “这个字念X”和游戏里“哪个是X”这两句会给字标上拼音，保证多音字（长、好、乐……）念对。
- 免费档（F0）每分钟只能请求 20 次，中文版 800 个字约 6,400 段（英文版再加约 6,400 段），大约要 5 个多小时；脚本会自动等待，中断后再运行会接着生成。付费档（S0）快很多，800 个字的文字总共约 12 万字，费用大约 2 美元。
- 中文版音频大约 100–150 MB，两个版本都生成大约 250 MB。GitHub Pages 可以放，但仓库会变大；也可以只先生成最常用的几百个字。

## 修改或增加字

字的内容在 `data/src/*.json`，每个字一条：

```json
{"c":"猫","py":"māo","en":"cat","pic":"🐱",
 "ex":"一句五岁能听懂的解释",
 "w":[["小猫","xiǎo māo"],["猫咪","māo mī"],["熊猫","xióng māo"]],
 "s":"一个包含这个字的句子。",
 "st":"一个好笑、好记的小故事"}
```

改完运行：

```bash
python3 tools/build_data.py
```

它会把所有文件合并成 `data/chars.json`，并检查常见错误（词语里没有这个字、句子里没有这个字、拼音没有声调、重复等）。改过的字要重新生成语音：`python3 tools/gen_audio.py --force --only 猫`。

`data/src/target.txt` 是目标字表，`build_data.py` 会告诉你还差哪些字。

**内容审核**：800 个字的讲解是 AI 写的，已经自动检查过格式和拼音，但正式公开前，最好请懂中文的家长或老师通读一遍，特别注意：多音字的读音、给孩子讲的字形故事（有些是真实的字源，有些只是帮助记忆的说法）、个别 emoji 在旧设备上可能显示不出来。

## 文件结构

```
index.html            页面
css/app.css           样式（手机竖屏时导航在底部，平板横屏左右两栏）
js/app.js             主要逻辑：黑板、字卡、描红、字宝箱、游戏、家长页
js/recognizer.js      手写识别（三层）
js/speech.js          声音播放（录音优先，朗读兜底）
js/store.js           本机存储
data/chars.json       合并后的字库（由 tools/build_data.py 生成）
data/phrases.json     通用提示语
data/src/             字库源文件
audio/                生成的语音 + manifest.json
tools/build_data.py   合并、检查字库
tools/gen_audio.py    生成 Azure 语音
```

## 上线前需要知道的

- **Google 手写识别不是官方公开服务**（它是 Google 输入法用的接口），免费、准确，但没有服务保证，将来可能失效或限流。失效时网页会自动改用 HanziLookup 和本地识别，功能不会坏，只是准确度下降。如果用户多了，建议换成有正式服务保证的识别（比如 MyScript），或者自己训练一个模型。
- **隐私**：开着 Google 识别时，孩子写的笔画（只有坐标，没有任何个人信息）会发给 Google。家长可以在“给家长”里关掉。如果要在美国面向儿童正式推广，请了解 COPPA（儿童网络隐私保护法）的要求，并写一份隐私说明。
- **第三方库**从 jsDelivr CDN 加载：Hanzi Writer（固定 3.5 版）、HanziLookupJS（GitHub master 分支）。正式上线建议把 HanziLookupJS 的 `hanzilookup.min.js` 和 `mmah.json` 下载到 `vendor/`，改 `js/recognizer.js` 里的两个地址，避免上游变动。使用前请查看这些库和笔顺数据（Make Me a Hanzi）各自的许可协议。
- **iPhone / iPad**：第一次播放声音必须由点击触发，这是系统限制，页面已经按这个处理。
- 还没做：离线缓存（Service Worker）、多孩子账号、跨设备同步。
