// Electron 冒烟测试：加载真实 pet.html，验证“系统音频 -> 分类器 -> 音乐态”链路
// 运行：npx electron scripts/_smoke_pet_audio.js

const { app, BrowserWindow, ipcMain, session, desktopCapturer } = require('electron');
const path = require('path');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,PulseaudioLoopbackForScreenShare');

let lastAudioState = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function testConfig() {
  return {
    voiceEnabled: false,
    mute: true,
    autoRemind: false,
    autoDance: false,
    musicDance: true,
    audioDetect: true,
    audioSensitivity: 70,
    scareEffect: true,
    reminderStyle: 'big',
    notifySound: false,
    voiceStyle: 'default',
    customVoice: null,
    alwaysOnTop: false,
    llm: { provider: 'none', apiKey: '', baseUrl: '', model: '' },
  };
}

function testStats() {
  return {
    today: '2026-01-01',
    current: { category: 'other', name: 'smoke', title: 'audio-smoke', idle: false },
    total: { work: 0, game: 0, fun: 0, other: 0, idle: 0 },
    breakdown: {},
    net: { rxSpeed: 0, txSpeed: 0, totalRx: 0, totalTx: 0, history: [] },
    music: { playing: false, app: '', title: '' },
    uptimeSec: 1,
  };
}

