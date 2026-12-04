// Electron 冒烟测试：验证 Windows 系统音频输出回环（loopback）可被渲染进程捕获
// 运行：npx electron scripts/_smoke_audio.js
// 原理：在隐藏窗口里播放一段 440Hz 测试音，同时用 getDisplayMedia 回环捕获系统输出，
//       如果 RMS 明显大于 0，说明“检测音频输出”链路可用。

const { app, BrowserWindow, session, desktopCapturer } = require('electron');
const path = require('path');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,PulseaudioLoopbackForScreenShare');

function pageTest() {
  return (async () => {
    const result = {
      hasDisplayMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia),
      audioTracks: 0,
      videoTracks: 0,
      trackLabel: '',
      sampleRate: 0,
      rms: 0,
      error: '',
    };
    let ctx = null;
    let osc = null;
    let stream = null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      if (ctx.state === 'suspended') await ctx.resume();
      result.sampleRate = ctx.sampleRate;

      // 播放测试音：440Hz + 880Hz，确保覆盖中频
      osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.25;
      osc.frequency.value = 440;
      osc.type = 'sine';
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      await new Promise((r) => setTimeout(r, 400));

      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      result.audioTracks = stream.getAudioTracks().length;
      result.videoTracks = stream.getVideoTracks().length;
      if (stream.getAudioTracks()[0]) {
        result.trackLabel = stream.getAudioTracks()[0].label || '';
        try {
          await stream.getAudioTracks()[0].applyConstraints({
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          });
        } catch (e) {
          result.constraintError = String(e);
        }
        result.settings = stream.getAudioTracks()[0].getSettings();
      }
      for (const track of stream.getVideoTracks()) {
        track.stop();
        stream.removeTrack(track);
      }

      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let peakRms = 0;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 50));
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let j = 0; j < buf.length; j++) {
          const v = (buf[j] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        if (rms > peakRms) peakRms = rms;
      }
      result.rms = Math.round(peakRms * 10000) / 10000;
      try { src.disconnect(); } catch (e) { /* ignore */ }
    } catch (e) {
      result.error = (e && (e.name + ': ' + e.message)) || String(e);
    } finally {
      try { if (osc) osc.stop(); } catch (e) { /* ignore */ }
      try { if (ctx) await ctx.close(); } catch (e) { /* ignore */ }
      try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ }
    }
    return result;
  })();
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
      console.error('getSources error:', e && e.message);
      callback({});
    }
  }, { useSystemPicker: false });

  const win = new BrowserWindow({
    width: 320,
    height: 240,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  try {
    await win.loadFile(path.join(__dirname, '_smoke_audio_page.html'));
    const r = await win.webContents.executeJavaScript(`(${pageTest.toString()})()`);
    console.log('回环捕获结果：', JSON.stringify(r, null, 2));
    const pass = r.audioTracks > 0 && r.rms > 0.002;
    console.log(pass ? '✓ 系统音频输出回环可用' : '✗ 系统音频输出回环不可用或未捕获到声音');
    if (r.error) console.log('错误：', r.error);
    win.destroy();
    app.exit(pass ? 0 : 1);
  } catch (e) {
    console.error('测试异常：', e && e.stack ? e.stack : e);
    win.destroy();
    app.exit(2);
  }
});
