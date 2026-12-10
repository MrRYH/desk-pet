# 🐱 桌面宠物（Desk Pet）

> 一只住在 Windows 桌面上、会跳舞的卡通小伙伴 🕺 真实轮廓点击 · 声音感知 · 消息提醒 · 互动动作 · 语音交互 · 情绪陪伴 · 使用时间统计 · 网络监控

透明悬浮窗口常驻桌面，既能陪聊解闷、跳舞逗乐，也能默默记录你的电脑使用时间（工作 / 游戏 / 娱乐 / 其他）与网络流量，做你的桌面小管家。

![功能预览](docs/feature-preview.png)

## ✨ 功能一览

| 功能 | 说明 |
|---|---|
| 🕺 跳舞卡通宠物 | 透明无边框、置顶悬浮在桌面上，CSS 动画实现跳舞 / 挥手 / 开心 / 打哈欠 / 睡觉 / 思考等状态 |
| 🖱 真实轮廓点击 | 只有点到身体 / 耳朵 / 手脚 / 尾巴等真实轮廓才响应；透明缝隙和轮廓外全部鼠标穿透，不会挡住下面窗口的点击 |
| 🎧 系统音频检测 | 通过 Windows 系统音频回环（loopback）检测当前正在播放的声音：音乐、QQ / 微信提示音、系统警告音 |
| 💃 听歌跳舞 | 检测到音乐输出自动进入律动模式，按识别到的 BPM 调整摇摆速度；音乐停止后自动退出 |
| 🐧 消息提醒 | 听到 QQ / 微信提示音（或窗口标题出现未读数）时提醒有新消息；支持「大气泡 / 小气泡 / 角落 Toast / 头顶徽标」四种样式 |
| ⚠️ 警告音惊吓 | 突然的高音量警告音会触发惊吓动画：跳起、闪红、睁大眼睛，并配一句“吓我一跳” |
| 🖱 互动动作 | 单击逗它、双击看它跳舞、按住拖拽移动（窗口实时跟随，位置记忆）、右键呼出功能条 |
| 🎤 语音交互 | 点 🎤 用中文说话，宠物语音回应（语音识别 + 语音合成）；识别不可用时自动降级为打字输入 |
| 💬 情绪对话 | 内置本地情绪话术引擎（问候 / 夸奖 / 安慰 / 休息提醒 / 冷笑话等，30+ 分类）；可接入 DeepSeek / 豆包 / OpenAI 大模型让回答更聪明 |
| 💗 情绪价值 | 心情值系统：心情好时自嗨跳舞，心情低落时主动求安慰；主动问候、鼓励、陪伴 |
| 🎵 自动跳舞 | 空闲时随机来一段即兴舞蹈；检测到音乐播放器（网易云 / QQ音乐 / Spotify / 酷狗）在前台或系统正在输出音乐时自动进入「音乐律动」模式，跟随节拍摇摆 |
| 🧭 自主提醒 | 久坐、游戏超时、喝水、护眼（20-20-20）、深夜休息、长时间无人陪伴时主动凑过来搭话 |
| 🎙 自定义声音 | 可在统计面板录制自己的声音作为宠物提示音（替代系统语音），随时试听 / 删除 |
| 🎚 多音色风格 | 提示音色可选「标准 / 温柔 / 欢快」三种风格，自动调节语速与音调 |
| ⏱ 使用时间统计 | 每 5 秒采样前台窗口，按进程名 / 窗口标题自动分类为工作、游戏、娱乐、其他 |
| 🌐 网络监控 | 实时上 / 下行速率、累计流量，带曲线图 |
| ⚙️ 统计面板 | 今日使用时长柱状图、应用使用排行、网络曲线、设置项 |

## 🚀 快速开始

### 📦 直接下载（无需安装 Node.js）

- **安装版**：下载 `desk-pet-0.2.0-setup-x64.exe`，双击运行安装向导，可自定义安装目录、创建桌面快捷方式。
- **便携版**：下载 `desk-pet-0.2.0-portable-x64.exe`，双击即可运行，绿色免安装。

