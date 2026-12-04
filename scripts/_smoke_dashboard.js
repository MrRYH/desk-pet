// Electron 可视化冒烟：截取统计面板“声音检测与消息提醒”设置区
// 运行：npx electron scripts/_smoke_dashboard.js
// 输出：.tmp-electron/shots/dashboard-*.png

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', '.tmp-electron', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = {
  voiceEnabled: true, mute: false, autoRemind: true, remindIntervalMin: 45,
  autoDance: true, musicDance: true, alwaysOnTop: true, voiceStyle: 'default',
  customVoice: null, audioDetect: true, audioSensitivity: 60, scareEffect: true,
  reminderStyle: 'big', notifySound: true,
  llm: { provider: 'deepseek', apiKey: 'sk-test', baseUrl: '', model: 'deepseek-chat' },
};

const stats = {
  today: '2026-12-04',
  current: { category: 'work', name: 'code', title: 'desk-pet - main.js', idle: false },
  total: { work: 7200, game: 1800, fun: 900, other: 600, idle: 300 },
  breakdown: { code: { seconds: 7200, category: 'work', title: 'desk-pet' } },
  net: { rxSpeed: 123456, txSpeed: 2345, totalRx: 12345678, totalTx: 234567, history: [] },
  music: { playing: false, app: '', title: '' },
  audio: { mode: 'loopback', message: '系统音频回环已连接', level: 0.42, music: true, bpm: 128 },
  uptimeSec: 3600,
};

app.whenReady().then(async () => {
  ipcMain.handle('config:get', () => cfg);
  ipcMain.handle('config:set', (e, patch) => Object.assign(cfg, patch));
  ipcMain.handle('stats:get', () => stats);
  ipcMain.handle('voice:list', () => []);
  ipcMain.handle('voice:read', () => null);
  ipcMain.handle('voice:save', () => ({ ok: true }));
  ipcMain.handle('voice:delete', () => ({ ok: true }));
  ipcMain.on('pet:test-event', () => {});
  ipcMain.on('audio:state', () => {});

  const win = new BrowserWindow({
    width: 900,
    height: 1000,
    show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });

  try {
    await win.loadFile(path.join(__dirname, '..', 'src', 'dashboard.html'));
    await sleep(900);
    const shot = async (name) => {
      const img = await win.webContents.capturePage();
      const file = path.join(OUT, name + '.png');
      fs.writeFileSync(file, img.toPNG());
      console.log('  📸', file);
    };
    await shot('dashboard-top');
    await win.webContents.executeJavaScript(`document.querySelector('.sound-card').scrollIntoView({block:'start'}); true;`);
    await sleep(500);
    await shot('dashboard-sound');
    win.destroy();
    app.exit(0);
  } catch (e) {
    console.error('面板截图失败：', e && e.stack ? e.stack : e);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
