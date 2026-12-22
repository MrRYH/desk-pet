// Windows 桌面跳舞卡通宠物 - 主进程
// 职责：创建置顶悬浮宠物窗口（真实轮廓点击穿透）、系统监控守护(PowerShell)、使用时间分类统计、
//       网络监控、系统音频回环授权、QQ/微信消息监听、托盘、IPC 桥

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, session, desktopCapturer, powerMonitor } = require('electron');
const { spawn, execFile } = require('child_process');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const classify = require('./shared/process-rules');
const { isMusicApp } = require('./shared/process-rules');
const platform = require('./shared/platform');

const { isWin, isMac, isLinux } = platform;

// ---------- 路径 ----------
const dataDir = path.join(app.getPath('userData'), 'data');
const statsFile = path.join(dataDir, 'stats.json');
const configFile = path.join(dataDir, 'config.json');
const petStateFile = path.join(dataDir, 'pet-state.json');
const voiceDir = path.join(dataDir, 'voices');

// ---------- 全局状态 ----------
let petWin = null;
let dashWin = null;
let tray = null;
let monitorProc = null;
let monitorRestartTimer = null;
// 守护进程状态：面板据此显示“监控中/已断开”，避免进程挂了还一直显示"● 监控中"
let monitorState = { alive: false, attempts: 0, lastError: '', lastTickAt: 0 };

// wpn-poll 子进程：读 wpndatabase.db，用 'node' 而不是 process.execPath
// 因为 better-sqlite3 预编译二进制匹配的是本地 Node ABI (v24)，不是 Electron 内置 Node (v20)
let wpnPollerProc = null;
let wpnPollerRestartTimer = null;
let wpnPollerAttempts = 0;

let quitting = false;
// 鼠标穿透状态与光标轮询（Windows 上 forward 无效，需主动轮询）
let mouseIgnored = true;
let cursorWatchTimer = null;
// 上次推给渲染进程的光标坐标（窗口相对）。窗口移动时必须重置，否则会误判命中。
let cursorLastSent = { x: -1, y: -1 };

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
  last: null, // { sampleAt, rx, tx }：上一次“真实采样”的时刻与累计值
  rxSpeed: 0, // 字节/秒
  txSpeed: 0,
  totalRx: 0,
  totalTx: 0,
  history: [], // 最近 120 个采样点，用于折线图
};

// ---------- 机器体征（宠物"共生"表现的数据源） ----------
// CPU 用 os.cpus() 的 times 差分计算，内存用 Electron 的 getSystemMemoryInfo，
// 电源用 powerMonitor。全部在 Node 侧完成，不增加 PowerShell 守护进程的负担。
let lastCpuSample = null;
let vitalsLogged = false;
function sampleVitals() {
  let idle = 0;
  let total = 0;
  const cpus = os.cpus();
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  let cpu = 0;
  if (lastCpuSample) {
    const dIdle = idle - lastCpuSample.idle;
    const dTotal = total - lastCpuSample.total;
    if (dTotal > 0) cpu = Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 100)));
  }
  lastCpuSample = { idle, total };

  let mem = 0;
  try {
    const mi = process.getSystemMemoryInfo();
    if (mi && mi.total > 0) mem = Math.max(0, Math.min(100, Math.round((1 - mi.free / mi.total) * 100)));
  } catch (e) { /* 非关键路径 */ }

  let onBattery = false;
  try { onBattery = powerMonitor.isOnBatteryPower(); } catch (e) { /* 台式机可能不支持 */ }

  const out = { cpu, mem, onBattery };
  // 自检：首次拿到有效采样时记一条，方便确认数据链路（正常时不重复写）
  if (!vitalsLogged && (cpu > 0 || mem > 0)) {
    vitalsLogged = true;
    try {
      fs.appendFileSync(path.join(__dirname, '..', 'logs', 'vitals.log'),
        new Date().toISOString() + ' first sample ' + JSON.stringify(out) + '\n');
    } catch (e) { /* ignore */ }
  }
  return out;
}

// 音乐播放状态（用于宠物跟着音乐律动）
let musicState = {
  playing: false,
  app: '',     // 播放器进程名
  title: '',   // 播放器窗口标题，尝试识别歌曲
};

// 系统音频检测状态（由宠物渲染进程上报，面板显示）
let audioState = {
  mode: 'off',        // off | loopback | mic | error | pending
  music: false,
  bpm: 0,
  level: 0,
  message: '未启动',
  at: 0,
};