> 下载地址见 [GitHub Releases](https://github.com/MrRYH/desk-pet/releases)。未做代码签名，Windows SmartScreen 若提示「未知发布者」，点击「更多信息 → 仍要运行」即可。

### 环境要求
- Windows 10 / 11
- [Node.js](https://nodejs.org/) 18+（推荐 LTS）

### 运行（开发模式）
```bash
cd desk-pet
npm install
npm start
```

### ⚠️ 项目路径含中文时，请改用 `start-windows.cmd`
Windows 上有一个坑：**如果 `electron.exe` 所在的路径含非 ASCII 字符（比如中文目录），系统托盘图标会注册失败**——`Tray` 对象创建正常、图标数据正常，但通知区域里什么都看不到（`tray.getBounds()` 返回全 0），日志里也只会看到一句自检提示。

如果你的项目路径含中文，先用一次下面的命令准备纯 ASCII 运行环境（复制 electron 到 `%LOCALAPPDATA%\deskpet-runtime`，并为项目建一个 ASCII 软链接 `%LOCALAPPDATA%\deskpet-app`）：
```powershell
powershell -ExecutionPolicy Bypass -File scripts\sync-electron-runtime.ps1
```
之后用 `start-windows.cmd` 启动（双击即可）。升级 electron 或重装依赖后再跑一次同步脚本。

> 另外 Windows 11 默认会把新出现的托盘图标收进「隐藏的图标」面板。应用启动后会把自己的图标标记为「在任务栏显示」；如果图标仍然只在折叠面板里，重启一次 explorer.exe 或到「设置 → 个性化 → 任务栏 → 其他系统托盘图标」手动打开即可。

### 打包含安装包（可选）
```bash
npm run dist      # 生成 NSIS 安装包 + 便携版，输出到 dist/
npm run pack      # 只生成便携版 exe
```

## 🎮 使用说明

- **宠物窗口**：桌面右下角一只小团子。单击 → 随机互动；双击 → 跳舞；按住拖动 → 移动位置（位置会被记住，重启后回到原位）；右键 → 弹出功能条（语音 / 统计面板 / 隐藏 / 退出）。
- **点击穿透**：窗口默认整窗鼠标穿透，只有指针落在宠物真实轮廓（身体、耳朵、手、脚、尾巴）上时才变为可点击；耳朵之间、腿之间等透明缝隙不会挡住桌面。
- **声音检测**：启动约 1.5 秒后自动连接系统音频（Windows 回环）。检测到音乐 → 自动跳舞；听到 QQ / 微信提示音 → 弹出消息提醒；听到警告音 → 惊吓动画。若显示“不可用”，在宠物身上点一下即可重试授权。
- **消息提醒样式**：统计面板 →「声音检测与消息提醒」→ 消息提醒样式，可选择大气泡、小气泡、角落 Toast、头顶徽标；改完点保存，或直接点下面的测试按钮预览。
- **自定义声音**：统计面板 → 设置 →「自定义提示音」→ 开始录音，说完停止；录好后宠物的所有语音提示都会换成你的声音。
- **音色风格**：统计面板 → 设置 →「提示音色风格」，可选 标准 / 温柔 / 欢快。
- **语音对话**：功能条里点 🎤 开始说话（说"你好"试试），说完自动回复；环境不支持语音识别时会弹出输入框，打字聊天。
- **统计面板**：功能条里点 📊，或右键托盘图标 →「打开统计面板」，查看时长、排行和网络；可在此保存设置。
- **托盘**：右下角系统托盘有宠物图标，左键切换显示 / 隐藏，右键有菜单。
- **开机自启**：暂未内置，可用系统「启动」文件夹放入快捷方式，或用 `npm run dist` 安装正式版。

## 🧠 接入大模型（可选，让对话更智能）

不配置也能用（本地话术引擎）。想更聪明：
1. 打开统计面板 → 设置；
2. 选择 Provider（DeepSeek / OpenAI 兼容 / 豆包）；
3. 填入 API Key，模型接口地址可选（豆包必须填完整 endpoint），模型名可选（如 `deepseek-chat`）；
4. 点「保存设置」。API Key 仅保存在本机 `%APPDATA%/desk-pet/data/config.json`。

## 🗂 数据与隐私

- 统计与配置保存在 `%APPDATA%/desk-pet/data/` 下（`stats.json`、`config.json`）。
- 所有采样均在本机完成，**不**上传任何数据；大模型对话仅在配置了 API Key 时才发起在线请求。
- 解除安装后如需彻底删除，删除 `%APPDATA%/desk-pet/` 目录即可。

## 🛠 技术栈

- **Electron 33**（主进程 + 渲染进程 + 安全 preload IPC 桥）
- **系统监控**：PowerShell 守护进程每 5 秒采样前台窗口、网络适配器字节数与 QQ / 微信窗口标题
- **系统音频回环**：`setDisplayMediaRequestHandler({ audio: 'loopback' })` + Web Audio `AnalyserNode`，实时分析音乐、提示音与警告音
- **轮廓命中**：`setIgnoreMouseEvents(true, { forward: true })` + `elementsFromPoint` 真实部件命中测试（圆角、旋转、透明缝隙都按真实边缘判断）
- **Web Speech API**：speechSynthesis 中文语音合成 + SpeechRecognition 语音识别
- **本地情绪引擎**：关键词正则匹配话术库，可选接入 LLM
- **Electron Builder**：NSIS 安装包 / 便携版

## 📁 项目结构

```
desk-pet/
├── package.json
├── scripts/
│   ├── monitor-daemon.ps1     # 系统监控守护脚本（前台进程 + 网络采样）
│   ├── _run_logged.js         # 独立启动器（脱离宿主回收）
│   └── launch-pet.cmd         # 计划任务启动入口
└── src/
    ├── main.js                # Electron 主进程：窗口、音频回环授权、监控、统计、LLM 代理、托盘
    ├── preload.js             # 安全 IPC 桥
    ├── pet.html / pet.css / pet.js        # 宠物悬浮窗 + 动画 + 真实轮廓命中 + 语音 + 对话 + 消息提醒
    ├── audio-classify.js      # 音频事件分类器（音乐/节拍/提示音/警告音，纯逻辑可单测）
    ├── dashboard.html / dashboard.css / dashboard.js  # 统计面板 + 声音/提醒设置
    ├── shared/process-rules.js            # 进程分类规则（工作/游戏/娱乐/音乐）
    └── assets/tray.png        # 托盘图标
```

### 🧪 开发自测

```bash
node scripts/_test_audio_classify.js                  # 音频分类器单元测试（Node）
npx electron scripts/_smoke_hit.js                    # 真实轮廓命中 / 点击穿透
npx electron scripts/_smoke_audio.js                  # 系统音频回环捕获
npx electron scripts/_smoke_pet_audio.js              # 音频 -> 分类 -> 音乐跳舞链路
npx electron scripts/_smoke_visual.js                 # 生成宠物提醒/惊吓/跳舞截图
```

> 在受限沙箱 / 无桌面会话中运行 Electron 需要 `--no-sandbox`，并建议加 `--user-data-dir` 指向可写目录。

## ⚠️ 注意事项

- 若杀毒软件拦截 PowerShell 守护进程，请允许（用于读取前台窗口和网络计数）。
- 分类规则是默认名单，可在 `src/shared/process-rules.js` 里按需增删进程名。
- 宠物窗口为透明置顶窗口，但**鼠标只会在真实轮廓内生效**，透明区域不会挡住桌面点击；若想完全隐藏可右键 → 隐藏。
- 声音识别是本地启发式判断：音乐看持续能量与低频节拍，QQ / 微信看短促提示音，警告音看瞬时大音量；识别灵敏度可在面板调节。不同音量、不同提示音版本可能存在误判，可用面板里的「效果测试」按钮预览。
- 系统音频回环只分析波形，不录音、不上传；视频轨在拿到音轨后立即停止。可在设置中整体关闭「检测系统音频输出」。
- 默认**不会**回退到麦克风；只有勾选「系统音频不可用时回退麦克风」后才会在回环失败时监听环境音（外放也能识别）。
- 「音乐律动」优先使用系统音频；未授权/不可用时仍可通过前台播放器进程识别进入摇摆模式。

## 📄 License

desk-pet Personal Use, Attribution, and Non-Commercial License 1.0

Copyright (c) 2026 desk-pet contributors.

Permission is granted to use, copy, study, and modify this software solely for personal, non-commercial purposes, subject to the following conditions:

1. Attribution. Any copy, distribution, or modified version must retain this copyright notice, this license, and a clear statement that it is based on desk-pet, including a link to the original source repository when one is available.

2. Source for modifications. Any distributed modified version must make the corresponding source code available under this same license and must clearly identify the changes made.

3. Non-commercial use only. You may not sell, license for a fee, rent, provide paid access to, bundle with a commercial offering, or otherwise use this software or a derivative work for commercial advantage or monetary compensation.

4. No trademark grant. This license does not grant permission to use the project name, logo, or contributor names to endorse or promote derived works.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY ARISING FROM THE SOFTWARE OR ITS USE.
