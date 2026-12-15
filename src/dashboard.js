// 桌面宠物 - 统计面板逻辑
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fmtSize = (b) => {
    b = Math.max(0, b || 0);
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  };
  const fmtSpeed = (bps) => {
    if (bps >= 1024 * 1024) return (bps / 1024 / 1024).toFixed(2) + ' MB/s';
    if (bps >= 1024) return (bps / 1024).toFixed(1) + ' KB/s';
    return Math.round(bps) + ' B/s';
  };
  const fmtDur = (sec) => {
    sec = Math.round(sec || 0);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0) return `${h} 小时 ${m} 分`;
    return `${m} 分`;
  };
  const fmtPct = (v, total) => (total > 0 ? Math.round((v / total) * 100) + '%' : '0%');

  const CAT_META = {
    work: { label: '工作', color: '#4e9cff', el: 'timeWork' },
    game: { label: '游戏', color: '#ff5d7d', el: 'timeGame' },
    fun: { label: '娱乐', color: '#ffb84d', el: 'timeFun' },
    other: { label: '其他', color: '#9aa5b1', el: 'timeOther' },
    idle: { label: '离开', color: '#d0c8c8', el: 'timeIdle' },
  };

  let latest = null;

  function renderBarChart(stats) {
    const wrap = $('barChart');
    const keys = ['work', 'game', 'fun', 'other', 'idle'];
    const total = keys.reduce((s, k) => s + (stats.total[k] || 0), 0);
    const max = Math.max(1, ...keys.map((k) => stats.total[k] || 0));
    wrap.innerHTML = '';
    keys.forEach((k) => {
      const sec = stats.total[k] || 0;
      const item = document.createElement('div');
      item.className = 'bar-item';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.background = CAT_META[k].color;
      fill.style.height = total === 0 ? '3px' : Math.max(3, (sec / max) * 68) + 'px';
      const label = document.createElement('div');
      label.className = 'bar-label';
      label.textContent = CAT_META[k].label;
      item.appendChild(fill);
      item.appendChild(label);
      wrap.appendChild(item);
    });
  }

  function renderRank(stats) {
    const body = $('rankBody');
    const entries = Object.entries(stats.breakdown || {}).sort((a, b) => b[1].seconds - a[1].seconds).slice(0, 10);
    if (!entries.length) {
      body.innerHTML = '<tr><td colspan="4" class="empty">暂无数据，稍等几秒…</td></tr>';
      return;
    }
    const total = Object.values(stats.total).reduce((s, v) => s + v, 0);
    body.innerHTML = entries.map(([name, v]) => {
      const cat = v.category || 'other';
      const catMeta = CAT_META[cat] || CAT_META.other;
      return `<tr>
        <td>${escapeHtml(name)}</td>
        <td><span class="cat-badge ${cat}">${catMeta.label}</span></td>
        <td>${fmtDur(v.seconds)}</td>
        <td>${fmtPct(v.seconds, total)}</td>
      </tr>`;
    }).join('');
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function drawNetChart(history) {
    const canvas = $('netCanvas');
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const data = (history || []).slice(-60);
    if (!data.length) {
      ctx.fillStyle = '#c9bdbd';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('等待网络采样…', w / 2, h / 2);
      return;
    }
    const maxV = Math.max(1, ...data.map((d) => Math.max(d.rx, d.tx))) * 1.15;
    const step = w / Math.max(1, data.length - 1);

    // 网格
    ctx.strokeStyle = '#f3d9e2';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const drawLine = (key, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      data.forEach((d, i) => {
        const x = i * step;
        const y = h - (d[key] / maxV) * (h - 10) - 5;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };
    drawLine('rx', '#ff7d95');
    drawLine('tx', '#4e9cff');

    ctx.fillStyle = '#b4556b';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(maxV / 1024) + ' KB/s', w - 8, 14);
  }

  function renderNet(net) {
    $('netRx').textContent = fmtSpeed(net.rxSpeed);
    $('netTx').textContent = fmtSpeed(net.txSpeed);
    $('netTotal').textContent = `${fmtSize(net.totalRx)} / ${fmtSize(net.totalTx)}`;
    drawNetChart(net.history);
  }

  function renderAll(payload) {
    latest = payload;
    $('todayLabel').textContent = `今日（${payload.today}）`;
    Object.keys(CAT_META).forEach((k) => {
      $(CAT_META[k].el).textContent = fmtDur(payload.total[k]);
    });
    renderBarChart(payload);
    renderRank(payload);
    const cur = payload.current;
    $('currentApp').textContent = cur
      ? `当前应用：${fmtTitle(cur.title || cur.name || '--')} · ${categoryLabel(cur.category)}`
      : '当前应用：--';
    renderNet(payload.net);
    renderAudio(payload.audio);
    renderMonitor(payload.monitor);
  }

  // 守护进程状态：断了要如实显示，否则统计停更而面板还在说"监控中"
  function renderMonitor(m) {
    const pill = $('statusPill');
    if (!pill) return;
    const alive = !m || m.alive !== false; // 老版本 payload 没有该字段时按正常处理
    pill.textContent = alive ? '● 监控中' : '● 监控已断开';
    pill.classList.toggle('bad', !alive);
    pill.title = alive
      ? ''
      : '守护进程未运行：' + ((m && m.lastError) || '未知原因') +
        (m && m.attempts ? '（已重试 ' + m.attempts + ' 次）' : '');
  }

  function fmtTitle(t) {
    return t.length > 40 ? t.slice(0, 40) + '…' : t;
  }
  function categoryLabel(cat) {
    return (CAT_META[cat] || CAT_META.other).label;
  }

  // ---------- 设置 ----------
  async function loadSettings() {
    const cfg = await window.deskPet.getConfig();
    $('setVoice').checked = !!cfg.voiceEnabled;
    $('setRemind').checked = !!cfg.autoRemind;
    $('setAutoDance').checked = cfg.autoDance !== false;
    $('setMusicDance').checked = cfg.musicDance !== false;
    $('setTop').checked = !!cfg.alwaysOnTop;
    $('setMute').checked = !!cfg.mute;
    $('setRemindMin').value = cfg.remindIntervalMin || 45;
    $('setVoiceStyle').value = cfg.voiceStyle || 'default';
    $('setAudioDetect').checked = cfg.audioDetect !== false;
    $('setScare').checked = cfg.scareEffect !== false;
    $('setNotifySound').checked = cfg.notifySound !== false;
    $('setMicFallback').checked = !!cfg.audioMicFallback;
    $('setAudioSens').value = cfg.audioSensitivity == null ? 60 : cfg.audioSensitivity;
    $('audioSensVal').textContent = $('setAudioSens').value;
    $('setReminderStyle').value = cfg.reminderStyle || 'big';
    $('setLlmProvider').value = (cfg.llm && cfg.llm.provider) || 'none';
    $('setLlmKey').value = (cfg.llm && cfg.llm.apiKey) || '';
    $('setLlmBase').value = (cfg.llm && cfg.llm.baseUrl) || '';
    $('setLlmModel').value = (cfg.llm && cfg.llm.model) || '';
    refreshVoiceStatus(cfg.customVoice);
  }

  async function saveSettings(silent) {
    const patch = {
      voiceEnabled: $('setVoice').checked,
      autoRemind: $('setRemind').checked,
      autoDance: $('setAutoDance').checked,
      musicDance: $('setMusicDance').checked,
      alwaysOnTop: $('setTop').checked,
      mute: $('setMute').checked,
      remindIntervalMin: Math.max(10, parseInt($('setRemindMin').value, 10) || 45),
      voiceStyle: $('setVoiceStyle').value,
      audioDetect: $('setAudioDetect').checked,
      audioSensitivity: parseInt($('setAudioSens').value, 10) || 0,
      scareEffect: $('setScare').checked,
      reminderStyle: $('setReminderStyle').value,
      notifySound: $('setNotifySound').checked,
      audioMicFallback: $('setMicFallback').checked,
      llm: {
        provider: $('setLlmProvider').value,
        apiKey: $('setLlmKey').value.trim(),
        baseUrl: $('setLlmBase').value.trim(),
        model: $('setLlmModel').value.trim(),
      },
    };
    await window.deskPet.setConfig(patch);
    if (silent) return;
    const btn = $('btnSave');
    btn.textContent = '✅ 已保存';
    setTimeout(() => (btn.textContent = '💾 保存设置'), 1800);
  }

  // ---------- 音频状态 ----------
  function renderAudio(audio) {
    if (!audio) return;
    const dot = $('audioDot');
    const mode = audio.mode || 'off';
    dot.className = 'audio-dot ' + (mode === 'loopback' ? 'ok' : mode === 'mic' ? 'warn' : mode === 'pending' ? 'pending' : mode === 'error' ? 'bad' : 'off');
    const modeText = {
      loopback: '系统音频回环已连接',
      mic: '麦克风回退模式',
      pending: '正在连接系统音频…',
      error: '不可用',
      off: '未开启',
    }[mode] || '未启动';
    let text = '音频检测：' + modeText;
    if (mode === 'error' && audio.message) text += '（' + audio.message + '）';
    else if (audio.music) text += ' · 检测到音乐';
    if (audio.music && audio.bpm) text += ' ' + audio.bpm + ' BPM';
    if (mode === 'loopback' && audio.message && audio.message !== '系统音频回环已连接') {
      text += '（' + audio.message + '）';
    }
    $('audioStatus').textContent = text;
    // RMS 通常只有 0.05~0.25，放大 4 倍让音量条更直观
    const level = Math.max(0, Math.min(1, (audio.level || 0) * 4));
    $('audioLevel').style.width = Math.round(level * 100) + '%';
  }

  // ===== 自定义录音 =====
  const CUSTOM_VOICE_NAME = 'my-voice.webm';
  let mediaRecorder = null;
  let recChunks = [];
  let recording = false;
  let latestVoiceDataUrl = null;

  function refreshVoiceStatus(name) {
    const st = $('voiceStatus');
    st.textContent = name ? '已录制' : '未录制';
    st.classList.toggle('has', !!name);
    $('btnVoicePlay').disabled = !name;
    $('btnVoiceDelete').disabled = !name;
  }

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
      mediaRecorder = new MediaRecorder(stream, { mimeType: mime });
      recChunks = [];
      mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recChunks, { type: mime });
        if (blob.size < 1000) {
          $('voiceStatus').textContent = '录音太短，请再说一遍 (≥1秒)';
          return;
        }
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        }
        const dataBase64 = btoa(bin);
        const res = await window.deskPet.voiceSave(CUSTOM_VOICE_NAME, dataBase64);
        if (res && res.ok) {
          const cfg = await window.deskPet.getConfig();
          await window.deskPet.setConfig({ customVoice: CUSTOM_VOICE_NAME });
          latestVoiceDataUrl = await window.deskPet.voiceRead(CUSTOM_VOICE_NAME);
          refreshVoiceStatus('my-voice.webm');
          $('voiceStatus').textContent = '✅ 录制完成！现在宠物会用你的声音说话';
          $('btnRec').textContent = '🎙️ 重新录音';
        } else {
          $('voiceStatus').textContent = '保存失败，请重试';
        }
      };
      mediaRecorder.start();
      recording = true;
      $('btnRec').disabled = true;
      $('btnRecStop').disabled = false;
      $('voiceStatus').textContent = '🔴 正在录音…说完点「停止」';
    } catch (e) {
      $('voiceStatus').textContent = '无法访问麦克风（请授权）';
    }
  }

  function stopRecording() {
    if (mediaRecorder && recording) {
      mediaRecorder.stop();
      recording = false;
      $('btnRec').disabled = false;
      $('btnRecStop').disabled = true;
    }
  }

  async function playVoice() {
    if (!latestVoiceDataUrl) latestVoiceDataUrl = await window.deskPet.voiceRead(CUSTOM_VOICE_NAME);
    if (!latestVoiceDataUrl) return;
    const a = new Audio(latestVoiceDataUrl);
    a.play().catch(() => {});
  }

  async function deleteVoice() {
    await window.deskPet.voiceDelete(CUSTOM_VOICE_NAME);
    const cfg = await window.deskPet.getConfig();
    await window.deskPet.setConfig({ customVoice: null });
    latestVoiceDataUrl = null;
    refreshVoiceStatus(null);
    $('voiceStatus').textContent = '已删除，恢复系统语音';
  }

  // ---------- 初始化 ----------
  async function init() {
    try {
      const payload = await window.deskPet.getStats();
      renderAll(payload);
    } catch (e) { /* ignore */ }
    await loadSettings();
    window.deskPet.onStatsUpdate(renderAll);
    if (window.deskPet.onAudioUpdate) window.deskPet.onAudioUpdate(renderAudio);
    if (window.deskPet.onMonitorStatus) window.deskPet.onMonitorStatus(renderMonitor);
    $('btnSave').addEventListener('click', () => saveSettings(false));
    $('setAudioSens').addEventListener('input', () => {
      $('audioSensVal').textContent = $('setAudioSens').value;
    });
    // 效果测试：先静默保存当前设置，再通知宠物展示
    document.querySelectorAll('[data-test]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await saveSettings(true);
        window.deskPet.testEvent(btn.dataset.test);
      });
    });
    $('btnRec').addEventListener('click', startRecording);
    $('btnRecStop').addEventListener('click', stopRecording);
    $('btnVoicePlay').addEventListener('click', playVoice);
    $('btnVoiceDelete').addEventListener('click', deleteVoice);
    // 预载录音预览
    const cfg = await window.deskPet.getConfig();
    if (cfg.customVoice) latestVoiceDataUrl = await window.deskPet.voiceRead(cfg.customVoice);
    setInterval(() => { if (latest) renderAll(latest); }, 15000);

    // 它的状态：宠物自己不报数字，只在仪表盘上给主人看
    refreshPetState();
    setInterval(refreshPetState, 10000);
  }

  // 把三个数值翻译成人话，避免主人盯着数字算
  function describeInner(s) {
    const parts = [];
    if (s.satiety < 12) parts.push('饿得快撑不住了');
    else if (s.satiety < 30) parts.push('有点饿');
    else if (s.satiety > 88) parts.push('吃得很饱');
    if (s.energy < 10) parts.push('困得眼睛都睁不开');
    else if (s.energy < 22) parts.push('有点困');
    else if (s.energy > 85) parts.push('精神很好');
    if (!parts.length) {
      parts.push(s.mood > 70 ? '心情不错' : s.mood > 40 ? '还算平静' : '有点低落');
    }
    return '它现在' + parts.join('，') + '。';
  }

  async function refreshPetState() {
    try {
      const s = await window.deskPet.getPetState();
      if (!s) return;
      const setBar = (elId, txtId, val) => {
        const v = Math.max(0, Math.min(100, Number(val) || 0));
        const bar = $(elId);
        if (bar) bar.style.width = v + '%';
        const txt = $(txtId);
        if (txt) txt.textContent = Math.round(v);
      };
      setBar('vSatiety', 'vSatietyTxt', s.satiety);
      setBar('vEnergy', 'vEnergyTxt', s.energy);
      setBar('vMood', 'vMoodTxt', s.mood);
      const line = $('petMoodLine');
      if (line) line.textContent = describeInner(s);

      // 它记得的事：认识多少天、被摸过多少次、被喂过多少顿
      const setNum = (elId, val) => {
        const el = $(elId);
        if (el) el.textContent = Math.max(0, Math.round(Number(val) || 0));
      };
      setNum('memDays', s.days);
      setNum('memTouch', s.touchCount);
      setNum('memFeed', s.feedCount);
      const memLine = $('memLine');
      if (memLine) memLine.textContent = describeMemory(s);
    } catch (e) { /* ignore */ }
  }

  // 把相处天数翻译成一句人话
  function describeMemory(s) {
    const d = Number(s.days) || 0;
    const touch = Number(s.touchCount) || 0;
    if (d >= 365) return '一整年了。它把这一年的每一天都数了下来。';
    if (d >= 100) return '一百多天了，它已经想不起没有你的日子。';
    if (d >= 30) return '一个多月了，它开始把你当成习惯。';
    if (d >= 7) return '一周多了，它记得你每天大概什么时候来。';
    if (d >= 2) return '刚开始相处，它正在悄悄记你的习惯。';
    if (touch > 0) return '今天才认识。它正努力记住你的样子。';
    return '今天才认识。它还在等你第一次摸摸它。';
  }

  init();
})();