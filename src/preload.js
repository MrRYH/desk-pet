// 桌面宠物 - 预加载脚本：暴露安全 IPC 桥
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deskPet', {
  // 配置
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),

  // 内在状态（饱食 / 精力 / 心情）：独立文件，跨重启保留
  getPetState: () => ipcRenderer.invoke('state:get'),
  setPetState: (state) => ipcRenderer.invoke('state:set', state),

  // 配置热更新
  onConfigUpdate: (cb) => {
    const listener = (_e, cfg) => cb(cfg);
    ipcRenderer.on('config:update', listener);
    return () => ipcRenderer.removeListener('config:update', listener);
  },

  // 统计
  getStats: () => ipcRenderer.invoke('stats:get'),
  onStatsUpdate: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('stats:update', listener);
    return () => ipcRenderer.removeListener('stats:update', listener);
  },

  // 音频检测状态
  onAudioUpdate: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on('audio:update', listener);
    return () => ipcRenderer.removeListener('audio:update', listener);
  },
  reportAudioState: (state) => ipcRenderer.send('audio:state', state),

  // 系统监控守护进程状态（运行中 / 已断开 + 重试次数）
  onMonitorStatus: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on('monitor:status', listener);
    return () => ipcRenderer.removeListener('monitor:status', listener);
  },

  // 消息提醒（QQ/微信窗口标题监听）
  onNotifyMessage: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('notify:message', listener);
    return () => ipcRenderer.removeListener('notify:message', listener);
  },
  onTestEvent: (cb) => {
    const listener = (_e, kind) => cb(kind);
    ipcRenderer.on('pet:test-event', listener);
    return () => ipcRenderer.removeListener('pet:test-event', listener);
  },
  testEvent: (kind) => ipcRenderer.send('pet:test-event', kind),
  fakeMessage: (payload) => ipcRenderer.send('pet:fake-message', payload),

  // AI 对话（可选 LLM）
  askAI: (messages) => ipcRenderer.invoke('ai:chat', messages),

  // 自定义语音文件
  voiceSave: (name, dataBase64) => ipcRenderer.invoke('voice:save', { name, dataBase64 }),
  voiceList: () => ipcRenderer.invoke('voice:list'),
  voiceDelete: (name) => ipcRenderer.invoke('voice:delete', name),
  voiceRead: (name) => ipcRenderer.invoke('voice:read', name),

  // 窗口
  onMouseReset: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('pet:mouse-reset', listener);
    return () => ipcRenderer.removeListener('pet:mouse-reset', listener);
  },
  onPetVisibility: (cb) => {
    const listener = (_e, visible) => cb(visible);
    ipcRenderer.on('pet:visibility', listener);
    return () => ipcRenderer.removeListener('pet:visibility', listener);
  },
  moveWindow: (x, y) => ipcRenderer.invoke('window:moveTo', { x, y }),
  moveWindowFast: (x, y) => ipcRenderer.send('window:move', { x, y }),
  getCursor: () => ipcRenderer.invoke('window:cursor'),
  setIgnoreMouse: (ignore) => ipcRenderer.send('window:ignore-mouse', !!ignore),

  // Windows 光标轮询：主进程推送全局鼠标相对窗口坐标，渲染进程做轮廓命中
  onCursorMove: (cb) => {
    const listener = (_e, pos) => cb(pos);
    ipcRenderer.on('pet:cursor', listener);
    return () => ipcRenderer.removeListener('pet:cursor', listener);
  },
  openDashboard: () => ipcRenderer.send('dashboard:open'),
  quitApp: () => ipcRenderer.send('pet:quit'),
  hidePet: () => ipcRenderer.send('pet:hide'),
  // 查主进程缓存的最近 IM toast sender + content（音频监听路径兜底用）
  // 用 sendSync 同步调用 — 避免 async/await 在 setTimeout 里导致渲染进程 crash
  getLatestImToast: (source) => ipcRenderer.sendSync('im-toast:latest-sync', source),
  // 诊断：渲染层回传日志到主进程
  _diagLog: (msg) => ipcRenderer.send('diag', msg),
});