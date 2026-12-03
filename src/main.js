// Windows 桌面跳舞卡通宠物 - 主进程
// 职责：创建置顶悬浮宠物窗口、系统监控守护(PowerShell)、使用时间分类统计、网络监控、托盘、IPC 桥

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, session } = require('electron');
const { spawn } = require('child_process');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const classify = require('./shared/process-rules');
const { isMusicApp } = require('./shared/process-rules');

// ---------- 路径 ----------
const dataDir = path.join(app.getPath('userData'), 'data');
const statsFile = path.join(dataDir, 'stats.json');
const configFile = path.join(dataDir, 'config.json');
const voiceDir = path.join(dataDir, 'voices');

// ---------- 全局状态 ----------
let petWin = null;
let dashWin = null;
let tray = null;
let monitorProc = null;
let quitting = false;

// 统计状态
let stats = {
  today: '',
  startedAt: 0,
  current: { category: 'none', name: '', title: '' },
  total: { work: 0, game: 0, fun: 0, other: 0, idle: 0 }, // 单位：秒
  breakdown: {}, // 按【进程名】累计
  lastUptimeTick: 0,
};

// 网络状态
let net = {
  last: null, // { t, rx, tx }
  rxSpeed: 0, // 字节/秒
  txSpeed: 0,
  totalRx: 0,
  totalTx: 0,
  history: [], // 最近 60 个采样点，用于折线图
};

// 音乐播放状态（用于宠物跟着音乐律动）
let musicState = {
  playing: false,
  app: '',     // 播放器进程名
  title: '',   // 播放器窗口标题，尝试识别歌曲
};

// 配置
let config = {
  alwaysOnTop: true,       // 置顶
  topLevel: 'screen-saver', // 置顶级别
  voiceEnabled: true,      // 语音应答
  autoRemind: true,        // 自动提醒
  remindIntervalMin: 45,   // 工作提醒间隔
  mute: false,             // 静音
  autoDance: true,         // 自动跳舞（空闲时随机跳）
  musicDance: true,        // 音乐存在时跟随律动
  voiceStyle: 'default',   // 声音风格：default | gentle | lively | custom(自定义录音)
  customVoice: null,       // 自定义录音文件(webm)相对 voices/ 的文件名（替换默认 TTS），null=不用
  llm: {
    provider: 'none',      // none | deepseek | doubao | openai
    apiKey: '',
    baseUrl: '',
    model: '',
  },
  dockOnDesktop: true,     // 是否贴边/贴近任务栏上方
  petPos: null,            // 宠物窗口自定位置 {x, y}
};

// ---------- 工具 ----------
function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function loadStats() {
  try {
    if (fs.existsSync(statsFile)) {
      const raw = JSON.parse(fs.readFileSync(statsFile, 'utf8'));
      if (raw.today === todayStr()) {
        stats = { ...stats, ...raw };
        return;
      }
    }
  } catch (e) { /* ignore corrupted */ }
  resetDay();
}

function resetDay() {
  stats = {
    today: todayStr(),
    startedAt: Date.now(),
    current: { category: 'none', name: '', title: '' },
    total: { work: 0, game: 0, fun: 0, other: 0, idle: 0 },
    breakdown: {},
    lastUptimeTick: Date.now(),
  };
  persistStats();
}

