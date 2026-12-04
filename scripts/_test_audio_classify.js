// 音频分类器单元测试（Node，无需 Electron）
// 运行：node scripts/_test_audio_classify.js
const { create } = require('../src/audio-classify.js');

let failed = 0;
function check(name, ok, extra) {
  if (ok) {
    console.log('  ✓ ' + name);
  } else {
    failed++;
    console.log('  ✗ ' + name + (extra ? ' -> ' + JSON.stringify(extra) : ''));
  }
}

// 以 40ms 一帧喂入数据，返回收集到的事件
function run(frames, sensitivity) {
  const c = create({ sensitivity: sensitivity == null ? 60 : sensitivity });
  const events = [];
  for (const f of frames) {
    for (const e of c.frame(f)) if (e.type !== 'level') events.push(e);
  }
  return { events, state: c.getState() };
}

// 生成一段帧序列：durationMs 内每 40ms 一帧，波形由 fn(i, t) 决定
function seq(startT, durationMs, fn) {
  const out = [];
  for (let t = 0; t < durationMs; t += 40) {
    out.push(Object.assign({ t: startT + t, rms: 0.004, bass: 0, mid: 0, high: 0, tonal: 0 }, fn(t)));
  }
  return out;
}

function silence(startT, durationMs) {
  return seq(startT, durationMs, () => ({ rms: 0.004 }));
}

console.log('音频分类器测试');

// 1. 纯静音：不应有任何事件
{
  const { events } = run(silence(0, 3000));
  check('静音不产生事件', events.length === 0, events);
}

// 2. 持续音乐 + 低频节拍：应进入音乐态并有节拍
{
  const frames = [];
  for (let t = 0; t < 6000; t += 40) {
    const beat = t % 480 < 80;
    frames.push({
      t,
      rms: 0.09 + (beat ? 0.03 : 0),
      bass: beat ? 0.30 : 0.10,
      mid: 0.16,
      high: 0.08,
      tonal: 0.2,
    });
  }
  const { events, state } = run(frames);
  check('识别到音乐开始', events.some((e) => e.type === 'music-start'), events);
  check('识别到节拍', events.filter((e) => e.type === 'beat').length >= 5, events.filter((e) => e.type === 'beat').length);
  check('退出前仍处于音乐态', state.music === true, state);
}

// 3. 音乐停止后应退出音乐态
{
  const frames = [];
  for (let t = 0; t < 5000; t += 40) {
    frames.push({ t, rms: 0.09, bass: 0.2, mid: 0.15, high: 0.08, tonal: 0.2 });
  }
  frames.push(...silence(5000, 4000));
  const { events } = run(frames);
  check('识别到音乐停止', events.some((e) => e.type === 'music-stop'), events);
}

// 4. 双短音（类似 QQ 滴滴）应判为 double 提示音
{
  const frames = silence(0, 1200);
  const chime = (startT) => {
    for (let t = 0; t < 280; t += 40) {
      frames.push({
        t: startT + t,
        rms: 0.10 * (1 - t / 400),
        bass: 0.02,
        mid: 0.34,
        high: 0.30,
        tonal: 0.85,
      });
    }
  };
  chime(1300);
  frames.push(...silence(1600, 200));
  chime(1820);
  frames.push(...silence(2200, 2200));
  const { events } = run(frames);
  const chimes = events.filter((e) => e.type === 'chime');
  check('识别到提示音', chimes.length >= 1, events);
  check('提示音被标记为双响', chimes.length >= 1 && chimes[0].double === true, chimes);
}

// 5. 单短音应判为单响提示音
{
  const frames = silence(0, 1200);
  for (let t = 0; t < 360; t += 40) {
    frames.push({
      t: 1300 + t,
      rms: 0.095 * (1 - t / 500),
      bass: 0.02,
      mid: 0.32,
      high: 0.28,
      tonal: 0.8,
    });
  }
  frames.push(...silence(1700, 2600));
  const { events } = run(frames);
  const chimes = events.filter((e) => e.type === 'chime');
  check('识别到单响提示音', chimes.length >= 1 && chimes[0].double === false, events);
}

// 6. 大音量警告音应触发 alarm
{
  const frames = silence(0, 1200);
  for (let t = 0; t < 700; t += 40) {
    frames.push({
      t: 1300 + t,
      rms: 0.30,
      bass: 0.05,
      mid: 0.48,
      high: 0.34,
      tonal: 0.62,
    });
  }
  frames.push(...silence(2100, 3000));
  const { events } = run(frames);
  check('识别到警告音', events.some((e) => e.type === 'alarm'), events);
}

// 7. suppressed（宠物自己在说话）时不产生事件
{
  const frames = silence(0, 1000);
  for (let t = 0; t < 1000; t += 40) {
    frames.push({ t: 1100 + t, rms: 0.4, bass: 0.3, mid: 0.5, high: 0.4, tonal: 0.9, suppressed: true });
  }
  const { events } = run(frames);
  check('自抑制期间无事件', events.length === 0, events);
}

// 8. 灵敏度：低灵敏度不应把轻声当提示音
{
  const frames = silence(0, 1000);
  for (let t = 0; t < 300; t += 40) {
    frames.push({ t: 1100 + t, rms: 0.022, bass: 0.01, mid: 0.12, high: 0.10, tonal: 0.7 });
  }
  frames.push(...silence(1500, 2500));
  const low = run(frames, 0).events.filter((e) => e.type === 'chime');
  const high = run(frames, 100).events.filter((e) => e.type === 'chime');
  check('低灵敏度忽略轻声', low.length === 0, low);
  check('高灵敏度能捕捉轻声', high.length >= 1, high);
}

console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
process.exit(failed ? 1 : 0);
