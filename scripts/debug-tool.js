#!/usr/bin/env node
/**
 * desk-pet 综合调试工具
 * 用法: node scripts/debug-tool.js <command> [args]
 * 
 * Commands:
 *   send-toast   [appName] [sender] [content]  — 发一条 Windows Toast
 *   check-db     [n]                            — 查 wpndatabase.db 最近 N 条记录 (默认 15)
 *   poll-once                                  — 跑 wpn-poll 一次，打印新抓到的
 *   fake-electron [source] [sender] [content]  — 给运行中的 Electron 发 fake-message
 *   watch-db                                   — 持续监控 wpndatabase.db 变化
 */

const path = require('path');
const { execSync, spawn } = require('child_process');

const wpndb = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
const scriptsDir = path.join(__dirname);

// 懒加载 better-sqlite3（从项目根 node_modules 加载）
function getDb() {
  const rootDir = path.resolve(scriptsDir, '..');
  const Database = require(path.join(rootDir, 'node_modules', 'better-sqlite3'));
  return new Database(wpndb, { readonly: true });
}

function colorize(text, color) {
  const colors = { cyan: 36, green: 32, yellow: 33, red: 31, magenta: 35, blue: 34 };
  return `\x1b[${colors[color] || 0}m${text}\x1b[0m`;
}