// QQ / 微信 等 IM 窗口标题监听（用于消息提醒兜底）
const IM_NAMES = new Set(['qq', 'tim', 'wechat', 'weixin', 'dingtalk', 'feishu', 'lark']);
const IM_LABEL = {
  qq: 'QQ', tim: 'TIM', tencentqq: 'QQ',
  wechat: '微信', weixin: '微信', tencentwechat: '微信',
  dingtalk: '钉钉', alibabadingtalk: '钉钉',
  feishu: '飞书', lark: '飞书', bytedancelark: '飞书',
  telegram: 'Telegram', whatsapp: 'WhatsApp', discord: 'Discord', slack: 'Slack',
};
let imTitles = new Map();
let imSeeded = false;
let lastNotifyAt = new Map();
// Toast 级去重：同一条 sender+content 在 60 秒内只报一次（守护进程 Handle 去重已覆盖 Toast 生命周期，
// 但主进程再加一层保险，避免 Toast 关闭前被反复扫到）
const seenToastMsgs = new Map(); // key = `${source}|${sender}|${content}`, value = timestamp

// 最近收到的 IM toast 缓存：key=source 小写，value={sender, content, at}
// 用途：当音频监听路径触发（QQ/微信响了但没弹 toast）时，
// 可以从这里拿到最近的 sender + content，让气泡不只是显示兜底文本
const recentImToast = new Map(); // 60 秒内有效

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
  audioDetect: true,       // 检测系统音频输出（音乐 / 提示音 / 警告音）
  audioSensitivity: 60,    // 音频识别灵敏度 0-100
  audioMicFallback: false, // 系统音频不可用时是否回退麦克风（默认关闭，保护隐私）
  scareEffect: true,       // 警告音触发惊吓效果
  reminderStyle: 'big',    // 消息提醒样式：big | small | toast | badge
  notifySound: true,       // 消息提醒时播放轻微提示音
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
      const raw = readJsonLoose(statsFile);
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

// ---------- 宠物的内在状态（会自己演化的生命体征） ----------
// 饱食 / 精力 / 心情随时间流逝，关掉电脑也在变（下次启动按时间差补偿）。
// 只用来驱动它的行为和语气，不显示任何数字——情绪应该藏在行为里。
const petStateDefaults = {
  satiety: 70, energy: 80, mood: 70, updatedAt: 0, lastSeenAt: 0,
  metAt: 0, days: 0, lastDayKey: '', touchCount: 0, feedCount: 0, milestones: [],
};

// 记事本、PowerShell 5 这类工具存 UTF-8 会带 BOM，JSON.parse 直接抛错，
// 静默兜底成默认值就等于把它的记忆清零了，所以读之前先剥掉 BOM。
function readJsonLoose(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(text);
}

function loadPetState() {
  try {
    if (fs.existsSync(petStateFile)) {
      const raw = readJsonLoose(petStateFile);
      return { ...petStateDefaults, ...raw };
    }
  } catch (e) { /* ignore corrupted */ }
  return { ...petStateDefaults };
}

