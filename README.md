# 🐱 桌面宠物（Desk Pet）

> 一只住在 Windows 桌面上、会跳舞的卡通小伙伴 🕺 互动动作 · 语音交互 · 情绪陪伴 · 使用时间统计 · 网络监控

透明悬浮窗口常驻桌面，既能陪聊解闷、跳舞逗乐，也能默默记录你的电脑使用时间（工作 / 游戏 / 娱乐 / 其他）与网络流量，做你的桌面小管家。

![desk-pet](src/assets/tray.png)

## ✨ 功能一览

| 功能 | 说明 |
|---|---|
| 🕺 跳舞卡通宠物 | 透明无边框、置顶悬浮在桌面上，CSS 动画实现跳舞 / 挥手 / 开心 / 打哈欠 / 睡觉 / 思考等状态 |
| 🖱 互动动作 | 单击逗它、双击看它跳舞、按住拖拽移动（窗口实时跟随，位置记忆）、右键呼出功能条 |
| 🎤 语音交互 | 点 🎤 用中文说话，宠物语音回应（语音识别 + 语音合成）；识别不可用时自动降级为打字输入 |
| 💬 情绪对话 | 内置本地情绪话术引擎（问候 / 夸奖 / 安慰 / 休息提醒 / 冷笑话等，30+ 分类）；可接入 DeepSeek / 豆包 / OpenAI 大模型让回答更聪明 |
| 💗 情绪价值 | 心情值系统：心情好时自嗨跳舞，心情低落时主动求安慰；主动问候、鼓励、陪伴 |
| 🎵 自动跳舞 | 空闲时随机来一段即兴舞蹈；检测到音乐播放器（网易云 / QQ音乐 / Spotify / 酷狗）在前台时自动进入「音乐律动」模式，跟随节拍摇摆 |
| 🧭 自主提醒 | 久坐、游戏超时、喝水、护眼（20-20-20）、深夜休息、长时间无人陪伴时主动凑过来搭话 |
| 🎙 自定义声音 | 可在统计面板录制自己的声音作为宠物提示音（替代系统语音），随时试听 / 删除 |
| 🎚 多音色风格 | 提示音色可选「标准 / 温柔 / 欢快」三种风格，自动调节语速与音调 |
| ⏱ 使用时间统计 | 每 5 秒采样前台窗口，按进程名 / 窗口标题自动分类为工作、游戏、娱乐、其他 |
| 🌐 网络监控 | 实时上 / 下行速率、累计流量，带曲线图 |
| ⚙️ 统计面板 | 今日使用时长柱状图、应用使用排行、网络曲线、设置项 |

## 🚀 快速开始

### 📦 直接下载（无需安装 Node.js）

- **安装版**：下载 `desk-pet-0.1.0-setup-x64.exe`，双击运行安装向导，可自定义安装目录、创建桌面快捷方式。
- **便携版**：下载 `desk-pet-0.1.0-portable-x64.exe`，双击即可运行，绿色免安装。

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

### 打包含安装包（可选）
```bash
npm run dist      # 生成 NSIS 安装包 + 便携版，输出到 dist/
npm run pack      # 只生成便携版 exe
```

## 🎮 使用说明

- **宠物窗口**：桌面右下角一只小团子。单击 → 随机互动；双击 → 跳舞；按住拖动 → 移动位置（位置会被记住，重启后回到原位）；右键 → 弹出功能条（语音 / 统计面板 / 隐藏 / 退出）。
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
- **系统监控**：PowerShell 守护进程每 5 秒采样前台窗口与网络适配器字节数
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
    ├── main.js                # Electron 主进程：窗口、监控、统计、LLM 代理、托盘
    ├── preload.js             # 安全 IPC 桥
    ├── pet.html / pet.css / pet.js        # 宠物悬浮窗 + 动画 + 语音 + 对话
    ├── dashboard.html / dashboard.css / dashboard.js  # 统计面板 + 设置
    ├── shared/process-rules.js            # 进程分类规则（工作/游戏/娱乐/音乐）
    └── assets/tray.png        # 托盘图标
```

## ⚠️ 注意事项

- 若杀毒软件拦截 PowerShell 守护进程，请允许（用于读取前台窗口和网络计数）。
- 分类规则是默认名单，可在 `src/shared/process-rules.js` 里按需增删进程名。
- 宠物窗口为透明置顶窗口，使用中若遮挡内容可拖到别处或右键隐藏。
- 「音乐律动」通过识别前台播放器进入摇摆模式；若希望更精确跟随节拍，可配合系统音频输出使用。

## 📄 License

desk-pet Personal Use, Attribution, and Non-Commercial License 1.0

Copyright (c) 2026 desk-pet contributors.

Permission is granted to use, copy, study, and modify this software solely for personal, non-commercial purposes, subject to the following conditions:

1. Attribution. Any copy, distribution, or modified version must retain this copyright notice, this license, and a clear statement that it is based on desk-pet, including a link to the original source repository when one is available.

2. Source for modifications. Any distributed modified version must make the corresponding source code available under this same license and must clearly identify the changes made.

3. Non-commercial use only. You may not sell, license for a fee, rent, provide paid access to, bundle with a commercial offering, or otherwise use this software or a derivative work for commercial advantage or monetary compensation.

4. No trademark grant. This license does not grant permission to use the project name, logo, or contributor names to endorse or promote derived works.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY ARISING FROM THE SOFTWARE OR ITS USE.
