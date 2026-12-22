// platform.js — 跨平台工具函数
// 把所有平台差异集中在这一个文件，其他模块只从这里拿能力

const os = require('os');
const path = require('path');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';

// ---------- 平台标识 ----------
function getPlatform() {
  if (isWin) return 'windows';
  if (isMac) return 'macos';
  if (isLinux) return 'linux';
  return process.platform;
}

// ---------- Windows Toast 数据库路径 ----------
// macOS 上没有 wpndatabase.db，会用另一套 Toast 监听
function getWindowsToastDbPath() {
  if (!isWin) return null;
  const base = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData', 'Local');
  return path.join(base, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
}

// ---------- macOS 通知数据库路径 ----------
// macOS 用 UNUserNotificationCenter 存储通知，有两条路径：
// 1. SQLite 直接读（需要沙盒权限，非 App Store 版本通常能读到）
// 2. 用 NSPasteboard + AppleScript 监听（更可靠）
function getMacNotificationDbPaths() {
  if (!isMac) return [];
  const home = os.homedir();
  return [
    path.join(home, 'Library', 'Application Support', 'com.apple.sharedfilelist', 'com.apple.LSSharedFileList.ApplicationRecentDocuments', 'NotificationCenter.db'),
    path.join(home, 'Library', 'Group Containers', 'group.com.apple.usernotificationservice', 'Library', 'Application Support', 'NotificationCenter.db'),
  ];
}

// ---------- 系统音频路径 ----------
// Windows: WASAPI loopback
// macOS: 需要 Screen Recording 权限才能做系统音频捕获
function needsAudioCapturePermission() {
  return isMac;
}

// ---------- 悬浮窗 level ----------
// Windows: 'screen-saver' | 'always-on-top' | 'normal'
// macOS: 用 NSWindowLevel，Electron 里对应 'floating' / 'torn-off-menu' / 'status-bar' / 'pop-up-menu' / 'screen-saver'
function getAlwaysOnTopLevel(userLevel) {
  if (isMac) {
    const map = {
      'screen-saver': 'screen-saver',
      'top-most': 'pop-up-menu',
      'floating': 'floating',
      'status-bar': 'status-bar',
      'normal': 'normal',
    };
    return map[userLevel] || 'floating';
  }
  // Windows / Linux
  const map = {
    'screen-saver': 'screen-saver',
    'top-most': 'always-on-top',
    'floating': 'always-on-top',
    'status-bar': 'always-on-top',
    'normal': 'normal',
  };
  return map[userLevel] || 'always-on-top';
}

// ---------- 悬浮窗跳过 Dock/Taskbar ----------
function getWindowHideDock() {
  if (isMac) return true;      // macOS: 用 app.dock.hide() 隐藏 Dock 图标
  return false;                // Windows: 用 skipTaskbar
}

// ---------- 悬浮窗参数 ----------
// 跨平台的 BrowserWindow 创建参数
function getPetWindowOptions() {
  const base = {
    width: 400, height: 400,
    transparent: true,
    frame: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    focusable: true,
    minimizable: false,
    maximizable: false,
  };

  if (isMac) {
    Object.assign(base, {
      // macOS 特有
      level: 'floating',              // NSWindowLevel.floating
      hasShadow: false,               // macOS 透明窗口通常需要显式关阴影
      // transparent 已经支持，不需要额外参数
    });
  }

  return base;
}

// ---------- 窗口 show 后动作 ----------
function postCreatePetWindow(app, win) {
  if (isMac) {
    // macOS: 隐藏 Dock 图标（macOS 上 skipTaskbar 不隐藏 Dock）
    try { app.dock?.hide(); } catch (e) { /* macOS 12+ 有 app.dock */ }
  }
}

// ---------- setIgnoreMouseEvents ----------
// Windows: setIgnoreMouseEvents(true, { forward: true }) 有 bug，forward 经常不生效，需主动轮询光标
// macOS: forward 参数工作正常
// Linux: 基本不支持点击穿透
function getCursorWatchConfig() {
  if (isMac) {
    return {
      useForwardParam: true,       // macOS forward 参数正常工作
      needManualPoll: false,       // 不需要主动轮询光标
      pollIntervalMs: 0,
    };
  }
  if (isWin) {
    return {
      useForwardParam: true,       // Windows 也设，但会 fallback
      needManualPoll: true,        // 需主动轮询
      pollIntervalMs: 80,
    };
  }
  return { useForwardParam: false, needManualPoll: false, pollIntervalMs: 0 };
}

// ---------- 声音文件播放（跨平台） ----------
function getAudioPlayerCommand(filePath, volume = 1) {
  if (isMac) return { cmd: 'afplay', args: ['-v', String(volume), filePath] };
  if (isWin) return { cmd: 'powershell.exe', args: ['-NoProfile', '-Command', "(New-Object Media.SoundPlayer '$filePath').PlaySync()"] };
  return { cmd: 'paplay', args: [filePath] };
}

// ---------- IM 应用名（跨平台） ----------
// macOS 上进程名不同：WeChat.app, QQ.app, DingTalk.app, Lark.app
function getImAppProcessNames() {
  if (isMac) {
    return ['WeChat', 'QQ', 'DingTalk', 'Lark', 'Feishu', 'Telegram', 'WhatsApp', 'Discord', 'Slack'];
  }
  return ['Weixin', 'QQ', 'DingTalk', 'Feishu', 'Lark', 'Telegram', 'WhatsApp', 'Discord', 'Slack', 'WeChat.exe', 'QQ.exe'];
}

module.exports = {
  isWin, isMac, isLinux,
  getPlatform,
  getWindowsToastDbPath,
  getMacNotificationDbPaths,
  needsAudioCapturePermission,
  getAlwaysOnTopLevel,
  getWindowHideDock,
  getPetWindowOptions,
  postCreatePetWindow,
  getCursorWatchConfig,
  getAudioPlayerCommand,
  getImAppProcessNames,
};
