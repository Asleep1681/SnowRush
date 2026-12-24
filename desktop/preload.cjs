'use strict';

// 预加载脚本：仅向页面暴露只读的运行环境标记，不开任何 Node 能力给渲染进程。
// client/src/main.js 依据 hexrushDesktop.standalone 在独立版首次启动时默认选中 Ship 03，
// client/src/ui/ui.js 依据它把选船坞文案改为「独立离线版全舰开放」。
const { contextBridge } = require('electron');

let info = { standalone: true, platform: process.platform, versions: {} };
try {
  info = {
    standalone: true,
    platform: process.platform,
    versions: {
      electron: process.versions.electron || '',
      chrome: process.versions.chrome || '',
    },
  };
} catch (e) { /* 保持最小标记 */ }

contextBridge.exposeInMainWorld('hexrushDesktop', Object.freeze(info));
