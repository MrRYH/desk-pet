// Electron 可视化冒烟：截取宠物在待机、QQ/微信提醒、惊吓、跳舞时的画面
// 运行：npx electron scripts/_smoke_visual.js
// 输出：.tmp-electron/shots/*.png

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const OUT = path.join(__dirname, '..', '.tmp-electron', 'shots');
fs.mkdirSync(OUT, { recursive: true });

function baseConfig(style) {
  return {
    voiceEnabled: false,
    mute: true,
    autoRemind: false,
    autoDance: false,
    musicDance: true,
    audioDetect: false,
    audioSensitivity: 60,
    scareEffect: true,
    reminderStyle: style || 'big',
    notifySound: false,
    voiceStyle: 'default',
    customVoice: null,
    alwaysOnTop: false,
    llm: { provider: 'none', apiKey: '', baseUrl: '', model: '' },
  };
}

const stats = {
  today: '2026-01-01',
  current: { category: 'other', name: 'smoke', title: 'visual', idle: false },
  total: { work: 0, game: 0, fun: 0, other: 0, idle: 0 },
  breakdown: {},
  net: { rxSpeed: 0, txSpeed: 0, totalRx: 0, totalTx: 0, history: [] },
  music: { playing: false, app: '', title: '' },
  uptimeSec: 1,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  ipcMain.handle('config:get', () => baseConfig('big'));
  ipcMain.handle('stats:get', () => stats);
  ipcMain.handle('voice:read', () => null);
  ipcMain.handle('ai:chat', () => null);
  ipcMain.on('audio:state', () => {});
  ipcMain.on('window:ignore-mouse', () => {});
  ipcMain.on('window:move', () => {});
  ipcMain.handle('window:moveTo', () => true);

  const win = new BrowserWindow({
    width: 280,
    height: 360,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      backgroundThrottling: false,
    },
  });

  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    const file = path.join(OUT, name + '.png');
    fs.writeFileSync(file, img.toPNG());
    console.log('  📸', file);
  };

  try {
    await win.loadFile(path.join(__dirname, '..', 'src', 'pet.html'));
    await sleep(1200);
    await win.webContents.executeJavaScript(`
      document.documentElement.style.background = '#e9eef5';
      document.body.style.background = '#e9eef5';
      true;
    `);
    await sleep(300);
    await shot('01-idle');

    // 大气泡 QQ
    await win.webContents.executeJavaScript(`window.__pet.showMessageReminder({source:'qq',title:'团团：今晚一起打游戏吗？',via:'test'}); true;`);
    await sleep(500);
    await shot('02-msg-big-qq');
    await win.webContents.executeJavaScript(`document.getElementById('msgClose').click(); true;`);
    await sleep(2700);

    // 小气泡微信
    win.webContents.send('config:update', baseConfig('small'));
    await sleep(180);
    await win.webContents.executeJavaScript(`window.__pet.showMessageReminder({source:'wechat',title:'妈妈：记得吃饭',via:'test'}); true;`);
    await sleep(500);
    await shot('03-msg-small-wechat');
    await win.webContents.executeJavaScript(`document.getElementById('msgClose').click(); true;`);
    await sleep(2700);

    // 角落 Toast
    win.webContents.send('config:update', baseConfig('toast'));
    await sleep(180);
    await win.webContents.executeJavaScript(`window.__pet.showMessageReminder({source:'wechat',title:'老板：十分钟后开会',via:'test'}); true;`);
    await sleep(500);
    await shot('04-msg-toast');
    await win.webContents.executeJavaScript(`document.getElementById('msgClose').click(); true;`);
    await sleep(2700);

    // 徽标
    win.webContents.send('config:update', baseConfig('badge'));
    await sleep(180);
    await win.webContents.executeJavaScript(`window.__pet.showMessageReminder({source:'qq',title:'1 条新消息',via:'test'}); true;`);
    await sleep(500);
    await shot('05-msg-badge');
    await win.webContents.executeJavaScript(`document.getElementById('msgClose').click(); document.getElementById('msgBadge').classList.add('hidden'); true;`);

    // 惊吓
    await win.webContents.executeJavaScript(`window.__pet.triggerScare(); true;`);
    await sleep(220);
    await shot('06-scare');
    await sleep(1600);

    // 音乐跳舞
    win.webContents.send('config:update', baseConfig('big'));
    await sleep(180);
    await win.webContents.executeJavaScript(`window.__pet.enterMusicMode(); true;`);
    await sleep(600);
    await shot('07-dance');

    win.destroy();
    app.exit(0);
  } catch (e) {
    console.error('可视化测试异常：', e && e.stack ? e.stack : e);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
