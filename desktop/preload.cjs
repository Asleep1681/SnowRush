'use strict';

// 预加载脚本：向页面暴露只读运行环境（离线/在线、在线服务器地址、本地 wsBase）。
// 不开放任何 Node 文件/进程能力；runtime 由主进程经 ipcRenderer.sendSync 同步提供。
const { contextBridge, ipcRenderer } = require('electron');

let info = {
  standalone: true,
  mode: 'offline',
  runtime: null,
  platform: process.platform,
  versions: {},
};
try {
  let runtime = null;
  try {
    runtime = ipcRenderer.sendSync('hexrush:runtime');
  } catch (e) {
    runtime = null;
  }
  const mode = runtime && runtime.mode === 'online' ? 'online' : 'offline';
  info = {
    standalone: true,
    mode,
    runtime: runtime && typeof runtime === 'object' ? Object.freeze({ ...runtime }) : null,
    platform: process.platform,
    versions: {
      electron: process.versions.electron || '',
      chrome: process.versions.chrome || '',
    },
  };
} catch (e) { /* 保持最小标记 */ }

contextBridge.exposeInMainWorld('hexrushDesktop', Object.freeze(info));
