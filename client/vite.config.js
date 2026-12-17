import { defineConfig } from 'vite';

// 构建产物输出 client/dist，供 A 的 Spring Boot 挂到静态目录。
// base 用相对路径，便于部署到任意子路径。
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5173,
    // 开发时把 /api 与 /ws 代理到本地 mock/后端，便于联调
    proxy: {
      '/api': {
        target: process.env.VITE_DEV_API || 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
      '/ws': {
        target: process.env.VITE_DEV_WS || 'ws://127.0.0.1:8080',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