function persistPetState(state) {
  ensureDir(dataDir);
  try {
    fs.writeFileSync(petStateFile, JSON.stringify(state, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
}

function loadConfig() {
  try {
    if (fs.existsSync(configFile)) {
      const raw = readJsonLoose(configFile);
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

// ---------- QQ / 微信 消息监听 ----------
function imUnreadCount(title) {
  const t = String(title || '');
  let n = 0;
  const re = /[(（\[]\s*(\d+)\s*[)）\]]/g;
  let m;
  while ((m = re.exec(t))) {
    const v = parseInt(m[1], 10);
    if (Number.isFinite(v) && v > n) n = v;
  }
  if (!n && /新消息|未读/.test(t)) n = 1;
  return n;
}

function notifyMessage(source, title, via, extra) {
  const name = String(source || '').toLowerCase();
  const label = IM_LABEL[name] || '消息';
  const group = name === 'weixin' ? 'wechat' : name === 'tim' ? 'qq' : name;
  const now = Date.now();
  // 兜底路径（窗口标题 / 音频）用 2.5 秒 group 级节流：防止三路同时报同一条消息
  // Toast 路径自身已有 sender+content 去重，跳过 group 级节流以免误杀不同好友的连续 Toast
  if (via !== 'toast' && now - (lastNotifyAt.get(group) || 0) < 2500) return;
  lastNotifyAt.set(group, now);

  const ex = extra || {};
  const titleLine = ex.sender
    ? ex.content
      ? `${ex.sender}：${ex.content}`
      : ex.sender
    : String(title || '');
  const payload = {
    source: IM_LABEL[name] ? name : 'im',
    group,
    label,
    title: String(titleLine || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    sender: ex.sender ? String(ex.sender).slice(0, 40) : '',
    content: ex.content ? String(ex.content).slice(0, 500) : '',
    via: via || 'window',
    at: now,
  };
  if (petWin && !petWin.isDestroyed()) {
    petWin.webContents.send('notify:message', payload);
  }
  if (dashWin && !dashWin.isDestroyed()) {
    dashWin.webContents.send('notify:message', payload);
  }
}

// 守护进程每 5 秒上报一次 IM 主窗口标题，标题里出现未读数字才提醒，避免误报
function onIMTitles(list) {
  const arr = Array.isArray(list) ? list : (list ? [list] : []);
  const seen = new Set();
  for (const item of arr) {
    if (!item || !item.name) continue;
    const name = String(item.name).toLowerCase().replace(/\.exe$/i, '');
    if (!IM_NAMES.has(name)) continue;
    const title = String(item.title || '');
    if (!title) continue;
    seen.add(name);
    const prev = imTitles.get(name);
    imTitles.set(name, title);
    if (!imSeeded) continue;
    if (prev === title) continue;

    const nowCount = imUnreadCount(title);
    const prevCount = imUnreadCount(prev || '');
    // 新出现未读，或未读数增加，才认为有新消息
    if (nowCount > 0 && nowCount !== prevCount) {
      notifyMessage(name, title, 'window');
    }
  }
  for (const key of Array.from(imTitles.keys())) {
    if (!seen.has(key)) imTitles.delete(key);
  }
  imSeeded = true;
}

// Toast 通知：守护进程扫 Windows Toast 窗口，通过 UIA 拿到好友名和消息正文
// 这是比窗口标题兜底更准确的路径 —— 能直接拿到 sender 和 content
function onIMToasts(list) {
  const arr = Array.isArray(list) ? list : (list ? [list] : []);
  const now = Date.now();
  // 清理过期的 Toast 去重记录（60 秒前的）
  for (const [k, t] of seenToastMsgs) {
    if (now - t > 60000) seenToastMsgs.delete(k);
  }
  for (const item of arr) {
    if (!item || !item.source) continue;
    const src = String(item.source || '').toLowerCase();
    const sender = String(item.sender || '').trim();
    const content = String(item.content || '').trim();
    // 去重：同一条 Toast（source + sender + content）在 60 秒内只报一次
    const dupKey = `${src}|${sender}|${content}`;
    if (seenToastMsgs.has(dupKey)) continue;
    seenToastMsgs.set(dupKey, now);
    // 如果 sender/content 都空，退化成窗口标题兜底的样子（不太可能发生，守护进程已过滤）
    if (!sender && !content) {
      notifyMessage(src, String(item.label || src), 'toast');
    } else {
      notifyMessage(src, '', 'toast', { sender, content });
    }
  }
}

// ---------- 系统监控：解析守护进程输出 ----------
// 守护进程状态变化时推给面板（只在变化时发，避免每 5 秒刷一次）
function setMonitorState(patch) {
  let changed = false;
  for (const k of Object.keys(patch)) {
    if (k === 'lastTickAt') continue; // 时间戳每次都变，不参与“是否需要广播”的判断
    if (monitorState[k] !== patch[k]) changed = true;
  }
  Object.assign(monitorState, patch);
  if (changed) broadcast('monitor:status', { ...monitorState });
}

function scheduleMonitorRestart(reason) {
  if (quitting || monitorRestartTimer) return;
  monitorState.attempts += 1;
  // 3s / 6s / 12s / 24s / 30s 封顶：杀软拦截、脚本被删这类持续失败不刷屏也不放弃
  const delay = Math.min(30000, 3000 * Math.pow(2, Math.min(monitorState.attempts - 1, 4)));
  setMonitorState({ alive: false, lastError: reason });
  console.error(`[monitor] ${reason}，${delay}ms 后重启（第 ${monitorState.attempts} 次）`);
  monitorRestartTimer = setTimeout(() => {
    monitorRestartTimer = null;
    if (!quitting) startMonitor();
  }, delay);
}

function startMonitor() {
  if (!platform.isWin) {
    console.warn('[monitor] 当前平台暂不支持 PowerShell 守护进程，跳过启动');
    setMonitorState({ alive: false, lastError: '当前平台暂不支持' });
    return;
  }
  const script = path.join(__dirname, '..', 'scripts', 'monitor-daemon.ps1');
  try {
    monitorProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
      cwd: path.dirname(script),
      windowsHide: true,
    });

    const rl = readline.createInterface({ input: monitorProc.stdout });
    rl.on('line', (line) => {
      try {
        const data = JSON.parse(line.trim());
        // 收到一帧合法数据说明守护进程活着；重试计数归零
        setMonitorState({ alive: true, attempts: 0, lastError: '', lastTickAt: Date.now() });
        onMonitorTick(data);
      } catch (e) { /* skip non-json lines */ }
    });

    // 注意：spawn 失败（如 powershell.exe 被拦截/不在 PATH）只会触发 error + close，
    // 不会触发 exit —— 之前只监听 exit，导致守护进程挂了以后再也不会重启，
    // 而面板一直显示“监控中”。
    monitorProc.on('error', (err) => {
      setMonitorState({ alive: false, lastError: '启动失败：' + err.message });
      scheduleMonitorRestart('守护进程启动失败（' + err.message + '）');
    });
    monitorProc.on('exit', (code) => {
      monitorProc = null;
      if (quitting) return;
      scheduleMonitorRestart('守护进程退出（code=' + code + '）');
    });
    monitorProc.on('close', () => {
      // 与 exit 一并兜底：spawn 失败时只有 close
      if (monitorProc === null) return;
      monitorProc = null;
      if (quitting) return;
      scheduleMonitorRestart('守护进程已关闭');
    });
  } catch (e) {
    monitorProc = null;
    scheduleMonitorRestart('无法启动守护进程（' + e.message + '）');
  }
}

// ---------- wpn-poll.js：Toast SQLite 轮询 ----------
// spawn 独立 node 进程跑 scripts/wpn-poll.js，读 wpndatabase.db 输出 JSON 行。
// 必须用 'node' 而不是 process.execPath（electron.exe），因为 better-sqlite3
// 的 prebuilt binary 匹配本地 Node ABI (v24)，不匹配 Electron 内置 Node (v20)。
function scheduleWpnPollerRestart(reason) {
  if (quitting || wpnPollerRestartTimer) return;
  wpnPollerAttempts += 1;
  const delay = Math.min(30000, 3000 * Math.pow(2, Math.min(wpnPollerAttempts - 1, 4)));
  console.error(`[wpn-poller] ${reason}，${delay}ms 后重启（第 ${wpnPollerAttempts} 次）`);
  wpnPollerRestartTimer = setTimeout(() => {
    wpnPollerRestartTimer = null;
    if (!quitting) spawnWpnPoller();
  }, delay);
}

function spawnWpnPoller() {
  if (!platform.isWin) {
    console.warn('[wpn-poll] wpndatabase.db 是 Windows 专属，当前平台跳过 Toast 数据库轮询');
    return;
  }
  const script = path.join(__dirname, '..', 'scripts', 'wpn-poll.js');
  if (!fs.existsSync(script)) {
    scheduleWpnPollerRestart('wpn-poll.js 不存在');
    return;
  }
  try {
    wpnPollerProc = spawn('node', [script], {
      cwd: path.join(__dirname, '..', 'scripts'),
      windowsHide: true,
    });

    const rl = readline.createInterface({ input: wpnPollerProc.stdout });
    rl.on('line', (line) => {
      if (!line || !line.trim()) return;
      try {
        const data = JSON.parse(line.trim());
        wpnPollerAttempts = 0; // 收到有效行说明活了，重置退避
        if (!data.isIm) return;
        const src = String(data.primaryId || data.appName || '').toLowerCase();
        if (!src) return;
        // 缓存最近的 sender + content，供音频监听路径兜底
        const sender = data.sender || '';
        const content = data.content || '';
        if (sender || content) {
          recentImToast.set(src, { sender, content, at: Date.now() });
        }
        notifyMessage(src, '', 'toast', { sender, content });
      } catch (e) { /* skip non-json */ }
    });

    wpnPollerProc.stderr.on('data', () => { /* 静默 wpn-poll 的 log 输出 */ });

    wpnPollerProc.on('error', (err) => {
      wpnPollerProc = null;
      scheduleWpnPollerRestart('spawn 失败（' + err.message + '）');
    });
    wpnPollerProc.on('exit', (code) => {
      wpnPollerProc = null;
      if (quitting) return;
      scheduleWpnPollerRestart('退出（code=' + code + '）');
    });
    wpnPollerProc.on('close', () => {
      if (wpnPollerProc === null) return;
      wpnPollerProc = null;
      if (quitting) return;
      scheduleWpnPollerRestart('已关闭');
    });
  } catch (e) {
    wpnPollerProc = null;
    scheduleWpnPollerRestart('启动异常（' + e.message + '）');
  }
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

  // ---- QQ / 微信 等 IM 窗口标题（消息提醒兜底） ----
  onIMTitles(data.ims);
  // ---- Toast 通知（能拿到好友名 + 消息内容）----
  onIMToasts(data.im_toasts);

  // ---- 网络 ----
  // 守护进程为省 CPU 每 6 轮（约 30 秒）才刷新一次网卡计数，所以速率的除数必须是
  // “两次真实采样之间的间隔”，不能拿本轮 5 秒的 tick 当除数：
  // 否则 5/6 的轮次 delta 为 0（面板一直显示 0 B/s），刷新那一轮又按 5 秒去除（放大约 6 倍）。
  const netAt = Number(data.net_t) > 0 ? Number(data.net_t) * 1000 : now;
  if (net.last && netAt > net.last.sampleAt) {
    const deltaT = (netAt - net.last.sampleAt) / 1000;
    if (deltaT > 0 && deltaT < 300) {
      const drx = Math.max(0, (data.rx || 0) - net.last.rx);
      const dtx = Math.max(0, (data.tx || 0) - net.last.tx);
      net.rxSpeed = drx / deltaT;
      net.txSpeed = dtx / deltaT;
      net.totalRx += drx;
      net.totalTx += dtx;
      net.history.push({
        t: netAt,
        rx: Math.round(net.rxSpeed),
        tx: Math.round(net.txSpeed),
      });
      if (net.history.length > 120) net.history.shift();
    }
  }
  net.last = { sampleAt: netAt, rx: data.rx || 0, tx: data.tx || 0 };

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
    audio: audioState,
    monitor: { ...monitorState },
    vitals: sampleVitals(),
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
  let x = config.petPos && typeof config.petPos.x === 'number' ? config.petPos.x : workArea.x + workArea.width - 300;
  let y = config.petPos && typeof config.petPos.y === 'number' ? config.petPos.y : workArea.y + workArea.height - 380;
  // 防止位置跑到屏幕外（比如换了屏幕/分辨率），越界则回到右下角
  const maxX = workArea.x + workArea.width - 60;
  const maxY = workArea.y + workArea.height - 60;
  if (x < workArea.x - 220 || x > maxX || y < workArea.y - 260 || y > maxY) {
    x = workArea.x + workArea.width - 300;
    y = workArea.y + workArea.height - 380;
  }
  petWin = new BrowserWindow({
    width: 280,
    height: 360,
    x,
    y,
    ...platform.getPetWindowOptions(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // 关键：默认整窗鼠标穿透，由渲染进程按“真实轮廓”动态打开/关闭，
  // 这样透明区域和宠物轮廓外的矩形都不会挡住下面窗口的点击。
  // macOS: 隐藏 Dock 图标（skipTaskbar 在 macOS 上不隐藏 Dock）
  if (platform.isMac) { try { app.dock?.hide(); } catch (e) {} }

  petWin.setIgnoreMouseEvents(true, { forward: true });
  const topLevel = platform.getAlwaysOnTopLevel(config.topLevel);
  petWin.setAlwaysOnTop(config.alwaysOnTop, config.alwaysOnTop ? topLevel : 'normal');
  petWin.loadFile(path.join(__dirname, 'pet.html'));

  // 渲染进程的 warning / error 落到 logs/render.log，便于排查交互问题
  // 注意：Electron 28+ 的事件签名是 (event, details)，旧版是 (event, level, message, line, sourceId)
  petWin.webContents.on('console-message', (...args) => {
    const d = args[1];
    let level, message, sourceId, line;
    if (d && typeof d === 'object' && 'message' in d) {
      level = d.level; message = d.message; sourceId = d.sourceId; line = d.lineNumber;
    } else {
      level = args[1]; message = args[2]; line = args[3]; sourceId = args[4];
    }
    const bad = level === 'warning' || level === 'error' || (typeof level === 'number' && level >= 2);
    if (!bad) return;
    try {
      fs.appendFileSync(path.join(__dirname, '..', 'logs', 'render.log'),
        new Date().toISOString() + ' [' + level + '] ' + message + ' (' + sourceId + ':' + line + ')\n');
    } catch (e) { /* ignore */ }
  });

  // 重新显示后恢复“默认穿透”，避免上次关闭时的状态残留
  petWin.on('show', () => {
    if (!petWin || petWin.isDestroyed()) return;
    petWin.setIgnoreMouseEvents(true, { forward: true });
    mouseIgnored = true;
    petWin.webContents.send('pet:mouse-reset');
    petWin.webContents.send('pet:visibility', true);
  });
  petWin.on('hide', () => {
    if (petWin && !petWin.isDestroyed()) petWin.webContents.send('pet:visibility', false);
  });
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

// 把本进程的托盘图标标记为"在任务栏显示"（Windows 11 默认会把它收进溢出面板）。
// 设置写在 HKCU\Control Panel\NotifyIconSettings 下对应 exe 的条目里，
// explorer 只在启动时读取，所以首次设置后需要重启一次 explorer 才生效。
function ensureTrayPromoted() {
  if (process.platform !== 'win32') return;
  try {
    const exe = process.execPath;
    if (/[^\x00-\x7F]/.test(exe)) {
      console.warn('[tray] execPath contains non-ASCII characters, Windows may fail to register the tray icon:', exe);
    }
    const ps = [
      '$k = "HKCU:\\Control Panel\\NotifyIconSettings";',
      'if (Test-Path $k) {',
      'Get-ChildItem $k | ForEach-Object {',
      '$p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;',
      "if ($p.ExecutablePath -eq '" + exe.replace(/'/g, "''") + "' -and $p.IsPromoted -ne 1) {",
      'Set-ItemProperty $_.PSPath -Name IsPromoted -Value 1 -Type DWord',
      '}',
      '}',
      '}',
    ].join(' ');
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000, windowsHide: true }, () => { /* ignore */ });
  } catch (e) { /* 非关键路径，失败忽略 */ }
}

function createTray() {
  // 托盘图标用 PNG（nativeImage 对 PNG 解码最稳），显示问题靠 AppUserModelId 解决
  const iconPath = path.join(__dirname, 'assets', 'tray.png');
  let icon;
  try {
    if (fs.existsSync(iconPath)) {
      icon = nativeImage.createFromPath(iconPath);
      // Windows 托盘用 32x32 最稳妥，过大可能导致部分系统不显示
      if (!icon.isEmpty() && (icon.getSize().width > 32 || icon.getSize().height > 32)) {
        icon = icon.resize({ width: 32, height: 32 });
      }
    }
  } catch (e) { /* 图片解析失败走兜底 */ }
  if (!icon || icon.isEmpty()) {
    // 兜底：生成 16x16 的圆点图标
    icon = nativeImage.createEmpty();
  }
  try {
    tray = new Tray(icon);
  } catch (e) {
    console.error('tray create error:', e.message);
    return;
  }
  // 调试日志：仅在图标异常或日志超过 64KB 时写入，避免长期运行无限增长
  try {
    const _fs = require('fs');
    const _logPath = require('path').join(__dirname, '..', 'logs', 'tray.log');
    let _sz = 0;
    try { _sz = _fs.statSync(_logPath).size; } catch (e) { _sz = 0; }
    if (icon.isEmpty() || _sz > 65536) {
      if (_sz > 65536) { try { _fs.unlinkSync(_logPath); } catch (e) { /* ignore */ } }
      _fs.appendFileSync(_logPath, new Date().toISOString() + ' tray created empty=' + icon.isEmpty() + ' size=' + JSON.stringify(icon.getSize()) + '\n');
    }
  } catch (e) { /* ignore */ }
  tray.setToolTip('桌面宠物');
  const menu = Menu.buildFromTemplate([
    { label: '显示/隐藏宠物', click: () => togglePet() },
    { label: '打开统计面板', click: () => createDashboardWindow() },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => togglePet());
  // 图标注册自检：Windows 上如果 exe 路径含非 ASCII 字符（比如中文目录），
  // Shell_NotifyIcon 会静默失败——Tray 对象正常、图标数据正常，但通知区域里没有图标，
  // 表现为 getBounds() 返回全 0。这里只在异常时记一条日志，正常时不写。
  setTimeout(() => {
    try {
      const _b = tray.getBounds();
      if (!_b || !_b.width || !_b.height) {
        fs.appendFileSync(path.join(__dirname, '..', 'logs', 'tray.log'),
          new Date().toISOString() + ' tray icon NOT registered by shell bounds=' + JSON.stringify(_b) + ' execPath=' + process.execPath + '\n');
      }
    } catch (e) { /* ignore */ }
  }, 3000);
  // Windows 11 默认把新出现的托盘图标收进"隐藏的图标"面板里，
  // 这里把本进程的图标标记为在任务栏显示（explorer 重启后生效，之后一直有效）。
  setTimeout(ensureTrayPromoted, 6000);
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
      petWin.webContents.send('config:update', config);
    }
    if (dashWin && !dashWin.isDestroyed()) {
      dashWin.webContents.send('config:update', config);
    }
    return config;
  });

  // 内在状态：独立文件，不混进 config，避免广播 config:update 造成回环
  ipcMain.handle('state:get', () => loadPetState());
  ipcMain.handle('state:set', (e, state) => { persistPetState(state || {}); return true; });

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
    audio: audioState,
    monitor: { ...monitorState },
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
      cursorLastSent.x = -1; cursorLastSent.y = -1;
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
      cursorLastSent.x = -1; cursorLastSent.y = -1;
    }
  });

  // 查询系统光标相对宠物窗口的位置（用于窗口刚显示、鼠标还没移动时的首次命中）
  ipcMain.handle('window:cursor', () => {
    if (!petWin || petWin.isDestroyed()) return null;
    try {
      const p = screen.getCursorScreenPoint();
      const b = petWin.getBounds();
      return { x: p.x - b.x, y: p.y - b.y, inside: p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height };
    } catch (e) { return null; }
  });

  // 渲染进程（音频监听路径）查询最近 IM toast 的 sender + content
  // 场景：QQ/微信响了提示音（音频监听抓到），但没弹 Windows Toast → wpn-poll 没数据
  // 此时让渲染层查一下缓存里有没有最近 60 秒内的同 source toast
  ipcMain.handle('im-toast:latest', (e, source) => {
    const now = Date.now();
    const s = String(source || '').toLowerCase();
    // 先清理过期缓存
    for (const [k, v] of recentImToast) {
      if (now - v.at > 60000) recentImToast.delete(k);
    }
    // 精确匹配 source
    if (s && recentImToast.has(s)) {
      const v = recentImToast.get(s);
      if (now - v.at <= 60000) return { sender: v.sender, content: v.content, ageMs: now - v.at };
    }
    // 兜底：返回最近一条（不限 source），60 秒内有效
    let best = null;
    let bestAge = Infinity;
    for (const [k, v] of recentImToast) {
      const age = now - v.at;
      if (age <= 60000 && age < bestAge) { best = { source: k, sender: v.sender, content: v.content, ageMs: age }; bestAge = age; }
    }
    return best;
  });
  // 同步版本（sendSync）— 渲染进程音频监听路径用，避免 async/await 崩溃
  ipcMain.on('im-toast:latest-sync', (e, source) => {
    const now = Date.now();
    const s = String(source || '').toLowerCase();
    for (const [k, v] of recentImToast) {
      if (now - v.at > 60000) recentImToast.delete(k);
    }
    if (s && recentImToast.has(s)) {
      const v = recentImToast.get(s);
      if (now - v.at <= 60000) { e.returnValue = { sender: v.sender, content: v.content, ageMs: now - v.at }; return; }
    }
    let best = null, bestAge = Infinity;
    for (const [k, v] of recentImToast) {
      const age = now - v.at;
      if (age <= 60000 && age < bestAge) { best = { source: k, sender: v.sender, content: v.content, ageMs: age }; bestAge = age; }
    }
    e.returnValue = best;
  });

  // 按真实轮廓切换鼠标穿透（渲染进程命中测试后调用）
  ipcMain.on('window:ignore-mouse', (e, ignore) => {
    if (petWin && !petWin.isDestroyed()) {
      try {
        // forward 只在开启穿透时有效；关闭穿透时必须不带 options，
        // 否则 Windows 上 WS_EX_TRANSPARENT 不会被清除（点击会一直穿透）。
        if (ignore) petWin.setIgnoreMouseEvents(true, { forward: true });
        else petWin.setIgnoreMouseEvents(false);
        mouseIgnored = !!ignore;
      } catch (err) { /* 窗口正在销毁 */ }
    }
  });

  // 光标轮询：Windows 上 setIgnoreMouseEvents 的 forward 参数无效，
  // 整窗穿透后渲染进程收不到任何鼠标事件，因此改由主进程轮询全局光标，
  // 把相对坐标推给渲染进程做真实轮廓命中，命中才关闭穿透。
  // 优化：光标位置没变时跳过 IPC，避免静止时每 100ms 一次跨进程通信。
  if (!cursorWatchTimer) {
    cursorWatchTimer = setInterval(() => {
      if (!petWin || petWin.isDestroyed() || !petWin.isVisible()) return;
      let p;
      try { p = screen.getCursorScreenPoint(); } catch (e) { return; }
      const b = petWin.getBounds();
      const x = p.x - b.x;
      const y = p.y - b.y;
      const inside = x >= 0 && x < b.width && y >= 0 && y < b.height;
      if (!inside) {
        // 光标离开窗口：恢复整窗穿透，并同步通知渲染进程重置可交互状态。
        // 不同步的话，渲染进程的 mouseInteractive 仍是 true，去重逻辑会挡住下次进入，
        // 表现为"离开一次后再也点不动"。
        cursorLastSent.x = -1; cursorLastSent.y = -1;
        if (!mouseIgnored) {
          petWin.setIgnoreMouseEvents(true, { forward: true });
          mouseIgnored = true;
        }
        try { petWin.webContents.send('pet:mouse-reset'); } catch (e) { /* ignore */ }
        return;
      }
      if (x === cursorLastSent.x && y === cursorLastSent.y) return; // 光标未移动，无需重复计算
      cursorLastSent.x = x;
      cursorLastSent.y = y;
      try { petWin.webContents.send('pet:cursor', { x, y }); } catch (e) { /* ignore */ }
    }, 100);
  }

  // 渲染进程上报音频检测状态
  ipcMain.on('audio:state', (e, state) => {
    if (!state || typeof state !== 'object') return;
    audioState = {
      ...audioState,
      ...state,
      at: Date.now(),
    };
    broadcast('audio:update', audioState);
  });

  // 面板 / 调试：在宠物窗口触发一条演示事件
  ipcMain.on('pet:test-event', (e, kind) => {
    if (petWin && !petWin.isDestroyed()) {
      if (!petWin.isVisible()) petWin.show();
      petWin.webContents.send('pet:test-event', String(kind || 'message'));
    }
  });
  // 手动模拟一条 IM 消息（调试用）
  ipcMain.on('pet:fake-message', (e, payload) => {
    const p = payload || {};
    notifyMessage(p.source || 'qq', p.title || '', p.via || 'manual', {
      sender: p.sender || '',
      content: p.content || '',
    });
  });

  ipcMain.on('dashboard:open', () => createDashboardWindow());
  ipcMain.on('pet:quit', () => { quitting = true; app.quit(); });
  ipcMain.on('pet:hide', () => { if (petWin && !petWin.isDestroyed()) petWin.hide(); });
}

// ---------- 应用生命周期 ----------
// Windows 下设置 AppUserModelId 可确保任务栏/托盘图标正确归类与显示
app.setAppUserModelId('com.deskpet.app');
// Windows 11 console 会话下需要这两个开关防止 STATUS_BREAKPOINT (0x80000003) 崩溃
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Chromium 隐藏开关：让桌面捕获支持系统音频回环（macOS / Linux 需要，Windows 同时受益）
app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,PulseaudioLoopbackForScreenShare');

app.whenReady().then(() => {
  // 允许麦克风/音频/桌面音频捕获（本地应用，音乐律动与录音需要）
  const ALLOWED_PERMISSIONS = ['media', 'display-capture', 'mediaKeySystem', 'notifications'];
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    return callback(ALLOWED_PERMISSIONS.includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return ALLOWED_PERMISSIONS.includes(permission);
  });

  // 系统音频输出回环：宠物用它来检测音乐、QQ/微信提示音、警告音
  // 渲染进程调用 getDisplayMedia({ audio: true }) 时自动选择主屏并附带 loopback 音频。
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.length) {
        callback({});
        return;
      }
      callback({ video: sources[0], audio: 'loopback' });
    } catch (err) {
      console.error('display media handler error:', err.message);
      callback({});
    }
  }, { useSystemPicker: false });
  ensureDir(dataDir);
  ensureDir(voiceDir);
  loadConfig();
  loadStats();
  registerIPC();
  createPetWindow();
  createTray();
  startMonitor();
  spawnWpnPoller();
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
  if (monitorRestartTimer) { clearTimeout(monitorRestartTimer); monitorRestartTimer = null; }
  if (monitorProc) {
    try { monitorProc.kill(); } catch (e) { /* ignore */ }
  }
  if (wpnPollerRestartTimer) { clearTimeout(wpnPollerRestartTimer); wpnPollerRestartTimer = null; }
  if (wpnPollerProc) {
    try { wpnPollerProc.kill(); } catch (e) { /* ignore */ }
  }
});
