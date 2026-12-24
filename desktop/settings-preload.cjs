'use strict';

// 联机设置窗口预加载：仅暴露读取/测试/保存联机配置的 IPC 接口，不开放任意 Node 能力。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hexrushSettings', Object.freeze({
  get: () => ipcRenderer.sendSync('hexrush:settings:get'),
  test: (config) => ipcRenderer.invoke('hexrush:settings:test', config),
  save: (config) => ipcRenderer.invoke('hexrush:settings:save', config),
  close: () => ipcRenderer.send('hexrush:settings:close'),
}));