app.whenReady().then(async () => {
  const ALLOWED = ['media', 'display-capture', 'mediaKeySystem', 'notifications'];
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(ALLOWED.includes(permission)));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => ALLOWED.includes(permission));
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.length) return callback({});
      callback({ video: sources[0], audio: 'loopback' });
    } catch (e) {
      callback({});
    }
  }, { useSystemPicker: false });

  ipcMain.handle('config:get', () => testConfig());
  ipcMain.handle('stats:get', () => testStats());
  ipcMain.handle('voice:read', () => null);
  ipcMain.handle('ai:chat', () => null);
  ipcMain.on('audio:state', (e, s) => { lastAudioState = s; });
  ipcMain.on('window:ignore-mouse', () => {});
  ipcMain.on('window:move', () => {});
  ipcMain.handle('window:moveTo', () => true);

  const win = new BrowserWindow({
    width: 280,
    height: 360,
    x: 40,
    y: 40,
    show: false,
    transparent: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  try {
    await win.loadFile(path.join(__dirname, '..', 'src', 'pet.html'));
    await new Promise((r) => setTimeout(r, 2600)); // 等音频检测启动

    // 在页面里播放一段持续测试音，模拟系统正在输出音乐
    const started = await win.webContents.executeJavaScript(`(async () => {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      if (ctx.state === 'suspended') await ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 440;
      gain.gain.value = 0.22;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      window.__smokeTone = { ctx, osc, gain };
      return ctx.state;
    })()`);
    await new Promise((r) => setTimeout(r, 2200));

    const diag = await win.webContents.executeJavaScript(`(async () => {
      const m = window.__petAudio;
      const buf = new Uint8Array(m.analyser.fftSize);
      const freq = new Uint8Array(m.analyser.frequencyBinCount);
      let maxRms = 0;
      let peakBin = -1;
      let peakVal = 0;
      for (let i = 0; i < 12; i++) {
        m.analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let j = 0; j < buf.length; j++) { const v = (buf[j] - 128) / 128; sum += v * v; }
        maxRms = Math.max(maxRms, Math.sqrt(sum / buf.length));
        m.analyser.getByteFrequencyData(freq);
        for (let j = 1; j < freq.length; j++) if (freq[j] > peakVal) { peakVal = freq[j]; peakBin = j; }
        await new Promise((r) => setTimeout(r, 50));
      }
      const track = m.stream && m.stream.getAudioTracks()[0];
      return {
        ctxState: m.ctx && m.ctx.state,
        sampleRate: m.ctx && m.ctx.sampleRate,
        peakHz: Math.round(peakBin * (m.ctx.sampleRate / m.analyser.fftSize)),
        peakVal,
        maxRms: Math.round(maxRms * 10000) / 10000,
        toneCtxState: window.__smokeTone && window.__smokeTone.ctx.state,
        toneGain: window.__smokeTone && window.__smokeTone.gain.gain.value,
        trackSettings: track && track.getSettings ? track.getSettings() : null,
      };
    })()`);
    console.log('原始回环诊断：', JSON.stringify(diag));
    await new Promise((r) => setTimeout(r, 2400));

    const pageState = await win.webContents.executeJavaScript(`({
      audio: window.__pet.getAudioState(),
      hitTest: typeof window.__petHitTest
    })`);
    const state = Object.assign({}, pageState, { reported: lastAudioState });
    state.toneState = started;

    console.log('宠物音频链路：', JSON.stringify(state, null, 2));
    const pass = !!(state.audio && state.audio.music) && lastAudioState && lastAudioState.mode === 'loopback';
    console.log(pass ? '✓ 系统音频检测 -> 音乐跳舞链路可用' : '✗ 音乐检测未生效');

    // 停止测试音，验证会自动退出音乐态
    await win.webContents.executeJavaScript(`(() => { try { window.__smokeTone.osc.stop(); window.__smokeTone.ctx.close(); } catch (e) {} return true; })()`);
    await new Promise((r) => setTimeout(r, 3400));
    const after = await win.webContents.executeJavaScript(`window.__pet.getAudioState()`);
    console.log('停止音乐后：', JSON.stringify(after));
    const stopPass = !after || after.music === false;
    if (!stopPass) console.log('✗ 停止音乐后未退出音乐态');

    // ---- 警告音 -> 惊吓效果 ----
    await sleep(1200);
    await win.webContents.executeJavaScript(`(async () => {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      await ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 1600;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.65);
      window.__smokeAlarm = ctx;
      return true;
    })()`);
    await sleep(1300);
    const scared = await win.webContents.executeJavaScript(`({
      scaredClass: document.getElementById('pet').classList.contains('scared'),
      flash: document.getElementById('scareFlash').classList.contains('active'),
      sign: document.getElementById('signIcon').textContent
    })`);
    console.log('警告音惊吓：', JSON.stringify(scared));
    const scarePass = !!(scared.scaredClass || scared.flash || scared.sign === '❗');
    if (!scarePass) console.log('✗ 警告音未触发惊吓');

    // ---- 双响提示音 -> 消息提醒 ----
    await sleep(1500);
    await win.webContents.executeJavaScript(`(async () => {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      await ctx.resume();
      const beep = (at) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 1180;
        const t0 = ctx.currentTime + at;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t0); osc.stop(t0 + 0.18);
      };
      beep(0);
      beep(0.28);
      window.__smokeChime = ctx;
      return true;
    })()`);
    await sleep(2200);
    const msg = await win.webContents.executeJavaScript(`({
      cardVisible: !document.getElementById('msgCard').classList.contains('hidden'),
      source: document.getElementById('msgSource').textContent,
      title: document.getElementById('msgTitle').textContent,
      style: document.getElementById('msgCard').className
    })`);
    console.log('提示音消息提醒：', JSON.stringify(msg));
    const msgPass = !!msg.cardVisible;
    if (!msgPass) console.log('✗ 提示音未触发消息提醒');

    // ---- 隐藏 / 显示窗口时音频检测应停止 / 恢复 ----
    win.webContents.send('pet:visibility', false);
    await sleep(500);
    const hiddenMode = await win.webContents.executeJavaScript(`window.__petAudio.mode`);
    win.webContents.send('pet:visibility', true);
    await sleep(1800);
    const shownMode = await win.webContents.executeJavaScript(`window.__petAudio.mode`);
    console.log('隐藏/显示音频状态：', hiddenMode, '->', shownMode);
    const visibilityPass = hiddenMode === 'off' && shownMode === 'loopback';
    if (!visibilityPass) console.log('✗ 隐藏/显示时音频检测未正确停止/恢复');

    win.destroy();
    app.exit(pass && stopPass && scarePass && msgPass && visibilityPass ? 0 : 1);
  } catch (e) {
    console.error('测试异常：', e && e.stack ? e.stack : e);
    if (win && !win.isDestroyed()) win.destroy();
    app.exit(2);
  }
});
