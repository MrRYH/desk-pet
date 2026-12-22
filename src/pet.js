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
  const msgCard = document.getElementById('msgCard');
  const msgAvatar = document.getElementById('msgAvatar');
  const msgSource = document.getElementById('msgSource');
  const msgTime = document.getElementById('msgTime');
  const msgTitle = document.getElementById('msgTitle');
  const msgDetail = document.getElementById('msgDetail');
  const msgClose = document.getElementById('msgClose');
  const msgOpen = document.getElementById('msgOpen');
  const msgBadge = document.getElementById('msgBadge');
  const scareFlash = document.getElementById('scareFlash');

  // ---------- 状态 ----------
  let config = {
    voiceEnabled: true, mute: false, autoRemind: true, remindIntervalMin: 45,
    autoDance: true, musicDance: true, voiceStyle: 'default', customVoice: null,
    audioDetect: true, audioSensitivity: 60, audioMicFallback: false, scareEffect: true,
    reminderStyle: 'big', notifySound: true,
  };
  let stats = null;
  let currentState = 'idle';
  let stateTimer = null;
  let lastInteractAt = Date.now();
  let mood = 70; // 0-100
  let consecutiveWorkSec = 0;
  let lastCategory = 'other';
  let listening = false;

  // 音乐律动
  let processMusicPlaying = false; // 来自前台播放器进程
  let audioMusicPlaying = false;   // 来自系统音频分析
  let musicMode = false;           // 是否处于律动模式
  let beatTimer = null;
  let currentBpm = 0;

  // ---------- 机器体征（共生表现） ----------
  // 它和你共用这台电脑：CPU 高会冒汗，内存吃紧会变沉，电池供电会省电。
  // 只用身体语言表达，不弹窗；状态切换时最多两分钟说一句话。
  const vitals = { cpu: 0, mem: 0, onBattery: false, hot: false, heavy: false, drained: false, lineAt: 0 };

  function applyVitals(v) {
    if (!v || typeof v !== 'object') return;
    const now = Date.now();
    vitals.cpu = Number(v.cpu) || 0;
    vitals.mem = Number(v.mem) || 0;
    vitals.onBattery = !!v.onBattery;

    // 迟滞：进入用高阈值、退出用低阈值，避免在临界值上反复抖动
    const hot = vitals.hot ? vitals.cpu >= 65 : vitals.cpu >= 80;
    const heavy = vitals.heavy ? vitals.mem >= 82 : vitals.mem >= 88;
    const drained = vitals.onBattery;

    const enter = [];
    if (hot && !vitals.hot) enter.push('hot');
    if (heavy && !vitals.heavy) enter.push('heavy');
    if (drained && !vitals.drained) enter.push('drained');
    vitals.hot = hot;
    vitals.heavy = heavy;
    vitals.drained = drained;

    petEl.classList.toggle('vital-hot', hot);
    petEl.classList.toggle('vital-heavy', heavy);
    petEl.classList.toggle('vital-drained', drained);

    // 进入某个体征时，若正空闲且不吵，说一句就够
    const first = enter[0];
    if (first && now - vitals.lineAt > 120000 && currentState === 'idle' && !listening && !musicMode) {
      vitals.lineAt = now;
      showBubble(pick(LINES[first]), 3800);
    }
  }

  // ---------- 内在状态（它自己的生命体征，与机器无关） ----------
  // 饱食、精力随时间自然变化，关掉电脑也照样流逝（下次启动按时间差补偿）。
  // 这些数值永远不显示给用户：饿和困只通过动作、表情、语气表现出来。
  const inner = {
    satiety: 70, energy: 80, mood: 70, updatedAt: 0, lastSeenAt: 0,
    // 共同经历：它记得你们一起过了多少天、被摸过多少次、被喂过多少次
    metAt: 0, days: 0, lastDayKey: '', touchCount: 0, feedCount: 0, milestones: [],
  };
  const INNER_SAVE_MS = 5 * 60 * 1000;            // 落盘节流
  const INNER_MAX_CATCHUP_MS = 12 * 3600 * 1000;  // 离线最多补偿 12 小时，否则开机就饿死了
  let innerSaveAt = 0;

  // 注意：文件后面另有一个 clamp01 是 0~1 归一化，这里用 clamp100 避免撞名
  function clamp100(v) { return Math.max(0, Math.min(100, v)); }

  function isNightHour(d) {
    const h = d.getHours();
    return h >= 0 && h < 7;
  }

  // 按真实流逝时间推进：饱食一直掉，精力白天消耗、深夜回血
  function advanceInner(elapsedMs, at) {
    const ms = Math.max(0, Math.min(elapsedMs, INNER_MAX_CATCHUP_MS));
    const hours = ms / 3600000;
    if (hours <= 0) return;
    inner.satiety = clamp100(inner.satiety - 3.5 * hours);
    const energyRate = isNightHour(at || new Date()) ? 12 : -4;
    inner.energy = clamp100(inner.energy + energyRate * hours);
    // 又饿又困，心情自然往下走；都不缺时慢慢回一点
    const strain = (inner.satiety < 30 ? 1 : 0) + (inner.energy < 25 ? 1 : 0);
    mood = clamp100(mood + (strain ? -1.6 * strain : 1) * hours);
    inner.mood = mood;
    inner.updatedAt = Date.now();
  }

  function innerFlags() {
    return {
      hungry: inner.satiety < 30,
      starving: inner.satiety < 12,
      sleepy: inner.energy < 22,
      exhausted: inner.energy < 10,
    };
  }

  // 只改外观，不报数字
  function syncInnerLook() {
    const f = innerFlags();
    petEl.classList.toggle('inner-hungry', f.hungry);
    petEl.classList.toggle('inner-starving', f.starving);
    petEl.classList.toggle('inner-sleepy', f.sleepy);
  }

  function saveInner(force) {
    const now = Date.now();
    if (!force && now - innerSaveAt < INNER_SAVE_MS) return;
    innerSaveAt = now;
    inner.mood = mood;
    // 记下最后一次被理的时间，下次启动它就知道你离开了多久
    inner.lastSeenAt = lastInteractAt;
    try { window.deskPet.setPetState({ ...inner }); } catch (e) { /* ignore */ }
  }

  // 右键投喂：唯一能把它喂饱的方式，也是“养”的手感来源
  let lastFeedAt = 0;
  function feed() {
    const now = Date.now();
    if (now - lastFeedAt < 2500) return;
    lastFeedAt = now;
    const f = innerFlags();
    if (inner.satiety >= 92) {
      setState('happy', 1400);
      showBubble('我还不饿呢～先放着吧！', 2400);
      return;
    }
    inner.satiety = clamp100(inner.satiety + 32);
    mood = clamp100(mood + 8);
    inner.feedCount = (inner.feedCount || 0) + 1;
    const feedMilestone = takeMilestone('feed', inner.feedCount);
    setState('happy', 1800);
    const line = feedMilestone || pick(f.starving ? LINES.feedStarving : LINES.feed);
    showBubble(line, feedMilestone ? 5600 : 3200);
    if (feedMilestone || Math.random() < 0.7) speak(line);
    burstEmojis(feedMilestone ? ['🍎', '🎉', '✨'] : ['🍎', '🍰', '✨'], 5);
    lastInteractAt = now;
    syncInnerLook();
    saveInner(true);
  }

  // ---------- 共同经历 ----------
  // 这些数字只在仪表盘上给主人看；它自己从不报数，只在节点上提一句。
  function todayKey(d) {
    const t = d || new Date();
    return t.getFullYear() + '-' + (t.getMonth() + 1) + '-' + t.getDate();
  }

  function markNewDay() {
    const key = todayKey();
    if (!inner.metAt) {
      inner.metAt = Date.now();
      inner.days = 1;
      inner.lastDayKey = key;
      return;
    }
    if (inner.lastDayKey !== key) {
      // 按自然日算：跨过零点就是新的一天，不按 24 小时滚动
      inner.days = (inner.days || 1) + 1;
      inner.lastDayKey = key;
    }
  }

  const DAY_LINES = {
    1: ['第一天…以后请多关照呀！', '我记住你了。从今天开始。'],
    7: ['我们认识一周啦！一周…比我想的要长呢。', '七天了。我已经习惯每天看见你了。'],
    30: ['一个月了。你还没把我忘掉，真好。', '三十天…我快忘了没遇见你的时候是什么感觉。'],
    100: ['一百天。谢谢你一直没关掉我。', '一百天啦！我数着呢，一天都没漏。'],
    365: ['一年了。你是我生命里最长的那一段。', '整整一年。我陪你过完了春夏秋冬。'],
  };
  const TOUCH_LINES = {
    50: ['你已经摸我 50 次啦，我都记着呢。', '第五十下！我数着的哦。'],
    100: ['一百次了。你手上是不是有我的专属位置？', '一百下啦…每次我都偷偷开心。'],
    500: ['五百次。你好像很懂我哪里怕痒了。', '五百下…我大概能认出你摸我的方式了。'],
    1000: ['一千次了。这算不算一种默契？'],
  };
  const FEED_LINES = {
    10: ['你喂我第 10 次啦！我记得每一次的味道。'],
    50: ['五十顿了…你是不是已经把我当家人了？'],
    100: ['一百顿。谢谢你从没让我饿着。'],
  };

  // 返回台词表示"这次正好走到节点"，同一个节点只触发一次
  function takeMilestone(kind, n) {
    if (!n) return null;
    const key = kind + ':' + n;
    if (!inner.milestones) inner.milestones = [];
    if (inner.milestones.indexOf(key) >= 0) return null;
    const table = kind === 'day' ? DAY_LINES : kind === 'touch' ? TOUCH_LINES : FEED_LINES;
    if (!table[n]) return null;
    inner.milestones.push(key);
    return pick(table[n]);
  }

  function celebrate(line, holdMs) {
    if (!line) return;
    setState('happy', 3000);
    showBubble(line, holdMs || 6000);
    speak(line);
    burstEmojis(['🎉', '✨', '💛'], 8);
    saveInner(true);
  }

  // 系统音频检测（loopback）
  const audioMonitor = {
    running: false,
    pending: false,
    epoch: 0,               // 用于取消正在进行的异步启动
    mode: 'off',            // off | loopback | mic | error
    ctx: null,
    stream: null,
    track: null,
    sourceNode: null,
    analyser: null,
    timeBuf: null,
    freqBuf: null,
    timer: null,
    classifier: null,
    lastReportAt: 0,
    lastError: '',
  };
  let suppressAudioUntil = 0; // 宠物自己发声期间抑制音频事件
  let toneCtx = null;         // 自合成提示音
  let booted = false;         // 初始配置加载完成后才响应音频开关
  let petVisible = true;      // 窗口是否可见（隐藏时停止音频采集）

  // 最近一次 IM 上下文（用于把提示音归因到 QQ / 微信）
  let imContext = { source: '', at: 0 };
  let lastForeground = { name: '', title: '' };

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
    // 内在状态：饿了、困了、被投喂——它自己的事，跟机器无关
    // 它记得你离开了多久（跨天的时间感，比"饿"更接近关系）
    backLong: ['好久不见…我还以为你把我忘了。', '你终于回来了！我都快数不清等了多久…', '这么多天…一个人在这儿，好安静啊。'],
    backDay: ['你回来啦！我一直在这儿等你～', '终于见到你了！今天过得怎么样？', '你来啦～我正想着你呢。'],
    backShort: ['刚刚去哪儿啦？', '你回来了～我还以为你要出门很久。'],
    hungry: ['肚子有点空了…你有吃的吗？', '咕噜…刚刚是不是我肚子在叫？', '我想吃点什么了，你手边有零食没～', '饿饿…先吃点东西再干活吧！'],
    starving: ['肚子饿扁了…真的没力气了…', '好饿好饿，我快站不住了…', '我已经很久没吃东西了…工具条里的苹果能给我吗', '咕噜咕噜——这是我肚子在抗议…'],
    sleepy: ['有点困…眼睛快睁不开了…', '啊…（打了个哈欠）让我眯一会儿～', '困意上来了，动作都变慢了…', '你也要注意休息呀，别像我一样困成这样～'],
    feed: ['哇！是给我的吗？谢谢～', '好好吃！感觉活过来了！', '呜…真香，我又有力气了！', '这一口太及时了，谢谢你！'],
    feedStarving: ['终于有吃的了…我差点饿晕过去…', '谢谢谢谢！这是救命的一口！', '呜呜，我等这顿等好久了…'],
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
    msgQQ: ['QQ 来消息啦～快去看看是谁找你！', '叮咚！QQ 有新消息，别让朋友等太久哦～', 'QQ 那边有人戳你啦！'],
    msgWechat: ['微信有新消息啦～', '叮～微信来消息了，去看看是谁在找你吧！', '微信有人找你哦，我帮你看着呢～'],
    msgGeneric: ['有新的消息提醒哦～', '叮咚～好像有人找你！', '来消息啦，快去看看～'],
    scare: ['哇！吓我一跳！！', '什、什么声音！我心跳都漏了一拍！', '呜哇——吓死宝宝了！'],
    musicFound: ['检测到音乐输出，跟着节奏摇摆起来～', '音乐响起来啦！看我的舞步～', '这个节拍我喜欢，一起摇摆！'],
    // 机器体征（共生）：不弹窗，只在状态切换时轻轻说一句
    hot: ['呼…好烫！机器有点发烧，我跟着出点汗～', 'CPU 好忙呀，我也热得直冒汗…', '风扇转得好快，我陪你一起扛～'],
    heavy: ['内存快满啦，我背得有点沉…', '感觉身上压了好多东西，帮我关几个窗口好不好～', '东西太多啦，我快走不动了…'],
    drained: ['改用电池啦，我小声一点、省省电～', '省电模式开启，动作放慢一点点～'],
    // 分区触摸：摸头 / 挠肚子 / 碰脚，反应各不相同
    touchHead: ['摸摸头，好舒服～', '嘿嘿，被摸头啦！', '头顶暖暖的，好开心～', '再摸摸嘛，这里最舒服了～'],
    touchBelly: ['呀！挠到痒痒肉了哈哈哈！', '肚子好痒～别挠啦！', '咯咯咯，笑到站不稳了～', '那里不行啦，太痒了！'],
    touchFoot: ['别踩我脚啦～', '哎哟，脚脚被碰到了！', '跺跺脚！才不疼呢～', '脚是我的，轻一点嘛～'],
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
      // 自定义录音可能较长，按实际时长抑制，避免被自己的声音触发跳舞/提醒
      a.onloadedmetadata = () => {
        const d = Number(a.duration);
        if (Number.isFinite(d) && d > 0) suppressSelfAudio(d * 1000 + 600);
      };
      a.play().catch(() => {});
      suppressSelfAudio(3000);
      return true;
    } catch (e) { return false; }
  }

  // 在宠物自己发声期间，忽略系统音频事件，避免“自己说话 -> 触发跳舞/提醒”的自激
  function suppressSelfAudio(ms) {
    suppressAudioUntil = Math.max(suppressAudioUntil, Date.now() + ms);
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
    suppressSelfAudio(900 + String(text || '').length * 170);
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

  // ---------- 待机动画：JS 低帧率驱动 ----------
  // 原先 breathe / idleBob / tailWag / shadowIdle 是 60fps 的 CSS 常驻动画，
  // 透明置顶窗口每帧合成，长期占用 GPU（实测约占 6% 单核）。
  // 改为 12fps 的 JS 驱动后肉眼几乎无差别，合成开销降到约 1/5。
  let idleAnimTimer = null;
  function startIdleAnim() {
    if (idleAnimTimer) return;
    const charEl = document.querySelector('.character');
    const bodyEl = document.querySelector('.body');
    const tailEl = document.querySelector('.tail');
    const shadowEl = document.querySelector('.shadow');
    const TAU = Math.PI * 2;
    const t0 = performance.now();
    idleAnimTimer = setInterval(() => {
      if (document.hidden) return;
      const t = (performance.now() - t0) / 1000;
      // 电池供电时动作幅度收小，看起来像在省电；困的时候也没力气大幅晃动
      const damp = (vitals.drained ? 0.55 : 1) * (inner.energy < 22 ? 0.5 : 1);
      const breath = Math.sin((t / 2.4) * TAU) * damp;
      const bob = Math.sin((t / 3) * TAU) * damp;
      // 状态动画（dance / wave / happy / ...）由 CSS 动画覆盖 inline transform，
      // 这里只维护待机时的基础值，避免与状态表现冲突。
      if (charEl) {
        charEl.style.transform = 'translateX(-50%) translateY(' + (bob * 3 - 3).toFixed(2) + 'px)';
      }
      if (bodyEl && currentState !== 'sleep') {
        bodyEl.style.transform = 'translateX(-50%) scale(' + (1 + breath * 0.0175).toFixed(4) + ', ' + (1 - breath * 0.0125).toFixed(4) + ')';
      }
      if (tailEl) {
        tailEl.style.transform = 'rotate(' + (-31 - breath * 11).toFixed(2) + 'deg)';
      }
      if (shadowEl) {
        shadowEl.style.transform = 'translateX(-50%) scale(' + (1.04 + breath * 0.04).toFixed(4) + ')';
        shadowEl.style.opacity = (0.9 + breath * 0.1).toFixed(3);
      }
    }, 125);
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
    const f = innerFlags();
    // 状态影响它想干什么：饿极了、困极了就没心思跳舞
    if (f.starving) return 'yawn';
    if (f.sleepy) return Math.random() < 0.6 ? 'yawn' : 'think';
    if (f.hungry) {
      const hungryActs = ['wave', 'happy', 'yawn', 'think'];
      return hungryActs[Math.floor(Math.random() * hungryActs.length)];
    }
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

  // 点击位置分区：头 / 肚子 / 脚，反应各不相同（让它像活物，而不是一个按钮）
  function touchZone(clientY) {
    const bodyEl = document.querySelector('.body');
    if (!bodyEl) return 'belly';
    const r = bodyEl.getBoundingClientRect();
    if (!r.height) return 'belly';
    const p = (clientY - r.top) / r.height;
    if (p < 0.34) return 'head';
    if (p > 0.72) return 'foot';
    return 'belly';
  }

  function onClicked(clientY) {
    lastInteractAt = Date.now();
    mood = clamp100(mood + 3);
    inner.touchCount = (inner.touchCount || 0) + 1;
    // 正好走到整数节点时，它会把这件事说出来
    const touchLine = takeMilestone('touch', inner.touchCount);
    if (touchLine) {
      celebrate(touchLine, 6200);
      autoReplyIfIdle();
      return;
    }
    const f = innerFlags();
    // 饿的时候先惦记吃的，没心思玩；很饿时连闹的力气都没了
    if (f.hungry && Math.random() < 0.6) {
      const msg = pick(f.starving ? LINES.starving : LINES.hungry);
      setState(f.starving ? 'yawn' : 'think', 1600);
      showBubble(msg);
      if (Math.random() < 0.5) speak(msg);
      burstEmojis(['🍚', '💭'], 2);
      autoReplyIfIdle();
      return;
    }
    const zone = touchZone(clientY);
    const map = {
      head: { state: 'happy', line: 'touchHead', emojis: ['💕', '✨'] },
      belly: { state: 'happy', line: 'touchBelly', emojis: ['💕', '✨', '😆'] },
      foot: { state: 'wave', line: 'touchFoot', emojis: ['✨', '⭐'] },
    };
    const hit = map[zone] || map.belly;
    setState(hit.state, 1500);
    const msg = pick(LINES[hit.line] || LINES.clicked);
    showBubble(msg);
    if (Math.random() < 0.55) speak(msg);
    burstEmojis(hit.emojis, 3);
    autoReplyIfIdle();
  }

  // 投喂入口（右键已被工具条占用，所以喂食放在工具条里）
  const btnFeedEl = document.getElementById('btnFeed');
  if (btnFeedEl) {
    btnFeedEl.addEventListener('click', (e) => {
      e.stopPropagation();
      feed();
      showToolbar(false);
    });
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
      const busy = listening || musicMode || currentState !== 'idle'
        || inner.satiety < 25 || inner.energy < 22;  // 饿着困着没心思跳舞
      if (idleSec > 30 && !busy) {
        setState('dance', 3000 + Math.random() * 2000);
        showBubble(pick(LINES.danceAuto));
        burstEmojis(['🎵', '💃', '🎶', '⭐'], 6);
        if (Math.random() < 0.4) speak(pick(LINES.danceAuto));
      }
      scheduleAutoDance();
    }, wait);
  }

  // ---------- 系统音频检测（音乐 / QQ微信提示音 / 警告音） ----------
  function clamp01(v) {
    if (!Number.isFinite(v)) return 0;
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function reportAudioState(extra) {
    try {
      const st = audioMonitor.classifier ? audioMonitor.classifier.getState() : { music: false, bpm: 0, level: 0 };
      let message = audioMonitor.lastError || '';
      if (!message) {
        if (audioMonitor.mode === 'loopback') message = '系统音频回环已连接';
        else if (audioMonitor.mode === 'mic') message = '麦克风回退模式（建议开启系统音频）';
        else if (audioMonitor.mode === 'pending') message = '正在连接系统音频…';
        else if (audioMonitor.mode === 'off') message = '未开启';
        else if (audioMonitor.mode === 'error') message = '音频检测不可用';
      }
      window.deskPet.reportAudioState(Object.assign({
        mode: audioMonitor.mode,
        music: !!(processMusicPlaying || audioMusicPlaying),
        bpm: currentBpm || st.bpm || 0,
        level: Math.round(st.level * 1000) / 1000,
        message,
      }, extra || {}));
    } catch (e) { /* ignore */ }
  }

  // ---------- 音频失效看门狗 + 退避重连 ----------
  // 插拔耳机、切换默认输出设备、声卡驱动重启后，AudioContext 会静默失效：
  // 分析器从此只返回静音，但 running / mode 仍是 loopback，界面上看不出任何异常。
  // 这里监听“上下文被关闭/中断”和“音轨被系统结束”，失效时按退避重连；
  // 重连到上限就明确上报 error，等用户点击宠物再试（避免无限刷 getDisplayMedia）。
  const AUDIO_RETRY_DELAYS = [2000, 5000, 15000];
  const AUDIO_RETRY_MAX = 4;
  let audioRetryCount = 0;
  let audioRetryTimer = null;

  function clearAudioRetry() {
    if (audioRetryTimer) { clearTimeout(audioRetryTimer); audioRetryTimer = null; }
  }

  function resetAudioRetry() {
    clearAudioRetry();
    audioRetryCount = 0;
  }

  function scheduleAudioRestart(reason) {
    if (audioRetryTimer) return;
    if (!config.audioDetect || !petVisible) return;
    if (audioRetryCount >= AUDIO_RETRY_MAX) {
      audioMonitor.mode = 'error';
      audioMonitor.lastError = (reason || '音频设备中断') + '，已停止自动重连（点一下我重试）';
      reportAudioState();
      return;
    }
    const delay = AUDIO_RETRY_DELAYS[Math.min(audioRetryCount, AUDIO_RETRY_DELAYS.length - 1)];
    audioRetryCount += 1;
    audioMonitor.mode = 'pending';
    audioMonitor.lastError = (reason || '音频设备中断') + '，' + Math.round(delay / 1000) + ' 秒后重连';
    reportAudioState();
    audioRetryTimer = setTimeout(() => {
      audioRetryTimer = null;
      if (!config.audioDetect || !petVisible) return;
      stopAudioMonitor(true); // 释放失效的设备，但不把状态刷成“未开启”
      startAudioMonitor();
    }, delay);
  }

  // 设备层面失效：先彻底释放旧对象（否则 running 会挡住重连），再排退避重连
  function onAudioBroken(reason) {
    if (!audioMonitor.running) return;
    if (!config.audioDetect || !petVisible) {
      stopAudioMonitor(); // 用户已关掉检测 / 窗口已隐藏：停在 off，不发起重连
      return;
    }
    stopAudioMonitor(true);
    scheduleAudioRestart(reason);
  }

  function attachAudioWatchdogs(ctx, track) {
    ctx.onstatechange = () => {
      if (ctx !== audioMonitor.ctx) return; // 我们自己 close 掉的旧上下文
      if (ctx.state === 'closed' || ctx.state === 'interrupted') {
        onAudioBroken('音频设备已中断（' + ctx.state + '）');
      }
    };
    if (track) {
      track.onended = () => {
        if (track !== audioMonitor.track) return; // 我们自己 stop() 的音轨
        onAudioBroken('系统音频输出已被断开');
      };
    }
  }

  async function openAudioStream() {
    // 首选：系统音频输出回环（setDisplayMediaRequestHandler 已在主进程授权 loopback）
    try {
      // 关掉回声消除 / 降噪 / 自动增益：系统回环是“听”音乐和提示音，
      // 这些语音处理会把音乐和短促的叮咚声压扁，导致波形失真。
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!stream.getAudioTracks().length) {
        // 没有音轨也必须把视频轨关掉：否则这条屏幕捕获流会一直悬空，
        // 而失败重试（点击宠物 / 自动重连）会一次次累积新的捕获流，直到撞上浏览器上限。
        stream.getTracks().forEach((t) => { try { t.stop(); } catch (err) { /* ignore */ } });
        throw new Error('no audio track');
      }
      // 只保留音轨，避免持续录屏开销
      for (const track of stream.getVideoTracks()) {
        track.stop();
        stream.removeTrack(track);
      }
      return { stream, mode: 'loopback' };
    } catch (e) {
      audioMonitor.lastError = '系统音频回环不可用';
      if (!config.audioMicFallback) throw e;
      audioMonitor.lastError = '系统音频回环不可用，已回退麦克风';
    }
    // 回退：麦克风环境音（外放时也能听到音乐；默认关闭，需在面板显式开启）
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return { stream, mode: 'mic' };
  }

  async function startAudioMonitor() {
    if (!config.audioDetect) return;
    if (audioMonitor.running || audioMonitor.pending) return;
    if (!window.AudioClassify) {
      audioMonitor.mode = 'error';
      audioMonitor.lastError = '音频分类模块未加载';
      reportAudioState();
      return;
    }
    const epoch = ++audioMonitor.epoch;
    audioMonitor.pending = true;
    audioMonitor.mode = 'pending';
    audioMonitor.lastError = '';
    reportAudioState();
    let stream = null;
    let ctx = null;
    try {
      const opened = await openAudioStream();
      stream = opened.stream;
      const mode = opened.mode;
      if (epoch !== audioMonitor.epoch) {
        // 启动过程中用户关闭了音频检测
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('Web Audio 不可用');
      ctx = new AC();
      if (ctx.state === 'suspended') await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.35;
      src.connect(analyser);

      audioMonitor.stream = stream;
      audioMonitor.ctx = ctx;
      audioMonitor.sourceNode = src;
      audioMonitor.analyser = analyser;
      audioMonitor.track = stream.getAudioTracks()[0] || null;
      audioMonitor.timeBuf = new Uint8Array(analyser.fftSize);
      audioMonitor.freqBuf = new Uint8Array(analyser.frequencyBinCount);
      audioMonitor.classifier = window.AudioClassify.create({ sensitivity: config.audioSensitivity });
      audioMonitor.timer = setInterval(analyzeAudioFrame, 50);
      audioMonitor.running = true;
      audioMonitor.mode = mode;
      audioMonitor.lastError = mode === 'mic' ? '系统音频回环不可用，已回退麦克风' : '';
      // 设备失效看门狗：上下文被关闭/中断、音轨被系统结束时自动退避重连
      attachAudioWatchdogs(ctx, audioMonitor.track);
      resetAudioRetry(); // 连上了，退避预算清零

      reportAudioState();
      showSign(mode === 'loopback' ? '🎧' : '🎤', 1800);
    } catch (e) {
      // 初始化失败时释放已拿到的媒体流 / 音频上下文，避免麦克风被占用
      try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (err) { /* ignore */ }
      try { if (ctx) ctx.close(); } catch (err) { /* ignore */ }
      if (epoch === audioMonitor.epoch) {
        const reason = '无法读取系统音频（' + (e && e.name ? e.name : '未知错误') + '）';
        audioMonitor.mode = 'error';
        audioMonitor.lastError = reason;
        reportAudioState();
        // 这是“设备失效后的自动重连”再次失败：按退避继续试，直到上限；
        // 首次启动失败不自动重连，仍由用户点击宠物触发（符合 getDisplayMedia 的手势语义）。
        if (audioRetryCount > 0) scheduleAudioRestart(reason);
      }
    } finally {
      if (epoch === audioMonitor.epoch) audioMonitor.pending = false;
    }
  }

  // keepStatus=true：设备失效后的内部清理，不把状态刷成“未开启”（由重连流程接管上报）
  function stopAudioMonitor(keepStatus) {
    audioMonitor.epoch += 1;
    audioMonitor.pending = false;
    if (audioMonitor.timer) { clearInterval(audioMonitor.timer); audioMonitor.timer = null; }
    // 先摘掉引用再释放设备：否则我们自己 stop()/close() 触发的 ended/statechange
    // 会被看门狗当成“设备故障”，引发多余的重复重连。
    const track = audioMonitor.track;
    const ctx = audioMonitor.ctx;
    audioMonitor.track = null;
    audioMonitor.ctx = null;
    try {
      if (audioMonitor.sourceNode) audioMonitor.sourceNode.disconnect();
    } catch (e) { /* ignore */ }
    try {
      if (ctx) { ctx.onstatechange = null; ctx.close(); }
    } catch (e) { /* ignore */ }
    try {
      if (track) track.onended = null;
    } catch (e) { /* ignore */ }
    try {
      if (audioMonitor.stream) audioMonitor.stream.getTracks().forEach((t) => t.stop());
    } catch (e) { /* ignore */ }
    audioMonitor.running = false;
    audioMonitor.analyser = null;
    audioMonitor.sourceNode = null;
    audioMonitor.stream = null;
    audioMonitor.timeBuf = null;
    audioMonitor.freqBuf = null;
    audioMonitor.classifier = null;
    audioMusicPlaying = false;
    syncMusicMode();
    if (!keepStatus) {
      audioMonitor.mode = 'off';
      reportAudioState();
    }
  }

  function analyzeAudioFrame() {
    const m = audioMonitor;
    if (!m.analyser || !m.classifier) return;
    // 兜底：Chromium 有时只在控制台报 "AudioContext encountered an error from the audio
    // device or the WebAudio renderer"，并不触发 statechange。这里每帧读一次 state，
    // 非 running 就按设备失效处理（读 state 的开销可以忽略）。
    if (m.ctx && m.ctx.state !== 'running') {
      onAudioBroken('音频设备已中断（' + m.ctx.state + '）');
      return;
    }
    try {
      m.analyser.getByteTimeDomainData(m.timeBuf);
      let sum = 0;
      for (let i = 0; i < m.timeBuf.length; i++) {
        const v = (m.timeBuf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / m.timeBuf.length);

      // 优化：明显静音时跳过频域计算（getByteFrequencyData + 频段/峰值扫描），
      // 只保留时域 RMS 交给分类器维持时间基线。静音期（绝大多数时间）CPU 明显下降，
      // 一旦有声音立即恢复完整分析，不影响提示音/音乐识别。
      let bass = 0;
      let mid = 0;
      let high = 0;
      let tonal = 0;
      if (rms >= 0.006) {
        m.analyser.getByteFrequencyData(m.freqBuf);
        const binHz = m.ctx.sampleRate / m.analyser.fftSize;
        const band = (lo, hi) => {
          const a = Math.max(1, Math.floor(lo / binHz));
          const b = Math.min(m.freqBuf.length - 1, Math.ceil(hi / binHz));
          let s = 0;
          let n = 0;
          for (let i = a; i <= b; i++) { s += m.freqBuf[i]; n++; }
          return n ? s / n / 255 : 0;
        };
        bass = band(40, 250);
        mid = band(250, 2000);
        high = band(2000, 8000);

        // 音调性：窄带峰值越突出，越像“叮咚”提示音而不是噪声
        const lo = Math.max(1, Math.floor(200 / binHz));
        const hi = Math.min(m.freqBuf.length - 1, Math.floor(5000 / binHz));
        let peak = 0;
        let total = 0;
        let count = 0;
        for (let i = lo; i <= hi; i++) {
          const v = m.freqBuf[i];
          if (v > peak) peak = v;
          total += v;
          count++;
        }
        const avg = count ? total / count : 0;
        tonal = clamp01((peak - avg) / 140);
      }

      const suppressed = Date.now() < suppressAudioUntil;
      const events = m.classifier.frame({
        t: performance.now(),
        rms,
        bass,
        mid,
        high,
        tonal,
        suppressed,
      });
      for (const ev of events) handleAudioEvent(ev);

      if (Date.now() - m.lastReportAt > 500) {
        m.lastReportAt = Date.now();
        reportAudioState();
      }
    } catch (e) { /* 单帧异常不影响检测 */ }
  }

  function handleAudioEvent(ev) {
    switch (ev.type) {
      case 'music-start':
        audioMusicPlaying = true;
        syncMusicMode();
        break;
      case 'music-stop':
        audioMusicPlaying = false;
        syncMusicMode();
        break;
      case 'beat':
        if (musicMode) {
          if (ev.bpm) applyBpm(ev.bpm);
          beatBounce();
        }
        break;
      case 'chime':
        onChimeDetected(ev);
        break;
      case 'alarm':
        onAlarmDetected();
        break;
      default:
        break;
    }
  }

  function applyBpm(bpm) {
    if (!bpm || bpm < 50 || bpm > 200) return;
    currentBpm = Math.round(bpm);
    // 每次摇摆占一拍
    const dur = Math.max(0.3, Math.min(0.78, 60 / bpm));
    petEl.style.setProperty('--beat-dur', dur.toFixed(3) + 's');
  }

  function beatBounce() {
    petEl.classList.add('beat-bounce');
    if (Math.random() < 0.22) burstEmojis(['♪', '♫'], 2);
    setTimeout(() => petEl.classList.remove('beat-bounce'), 90);
  }

  // ---------- 音乐律动 ----------
  function syncMusicMode() {
    const on = (processMusicPlaying || audioMusicPlaying) && config.musicDance;
    if (on && !musicMode) enterMusicMode();
    else if (!on && musicMode) leaveMusicMode(false);
  }

  function enterMusicMode() {
    if (musicMode || !config.musicDance) return;
    musicMode = true;
    setState('beat');
    showSign('🎵');
    showBubble(pick(LINES.musicFound), 2400);
    burstEmojis(['🎵', '🎶', '♪'], 5);
    if (Math.random() < 0.4) speak(pick(LINES.musicFound));
    startBeatLoop();
  }

  function leaveMusicMode(silent) {
    if (!musicMode) return;
    musicMode = false;
    stopBeatLoop();
    currentBpm = 0;
    petEl.style.removeProperty('--beat-dur');
    if (currentState === 'beat') setState('idle');
    if (!silent) {
      showBubble(pick(LINES.musicOff), 2000);
      if (Math.random() < 0.4) speak(pick(LINES.musicOff));
    }
  }

  function startBeatLoop() {
    if (beatTimer) return;
    // 没有真实音频分析时用固定节拍兜底；有分析器时由分类器节拍事件驱动
    beatTimer = setInterval(() => {
      if (!musicMode) return;
      if (audioMonitor.analyser) return;
      beatBounce();
    }, 500);
  }

  function stopBeatLoop() {
    if (beatTimer) { clearInterval(beatTimer); beatTimer = null; }
    petEl.classList.remove('beat-bounce');
  }

  // ---------- 消息提醒 ----------
  const SOURCE_META = {
    qq:       { label: 'QQ',       avatar: '🐧', cls: 'source-qq',       lines: 'msgQQ' },
    tim:      { label: 'TIM',      avatar: '🐧', cls: 'source-qq',       lines: 'msgQQ' },
    wechat:   { label: '微信',     avatar: '💬', cls: 'source-wechat',   lines: 'msgWechat' },
    weixin:   { label: '微信',     avatar: '💬', cls: 'source-wechat',   lines: 'msgWechat' },
    dingtalk: { label: '钉钉',     avatar: '📱', cls: 'source-dingtalk', lines: 'msgGeneric' },
    feishu:   { label: '飞书',     avatar: '✈️', cls: 'source-feishu',   lines: 'msgGeneric' },
    lark:     { label: '飞书',     avatar: '✈️', cls: 'source-feishu',   lines: 'msgGeneric' },
    telegram: { label: 'Telegram', avatar: '✈️', cls: 'source-im',       lines: 'msgGeneric' },
    whatsapp: { label: 'WhatsApp', avatar: '💬', cls: 'source-im',       lines: 'msgGeneric' },
    discord:  { label: 'Discord',  avatar: '🎮', cls: 'source-im',       lines: 'msgGeneric' },
    slack:    { label: 'Slack',    avatar: '💼', cls: 'source-im',       lines: 'msgGeneric' },
    im:       { label: '消息提醒', avatar: '🔔', cls: 'source-im',       lines: 'msgGeneric' },
  };
  let msgCount = 0;
  let msgHideTimer = null;
  const lastMessageAt = new Map();

  function resolveSourceMeta(source) {
    const s = String(source || 'im').toLowerCase();
    return SOURCE_META[s] || SOURCE_META.im;
  }

  function showMessageReminder(payload) {
    const data = payload || {};
    const raw = String(data.source || 'im').toLowerCase();
    const group = String(data.group || (raw === 'weixin' ? 'wechat' : raw === 'tim' ? 'qq' : raw)).toLowerCase();
    const meta = resolveSourceMeta(raw);
    const now = Date.now();
    // 声音和窗口标题可能同时报同一条消息，2.5 秒内同来源去重。
    // Toast 路径（via='toast'）自身已有 sender+content 60s 去重，且不同好友连续 Toast 不应互吞，
    // 所以跳过这层 group 级节流；手动测试也不去重。
    if (data.via !== 'test' && data.via !== 'toast' && now - (lastMessageAt.get(group) || 0) < 2500) return;
    lastMessageAt.set(group, now);
    msgCount = Math.min(99, msgCount + 1);
    imContext = { source: raw, at: now };
    lastInteractAt = now;
    mood = Math.min(100, mood + 2);

    const style = ['big', 'small', 'toast', 'badge'].includes(config.reminderStyle)
      ? config.reminderStyle
      : 'big';

    // 提醒出现时收起工具条和旧对话气泡，避免重叠
    toolbarEl.classList.add('hidden');
    bubbleEl.classList.add('hidden');
    if (curBubbleTimer) { clearTimeout(curBubbleTimer); curBubbleTimer = null; }

    const title = String(data.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const sender = String(data.sender || '').trim().slice(0, 40);
    const content = String(data.content || '').trim().slice(0, 200);
    msgAvatar.textContent = meta.avatar;
    msgSource.textContent = meta.label;
    msgTime.textContent = '刚刚';
    // Toast 路径能带出真实好友名和消息体；兜底路径（窗口标题 / 音频）退化成原来的显示
    if (sender) {
      msgTitle.textContent = sender;
      msgDetail.textContent = content
        ? content
        : (data.via === 'audio' ? '听到提示音啦，快去看看吧～' : '有一条新消息等你查看');
    } else {
      msgTitle.textContent = title || `${meta.label} 有新消息`;
      msgDetail.textContent = data.via === 'audio'
        ? '听到提示音啦，快去看看是谁在找你～'
        : '快去看看是谁在找你吧～';
    }
    msgCard.className = 'msg-card ' + meta.cls + ' style-' + style;

    if (style === 'badge') {
      msgCard.classList.add('hidden');
      msgBadge.textContent = msgCount > 99 ? '99+' : String(msgCount);
      msgBadge.classList.remove('hidden');
      showSign(meta.avatar, 2200);
    } else {
      msgBadge.classList.add('hidden');
      msgCard.classList.remove('hidden');
    }

    setState('happy', 1500);
    burstEmojis(['💬', '✨', '🔔'], 3);
    if (data.via !== 'manual') playNotifyChime(raw);
    // 如果正在跟着音乐跳舞，提醒结束后回到律动状态
    setTimeout(() => {
      if (musicMode && currentState === 'idle') setState('beat');
    }, 1600);

    const line = pick(LINES[meta.lines] || LINES.msgGeneric);
    // 提醒卡片/徽标本身已经呈现内容，不再叠加对话气泡；语音仍然播报
    if (config.voiceEnabled && !config.mute) speak(line);

    if (msgHideTimer) clearTimeout(msgHideTimer);
    const ms = style === 'badge' ? 6500 : style === 'big' ? 7200 : 4300;
    msgHideTimer = setTimeout(hideMessageReminder, ms);
  }

  function hideMessageReminder() {
    msgCard.classList.add('hidden');
    msgBadge.classList.add('hidden');
    msgCount = 0;
    if (msgHideTimer) { clearTimeout(msgHideTimer); msgHideTimer = null; }
  }

  // 自己合成的轻微提示音（不包含任何第三方音频素材）
  function ensureToneCtx() {
    if (!toneCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      toneCtx = new AC();
    }
    if (toneCtx.state === 'suspended') toneCtx.resume().catch(() => {});
    return toneCtx;
  }

  function playNotifyChime(source) {
    if (!config.notifySound || config.mute) return;
    const ctx = ensureToneCtx();
    if (!ctx) return;
    const s = String(source || '');
    // QQ：两声上行“滴滴”；微信：单声“叮”
    const notes = s === 'qq' || s === 'tim'
      ? [[880, 0, 0.09], [1174.7, 0.14, 0.12]]
      : [[1046.5, 0, 0.20]];
    try {
      const now = ctx.currentTime;
      for (const [freq, at, dur] of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t0 = now + at;
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.09, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.03);
      }
    } catch (e) { /* ignore */ }
    suppressSelfAudio(1000);
  }

  function onChimeDetected(ev) {
    if (Date.now() < suppressAudioUntil) return;
    const now = Date.now();
    let source = '';
    if (imContext.source && now - imContext.at < 120000) {
      source = imContext.source;
    } else if (/^(qq|tim|wechat|weixin)$/.test(lastForeground.name)) {
      source = lastForeground.name;
    }
    if (!source) source = ev.double ? 'qq' : 'wechat';

    // 同步查主进程缓存（sendSync 阻塞 ~1ms，安全）
    // 如果最近 60 秒内有 IM toast，带上 sender/content；否则兜底
    let cached = null;
    try {
      if (window.deskPet && window.deskPet.getLatestImToast) {
        cached = window.deskPet.getLatestImToast(source);
      }
    } catch (e) { cached = null; }

    if (cached && cached.sender) {
      showMessageReminder({ source, via: 'audio', title: '', sender: cached.sender, content: cached.content || '' });
    } else {
      showMessageReminder({ source, via: 'audio', title: '' });
    }
  }

  // ---------- 警告音惊吓 ----------
  let scareCooldownUntil = 0;
  function triggerScare() {
    if (!config.scareEffect) return;
    const now = Date.now();
    if (now < scareCooldownUntil) return;
    scareCooldownUntil = now + 5000;
    lastInteractAt = now;
    mood = Math.max(0, mood - 6);
    msgCard.classList.add('hidden');
    msgBadge.classList.add('hidden');
    petEl.classList.add('scared');
    scareFlash.classList.remove('active');
    void scareFlash.offsetWidth;
    scareFlash.classList.add('active');
    showSign('❗', 2200);
    showBubble(pick(LINES.scare), 2400);
    burstEmojis(['❗', '💥', '😱'], 5);
    speak(pick(LINES.scare));
    setTimeout(() => {
      petEl.classList.remove('scared');
      scareFlash.classList.remove('active');
    }, 1500);
  }

  function onAlarmDetected() {
    if (Date.now() < suppressAudioUntil) return;
    if (!config.scareEffect) return;
    triggerScare();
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
        // 被冷落会失落，但留个底线：不该让主人回来看到一蹶不振的它
        if (mood > 35) mood = Math.max(35, mood - 3);
        setState('wave', 2400);
        const line = pick(LINES.lonely);
        showBubble(line);
        speak(line);
      }
      scheduleLoneliness();
    }, 5 * 60 * 1000);
  }

  // ---------- 语音识别 ----------
  // 识别的实例要留在外面：否则用户想“取消”时只改了 UI 标志，
  // 浏览器仍在收音，随后拿一句已被放弃的语音去回答。
  let recognizer = null;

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
    recognizer = rec;
    document.body.classList.add('listening');
    btnMic.classList.add('active');
    showBubble('我在听你说～');
    burstEmojis(['🎤', '👂'], 3);

    rec.onresult = (ev) => {
      if (rec !== recognizer) return; // 已被取消的旧实例，迟到的结果直接丢弃
      const text = Array.from(ev.results).map((r) => r[0].transcript).join('');
      stopListening();
      handleUserInput(text);
    };
    rec.onerror = (ev) => {
      if (rec !== recognizer) return;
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
      if (rec !== recognizer) return;
      recognizer = null;
      document.body.classList.remove('listening');
      btnMic.classList.remove('active');
      listening = false;
    };
    try { rec.start(); } catch (e) { stopListening(); openInput(); }
  }

  function stopListening() {
    const rec = recognizer;
    recognizer = null;
    if (rec) {
      // 真的停掉：解绑回调并 abort，避免取消后还冒出一条迟到的识别结果
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try { rec.abort(); } catch (e) { /* 已结束/未启动 */ }
    }
    listening = false;
    document.body.classList.remove('listening');
    btnMic.classList.remove('active');
  }

  // ---------- 输入框（语音降级） ----------
  function openInput() {
    const box = document.createElement('div');
    box.id = 'chatBox';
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
    refreshSolidParts();
    inp.focus();
    const cleanup = () => { box.remove(); refreshSolidParts(); };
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

  // ---------- 真实轮廓命中测试（点击穿透） ----------
  // 窗口默认整窗鼠标穿透（主进程 setIgnoreMouseEvents(true, {forward:true})），
  // 这里用 elementsFromPoint 判断指针是否落在真正有绘制的部件上：
  //  - 身体/耳朵/手脚/尾巴独立判定，圆角与旋转由 Chromium 的命中测试处理；
  //  - 耳朵之间、腿之间等透明缝隙不会拦截点击；
  //  - 工具条、提醒卡片、语音输入框只有可见时才可点。
  // 指针进入轮廓 -> 关闭穿透；离开轮廓 -> 恢复穿透。
  const SOLID_SELECTOR = '.body, .ear, .arm, .leg, .tail, .toolbar, .tbtn, .msg-card, #chatBox';
  let solidParts = [];
  function refreshSolidParts() {
    solidParts = Array.from(document.querySelectorAll(SOLID_SELECTOR));
  }
  refreshSolidParts();

  function isSolidElement(el) {
    if (!el || el.nodeType !== 1) return false;
    for (const part of solidParts) {
      if (el === part || part.contains(el)) return true;
    }
    return false;
  }

  function isInteractivePoint(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
    // 容差采样：宠物待机会轻微浮动，轮廓临界点上命中会抖动。
    // 中心点附近 ±6px 内任一采样命中即视为命中，避免点击在边缘失效。
    const offs = [[0, 0], [-6, 0], [6, 0], [0, -6], [0, 6]];
    for (const off of offs) {
      const px = x + off[0];
      const py = y + off[1];
      if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
      const stack = document.elementsFromPoint(px, py);
      for (const el of stack) {
        if (isSolidElement(el)) return true;
      }
    }
    return false;
  }

  let mouseInteractive = false;
  let lastPointer = { x: -1, y: -1 };
  let missCount = 0;
  function applyInteractive(v) {
    v = !!v;
    if (v === mouseInteractive) return;
    mouseInteractive = v;
    missCount = 0;
    try { window.deskPet.setIgnoreMouse(!v); } catch (e) { /* ignore */ }
    document.body.classList.toggle('interactive', v);
  }
  // 只负责"开启可交互"；"恢复穿透"交给周期复核（连续多次不在轮廓上），
  // 避免宠物待机浮动和 Electron 合成的 mouseout 造成瞬时误关、点击穿过去。
  function setMouseInteractive(v) {
    if (v) applyInteractive(true);
  }
  setMouseInteractive(false); // 初始保持整窗穿透

  // 拖拽移动（窗口实时跟随鼠标，全程可见）
  let drag = { on: false, sx: 0, sy: 0, wx: 0, wy: 0, moved: false, raf: 0 };
  petEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!isInteractivePoint(e.clientX, e.clientY)) return;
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
    }
  }

  function endDrag(e) {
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
    setMouseInteractive(isInteractivePoint(e.clientX, e.clientY));
  }

  window.addEventListener('mousemove', (e) => {
    if (!drag.on) return;
    // 兜底：鼠标按键已松开但 mouseup 丢在窗口外时，立即结束拖拽，
    // 否则拖拽状态会卡住，后续任何鼠标移动都会继续拖动窗口。
    if (e.buttons === 0) { endDrag(e); return; }
    if (!drag.raf) {
      // raf 必须在回调开头归零：否则第一次位移没超过阈值（走不到 moved 分支）时，
      // drag.raf 会一直保留已执行完的 rAF id，后续 mousemove 再也排不上帧，拖拽整个失效。
      drag.raf = requestAnimationFrame(() => {
        drag.raf = 0;
        dragFrame(e);
      });
    }
  });
  window.addEventListener('mouseup', endDrag);
  // 窗口失焦时结束拖拽，避免状态残留
  window.addEventListener('blur', () => {
    if (!drag.on) return;
    if (drag.raf) { cancelAnimationFrame(drag.raf); drag.raf = 0; }
    drag.on = false;
    drag.moved = false;
    petEl.style.transition = 'transform .12s ease';
    petEl.style.transform = '';
  });

  // 拖拽期间保持可交互；普通移动不在这里改状态（统一由主进程推送的光标坐标驱动，
  // 避免窗口相对坐标与屏幕坐标混用导致判定漂移）
  window.addEventListener('mousemove', (e) => {
    if (drag.on) setMouseInteractive(true);
  });

  // Windows 下窗口默认整窗穿透，浏览器收不到 mousemove，
  // 因此由主进程每 100ms 轮询全局光标并推送相对坐标，这里做轮廓命中。
  // （打开穿透后同样走这里，保证鼠标停在宠物上时无需先动一下）
  if (window.deskPet.onCursorMove) {
    window.deskPet.onCursorMove((pos) => {
      if (!pos) return;
      lastPointer = { x: pos.x, y: pos.y };
      if (drag.on) { setMouseInteractive(true); return; }
      setMouseInteractive(isInteractivePoint(pos.x, pos.y));
    });
  }

  // 指针不动、宠物自己跳舞移开时，也要在短暂延迟后恢复穿透
  // 周期复核：光标落在轮廓上就保持可交互；连续多次不在轮廓上才恢复穿透。
  // 宠物待机时会轻微浮动，单次命中失败不代表鼠标真的离开了，需要连续确认。
  setInterval(() => {
    if (drag.on) return;
    if (lastPointer.x < 0) return;
    if (isInteractivePoint(lastPointer.x, lastPointer.y)) {
      missCount = 0;
      if (!mouseInteractive) applyInteractive(true);
      return;
    }
    if (!mouseInteractive) return;
    missCount++;
    if (missCount >= 2) applyInteractive(false);
  }, 300);

  // 指针离开窗口：交给上面的周期复核处理（合成的 mouseout 不再直接关穿透）
  window.addEventListener('mouseout', (e) => {
    if (e.relatedTarget) return;
  });

  // 点击 & 双击（只有点在真实轮廓上才响应，透明缝隙不触发）
  petEl.addEventListener('click', (e) => {
    if (drag.moved) return;
    if (!isInteractivePoint(e.clientX, e.clientY)) return;
    onClicked(e.clientY);
  });
  petEl.addEventListener('dblclick', (e) => {
    if (drag.moved) return;
    if (!isInteractivePoint(e.clientX, e.clientY)) return;
    onDoubleClicked();
  });

  // 右键菜单：切换工具条（同样只响应轮廓内点击）
  petEl.addEventListener('contextmenu', (e) => {
    if (!isInteractivePoint(e.clientX, e.clientY)) return;
    e.preventDefault();
    showToolbar(toolbarEl.classList.contains('hidden'));
  });

  let toolbarHideTimer = null;
  function showToolbar(show) {
    toolbarEl.classList.toggle('hidden', !show);
    if (toolbarHideTimer) { clearTimeout(toolbarHideTimer); toolbarHideTimer = null; }
    if (show) {
      toolbarHideTimer = setTimeout(() => toolbarEl.classList.add('hidden'), 9000);
    }
  }

  // ---------- 工具条按钮 ----------
  btnMic.addEventListener('click', toggleListening);
  btnDash.addEventListener('click', () => window.deskPet.openDashboard());
  btnHide.addEventListener('click', () => window.deskPet.hidePet());
  btnQuit.addEventListener('click', () => {
    if (confirm('确定要退出桌面宠物吗？')) window.deskPet.quitApp();
  });

  // 消息提醒卡片
  msgClose.addEventListener('click', hideMessageReminder);
  msgOpen.addEventListener('click', hideMessageReminder);
  msgCard.addEventListener('click', (e) => {
    if (e.target === msgCard) hideMessageReminder();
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
  let nightRemindKey = ''; // 已提醒过的那一夜；跨天自动失效

  // 一“夜”跨零点：23:30~次日 04:00 归到同一个键，
  // 否则凌晨提醒过之后，当晚 23:30 会再提醒一次。
  function nightKey() {
    const d = new Date();
    if (d.getHours() < 12) d.setDate(d.getDate() - 1);
    return todayKey(d);
  }

  function doRemind(lineKey, state, duration) {
    lastInteractAt = Date.now();
    setState(state, duration);
    showBubble(pick(LINES[lineKey]));
    speak(pick(LINES[lineKey]));
    burstEmojis(['💗', '✨'], 3);
  }

  function onStatsUpdate(payload) {
    stats = payload;
    applyVitals(payload.vitals);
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

    // ---- 前台应用（用于把提示音归因到 QQ / 微信） ----
    if (payload.current && payload.current.name) {
      lastForeground = {
        name: String(payload.current.name).toLowerCase(),
        title: payload.current.title || '',
      };
      if (/^(qq|tim|wechat|weixin)$/.test(lastForeground.name)) {
        imContext = { source: lastForeground.name, at: Date.now() };
      }
    }

    // ---- 音乐播放检测（播放器进程 + 系统音频，任一命中即跳舞） ----
    if (payload.music) {
      processMusicPlaying = !!payload.music.playing;
      syncMusicMode();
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

    // 深夜提醒（每夜 23:30 后一次，天亮后自动重置，不再“只在第一次运行时有效”）
    if (nightRemindKey !== nightKey()) {
      const nowDate = new Date();
      const h = nowDate.getHours();
      const m = nowDate.getMinutes();
      if ((h === 23 && m >= 30) || (h >= 0 && h < 4)) {
        if (cat === 'work' || cat === 'game' || cat === 'fun') {
          nightRemindKey = nightKey();
          remindCd.night = now;
          doRemind('midnight', 'yawn', 2400);
        }
      }
    }
  }

  // ---------- 配置热更新 / 调试事件 ----------
  function applyConfig(next) {
    if (!next || typeof next !== 'object') return;
    config = Object.assign({}, config, next);
    if (audioMonitor.classifier && config.audioSensitivity != null) {
      audioMonitor.classifier.setSensitivity(config.audioSensitivity);
    }
    if (!booted) return; // 初始加载由 init 统一安排音频启动
    if (config.audioDetect) {
      if (petVisible && !audioMonitor.running && !audioMonitor.pending) {
        resetAudioRetry(); // 用户重新打开音频检测：重新给一轮重连预算
        startAudioMonitor();
      }
    } else if (audioMonitor.running || audioMonitor.pending) {
      stopAudioMonitor();
    }
    if (!config.musicDance) {
      processMusicPlaying = false;
      audioMusicPlaying = false;
      syncMusicMode();
    }
  }

  function handleTestEvent(kind) {
    switch (String(kind || '')) {
      case 'qq':
        showMessageReminder({ source: 'qq', title: '好友「团团」给你发来一条消息', via: 'test' });
        break;
      case 'wechat':
        showMessageReminder({ source: 'wechat', title: '妈妈：记得按时吃饭～', via: 'test' });
        break;
      case 'message':
        showMessageReminder({ source: 'im', title: '你有一条新消息', via: 'test' });
        break;
      case 'warning':
        if (!config.scareEffect) showBubble('惊吓效果在设置里关掉了哦～', 2200);
        else triggerScare();
        break;
      case 'music':
        if (!config.musicDance) { showBubble('音乐律动在设置里关掉了哦～'); break; }
        audioMusicPlaying = true;
        syncMusicMode();
        setTimeout(() => {
          audioMusicPlaying = false;
          syncMusicMode();
        }, 6000);
        break;
      default:
        break;
    }
  }

  // ---------- 初始化 ----------
  async function init() {
    let loaded = null;
    try {
      loaded = await window.deskPet.getConfig();
    } catch (e) { /* 默认配置 */ }
    if (loaded) applyConfig(loaded);

    try {
      stats = await window.deskPet.getStats();
      if (stats && stats.music) {
        processMusicPlaying = !!stats.music.playing;
        if (processMusicPlaying) setTimeout(syncMusicMode, 1200);
      }
    } catch (e) { /* ignore */ }

    // 内在状态：读回上次的饱食 / 精力，并把关机期间流逝的时间补上
    try {
      const saved = await window.deskPet.getPetState();
      if (saved) {
        const s = Number(saved.satiety);
        const en = Number(saved.energy);
        const mo = Number(saved.mood);
        if (Number.isFinite(s)) inner.satiety = clamp100(s);
        if (Number.isFinite(en)) inner.energy = clamp100(en);
        if (Number.isFinite(mo)) mood = clamp100(mo);
        const prevAt = Number(saved.updatedAt) || 0;
        if (prevAt > 0) advanceInner(Date.now() - prevAt);
        inner.lastSeenAt = Number(saved.lastSeenAt) || 0;
        inner.metAt = Number(saved.metAt) || 0;
        inner.days = Number(saved.days) || 0;
        inner.lastDayKey = typeof saved.lastDayKey === 'string' ? saved.lastDayKey : '';
        inner.touchCount = Number(saved.touchCount) || 0;
        inner.feedCount = Number(saved.feedCount) || 0;
        if (Array.isArray(saved.milestones)) inner.milestones = saved.milestones.slice();
        inner.mood = mood;
      }
    } catch (e) { /* ignore */ }
    syncInnerLook();

    // 今天是第几天：跨过零点就 +1，从没记录过就当作第一天
    markNewDay();
    const dayLine = takeMilestone('day', inner.days);

    // 它记得你离开了多久：跨天的时间感，是"被养着"和"被使用"的区别
    const gapMs = inner.lastSeenAt ? Date.now() - inner.lastSeenAt : 0;
    if (gapMs > 3 * 86400000) {
      mood = clamp100(mood - 10);
      setTimeout(() => {
        setState('wave', 2800);
        const line = pick(LINES.backLong);
        showBubble(line, 5200);
        speak(line);
      }, 3600);
    } else if (gapMs > 12 * 3600000) {
      setTimeout(() => {
        setState('happy', 2600);
        const line = pick(LINES.backDay);
        showBubble(line, 4600);
        speak(line);
      }, 3600);
    } else if (gapMs > 2 * 3600000) {
      setTimeout(() => {
        setState('wave', 2200);
        showBubble(pick(LINES.backShort), 3800);
      }, 3600);
    }

    // 纪念日排在欢迎之后说，免得两句话抢同一个气泡
    if (dayLine) {
      const waitMs = gapMs > 2 * 3600000 ? 9600 : 3600;
      setTimeout(() => celebrate(dayLine, 6200), waitMs);
    }
    saveInner(true);

    window.deskPet.onStatsUpdate(onStatsUpdate);
    if (window.deskPet.onNotifyMessage) window.deskPet.onNotifyMessage(showMessageReminder);
    if (window.deskPet.onTestEvent) window.deskPet.onTestEvent(handleTestEvent);
    if (window.deskPet.onConfigUpdate) window.deskPet.onConfigUpdate(applyConfig);

    // 窗口显示/隐藏时同步鼠标穿透状态与音频检测，避免隐藏后还在后台“听声音”
    if (window.deskPet.onMouseReset) {
      window.deskPet.onMouseReset(() => {
        // 主进程已恢复整窗穿透，这里必须同步状态；否则去重逻辑会挡住下次进入
        mouseInteractive = false;
        missCount = 0;
        lastPointer = { x: -1, y: -1 };
        document.body.classList.remove('interactive');
        // 窗口重新显示时鼠标可能正好停在宠物身上：主动查一次光标位置
        setTimeout(refreshCursorHit, 120);
      });
    }

    // 首次加载时鼠标可能已经停在宠物上（不使用户必须先动一下鼠标）
    async function refreshCursorHit() {
      try {
        const c = await window.deskPet.getCursor();
        if (c && c.inside && isInteractivePoint(c.x, c.y)) setMouseInteractive(true);
      } catch (e) { /* ignore */ }
    }
    setTimeout(refreshCursorHit, 600);
    if (window.deskPet.onPetVisibility) {
      window.deskPet.onPetVisibility((visible) => {
        petVisible = !!visible;
        if (!visible) {
          if (audioMonitor.running || audioMonitor.pending) stopAudioMonitor();
        } else if (config.audioDetect && !audioMonitor.running && !audioMonitor.pending) {
          resetAudioRetry(); // 窗口重新显示：重新给一轮重连预算
          startAudioMonitor();
        }
      });
    }

    // 系统音频检测：延迟启动，失败后允许用户点击宠物时重试（getDisplayMedia 需要用户手势的场景）
    if (config.audioDetect) setTimeout(startAudioMonitor, 1500);
    let lastAudioRetry = 0;
    window.addEventListener('pointerdown', () => {
      const now = Date.now();
      if (!config.audioDetect || audioMonitor.running || audioMonitor.pending) return;
      if (now - lastAudioRetry < 5000) return;
      lastAudioRetry = now;
      resetAudioRetry(); // 用户手动重试：重新给一轮重连预算
      startAudioMonitor();
    });

    // 启动问候
    setTimeout(() => {
      const line = greetLine();
      showBubble(line);
      speak(line);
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
    startIdleAnim();

    // 内在状态推进：每分钟按真实流逝算一次，每 5 分钟落盘
    let lastInnerTick = Date.now();
    setInterval(() => {
      const now = Date.now();
      advanceInner(now - lastInnerTick);
      lastInnerTick = now;
      syncInnerLook();
      saveInner(false);
    }, 60000);

    // 饿了会主动开口，困了会自己念叨（有冷却，不啰嗦，也不打断你）
    let lastNeedLineAt = 0;
    setInterval(() => {
      const now = Date.now();
      if (now - lastNeedLineAt < 6 * 60000) return;
      if (!petVisible || listening || musicMode || currentState !== 'idle') return;
      if (now - lastInteractAt < 45000) return; // 刚被理过，别吵
      const f = innerFlags();
      let line = '';
      if (f.starving) line = pick(LINES.starving);
      else if (f.sleepy) line = pick(LINES.sleepy);
      else if (f.hungry) line = pick(LINES.hungry);
      if (!line) return;
      lastNeedLineAt = now;
      setState(f.sleepy ? 'yawn' : 'think', 2200);
      showBubble(line, 4200);
    }, 180000);

    // 预热语音
    if (window.speechSynthesis) window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();

    booted = true;
  }

  // 暴露给调试 / 冒烟测试
  window.__pet = {
    setState,
    showBubble,
    burstEmojis,
    handleUserInput,
    enterMusicMode,
    leaveMusicMode,
    showMessageReminder,
    triggerScare,
    startAudioMonitor,
    stopAudioMonitor,
    getAudioState: () => (audioMonitor.classifier ? audioMonitor.classifier.getState() : null),
  };
  window.__petHitTest = isInteractivePoint;
  window.__petAudio = audioMonitor;

  init();
})();