// 桌面宠物 - 宠物窗口逻辑
// 功能：卡通角色动画状态机、拖拽移动、互动动作、语音交互、情绪化对话、使用时间提醒、
//       自动跳舞、音乐律动、自定义声音（录音）、多风格语音、进阶自主提醒

(() => {
  'use strict';

  // ---------- DOM ----------
  const petEl = document.getElementById('pet');
  const bubbleEl = document.getElementById('bubble');
  const bubbleText = document.getElementById('bubbleText');
  const signEl = document.getElementById('signIcon');
  const toolbarEl = document.getElementById('toolbar');
  const btnMic = document.getElementById('btnMic');
  const btnDash = document.getElementById('btnDash');
  const btnHide = document.getElementById('btnHide');
  const btnQuit = document.getElementById('btnQuit');
  const sparklesEl = document.querySelector('.sparkles');

  // ---------- 状态 ----------
  let config = { voiceEnabled: true, mute: false, autoRemind: true, remindIntervalMin: 45, autoDance: true, musicDance: true, voiceStyle: 'default', customVoice: null };
  let stats = null;
  let currentState = 'idle';
  let stateTimer = null;
  let lastInteractAt = Date.now();
  let mood = 70; // 0-100
  let consecutiveWorkSec = 0;
  let lastCategory = 'other';
  let listening = false;

  // 音乐律动
  let music = { playing: false, app: '', title: '' };
  let musicMode = false;        // 是否处于律动模式
  let beatTimer = null;
  let audioCtx = null;
  let analyser = null;
  let audioStream = null;
  let tryingAudio = false;

  // 自定义声音
  let customAudios = {}; // fileName -> cached dataUrl（懒加载）

  const STATES = ['idle', 'dance', 'wave', 'happy', 'yawn', 'sleep', 'think', 'talk', 'beat'];

  // 本地话术库（情绪价值核心）
  const LINES = {
    greet: [
      'Hi 主人～我一直在等你回来呢！',
      '你回来啦～想我了吗？',
      '今天也一起加油吧！',
      '嘿嘿，看到你我就开心！',
      '欢迎回家～今天也要元气满满哦！',
      '主人主人！我在这！今天过得怎么样呀？',
    ],
    morning: ['早上好呀！新的一天，元气满满！', '早安～记得吃早餐哦！', '太阳升起啦，今天也要开开心心的！', '早上好！伸个懒腰，精神一整天～'],
    afternoon: ['下午好～要不要起来伸个懒腰？', '午后容易困，记得喝口水哦～', '下午了，眼睛累了就看看远方吧～', '午安！给自己一个小奖励休息下～'],
    evening: ['晚上好呀～今天辛苦啦！', '晚上啦，注意别熬太久哦～', '今天的你一定很棒，让我们一起放松一下吧！', '夜晚温柔，记得照顾好自己哦～'],
    night: ['夜深了，早点休息吧，我来守护你！', '晚安前的陪伴，我在～', '月亮都上岗啦，你也该休息啦。', '熬夜会变丑的，快去睡吧，我帮你看着桌面！'],
    workLong: [
      '你已经连续工作一段时间啦，起来活动一下，看看远方，让眼睛歇一歇～',
      '劳逸结合才更高效哦，试试站起来伸个懒腰吧！',
      '我帮你计时啦，该起来喝水走动一下咯～',
      '站起来扭扭脖子、甩甩手，三分钟就够，回来又是满血！',
      '久坐可是健康杀手，我可不舍得你累着，快起来动动～',
    ],
    gameLong: [
      '游戏虽好玩，也要注意休息哦，让眼睛看看窗外吧～',
      '你这把打得真不错！打完这局休息一下吧～',
      '连跪不要紧，眼睛要紧！歇会儿再来！',
      '来，喝口水，揉揉眼睛，下一把手感更好！',
    ],
    water: [
      '该喝水啦！补水才能精神好～',
      '记得多喝水，健康第一名！',
      '小口喝一点水吧，我听到你身体在悄悄说谢谢～',
    ],
    eyeCare: [
      '看屏幕好久了，让眼睛望向远处 20 秒吧～',
      '试试 20-20-20 法则：每 20 分钟，看 20 英尺外 20 秒！',
    ],
    stretch: [
      '起来伸个懒腰，这样才不容易累哟～',
      '肩膀转两圈，脖子扭一扭，放松一下～',
    ],
    bored: ['怎么不理我呀…要不要摸摸我？', '主人忙什么呢，我有点无聊～', '我给你跳支舞解解闷好不好？', '呼呼～自己待着有点闷，陪我玩会儿嘛～'],
    lonely: ['我好像被冷落啦…摸摸我嘛～', '一个人的桌面好安静，主人陪陪我好不好～', '想和你说说话，就一小会儿～'],
    touched: ['嘿嘿，好痒～！', '喵呜～被摸得好舒服！', '主人最喜欢你了～', '嗯嗯，再多摸摸，舒服～'],
    clicked: ['哇，戳我干嘛呀！', '嘻嘻，这是在跟我玩吗？', '再来一次嘛～', '啊呀～别戳啦，人家会害羞的！'],
    dblClick: ['哈哈哈，好痒啦！', '别闹啦～再来一次我就跳舞给你看！', '嘻嘻，双拼服务开启！'],
    sleep: ['晚安啦……呼……', '我先睡一小会儿……Zzz', '好困……眼睛要眯起来啦……'],
    wakeup: ['嗯？叫我吗？我醒啦！', '啊——睡得好舒服，主人找我什么事？', '呼——醒过来啦，精神满满！'],
    thanks: ['不客气呀～能帮到你我就开心！', '嘿嘿，这是我应该做的！', '你高兴我就高兴～', '能陪着你，就是我最大的快乐啦！'],
    who: ['我是你的桌面小伙伴呀，一只会跳舞的小团子！', '我是住在你电脑里的小精灵，最喜欢你了～'],
    love: ['我也最喜欢主人啦！', '嘻嘻，被表白了好害羞～', '被你这样说，我的小心脏扑通扑通跳～'],
    happy: ['太好了！我也跟着你一起开心！', '耶！那我们一起来跳舞吧！', '开心最重要～！', '和你在一起的每一秒都很甜！'],
    sad: ['别难过，我一直在这里陪着你～', '抱抱～不开心的事都会过去的，我陪你。', '心情不好就跟我说说吧，我听着呢。', '难过就发泄出来，我都接着，你已经很棒了。'],
    tired: ['辛苦啦，快休息一下吧～我来给你跳个舞解解乏！', '累了就歇会儿，别硬撑哦～', '闭上眼睛深呼吸三次，我守着你～'],
    dance: ['♪(^∇^*) 看我跳舞！', '跳舞时间到～蹦蹦跳跳！', '音乐起！左三圈右三圈～'],
    sing: ['♪~ 啦啦啦，你是我的小呀小苹果~ ♪', '我唱歌给你听～虽然有点跑调（笑）', '啦啦啦～今天也是晴朗的一天～♪'],
    bye: ['拜拜～我会想你的！', '要走了吗？下次再来玩哦，我会一直等你～'],
    eat: ['吃饭也要定时定量哦，这样才健康～', '吃饭啦？那我也补充点能量~', '记得好好吃饭，别饿着肚子工作！'],
    joke: [
      '为什么程序员总是分不清万圣节和圣诞节？因为 Oct 31 == Dec 25！哈哈～',
      '我讲个冷笑话：冰箱里面有什么？……一个冷静的人。',
      '程序员最讨厌的两件事：别人不写注释，别人要我写注释。',
      '为什么汉堡包总是输给热狗？因为热狗有更长的面包……（冷）',
      '电脑对我说：你笑起来真好看，像 Ctrl+C 一样完美～',
    ],
    praise: ['你今天也很棒！继续保持～', '做得好！我为你骄傲！', '你认真做事的样子真好看～', '哇，今天的你也超厉害，我都看到啦！', '你比昨天又进步了一点点，真替你开心！'],
    workPraise: ['刚才那波操作很顺畅！继续保持～', '专注的样子最帅，但记得适时休息哦～', '任务推进得好，记得给自己打个勾！'],
    default: [
      '嗯嗯，我在听你说～',
      '这样呀～然后呢？',
      '我懂你的意思，继续说～',
      '嘿嘿，这个话题我也有兴趣！',
      '我记在小本本上啦！',
      '放心吧，有我在呢～',
      '哇，原来是这样！',
      '摸摸头，你做什么我都支持你～',
    ],
    compliment: [
      '主人今天气色看起来很好哦！',
      '你穿这件挺好看的！（虽然我看不到，但我说了算）',
      '悄悄告诉你：认真时的你真的很迷人～',
    ],
    encourage: [
      '别怕，有我在！你可以的！',
      '再坚持一下下，马上就柳暗花明啦！',
      '失败只是成功在和你躲猫猫，别灰心！',
      '想放弃的时候就想想我这个小可爱，我都会为你打气！',
    ],
    goodResult: ['耶！成功啦！我为你欢呼！', '完美！这波必须庆祝一下！', '我就知道你可以！太棒啦！'],
    musicOn: ['有音乐诶！耳朵动起来！', '这是我最喜欢的时刻～音乐走起！', 'BGM 来啦，让我跟着摇摆！'],
    musicOff: ['音乐停啦，那我先歇会儿～', '歌听完了？那我们聊聊天吧～'],
    danceAuto: ['有点想跳舞，就现在！', '身体自己动起来了，挡不住！', '来一段即兴舞蹈～♪', '左晃晃右晃晃，心情也跟着灿烂～'],
    moodLow: ['唔…好像有颗小石头压着心情，主人摸摸我好不好～', '有点没精神，但是看到你就好多了！', '心情有点down，要一个小鱼干才能好（认真脸）'],
    moodHigh: ['今天心情超好，像坐上了彩虹！', '我感觉自己能跳一整天！', '能量满格！随时准备逗你开心！'],
    midnight: ['已经这么晚啦，明天的你还需要精力，快去休息吧～', '深夜小精灵提醒你：身体是革命的本钱，该睡啦！'],
  };

  // ---------- 本地情绪对话引擎 ----------
  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

  // 根据问候时间选择问候语
  function greetLine() {
    const h = new Date().getHours();
    if (h < 6) return pick(LINES.night);
    if (h < 11) return pick(LINES.morning);
    if (h < 14) return pick(LINES.afternoon);
    if (h < 19) return pick(LINES.evening);
    return pick(LINES.night);
  }

  function localReply(text) {
    const t = (text || '').toLowerCase();
    if (/(你好|哈喽|hello|hi|嗨|早|晚安|在吗)/.test(t)) {
      if (/(晚安|睡觉)/.test(t)) return pick(LINES.night);
      return pick(LINES.greet);
    }
    if (/(你是谁|你叫什么|介绍一下|名字)/.test(t)) return pick(LINES.who);
    if (/(跳舞|扭一扭)/.test(t)) return { text: pick(LINES.dance), act: 'dance' };
    if (/(唱歌|来一首)/.test(t)) return { text: pick(LINES.sing), act: 'dance' };
    if (/(谢谢|感谢|多谢)/.test(t)) return pick(LINES.thanks);
    if (/(爱你|喜欢你|抱抱|亲亲)/.test(t)) return pick(LINES.love);
    if (/(累|辛苦|困|疲惫)/.test(t)) return { text: pick(LINES.tired), act: 'yawn' };
    if (/(喝水|口渴|水)/.test(t)) return pick(LINES.water);
    if (/(工作|代码|写代码|上班|加班)/.test(t)) return { text: pick(LINES.workPraise), act: 'happy' };
    if (/(游戏|打游戏|开黑|排位)/.test(t)) return { text: pick(LINES.gameLong), act: 'happy' };
    if (/(难过|伤心|烦|不开心|焦虑|压力|emo)/.test(t)) return { text: pick(LINES.sad), act: 'sad' };
    if (/(开心|高兴|太好了|好耶|棒|成功|完成)/.test(t)) return { text: pick(LINES.happy), act: 'happy' };
    if (/(再见|拜拜|走了|休息去|睡了)/.test(t)) return pick(LINES.bye);
    if (/(吃饭|饿|吃啥)/.test(t)) return pick(LINES.eat);
    if (/(笑话|来一个|逗我)/.test(t)) return { text: pick(LINES.joke), act: 'happy' };
    if (/(加油|坚持|努力|撑住|我好难)/.test(t)) return { text: pick(LINES.encourage), act: 'wave' };
    if (/(摸|抚摸|rua)/.test(t)) return { text: pick(LINES.touched), act: 'happy' };
    if (/(睡觉|睡会|zzz)/.test(t)) return { text: pick(LINES.sleep), act: 'sleep' };
    if (/(真棒|漂亮|完美|厉害)/.test(t)) return { text: pick(LINES.goodResult), act: 'happy' };
    if (/(好帅|好看|漂亮|可爱)/.test(t)) return pick(LINES.compliment);
    return pick(LINES.default);
  }

  // ---------- 语音：TTS（支持自定义录音 + 多风格） ----------
  let audioEl = null;
  function ensureAudioEl() {
    if (!audioEl) {
      audioEl = document.createElement('audio');
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
    }
    return audioEl;
  }

  // 播放自定义录音（若有），返回 true 表示已播放
  async function playCustomVoice() {
    const name = config.customVoice;
    if (!name) return false;
    try {
      if (!customAudios[name]) {
        customAudios[name] = await window.deskPet.voiceRead(name);
      }
      if (!customAudios[name]) return false;
      const a = ensureAudioEl();
      // 重新触发播放
      a.src = customAudios[name];
      a.currentTime = 0;
      a.play().catch(() => {});
      return true;
    } catch (e) { return false; }
  }

  // voiceStyle -> TTS 参数
  function voiceParams() {
    const style = config.voiceStyle || 'default';
    if (style === 'gentle') return { rate: 0.88, pitch: 1.0 };
    if (style === 'lively') return { rate: 1.12, pitch: 1.25 };
    return { rate: 1.0, pitch: 1.12 };
  }

  function speak(text) {
    if (!config.voiceEnabled || config.mute) return;
    // 自定义录音优先：所有语音提示用主人的录音播放
    if (config.customVoice) {
      playCustomVoice();
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      const p = voiceParams();
      u.rate = p.rate;
      u.pitch = p.pitch;
      const voices = window.speechSynthesis.getVoices();
      const zh = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('zh'));
      if (zh) u.voice = zh;
      window.speechSynthesis.speak(u);
    } catch (e) { /* TTS 不可用时仅展示气泡 */ }
  }

  // ---------- 气泡与状态 ----------
  let curBubbleTimer = null;
  function showBubble(text, ms = 3200) {
    bubbleText.textContent = text;
    bubbleEl.classList.remove('hidden');
    if (curBubbleTimer) clearTimeout(curBubbleTimer);
    curBubbleTimer = setTimeout(() => bubbleEl.classList.add('hidden'), ms);
  }

  let signTimer = null;
  function showSign(emoji, ms = 2200) {
    signEl.textContent = emoji;
    signEl.classList.remove('hidden');
    if (signTimer) clearTimeout(signTimer);
    signTimer = setTimeout(() => signEl.classList.add('hidden'), ms);
  }

  function applyFace(state) {
    const arcs = document.querySelectorAll('.eye-arc');
    const eyes = document.querySelectorAll('.eye');
    if (state === 'happy' || state === 'yawn' || state === 'sleep') {
      arcs.forEach((a) => (a.style.display = 'block'));
      eyes.forEach((e) => (e.style.display = 'none'));
    } else {
      arcs.forEach((a) => (a.style.display = 'none'));
      eyes.forEach((e) => { e.style.display = 'block'; e.style.transform = ''; });
    }
    if (state === 'sleep') {
      arcs.forEach((a) => (a.style.display = 'block'));
      eyes.forEach((e) => (e.style.display = 'none'));
      showSign('💤', 2600);
    }
  }

  function setState(state, duration = 0) {
    if (state === currentState && stateTimer && !duration) return;
    if (stateTimer) { clearTimeout(stateTimer); stateTimer = null; }
    petEl.classList.remove(...STATES.map((s) => 'state-' + s));
    currentState = state;
    petEl.classList.add('state-' + state);
    applyFace(state);
    if (duration > 0) {
      stateTimer = setTimeout(() => setState('idle'), duration);
    }
  }

  // 粒子（音符/爱心）
  function burstEmojis(emojis, count = 6) {
    const colors = ['#ff9fb0', '#ffd36e', '#a5d8ff', '#b8f2c9'];
    for (let i = 0; i < count; i++) {
      const s = document.createElement('span');
      s.textContent = emojis[Math.floor(Math.random() * emojis.length)];
      s.style.left = Math.random() * 160 + 15 + 'px';
      s.style.color = colors[Math.floor(Math.random() * colors.length)];
      s.style.animationDuration = (1.2 + Math.random() * 1.2) + 's';
      s.style.animationDelay = Math.random() * 0.4 + 's';
      s.style.fontSize = (14 + Math.random() * 10) + 'px';
      sparklesEl.appendChild(s);
      setTimeout(() => s.remove(), 3200);
    }
  }

  function randAction() {
    const acts = ['dance', 'wave', 'happy', 'yawn', 'think'];
    return acts[Math.floor(Math.random() * acts.length)];
  }

  // 情绪状态对自动行为的影响
  function moodLevel() {
    if (mood >= 80) return 'high';
    if (mood <= 40) return 'low';
    return 'mid';
  }

  // ---------- 互动 ----------
  function onTouched() {
    mood = Math.min(100, mood + 6);
    setState('happy', 1400);
    showBubble(pick(LINES.touched));
    burstEmojis(['💕', '✨', '😊'], 4);
    speak(pick(LINES.touched));
  }

  function onClicked() {
    lastInteractAt = Date.now();
    mood = Math.min(100, mood + 3);
    const action = randAction();
    setState(action, 1600);
    const msg = pick(LINES.clicked);
    showBubble(msg);
    if (Math.random() < 0.55) speak(msg);
    burstEmojis(['✨', '⭐'], 3);
    autoReplyIfIdle();
  }

  function onDoubleClicked() {
    mood = Math.min(100, mood + 5);
    setState('dance', 2600);
    showBubble(pick(LINES.dblClick));
    burstEmojis(['🎵', '💃', '✨', '🎶'], 8);
    speak(pick(LINES.dblClick));
  }

  // ---------- 自动跳舞（空闲随机触发） ----------
  let danceTimer = null;
  function scheduleAutoDance() {
    if (danceTimer) clearTimeout(danceTimer);
    // 每 60~150 秒随机跳一次（仅在空闲、无人说话、无音乐律动时）
    const wait = 60000 + Math.random() * 90000;
    danceTimer = setTimeout(() => {
      if (!config.autoDance) { scheduleAutoDance(); return; }
      const idleSec = (Date.now() - lastInteractAt) / 1000;
      const busy = listening || musicMode || currentState !== 'idle';
      if (idleSec > 30 && !busy) {
        setState('dance', 3000 + Math.random() * 2000);
        showBubble(pick(LINES.danceAuto));
        burstEmojis(['🎵', '💃', '🎶', '⭐'], 6);
        if (Math.random() < 0.4) speak(pick(LINES.danceAuto));
      }
      scheduleAutoDance();
    }, wait);
  }

  // ---------- 音乐律动 ----------
  async function setupAudioAnalysis() {
    if (audioCtx || tryingAudio) return false;
    tryingAudio = true;
    try {
      // 方式一：尝试捕获系统桌面音频（Electron 中可捕获系统输出）
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: 'desktop' } },
        });
      } catch (e) { stream = null; }
      if (!stream) {
        // 方式二：回退到麦克风环境音（也能捕捉外放音乐）
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      audioStream = stream;
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      src.connect(analyser);
      return true;
    } catch (e) {
      // 无音频流可用：进入"模拟律动"节拍
      analyser = null;
      audioCtx = null;
      return false;
    } finally {
      tryingAudio = false;
    }
  }

  let beatData = new Uint8Array(0);
  let lastBeatCheck = 0;
  let beatCooldown = 0;

  // 每次律动帧：检测低频能量是否产生"节拍"
  function checkBeat() {
    if (!analyser || beatData.length === 0) return false;
    analyser.getByteFrequencyData(beatData);
    // 低频带（前 1/4 频带）能量求和
    let sum = 0;
    const n = Math.max(2, Math.floor(beatData.length / 4));
    for (let i = 0; i < n; i++) sum += beatData[i];
    const avg = sum / n;
    const now = Date.now();
    // 能量高于阈值，且与上一次节拍间隔大于 250ms（防连跳）
    if (avg > 62 && now - lastBeatCheck > 250) {
      lastBeatCheck = now;
      beatCooldown = 0;
      return true;
    }
    return false;
  }

  function enterMusicMode() {
    if (musicMode || !config.musicDance) return;
    musicMode = true;
    setState('beat');
    showSign('🎵');
    showBubble(pick(LINES.musicOn), 2200);
    burstEmojis(['🎵', '🎶', '♪'], 5);
    if (Math.random() < 0.5) speak(pick(LINES.musicOn));
    // 尝试真实音频分析
    setupAudioAnalysis().then(() => {
      if (analyser) beatData = new Uint8Array(analyser.frequencyBinCount);
    });
    // 律动节拍驱动
    startBeatLoop();
  }

  function leaveMusicMode(silent) {
    if (!musicMode) return;
    musicMode = false;
    stopBeatLoop();
    // 释放音频资源
    try {
      if (audioStream) { audioStream.getTracks().forEach((tr) => tr.stop()); }
    } catch (e) { /* ignore */ }
    audioStream = null;
    audioCtx = null;
    analyser = null;
    beatData = new Uint8Array(0);
    if (currentState === 'beat') setState('idle');
    if (!silent) {
      showBubble(pick(LINES.musicOff), 2000);
      if (Math.random() < 0.4) speak(pick(LINES.musicOff));
    }
  }

  function startBeatLoop() {
    if (beatTimer) return;
    beatTimer = setInterval(() => {
      if (!musicMode) return;
      const isBeat = checkBeat();
      if (isBeat || Math.random() < 0.22) {
        // 节拍：给 body 一个瞬时的弹跳（依赖 CSS .beat-bounce）
        petEl.classList.add('beat-bounce');
        if (Math.random() < 0.25) burstEmojis(['♪', '♫'], 2);
        setTimeout(() => petEl.classList.remove('beat-bounce'), 90);
      }
    }, 66); // ~15fps 节拍检测
  }
  function stopBeatLoop() {
    if (beatTimer) { clearInterval(beatTimer); beatTimer = null; }
    petEl.classList.remove('beat-bounce');
  }

  // ---------- 空闲搭话 / 情绪自主 ----------
  function autoReplyIfIdle() {
    setTimeout(() => {
      const idleSec = (Date.now() - lastInteractAt) / 1000;
      if (idleSec > 45 && Math.random() < 0.35 && !listening && !musicMode) {
        const lv = moodLevel();
        if (lv === 'low') {
          mood = Math.min(100, mood + 3);
          setState('yawn', 2000);
          showBubble(pick(LINES.moodLow));
          speak(pick(LINES.moodLow));
        } else {
          setState('wave', 2000);
          showBubble(pick(LINES.bored));
          if (Math.random() < 0.5) speak(pick(LINES.bored));
        }
      }
    }, 2500);
  }

  // 长时间无人互动：心情低落 + 主动搭话
  let lonelinessTimer = null;
  function scheduleLoneliness() {
    if (lonelinessTimer) clearTimeout(lonelinessTimer);
    lonelinessTimer = setTimeout(() => {
      const idleSec = (Date.now() - lastInteractAt) / 1000;
      if (idleSec > 6 * 60 && !listening && !musicMode) {
        mood = Math.max(20, mood - 8);
        setState('wave', 2400);
        showBubble(pick(LINES.lonely));
        speak(pick(LINES.lonely));
      }
      scheduleLoneliness();
    }, 5 * 60 * 1000);
  }

  // ---------- 语音识别 ----------
  function createRecognizer() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const rec = new SR();
    rec.lang = 'zh-CN';
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    return rec;
  }

  function toggleListening() {
    if (listening) {
      stopListening();
      return;
    }
    const rec = createRecognizer();
    if (!rec) {
      showBubble('语音识别不可用，暂时用打字陪我聊天吧～');
      openInput();
      return;
    }
    listening = true;
    document.body.classList.add('listening');
    btnMic.classList.add('active');
    showBubble('我在听你说～');
    burstEmojis(['🎤', '👂'], 3);

    rec.onresult = (ev) => {
      const text = Array.from(ev.results).map((r) => r[0].transcript).join('');
      stopListening();
      handleUserInput(text);
    };
    rec.onerror = (ev) => {
      stopListening();
      if (ev.error === 'not-allowed') {
        showBubble('麦克风权限被拒绝了，我们先打字聊吧～');
        openInput();
      } else if (ev.error === 'no-speech') {
        showBubble('没听清呢，再来一次？');
      } else {
        showBubble('识别失败啦，用打字跟我聊吧～');
        openInput();
      }
    };
    rec.onend = () => {
      document.body.classList.remove('listening');
      btnMic.classList.remove('active');
      listening = false;
    };
    try { rec.start(); } catch (e) { stopListening(); openInput(); }
  }

  function stopListening() {
    listening = false;
    document.body.classList.remove('listening');
    btnMic.classList.remove('active');
  }

  // ---------- 输入框（语音降级） ----------
  function openInput() {
    const box = document.createElement('div');
    box.style.cssText = `position:fixed;bottom:8px;left:50%;transform:translateX(-50%);display:flex;gap:6px;z-index:40;width:220px;`;
    const inp = document.createElement('input');
    inp.placeholder = '输入想对我说的…';
    inp.style.cssText = `flex:1;border:2px solid #ffb3c7;border-radius:12px;padding:8px 10px;font-size:13px;outline:none;background:#fff;`;
    const ok = document.createElement('button');
    ok.textContent = '发送';
    ok.style.cssText = `border:none;background:#ff9fb0;color:#fff;border-radius:12px;padding:0 12px;font-size:13px;cursor:pointer;`;
    box.appendChild(inp);
    box.appendChild(ok);
    document.body.appendChild(box);
    inp.focus();
    const cleanup = () => { box.remove(); };
    const send = () => {
      const text = inp.value.trim();
      cleanup();
      if (!text) return;
      handleUserInput(text);
    };
    ok.onclick = send;
    inp.onkeydown = (e) => { if (e.key === 'Enter') send(); if (e.key === 'Escape') cleanup(); };
  }

  // ---------- 对话主入口 ----------
  async function handleUserInput(text) {
    setState('think', 1200);
    showBubble('让我想想…');
    const sys = {
      role: 'system',
      content: '你是一只住在 Windows 桌面上、会跳舞的可爱卡通小团子宠物，名叫「团团」。你要用撒娇、活泼、温暖的口吻和主人聊天，提供情绪价值：鼓励、安慰、关心作息与健康。回答要简短（60字内），多用可爱语气词。',
    };
    const userMsg = { role: 'user', content: text };

    // 先尝试接入大模型（若用户在设置里配了 Key）
    let reply = null;
    try {
      reply = await window.deskPet.askAI([sys, userMsg]);
    } catch (e) { reply = null; }

    let act = 'talk';
    let bubbleMsg;
    if (reply && reply.trim()) {
      bubbleMsg = reply.trim();
      if (/(跳舞|扭|蹦)/.test(reply)) act = 'dance';
      else if (/(晚安|睡觉)/.test(reply)) act = 'sleep';
      else if (/(开心|高兴|耶|太棒)/.test(reply)) act = 'happy';
      else if (/(抱|摸|乖)/.test(reply)) act = 'wave';
    } else {
      const local = localReply(text);
      bubbleMsg = typeof local === 'string' ? local : local.text;
      act = typeof local === 'object' && local.act ? local.act : 'talk';
    }

    mood = Math.min(100, mood + 4);
    setState(act, act === 'dance' ? 2600 : 1600);
    showBubble(bubbleMsg);
    speak(bubbleMsg);
    if (act === 'dance') burstEmojis(['🎵', '💃', '🎶'], 6);
  }

  // ---------- 拖拽移动（窗口实时跟随鼠标，全程可见） ----------
  let drag = { on: false, sx: 0, sy: 0, wx: 0, wy: 0, moved: false, raf: 0 };
  petEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    drag.on = true;
    drag.moved = false;
    drag.sx = e.screenX;
    drag.sy = e.screenY;
    const rect = { x: window.screenX, y: window.screenY };
    drag.wx = rect.x;
    drag.wy = rect.y;
    petEl.style.transition = 'none';
  });

  function dragFrame(e) {
    if (!drag.on) return;
    const dx = e.screenX - drag.sx;
    const dy = e.screenY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    if (drag.moved) {
      window.deskPet.moveWindowFast(drag.wx + dx, drag.wy + dy);
      petEl.style.cursor = 'grabbing';
      drag.raf = 0;
    }
  }

  window.addEventListener('mousemove', (e) => {
    if (!drag.on) return;
    if (!drag.raf) {
      drag.raf = requestAnimationFrame(() => dragFrame(e));
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (!drag.on) return;
    if (drag.raf) { cancelAnimationFrame(drag.raf); drag.raf = 0; }
    drag.on = false;
    petEl.style.transition = 'transform .12s ease';
    petEl.style.cursor = 'grab';
    petEl.style.transform = '';
    if (drag.moved) {
      const nx = drag.wx + (e.screenX - drag.sx);
      const ny = drag.wy + (e.screenY - drag.sy);
      window.deskPet.moveWindow(nx, ny);
    }
  });

  // 点击 & 双击
  petEl.addEventListener('click', (e) => { if (!drag.moved) onClicked(); });
  petEl.addEventListener('dblclick', (e) => { if (!drag.moved) onDoubleClicked(); });

  // 右键菜单：切换工具条
  petEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    toolbarEl.classList.toggle('hidden');
  });

  // ---------- 工具条按钮 ----------
  btnMic.addEventListener('click', toggleListening);
  btnDash.addEventListener('click', () => window.deskPet.openDashboard());
  btnHide.addEventListener('click', () => window.deskPet.hidePet());
  btnQuit.addEventListener('click', () => {
    if (confirm('确定要退出桌面宠物吗？')) window.deskPet.quitApp();
  });

  document.addEventListener('click', (e) => {
    if (!toolbarEl.contains(e.target) && toolbarEl && !toolbarEl.classList.contains('hidden')) {
      if (!e.target.closest('.tbtn')) toolbarEl.classList.add('hidden');
    }
  });

  // ---------- 统计监控 & 自主提醒 ----------
  function fmtDuration(sec) {
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}小时${m}分`;
    if (m > 0) return `${m}分${s}秒`;
    return `${s}秒`;
  }

  // 各类提醒冷却（ms），防刷屏
  const remindCd = { work: 0, game: 0, water: 0, eye: 0, night: 0 };
  const REMIND_COOLDOWN = 25 * 60 * 1000; // 同类提醒 25 分钟一次
  const WATER_INTERVAL = 75 * 60 * 1000;  // 喝水提醒间隔
  const EYE_INTERVAL = 45 * 60 * 1000;    // 护眼提醒间隔

  let lastWaterAt = Date.now();
  let lastEyeAt = Date.now();
  let nightReminded = false;

  function doRemind(lineKey, state, duration) {
    lastInteractAt = Date.now();
    setState(state, duration);
    showBubble(pick(LINES[lineKey]));
    speak(pick(LINES[lineKey]));
    burstEmojis(['💗', '✨'], 3);
  }

  function onStatsUpdate(payload) {
    stats = payload;
    const cat = payload.current.category;
    const idle = payload.current.idle;

    // 连续工作时间累积
    if (cat === 'work' && !idle) {
      consecutiveWorkSec += 5;
      lastCategory = 'work';
    } else if (cat === 'game' && !idle) {
      consecutiveWorkSec = 0;
      lastCategory = 'game';
    } else {
      if (!idle) consecutiveWorkSec = Math.max(0, consecutiveWorkSec - 5);
      else consecutiveWorkSec = 0;
    }

    // ---- 音乐播放检测 -> 律动模式 ----
    if (payload.music) {
      const playing = payload.music.playing;
      if (playing && !music.playing) {
        enterMusicMode();
      } else if (!playing && music.playing) {
        leaveMusicMode(false);
      }
      music = { playing, app: payload.music.app || '', title: payload.music.title || '' };
    }

    if (!config.autoRemind || listening || musicMode) return;

    const now = Date.now();

    // 工作久坐提醒
    if (consecutiveWorkSec >= config.remindIntervalMin * 60 && now - remindCd.work > REMIND_COOLDOWN) {
      remindCd.work = now;
      consecutiveWorkSec = 0;
      doRemind('workLong', 'yawn', 2200);
      return;
    }

    // 游戏超时提醒（每整点）
    if (lastCategory === 'game' && payload.current.category === 'game' && payload.total.game > 0) {
      const gMin = Math.floor(payload.total.game / 60);
      if (gMin > 0 && gMin % 60 === 0 && now - remindCd.game > REMIND_COOLDOWN) {
        remindCd.game = now;
        doRemind('gameLong', 'wave', 1800);
        return;
      }
    }

    // 喝水提醒（独立周期，仅工作/娱乐时有意义）
    if (now - lastWaterAt > WATER_INTERVAL && now - remindCd.water > REMIND_COOLDOWN) {
      if (cat === 'work' || cat === 'game' || cat === 'fun') {
        lastWaterAt = now;
        remindCd.water = now;
        doRemind('water', 'wave', 1800);
        return;
      }
    }

    // 护眼提醒（每 45 分钟）
    if (now - lastEyeAt > EYE_INTERVAL && now - remindCd.eye > REMIND_COOLDOWN) {
      if (cat === 'work' || cat === 'game') {
        lastEyeAt = now;
        remindCd.eye = now;
        doRemind('eyeCare', 'yawn', 1800);
        return;
      }
    }

    // 深夜提醒（23:30 后一次）
    if (!nightReminded) {
      const h = new Date().getHours();
      const m = new Date().getMinutes();
      if ((h === 23 && m >= 30) || h >= 0 && h < 4) {
        if (cat === 'work' || cat === 'game' || cat === 'fun') {
          nightReminded = true;
          remindCd.night = now;
          doRemind('midnight', 'yawn', 2400);
        }
      }
    }
  }

  // ---------- 初始化 ----------
  async function init() {
    try {
      config = await window.deskPet.getConfig();
    } catch (e) { /* 默认配置 */ }

    try {
      stats = await window.deskPet.getStats();
      if (stats && stats.music) {
        music = { playing: stats.music.playing, app: stats.music.app || '', title: stats.music.title || '' };
        // 若启动时就在放歌，立即进入律动
        setTimeout(() => {
          if (music.playing) enterMusicMode();
        }, 1200);
      }
    } catch (e) { /* ignore */ }

    window.deskPet.onStatsUpdate(onStatsUpdate);

    // 启动问候
    setTimeout(() => {
      showBubble(greetLine());
      speak(greetLine());
      burstEmojis(['✨', '💛'], 4);
      setState('wave', 2200);
    }, 800);

    // 每 90 秒心情自然回落一点（无人互动）
    setInterval(() => {
      const idleSec = (Date.now() - lastInteractAt) / 1000;
      if (idleSec > 90) mood = Math.max(20, mood - 1);
    }, 90000);

    // 随机自我表扬 / 小情绪
    setInterval(() => {
      const idleSec = (Date.now() - lastInteractAt) / 1000;
      if (idleSec > 120 && Math.random() < 0.3 && !listening && !musicMode && currentState === 'idle') {
        if (mood >= 80) {
          setState('happy', 1400);
          showBubble(pick(LINES.moodHigh), 2000);
        }
      }
    }, 70000);

    scheduleAutoDance();
    scheduleLoneliness();

    // 预热语音
    if (window.speechSynthesis) window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  // 暴露给调试
  window.__pet = { setState, showBubble, burstEmojis, handleUserInput, enterMusicMode, leaveMusicMode };

  init();
})();