function persistStats() {
  ensureDir(dataDir);
  try {
    fs.writeFileSync(statsFile, JSON.stringify(stats, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
}

function loadConfig() {
  try {
    if (fs.existsSync(configFile)) {
      const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      config = { ...config, ...raw, llm: { ...config.llm, ...(raw.llm || {}) } };
    }
  } catch (e) { /* ignore */ }
}

function persistConfig() {
  ensureDir(dataDir);
  try {
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
}

function broadcast(event, payload) {
  for (const win of [petWin, dashWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send(event, payload);
    }
  }
}

// ---------- 系统监控：解析守护进程输出 ----------
function startMonitor() {
  const script = path.join(__dirname, '..', 'scripts', 'monitor-daemon.ps1');
  monitorProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
    cwd: path.dirname(script),
    windowsHide: true,
  });

  const rl = readline.createInterface({ input: monitorProc.stdout });
  rl.on('line', (line) => {
    try {
      const data = JSON.parse(line.trim());
      onMonitorTick(data);
    } catch (e) { /* skip non-json lines */ }
  });

  monitorProc.on('error', (err) => {
    console.error('monitor spawn error:', err.message);
  });
  monitorProc.on('exit', (code) => {
    if (!quitting) {
      // 自动重启守护
      setTimeout(startMonitor, 3000);
    }
  });
}

// 每个 tick（约 5 秒）累计使用时间与网络
function onMonitorTick(data) {
  const now = data.t * 1000;
  const prev = stats.lastUptimeTick || now;
  const dtSec = (now - prev) / 1000;
  stats.lastUptimeTick = now;

  // ---- 使用时间分类 ----
  const name = (data.fg_name || '').toLowerCase();
  const title = data.fg_title || '';
  const category = classify(name, title);

  if (dtSec > 0 && dtSec < 60) {
    // 闲置检测：未知/空进程或锁屏不算任何类别，记 idle
    if (!name || name === 'unknown' || name === 'logonui' || name === 'lockapp') {
      stats.total.idle += dtSec;
      stats.current.category = 'idle';
    } else {
      stats.total[category] += dtSec;
      if (!stats.breakdown[name]) stats.breakdown[name] = { seconds: 0, category, title };
      stats.breakdown[name].seconds += dtSec;
      stats.breakdown[name].title = title;
      stats.breakdown[name].category = category;
    }
  }
  stats.current = { category, name, title, idle: ['unknown', 'logonui', 'lockapp', ''].includes(name) };

  // ---- 音乐播放检测 ----
  const musicOn = isMusicApp(name, title);
  musicState.playing = musicOn;
  musicState.app = musicOn ? name : '';
  musicState.title = musicOn ? title : '';

  // ---- 网络 ----
  if (net.last) {
    const deltaT = (now - net.last.t) / 1000;
    if (deltaT > 0 && deltaT < 60) {
      const drx = Math.max(0, data.rx - net.last.rx);
      const dtx = Math.max(0, data.tx - net.last.tx);
      net.rxSpeed = drx / deltaT;
      net.txSpeed = dtx / deltaT;
      net.totalRx += drx;
      net.totalTx += dtx;
    }
  }
  net.last = { t: now, rx: data.rx, tx: data.tx };
  net.history.push({
    t: now,
    rx: Math.round(net.rxSpeed),
    tx: Math.round(net.txSpeed),
  });
  if (net.history.length > 120) net.history.shift();

  // 每日重置
  if (stats.today !== todayStr()) {
    resetDay();
  }

  // 推送统计
  const payload = {
    today: stats.today,
    current: stats.current,
    total: stats.total,
    breakdown: stats.breakdown,
    net: {
      rxSpeed: net.rxSpeed,
      txSpeed: net.txSpeed,
      totalRx: net.totalRx,
      totalTx: net.totalTx,
      history: net.history,
    },
    music: { playing: musicState.playing, app: musicState.app, title: musicState.title },
    uptimeSec: Math.round((now - stats.startedAt) / 1000),
  };
  broadcast('stats:update', payload);

  // 定期落盘（约 30s 一次）
  if (Math.floor(now / 30000) !== Math.floor((prev || now) / 30000)) {
    persistStats();
  }
}

// ---------- LLM 对话（可选接入） ----------
function llmChat(messages) {
  return new Promise((resolve) => {
    const cfg = config.llm || {};
    if (!cfg.provider || cfg.provider === 'none' || !cfg.apiKey) {
      return resolve(null); // 未配置，走本地话术引擎
    }
    let url;
    let headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.apiKey}` };
    let body = { model: cfg.model || 'gpt-3.5-turbo', messages, temperature: 0.8 };

    if (cfg.provider === 'deepseek') {
      url = cfg.baseUrl || 'https://api.deepseek.com/chat/completions';
      body.model = cfg.model || 'deepseek-chat';
    } else if (cfg.provider === 'doubao') {
      url = cfg.baseUrl || '';
      // 豆包兼容 OpenAI 格式，baseUrl 需用户填写完整 endpoint
      if (!url) return resolve(null);
    } else {
      url = cfg.baseUrl || 'https://api.openai.com/v1/chat/completions';
    }

    const lib = url.startsWith('https') ? https : http;
    const req = lib.request(url, {
      method: 'POST',
      headers,
      timeout: 30000,
    }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        try {
          const j = JSON.parse(raw);
          const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
          resolve(content || null);
        } catch (e) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.write(JSON.stringify(body));
    req.end();
  });
}

// ---------- 窗口 ----------
function createPetWindow() {
  const workArea = screen.getPrimaryDisplay().workArea;
  // 优先使用用户上次拖动的位置，否则放右下角
  let x = config.petPos && typeof config.petPos.x === 'number' ? config.petPos.x : workArea.x + workArea.width - 260;
  let y = config.petPos && typeof config.petPos.y === 'number' ? config.petPos.y : workArea.y + workArea.height - 320;
  // 防止位置跑到屏幕外（比如换了屏幕/分辨率），越界则回到右下角
  const maxX = workArea.x + workArea.width - 60;
  const maxY = workArea.y + workArea.height - 60;
  if (x < workArea.x - 220 || x > maxX || y < workArea.y - 260 || y > maxY) {
    x = workArea.x + workArea.width - 260;
    y = workArea.y + workArea.height - 320;
  }
  petWin = new BrowserWindow({
    width: 240,
    height: 300,
    x,
    y,
    transparent: true,
    frame: false,
    resizable: false,
    alwaysOnTop: config.alwaysOnTop,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  petWin.setAlwaysOnTop(config.alwaysOnTop, config.alwaysOnTop ? config.topLevel : 'normal');
  petWin.loadFile(path.join(__dirname, 'pet.html'));

  petWin.on('closed', () => { petWin = null; });
}

function createDashboardWindow() {
  if (dashWin && !dashWin.isDestroyed()) {
    dashWin.focus();
    return;
  }
  dashWin = new BrowserWindow({
    width: 760,
    height: 640,
    minWidth: 620,
    minHeight: 520,
    title: '桌面宠物 - 统计面板',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  dashWin.loadFile(path.join(__dirname, 'dashboard.html'));
  dashWin.on('closed', () => { dashWin = null; });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'tray.png');
  let icon;
  if (fs.existsSync(iconPath)) {
    icon = nativeImage.createFromPath(iconPath);
  } else {
    // 兜底：生成 16x16 的圆点图标
    icon = nativeImage.createEmpty();
  }
  tray = new Tray(icon);
  tray.setToolTip('桌面宠物');
  const menu = Menu.buildFromTemplate([
    { label: '显示/隐藏宠物', click: () => togglePet() },
    { label: '打开统计面板', click: () => createDashboardWindow() },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => togglePet());
}

function togglePet() {
  if (!petWin) return createPetWindow();
  if (petWin.isVisible()) petWin.hide();
  else petWin.show();
}

// ---------- IPC ----------
function registerIPC() {
  ipcMain.handle('config:get', () => config);
  ipcMain.handle('config:set', (e, patch) => {
    config = { ...config, ...patch, llm: { ...config.llm, ...(patch.llm || {}) } };
    persistConfig();
    // 应用即时设置
    if (petWin && !petWin.isDestroyed()) {
      petWin.setAlwaysOnTop(config.alwaysOnTop, config.alwaysOnTop ? config.topLevel : 'normal');
    }
    return config;
  });

  ipcMain.handle('stats:get', () => ({
    today: stats.today,
    current: stats.current,
    total: stats.total,
    breakdown: stats.breakdown,
    net: {
      rxSpeed: net.rxSpeed,
      txSpeed: net.txSpeed,
      totalRx: net.totalRx,
      totalTx: net.totalTx,
      history: net.history,
    },
    music: { playing: musicState.playing, app: musicState.app, title: musicState.title },
    uptimeSec: Math.round((Date.now() - stats.startedAt) / 1000),
  }));

  // ===== 自定义语音文件 =====
  // voices 目录存放用户录制的 .webm 声音，命名如 my-voice-123456.webm
  ipcMain.handle('voice:save', (e, { name, dataBase64 }) => {
    if (!name || typeof dataBase64 !== 'string') return { ok: false };
    const safe = path.basename(String(name)).replace(/[^\w.\-]/g, '');
    if (!safe || !/\.(webm|mp3|wav|ogg)$/i.test(safe)) return { ok: false };
    ensureDir(voiceDir);
    try {
      const buf = Buffer.from(dataBase64, 'base64');
      fs.writeFileSync(path.join(voiceDir, safe), buf);
      return { ok: true, name: safe };
    } catch (err) { return { ok: false }; }
  });

  ipcMain.handle('voice:list', () => {
    ensureDir(voiceDir);
    try {
      return fs.readdirSync(voiceDir).filter((f) => /\.(webm|mp3|wav|ogg)$/i.test(f));
    } catch (e) { return []; }
  });

  ipcMain.handle('voice:delete', (e, name) => {
    if (!name) return { ok: false };
    const safe = path.basename(String(name)).replace(/[^\w.\-]/g, '');
    if (!safe) return { ok: false };
    const fp = path.join(voiceDir, safe);
    if (fs.existsSync(fp)) {
      try { fs.unlinkSync(fp); return { ok: true }; } catch (err) { return { ok: false }; }
    }
    return { ok: true };
  });

  ipcMain.handle('voice:read', (e, name) => {
    if (!name) return null;
    const safe = path.basename(String(name)).replace(/[^\w.\-]/g, '');
    const fp = path.join(voiceDir, safe);
    if (!fs.existsSync(fp)) return null;
    try {
      const buf = fs.readFileSync(fp);
      const ext = path.extname(safe).toLowerCase().replace('.', '');
      const mime = { webm: 'audio/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' }[ext] || 'audio/webm';
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch (e) { return null; }
  });

  ipcMain.handle('ai:chat', async (e, messages) => {
    return await llmChat(messages);
  });

  ipcMain.handle('window:moveTo', (e, pos) => {
    if (petWin && !petWin.isDestroyed() && pos && typeof pos.x === 'number') {
      petWin.setPosition(Math.round(pos.x), Math.round(pos.y), false);
      // 记忆位置，重启后保持
      config.petPos = { x: Math.round(pos.x), y: Math.round(pos.y) };
      persistConfig();
    }
    return true;
  });

  ipcMain.on('window:move', (e, pos) => {
    // 拖拽实时移动（高频，不落盘）
    if (petWin && !petWin.isDestroyed() && pos && typeof pos.x === 'number') {
      petWin.setPosition(Math.round(pos.x), Math.round(pos.y), false);
    }
  });
  ipcMain.on('dashboard:open', () => createDashboardWindow());
  ipcMain.on('pet:quit', () => { quitting = true; app.quit(); });
  ipcMain.on('pet:hide', () => { if (petWin && !petWin.isDestroyed()) petWin.hide(); });
}

// ---------- 应用生命周期 ----------
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.whenReady().then(() => {
  // 允许麦克风/音频/桌面音频捕获（本地应用，音乐律动与录音需要）
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (['media', 'mediaKeySystem', 'notifications'].includes(permission)) {
      return callback(true);
    }
    return callback(false);
  });
  ensureDir(dataDir);
  ensureDir(voiceDir);
  loadConfig();
  loadStats();
  registerIPC();
  createPetWindow();
  createTray();
  startMonitor();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createPetWindow();
    }
  });
});

app.on('window-all-closed', (e) => {
  // 托盘常驻，不因关窗退出
});

app.on('before-quit', () => {
  quitting = true;
  persistStats();
  if (monitorProc) {
    try { monitorProc.kill(); } catch (e) { /* ignore */ }
  }
});