// ============== Command: send-toast ==============
function cmdSendToast(args) {
  const [appName = 'desk-pet-test', sender = '测试好友', content = '这是一条测试消息，来自 debug-tool'] = args;
  console.log(colorize(`📤 发送 Windows Toast: [${appName}] ${sender} → ${content}`, 'cyan'));

  // 用 PowerShell + WinRT 发送 Toast
  // 注意：PowerShell 5 里装不到 UWP 包的话可能失败
  const psScript = `
    [Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom,ContentType=WindowsRuntime] | Out-Null
    
    $template = @"
<toast duration="short">
  <visual>
    <binding template="ToastGeneric">
      <text displayName="${appName}">${appName}</text>
      <text>${sender}</text>
      <text>${content}</text>
    </binding>
  </visual>
</toast>
"@
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml($template)
    $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("desk-pet-test").Show($toast)
    Write-Host "Toast sent"
  `;
  try {
    const out = execSync(`powershell -ExecutionPolicy Bypass -Command "${psScript.replace(/"/g, '`"')}"`, { 
      encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] 
    });
    console.log(colorize('✅ Toast 已发送！等 2 秒后可以 check-db', 'green'));
    console.log('   等待写入 wpndatabase.db ...');
  } catch(e) {
    console.error(colorize('❌ 发送失败:', 'red'), e.stderr?.toString().slice(0, 300) || e.message);
    console.log(colorize('💡 可能需要先执行: Add-AppxPackage 或者用 FireToast.exe', 'yellow'));
  }
}

// ============== Command: check-db ==============
function cmdCheckDb(args) {
  const n = parseInt(args[0]) || 15;
  console.log(colorize(`📋 查 wpndatabase.db 最新 ${n} 条 toast`, 'cyan'));
  console.log(`   DB: ${wpndb}`);
  console.log('');

  const db = getDb();
  const IM_HINTS = ['wechat', 'weixin', 'qq', 'tim', 'dingtalk', 'feishu', 'lark', 'telegram', 'whatsapp', 'discord'];

  const rows = db.prepare(`
    SELECT n.Id, n.Type, n.ArrivalTime, n.Payload, h.PrimaryId
    FROM Notification n 
    LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId 
    WHERE n.Type = 'toast' 
    ORDER BY n.Id DESC LIMIT ?
  `).all(n);

  let maxId = 0;
  for (const r of rows) {
    const pid = (r.PrimaryId || '').toLowerCase();
    const isIm = IM_HINTS.some(h => pid.includes(h));
    if (r.Id > maxId) maxId = r.Id;
    
    // FILETIME → Unix ms
    const ft = r.ArrivalTime || 0;
    let timeStr = '?';
    if (ft) {
      try { timeStr = new Date(Number((BigInt(ft) - 116444736000000000n) / 10000n)).toLocaleTimeString(); } catch(e) {}
    }
    
    const mark = isIm ? colorize(' ⚠️ IM', 'yellow') : '';
    console.log(`  Id=${r.Id}  ${timeStr}  [${r.PrimaryId || '?'}]${mark}`);
    
    // 如果有 payload，解析出 text
    if (r.Payload) {
      try {
        const xml = Buffer.isBuffer(r.Payload) ? r.Payload.toString('utf8') : r.Payload;
        const texts = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)].map(m => m[1].trim());
        if (texts.length > 0) {
          console.log(`     payload: ${texts.join(' | ')}`);
        }
      } catch(e) {}
    }
  }

  console.log('');
  console.log(`最新 Id: ${maxId}`);
  const imCount = rows.filter(r => IM_HINTS.some(h => (r.PrimaryId || '').toLowerCase().includes(h))).length;
  if (imCount === 0) {
    console.log(colorize('⚠️ 最近没有 IM 应用的 Toast！wpn-poll 抓不到 QQ/微信消息', 'yellow'));
    console.log(colorize('   建议: 开启 QQ/微信 的 Windows Toast 通知，或者跑: node scripts/debug-tool.js send-toast', 'yellow'));
  } else {
    console.log(colorize(`✅ 发现 ${imCount} 条 IM Toast`, 'green'));
  }
  db.close();
}

// ============== Command: poll-once ==============
function cmdPollOnce() {
  console.log(colorize('🔍 跑 wpn-poll 一次，看能不能抓到新数据', 'cyan'));
  
  // 先查当前 max Id
  const db = getDb();
  const row = db.prepare('SELECT MAX(Id) as maxId FROM Notification WHERE Type = ?').get('toast');
  const startId = row.maxId || 0;
  db.close();
  console.log(`   当前最大 toast Id = ${startId}`);
  console.log('   启动 wpn-poll.js，等 5 秒后退出...\n');

  const poller = spawn('node', [path.join(scriptsDir, 'wpn-poll.js')], { cwd: scriptsDir, stdio: ['ignore', 'pipe', 'pipe'] });
  let count = 0;
  
  const timer = setTimeout(() => {
    poller.kill();
    console.log('');
    if (count === 0) {
      console.log(colorize('⏸️ 5 秒内没有抓到新 toast。等有新 Toast 弹出再试。', 'yellow'));
    } else {
      console.log(colorize(`✅ 共抓到 ${count} 条新 toast`, 'green'));
    }
  }, 5000);

  poller.stdout.on('data', (buf) => {
    const lines = buf.toString().trim().split('\n');
    for (const line of lines) {
      if (!line.trim() || line.includes('wpn-poll')) continue;
      try {
        const data = JSON.parse(line);
        count++;
        const mark = data.isIm ? colorize('⚠️ IM', 'yellow') : '';
        console.log(`  → Id=${data.id} [${data.primaryId}]${mark} ${data.sender || ''}: ${data.content?.slice(0, 50) || ''}`);
      } catch(e) {}
    }
  });
  poller.stderr.on('data', (buf) => process.stderr.write(buf));
}

// ============== Command: fake-electron ==============
function cmdFakeElectron(args) {
  const [source = 'qq', sender = '调试工具', content = '这是 debug-tool 发来的 fake-message'] = args;
  
  console.log(colorize(`📡 给运行中的 Electron 发送 fake-message`, 'cyan'));
  console.log(`   source=${source}  sender=${sender}  content=${content}`);
  
  // 查 Electron 进程 PID
  try {
    const procs = execSync('tasklist /FI "IMAGENAME eq electron.exe" /FO CSV /NH', { encoding: 'utf8' });
    const lines = procs.trim().split('\n').filter(l => l.includes('electron'));
    if (lines.length === 0) {
      console.log(colorize('❌ 没有运行中的 Electron！先启动 desk-pet', 'red'));
      return;
    }
    console.log(`   发现 ${lines.length} 个 electron 进程`);
  } catch(e) {}
  
  // 通过 PowerShell 用 Get-Process + WMI 找不到 IPC 路径
  // 简单方案：用 PowerShell 写一个临时文件，让 Electron 的 monitor 扫到
  // 或者直接在 main.js 里加一个 HTTP endpoint
  
  // 更好的方案：用 PowerShell 创建命名管道 / 或者用 start 命令触发
  // 最简单：告诉用户怎么用
  
  console.log('');
  console.log(colorize('💡 方法 1: Electron 内置 testEvent', 'magenta'));
  console.log('   右键 tray 图标 → Test Event → 选 IM 消息类型');
  console.log('');
  console.log(colorize('💡 方法 2: 直接 IPC send (需要 Electron 监听 file watcher)', 'magenta'));
  console.log('   已在 main.js 注册 pet:fake-message handler');
  console.log('   但没法从 Node 直接触发 renderer IPC...');
  console.log('');
  console.log(colorize('💡 最简单的测试方案:', 'cyan'));
  console.log('   1. node scripts/debug-tool.js send-toast qq "测试好友" "这是测试"');
  console.log('   2. 等 2 秒');
  console.log('   3. node scripts/debug-tool.js check-db');
  console.log('   4. 启动 Electron, wpn-poll 会自动抓到');
}

// ============== Command: watch-db ==============
function cmdWatchDb() {
  console.log(colorize('👀 持续监控 wpndatabase.db (Ctrl+C 退出)', 'cyan'));
  console.log(`   DB: ${wpndb}`);
  
  let lastMaxId = 0;
  const poll = () => {
    try {
      const db = getDb();
      const row = db.prepare('SELECT MAX(Id) as maxId FROM Notification WHERE Type = ?').get('toast');
      const current = row.maxId || 0;
      
      if (current > lastMaxId && lastMaxId > 0) {
        const newRows = db.prepare(`
          SELECT n.Id, h.PrimaryId, n.Payload 
          FROM Notification n LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId 
          WHERE n.Type='toast' AND n.Id > ? ORDER BY n.Id ASC
        `).all(lastMaxId);
        
        for (const r of newRows) {
          const xml = r.Payload ? (Buffer.isBuffer(r.Payload) ? r.Payload.toString('utf8') : r.Payload) : '';
          const texts = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)].map(m => m[1].trim());
          console.log(colorize(`  🆕 Id=${r.Id} [${r.PrimaryId || '?'}]`, 'green'), texts.join(' | '));
        }
      }
      lastMaxId = current;
      db.close();
    } catch(e) {}
  };
  
  poll();
  setInterval(poll, 2000);
}

// ============== Main ==============
const command = process.argv[2];
const args = process.argv.slice(3);

if (!command || command === 'help' || command === '--help') {
  console.log(`
${colorize('desk-pet 调试工具', 'cyan')}

用法: node scripts/debug-tool.js <command> [args]

Commands:
  ${colorize('send-toast', 'green')}   [appName] [sender] [content]  — 发一条 Windows Toast
  ${colorize('check-db', 'green')}     [n]                           — 查 wpndatabase.db 记录 (默认15)
  ${colorize('poll-once', 'green')}                                — 跑 wpn-poll 一次
  ${colorize('fake-electron', 'green')}[source] [sender] [content]  — 给 Electron 发 fake-message
  ${colorize('watch-db', 'green')}                                 — 持续监控数据库变化

Examples:
  node scripts/debug-tool.js check-db 20
  node scripts/debug-tool.js send-toast QQ "测试好友" "你好呀"
  node scripts/debug-tool.js watch-db
`);
  process.exit(0);
}

const commands = {
  'send-toast': cmdSendToast,
  'check-db': cmdCheckDb,
  'poll-once': cmdPollOnce,
  'fake-electron': cmdFakeElectron,
  'watch-db': cmdWatchDb,
};

const fn = commands[command];
if (fn) {
  fn(args);
} else {
  console.log(colorize(`❌ 未知命令: ${command}`, 'red'));
  console.log('运行 node scripts/debug-tool.js help 查看帮助');
}
