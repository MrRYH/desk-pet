// 桌面宠物 - 预加载脚本：暴露安全 IPC 桥
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deskPet', {
  // 配置
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),

  // 统计
  getStats: () => ipcRenderer.invoke('stats:get'),
  onStatsUpdate: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('stats:update', listener);
    return () => ipcRenderer.removeListener('stats:update', listener);
  },

  // AI 对话（可选 LLM）
  askAI: (messages) => ipcRenderer.invoke('ai:chat', messages),

  // 自定义语音文件
  voiceSave: (name, dataBase64) => ipcRenderer.invoke('voice:save', { name, dataBase64 }),
  voiceList: () => ipcRenderer.invoke('voice:list'),
  voiceDelete: (name) => ipcRenderer.invoke('voice:delete', name),
  voiceRead: (name) => ipcRenderer.invoke('voice:read', name),

  // 窗口
  moveWindow: (x, y) => ipcRenderer.invoke('window:moveTo', { x, y }),
  moveWindowFast: (x, y) => ipcRenderer.send('window:move', { x, y }),
  openDashboard: () => ipcRenderer.send('dashboard:open'),
  quitApp: () => ipcRenderer.send('pet:quit'),
  hidePet: () => ipcRenderer.send('pet:hide'),
});