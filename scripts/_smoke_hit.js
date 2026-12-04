// Electron 冒烟测试：验证“真实轮廓命中 / 点击穿透”判定
// 运行：npx electron scripts/_smoke_hit.js
// 不需要显示窗口（show:false），测试完成后自动退出。

const { app, BrowserWindow } = require('electron');
const path = require('path');

app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('mute-audio');

function pageTests() {
  const rect = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
  };
  const hit = (x, y) => window.__petHitTest(x, y);
  const results = [];
  const t = (name, got, want) => results.push({ name, got, want, ok: got === want });

  const body = rect('.body');
  const earL = rect('.ear.left');
  const earR = rect('.ear.right');
  const armL = rect('.arm.left-arm');
  const legL = rect('.leg.left-leg');
  const legR = rect('.leg.right-leg');
  const tail = rect('.tail');
  if (!body || !earL || !earR || !armL || !legL || !legR || !tail) {
    return [{
      name: 'DOM 部件齐全',
      got: false,
      want: true,
      ok: false,
      debug: {
        href: location.href,
        readyState: document.readyState,
        bodyLen: (document.body && document.body.innerHTML || '').length,
        hasPet: !!document.getElementById('pet'),
        hasHitTest: typeof window.__petHitTest,
        missing: {
          body: !body, earL: !earL, earR: !earR, armL: !armL,
          legL: !legL, legR: !legR, tail: !tail,
        },
      },
    }];
  }

  t('身体中心可点击', hit(body.cx, body.cy), true);
  t('左耳中心可点击', hit(earL.cx, earL.cy), true);
  t('右耳中心可点击', hit(earR.cx, earR.cy), true);
  t('手臂中心可点击', hit(armL.cx, armL.cy), true);
  t('尾巴中心可点击', hit(tail.cx, tail.cy), true);
  t('窗口左上角不可点击', hit(2, 2), false);
  t('身体正上方空白不可点击', hit(body.cx, Math.max(1, earL.y - 24)), false);

  // 两腿之间的透明缝隙（位于身体下沿以下、两条腿之间）
  const legGapX = (legL.x + legL.w + legR.x) / 2;
  const legGapY = Math.min(legL.y + legL.h, legR.y + legR.h) - 1;
  results.push({
    name: '两腿之间缝隙不可点击',
    got: hit(legGapX, legGapY),
    want: false,
    ok: hit(legGapX, legGapY) === false,
    debug: {
      x: Math.round(legGapX),
      y: Math.round(legGapY),
      legL: { x: Math.round(legL.x), y: Math.round(legL.y), w: Math.round(legL.w), h: Math.round(legL.h) },
      legR: { x: Math.round(legR.x), y: Math.round(legR.y), w: Math.round(legR.w), h: Math.round(legR.h) },
      body: { x: Math.round(body.x), y: Math.round(body.y), w: Math.round(body.w), h: Math.round(body.h) },
      stack: document.elementsFromPoint(legGapX, legGapY).map((el) => el.className || el.tagName),
    },
  });

  // 身体圆角外的角落（验证 border-radius 命中测试）
  t('身体圆角外不可点击', hit(body.x + 1, body.y + 1), false);

  // 两耳之间的缝隙（取耳朵顶部，确保在身体上方）
  const earGapX = (earL.x + earL.w + earR.x) / 2;
  const earGapY = Math.min(earL.y, earR.y) + 2;
  t('两耳之间缝隙不可点击', hit(earGapX, earGapY), false);

  // 工具条：显示后整条可点，隐藏后不可点
  const toolbar = document.getElementById('toolbar');
  toolbar.classList.remove('hidden');
  const tb = rect('.toolbar');
  t('工具条显示时可点击', hit(tb.cx, tb.cy), true);
  toolbar.classList.add('hidden');
  t('工具条隐藏后不可点击', hit(tb.cx, tb.cy), false);

  // 消息提醒卡片：显示后卡片区域可点
  window.__pet.showMessageReminder({ source: 'qq', title: '冒烟测试消息', via: 'test' });
  const card = rect('.msg-card');
  t('提醒卡片显示时可点击', !!card && hit(card.cx, card.cy), true);
  const closeBtn = rect('#msgClose');
  t('提醒卡片关闭按钮可点击', !!closeBtn && hit(closeBtn.cx, closeBtn.cy), true);

  // 气泡（纯展示）不应该挡住点击：把它放到身体位置覆盖，身体仍应可点
  const bubble = document.getElementById('bubble');
  bubble.classList.remove('hidden');
  const br = bubble.getBoundingClientRect();
  bubble.style.top = Math.max(0, body.cy - br.height / 2) + 'px';
  bubble.style.left = body.cx + 'px';
  bubble.style.transform = 'translateX(-50%)';
  t('气泡覆盖处身体仍可点击', hit(body.cx, body.cy), true);
  bubble.classList.add('hidden');

  return results;
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 280,
    height: 360,
    x: 40,
    y: 40,
    show: false,
    transparent: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  try {
    await win.loadFile(path.join(__dirname, '..', 'src', 'pet.html'));
    await new Promise((r) => setTimeout(r, 700));
    const results = await win.webContents.executeJavaScript(`(${pageTests.toString()})()`);
    let failed = 0;
    for (const r of results) {
      console.log(`${r.ok ? '  ✓' : '  ✗'} ${r.name} (期望 ${r.want}，实际 ${r.got})`);
      if (!r.ok) {
        failed++;
        if (r.debug) console.log('    调试：', JSON.stringify(r.debug));
      }
    }
    console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
    win.destroy();
    app.exit(failed ? 1 : 0);
  } catch (err) {
    console.error('冒烟测试异常：', err && err.stack ? err.stack : err);
    win.destroy();
    app.exit(2);
  }
});
