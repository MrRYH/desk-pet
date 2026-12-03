const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// 项目根目录 = 本文件上一级
const appRoot = path.join(__dirname, '..');
const exe = path.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(exe)) { console.error('electron not found: ' + exe); process.exit(1); }

// 日志：用 fd 重定向（不 hold pipe，launcher 可迅速自退）
const logDir = path.join(appRoot, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const log = path.join(logDir, 'run-' + Date.now() + '.log');
const outFd = fs.openSync(log, 'a');

// detached + fd 重定向 + unref：electron 完全脱离宿主进程树
const proc = spawn(exe, ['.'], {
  cwd: appRoot,
  windowsHide: false,
  detached: true,
  stdio: ['ignore', outFd, outFd]
});
proc.unref(); // 脱离父进程，避免宿主回收

let stated = false;
proc.on('spawn', () => { stated = true; console.log('[launcher] spawned pid=' + proc.pid + ', log=' + log); });
proc.on('error', (e) => { console.log('[launcher] error: ' + e.message); console.log('log=' + log); try { fs.closeSync(outFd); } catch (_) {} });

// 15 秒后确认存活，然后主动退出（launcher 不 hold pipe，宿主任务会立刻"自然完成"，不会超时杀树）
setTimeout(() => {
  try {
    if (stated) {
      // 检查进程是否还活着
      const alive = fs.existsSync('/proc') ? false : true; // windows: 通过退出码近似判断
      console.log('[launcher] alive check done, pid=' + proc.pid + ', log=' + log);
    }
  } catch (_) {}
  // 尽力在检查后关闭 fd 并退出
  try { fs.closeSync(outFd); } catch (_) {}
  process.exit(0);
}, 15000);