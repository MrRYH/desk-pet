// 进程分类规则：根据前台进程名 + 窗口标题判断使用类别
// category: work(工作) | game(游戏) | fun(娱乐) | other(其他)

// 工作 / 生产力
const WORK_NAMES = [
  'code', 'devenv', 'idea64', 'idea', 'pycharm64', 'webstorm64', 'goland64',
  'rider64', 'clion64', 'datagrip64', 'phpstorm64', 'rubymine64', 'androidstudio',
  'studio64', 'sublime_text', 'notepad++', 'notepad', 'hxdis', 'textmate',
  'winword', 'excel', 'powerpnt', 'outlook', 'onenote', 'onenotem',
  'wps', 'wps.exe', 'et', 'wpp', 'wpspdf', 'foxitreader', 'acrord32',
  'msedge', 'chrome', 'firefox', 'opera', 'brave', 'vivaldi', 'qqbrowser',
  '360se', 'sogouexplorer', 'browser.exe',
  'wechat', 'weixin', 'qq', 'tim', 'dingtalk', 'feishu', 'lark', 'teams',
  'slack', 'zoom', 'obs64', 'xmind', 'typora', 'obsidian', 'notion',
  'thunderbird', 'electron', 'terminal', 'windowsterminal', 'cmd', 'powershell',
  'wsl', 'gitbash', 'putty', 'xshell', 'navicat', 'dbeaver', 'datagrip',
  'postman', 'apifox', 'figma', 'sketch', 'photoshop', 'illustrator',
  'afterfx', 'premiere', 'desktoppet', 'explorer',
];

// 游戏
const GAME_NAMES = [
  'steam', 'steamwebhelper', 'epicgameslauncher', 'wegame', 'leagueclient',
  'league of legends', 'valorant', 'csgo', 'cs2', 'dota2', 'dota 2',
  'overwatch', 'apex legends', 'r5apex', 'fortnite', 'genshinimpact',
  'yuanshen', 'starrail', 'honkai impact 3rd', 'honkai: star rail',
  'wutheringwaves', 'arknights', 'blue archive', 'pubg', 'battlegrounds',
  'minecraft', 'javaw', 'roblox', 'gta5', 'gtav', 'eldenring', 'cyberpunk2077',
  'nba2k', 'fifa', 'pes', 'wegame', 'battle.net', 'hearthstone', 'wow',
  'world of warcraft', 'lol', 'teamfight', 'valorant-win64-shipping',
  'counter-strike', 'minecraftlauncher', 'xiyou', 'geforce experience',
  'netease', 'mumuplayer', 'bluestacks', 'ldplayer', '夜神', '雷电模拟器',
  'game', 'games', 'playnite', 'gog galaxy', 'origin', 'ubisoftconnect',
];

// 娱乐 / 影音社交
const FUN_NAMES = [
  'douyin', 'bilibili', 'iqiyi', 'qqmusic', 'cloudmusic', 'neteasecloudmusic',
  'kugou', 'kuwo', 'potplayer', 'vlc', 'mpv', 'kmplayer', 'wmplayer',
  'spotify', '网易云音乐', '酷狗音乐', '酷我音乐', '爱奇艺', '优酷', '腾讯视频',
  'youku', 'tencentvideo', '芒果tv', 'mangotv', '哔哩哔哩', 'acfun', '抖音',
  'tiktok', 'youtube', 'hulu', 'netflix', 'twitch', '虎牙', '斗鱼', 'huya', 'douyu',
  'dilidili', 'leafy', 'svideo', 'surf', '微博', 'weibo', '小红书', 'xiaohongshu',
  'red', 'zhihu', '知乎', '贴吧', 'tieba', '抖音直播',
];

// 娱乐向窗口标题关键词
const FUN_TITLES = ['bilibili', '哔哩哔哩', '抖音', '爱奇艺', '优酷', '腾讯视频', '网易云', '酷狗', '哔哩', '直播', '虎牙', '斗鱼', '微博'];

// 音乐播放器 / 音频应用（用于"跟着音乐律动"检测）
const MUSIC_NAMES = [
  'cloudmusic', 'neteasecloudmusic', 'qqmusic', 'kugou', 'kuwo', 'spotify',
  '网易云音乐', '酷狗音乐', '酷我音乐', '咪咕音乐', 'qq音乐', 'foobar2000',
  'musicbee', 'aimp', 'winamp', 'itunes', 'foobar',
];
const MUSIC_TITLES = ['网易云', '酷狗', '酷我', 'qq音乐', 'spotify', '咪咕音乐', '正在播放'];

function isMusicApp(name, title) {
  const n = normalize(name);
  const t = normalize(title);
  if (inList(n, MUSIC_NAMES)) return true;
  return MUSIC_TITLES.some((k) => t.includes(k));
}

function normalize(name) {
  return String(name || '').toLowerCase().trim();
}

function inList(name, list) {
  return list.some((k) => {
    if (!k) return false;
    const key = normalize(k);
    if (key.includes(' ')) return name === key || name.startsWith(key);
    return name === key || name.startsWith(key + '.') || name.startsWith(key + ' ');
  });
}

function classify(name, title) {
  const n = normalize(name);
  const t = normalize(title);

  // 游戏优先（兜底：窗口标题含游戏关键词）
  if (inList(n, GAME_NAMES)) return 'game';

  // 工作次之
  if (inList(n, WORK_NAMES)) return 'work';

  // 娱乐
  if (inList(n, FUN_NAMES)) return 'fun';

  // 标题关键词判断
  if (FUN_TITLES.some((k) => t.includes(k))) return 'fun';
  if (GAME_NAMES.some((k) => t.includes(k))) return 'game';

  return 'other';
}

module.exports = classify;
module.exports.categories = ['work', 'game', 'fun', 'other', 'idle'];
module.exports.WORK_NAMES = WORK_NAMES;
module.exports.GAME_NAMES = GAME_NAMES;
module.exports.FUN_NAMES = FUN_NAMES;
module.exports.isMusicApp = isMusicApp;