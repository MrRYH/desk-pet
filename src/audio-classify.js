// 桌面宠物 - 音频事件分类器（纯逻辑，可在浏览器和 Node 中运行）
//
// 输入：由 AnalyserNode 计算出的每帧声学特征
//   { t: 毫秒时间戳, rms: 0..1, bass/low/mid/high: 0..1, tonal: 0..1, suppressed?: boolean }
// 输出：事件数组
//   { type: 'music-start', level, bpm }
//   { type: 'music-stop' }
//   { type: 'beat', bpm, strength }
//   { type: 'chime', double: boolean, peak, duration, level }   // 类似 QQ/微信 的提示音
//   { type: 'alarm', peak, duration, level }                    // 警告音 / 系统错误音
//   { type: 'level', level, music: boolean }                    // 每帧音量（供 HUD 使用，可忽略）
//
// 设计原则：
// 1. 不依赖 Web API，便于用 Node 做单元测试；
// 2. 只做“音乐 / 节拍 / 短提示音 / 大音量警告音”的粗分类，
//    QQ / 微信的具体来源由渲染层结合前台进程和窗口标题判定；
// 3. 宠物自己说话（TTS / 录音）时由渲染层传 suppressed，避免自激。

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AudioClassify = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEFAULTS = {
    sensitivity: 60,        // 0..100，越大越灵敏
    musicHoldMs: 2200,      // 连续有声多久判定为音乐
    musicOffMs: 2600,       // 安静多久退出音乐态
    beatCooldownMs: 170,    // 两次节拍最小间隔
    chimeCooldownMs: 2400,  // 两条提示音提醒的最小间隔
    alarmCooldownMs: 3500,  // 两次惊吓的最小间隔
    maxEventMs: 2400,       // 单次声音事件最长追踪时间
  };

  function clamp01(v) {
    if (!Number.isFinite(v)) return 0;
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function create(options) {
    const cfg = Object.assign({}, DEFAULTS, options || {});

    let started = false;
    let prevT = 0;
    let prevRms = 0;
    let baseline = 0.008;     // 环境噪声基线（慢速跟随）
    let sustainedMs = 0;      // 持续有声时间
    let quietMs = 0;          // 音乐态下的安静时间
    let musicOn = false;

    let bassPrev = 0;
    let lastBeatAt = -1e9;
    let beatIntervals = [];
    let bpm = 0;

    let event = null;         // 正在追踪的声音事件
    let lastChimeAt = -1e9;
    let lastAlarmAt = -1e9;
    let lastLevelEmitAt = 0;

    function sensitivityFactor() {
      const s = clamp01(cfg.sensitivity / 100);
      return 1.45 - 0.9 * s; // 60 -> ~0.91，100 -> 0.55，0 -> 1.45
    }

    function estimateBpm() {
      if (beatIntervals.length < 3) return bpm || 0;
      const sorted = beatIntervals.slice().sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      if (!median) return bpm || 0;
      const v = Math.round(60000 / median);
      if (v >= 55 && v <= 190) bpm = v;
      return bpm;
    }

    function resetBeatWindow(t) {
      // 长时间没有节拍，清空旧节奏
      if (t - lastBeatAt > 6000) {
        beatIntervals = [];
        bpm = 0;
      }
    }

    function startEvent(t, rms, bands, tonal) {
      event = {
        start: t,
        lastOnset: t,
        onsets: 1,
        peak: rms,
        peakBands: { bass: bands.bass, mid: bands.mid, high: bands.high },
        tonalPeak: tonal,
        quietFrames: 0,
      };
    }

    function updateEvent(t, rms, bands, tonal) {
      if (rms > event.peak) {
        event.peak = rms;
        event.peakBands = { bass: bands.bass, mid: bands.mid, high: bands.high };
      }
      if (tonal > event.tonalPeak) event.tonalPeak = tonal;
    }

    function finalizeEvent(t, events) {
      const ev = event;
      event = null;
      if (!ev) return;
      const duration = t - ev.start;
      const b = ev.peakBands;
      const sum = b.bass + b.mid + b.high;
      const midHigh = sum > 0 ? (b.mid + b.high) / sum : 0;
      const peak = ev.peak;
      const factor = sensitivityFactor();
      const minLevel = 0.038 * factor;
      const alarmLevel = 0.15 * factor;

      if (duration < 90) return;

      // 大音量、短促、偏中高频 -> 警告音 / 系统错误提示音
      const alarmThreshold = musicOn ? alarmLevel * 1.7 : alarmLevel;
      if (peak >= alarmThreshold && midHigh >= 0.5 && ev.tonalPeak >= 0.28 && duration <= 2000) {
        if (t - lastAlarmAt >= cfg.alarmCooldownMs) {
          lastAlarmAt = t;
          events.push({ type: 'alarm', peak, duration, level: peak });
        }
        return;
      }

      // 轻短、有音调、偏中高频 -> 消息提示音
      if (
        peak >= minLevel &&
        duration >= 120 &&
        duration <= 1600 &&
        ev.tonalPeak >= 0.30 &&
        midHigh >= 0.34 &&
        t - lastChimeAt >= cfg.chimeCooldownMs
      ) {
        lastChimeAt = t;
        events.push({
          type: 'chime',
          double: ev.onsets >= 2,
          peak,
          duration,
          level: peak,
        });
      }
    }

    function frame(input) {
      const events = [];
      if (!input) return events;
      const t = Number(input.t) || 0;
      const rms = clamp01(input.rms);
      const bass = clamp01(input.bass);
      const mid = clamp01(input.mid);
      const high = clamp01(input.high);
      const tonal = clamp01(input.tonal);
      const bands = { bass, mid, high };

      if (!started) {
        started = true;
        prevT = t;
        prevRms = rms;
        baseline = Math.max(0.004, rms);
        return events;
      }

      const dt = Math.min(200, Math.max(0, t - prevT));
      prevT = t;

      // 环境噪声基线：安静时快速下降，嘈杂时缓慢上升
      const target = rms;
      const alpha = target < baseline ? 0.08 : 0.008;
      baseline = baseline * (1 - alpha) + target * alpha;
      if (baseline < 0.004) baseline = 0.004;

      // 宠物自己说话：不产生任何事件，但继续维护音量基线
      if (input.suppressed) {
        sustainedMs = 0;
        quietMs = 0;
        if (event) event = null;
        prevRms = rms;
        bassPrev = bass;
        lastLevelEmitAt = t;
        events.push({ type: 'level', level: rms, music: musicOn });
        return events;
      }

      const factor = sensitivityFactor();
      const musicThreshold = 0.030 * factor;
      const minEventLevel = 0.038 * factor;

      // ---------- 音乐检测 ----------
      if (rms > musicThreshold) {
        sustainedMs += dt;
        quietMs = 0;
      } else {
        sustainedMs = 0;
        if (musicOn) quietMs += dt;
      }

      if (!musicOn && sustainedMs >= cfg.musicHoldMs) {
        musicOn = true;
        quietMs = 0;
        estimateBpm();
        events.push({ type: 'music-start', level: rms, bpm });
      } else if (musicOn && quietMs >= cfg.musicOffMs) {
        musicOn = false;
        quietMs = 0;
        sustainedMs = 0;
        events.push({ type: 'music-stop' });
      }

      // ---------- 节拍检测（低频能量突增） ----------
      resetBeatWindow(t);
      const beatCooldown = musicOn ? cfg.beatCooldownMs : cfg.beatCooldownMs * 2;
      if (
        bass > 0.08 &&
        bass - bassPrev > 0.030 &&
        (musicOn || rms > minEventLevel) &&
        t - lastBeatAt >= beatCooldown
      ) {
        if (lastBeatAt > 0) {
          const interval = t - lastBeatAt;
          if (interval >= 240 && interval <= 1250) {
            beatIntervals.push(interval);
            if (beatIntervals.length > 10) beatIntervals.shift();
          }
        }
        lastBeatAt = t;
        events.push({ type: 'beat', bpm: estimateBpm(), strength: bass });
      }
      bassPrev = bass;

      // ---------- 短音事件（提示音 / 警告音） ----------
      const onset =
        rms > minEventLevel &&
        rms > baseline * 2.2 &&
        rms > prevRms * 1.12;

      if (onset) {
        if (event && t - event.lastOnset < 750 && t - event.start < 1400) {
          event.onsets += 1;
          event.lastOnset = t;
          updateEvent(t, rms, bands, tonal);
        } else if (event) {
          finalizeEvent(t, events);
          startEvent(t, rms, bands, tonal);
        } else {
          startEvent(t, rms, bands, tonal);
        }
      } else if (event) {
        updateEvent(t, rms, bands, tonal);
        const quietLimit = Math.max(baseline * 1.5, minEventLevel * 0.32);
        if (rms < quietLimit) event.quietFrames += 1;
        else event.quietFrames = 0;

        // 等待约 320ms 再收尾，这样 “滴滴” 两声能合并成一次双响提示音
        if (event.quietFrames >= 8 || t - event.start >= cfg.maxEventMs) {
          finalizeEvent(t, events);
        }
      }

      prevRms = rms;

      if (t - lastLevelEmitAt >= 100) {
        lastLevelEmitAt = t;
        events.push({ type: 'level', level: rms, music: musicOn });
      }
      return events;
    }

    function reset() {
      started = false;
      prevT = 0;
      prevRms = 0;
      baseline = 0.008;
      sustainedMs = 0;
      quietMs = 0;
      musicOn = false;
      bassPrev = 0;
      lastBeatAt = -1e9;
      beatIntervals = [];
      bpm = 0;
      event = null;
      lastChimeAt = -1e9;
      lastAlarmAt = -1e9;
      lastLevelEmitAt = 0;
    }

    function setSensitivity(v) {
      cfg.sensitivity = Math.max(0, Math.min(100, Number(v) || 0));
    }

    function getState() {
      return {
        music: musicOn,
        bpm,
        level: prevRms,
        baseline,
        sensitivity: cfg.sensitivity,
        event: !!event,
      };
    }

    return { frame, reset, setSensitivity, getState, config: cfg };
  }

  return { create, DEFAULTS };
});
