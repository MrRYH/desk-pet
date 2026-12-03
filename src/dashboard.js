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
    $('statusPill').textContent = '● 监控中';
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
    $('setLlmProvider').value = (cfg.llm && cfg.llm.provider) || 'none';
    $('setLlmKey').value = (cfg.llm && cfg.llm.apiKey) || '';
    $('setLlmBase').value = (cfg.llm && cfg.llm.baseUrl) || '';
    $('setLlmModel').value = (cfg.llm && cfg.llm.model) || '';
    refreshVoiceStatus(cfg.customVoice);
  }

  async function saveSettings() {
    const patch = {
      voiceEnabled: $('setVoice').checked,
      autoRemind: $('setRemind').checked,
      autoDance: $('setAutoDance').checked,
      musicDance: $('setMusicDance').checked,
      alwaysOnTop: $('setTop').checked,
      mute: $('setMute').checked,
      remindIntervalMin: Math.max(10, parseInt($('setRemindMin').value, 10) || 45),
      voiceStyle: $('setVoiceStyle').value,
      llm: {
        provider: $('setLlmProvider').value,
        apiKey: $('setLlmKey').value.trim(),
        baseUrl: $('setLlmBase').value.trim(),
        model: $('setLlmModel').value.trim(),
      },
    };
    await window.deskPet.setConfig(patch);
    const btn = $('btnSave');
    btn.textContent = '✅ 已保存';
    setTimeout(() => (btn.textContent = '💾 保存设置'), 1800);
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
    $('btnSave').addEventListener('click', saveSettings);
    $('btnRec').addEventListener('click', startRecording);
    $('btnRecStop').addEventListener('click', stopRecording);
    $('btnVoicePlay').addEventListener('click', playVoice);
    $('btnVoiceDelete').addEventListener('click', deleteVoice);
    // 预载录音预览
    const cfg = await window.deskPet.getConfig();
    if (cfg.customVoice) latestVoiceDataUrl = await window.deskPet.voiceRead(cfg.customVoice);
    setInterval(() => { if (latest) renderAll(latest); }, 15000);
  }

  init();
})();