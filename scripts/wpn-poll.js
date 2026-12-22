#!/usr/bin/env node
// wpn-poll.js — Poll wpndatabase.db for new Windows toast notifications
// Zero-permission SQLite reader: extracts sender + content from toast payload XML
// Outputs one JSON line per new toast to stdout, exits cleanly on SIGINT.

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(
  process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData', 'Local'),
  'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db'
);
const POLL_INTERVAL_MS = 2000;

// IM app primary-id hints (lowercased)
const IM_APP_HINTS = [
  'wechat', 'weixin', 'tencent.wechat',
  'qq', 'tencent.qq',
  'dingtalk', 'alibaba.dingtalk',
  'feishu', 'lark', 'bytedance.lark',
  'telegram', 'whatsapp', 'discord', 'slack'
];

function isImApp(primaryId) {
  if (!primaryId) return false;
  const lower = primaryId.toLowerCase();
  return IM_APP_HINTS.some(h => lower.includes(h));
}

// IM 应用在 toast <text> 里可能出现的显示名（用于跳过应用名，取 sender+content）
const IM_APP_DISPLAY_NAMES = new Set([
  'QQ', 'TIM',
  '微信', 'WeChat', 'Weixin', 'Weixin', 'WeChat',
  '钉钉', 'DingTalk', 'Dingtalk', 'dingding',
  '飞书', 'Feishu', 'Lark', 'Lark 飞书',
  'Telegram', 'WhatsApp', 'Discord', 'Slack',
  'Microsoft Teams', 'Teams',
]);

function looksLikeAppName(text) {
  if (!text) return false;
  const t = text.trim();
  // 必须精确匹配已知 IM 应用名
  if (IM_APP_DISPLAY_NAMES.has(t)) return true;
  // 纯英文应用名（全是字母/数字，短）
  if (t.length <= 8 && /^[A-Za-z][A-Za-z0-9\-]+$/.test(t)) return true;
  return false;
}

function parseToastPayload(xmlBytes, primaryId) {
  if (!xmlBytes) return null;
  const xml = xmlBytes.toString('utf8');
  const textMatches = xml.match(/<text[^>]*>([\s\S]*?)<\/text>/gi);
  if (!textMatches || textMatches.length === 0) return null;
  const texts = textMatches.map(m => m.replace(/<[^>]+>/g, '').trim()).filter(t => t.length > 0);
  if (texts.length === 0) return null;

  // 尝试识别哪个 text 是"应用显示名"，跳过它
  let dataStartIdx = 0;
  // 如果第一个精确匹配已知 IM 应用显示名，跳过它
  if (looksLikeAppName(texts[0])) {
    dataStartIdx = 1;
  }
  // 辅助：如果 primaryId 明确是 IM 应用且 texts[0] 完全等于一个已知应用名（不短、不模糊）
  if (primaryId) {
    const pidLower = primaryId.toLowerCase();
    if (IM_APP_HINTS.some(h => pidLower.includes(h)) && IM_APP_DISPLAY_NAMES.has(texts[0].trim())) {
      dataStartIdx = 1;
    }
  }

  const dataTexts = texts.slice(dataStartIdx);
  const appName = texts[0]; // 原始第一个 text 保留为 appName 字段

  let sender = '';
  let content = '';

  if (dataTexts.length === 0) {
    // 全是应用名，没内容
    content = texts[0];
  } else if (dataTexts.length === 1) {
    // 只有一个数据 text，可能是 "sender：content" 格式，也可能就是纯 content
    const t = dataTexts[0];
    // 只在"短前缀 + 冒号 + 长内容"时才切分（sender 短、content 长）
    const m = t.match(/^([^:：，,]{1,20})[:：,，]\s*(.{4,})$/);
    if (m && m[1].length < m[2].length) {
      sender = m[1];
      content = m[2];
    } else {
      content = t;
    }
  } else {
    // 2+ 数据 texts：第一个是 sender（群名/好友名），其余拼成 content
    // QQ 群 toast 结构就是 [群名, 完整消息体]
    sender = dataTexts[0];
    content = dataTexts.slice(1).join(' ').trim();
    // content 本身不再做冒号切分 — 消息正文里有 "某人：回复..." 是正常的
  }

  return {
    appName,
    sender: sender.slice(0, 40),
    content: content.slice(0, 500),
    allTexts: texts
  };
}

function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error(`[wpn-poll] DB not found: ${DB_PATH}`);
    process.exit(1);
  }

  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  console.error(`[wpn-poll] Watching ${DB_PATH}`);

  // Find highest existing Id to start from
  let lastId = 0;
  try {
    const row = db.prepare('SELECT MAX(Id) as maxId FROM Notification').get();
    lastId = row && row.maxId ? row.maxId : 0;
  } catch (e) {
    console.error(`[wpn-poll] Init error: ${e.message}`);
  }
  console.error(`[wpn-poll] Resuming from Id=${lastId}`);

  const stmt = db.prepare(`
    SELECT n.Id, n.Payload, n.ArrivalTime, h.PrimaryId
    FROM Notification n
    LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId
    WHERE n.Type = 'toast' AND n.Id > ?
    ORDER BY n.Id ASC
  `);

  let pollCount = 0;
  const timer = setInterval(() => {
    pollCount++;
    let rows = [];
    try {
      rows = stmt.all(lastId);
    } catch (e) {
      // DB might be locked briefly during WAL checkpoint — skip this poll
      if (pollCount % 30 === 0) console.error(`[wpn-poll] Query error (${e.message}), will retry`);
      return;
    }

    for (const row of rows) {
      lastId = row.Id;
      const parsed = parseToastPayload(row.Payload, row.PrimaryId);
      if (!parsed) continue;

      const ft = row.ArrivalTime || 0;
      const arrivalMs = ft ? Number((BigInt(ft) - 116444736000000000n) / 10000n) : Date.now();

      const out = {
        id: row.Id,
        primaryId: row.PrimaryId || '',
        appName: parsed.appName,
        sender: parsed.sender,
        content: parsed.content,
        arrivalTime: Number(arrivalMs),
        isIm: isImApp(row.PrimaryId) || isImApp(parsed.appName),
        allTexts: parsed.allTexts
      };
      console.log(JSON.stringify(out));
    }

    if (pollCount % 60 === 0) {
      console.error(`[wpn-poll] alive, lastId=${lastId}, ${pollCount} polls`);
    }
  }, POLL_INTERVAL_MS);

  // Graceful shutdown
  const shutdown = () => {
    console.error('[wpn-poll] shutting down');
    clearInterval(timer);
    try { db.close(); } catch (e) {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', shutdown);
}

main();
