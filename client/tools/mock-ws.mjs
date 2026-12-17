// 本地 mock WebSocket 服务（仅联调用，不是最终实现）。
// 用法：npm run mock-ws  → 监听 ws://127.0.0.1:9443/ws
// 模拟：配对确认、心跳回 pong、转发手机 input、score_ack。
import { WebSocketServer } from 'ws';

const PORT = 9443;
const wss = new WebSocketServer({ port: PORT });
const players = new Map(); // token -> ws

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const token = url.searchParams.get('token') || '';
  const code = url.searchParams.get('code') || '';
  console.log(`[mock-ws] connect role=${url.searchParams.get('role')} code=${code}`);

  // 模拟配对成功
  ws.send(JSON.stringify({ type: 'paired', ok: true, code }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    switch (msg.type) {
      case 'ping':
        ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
        break;
      case 'input':
        // 模拟手机输入转发（真实场景由手柄页 → 后端 → PC）
        console.log(`[mock-ws] input seq=${msg.seq} steer=${msg.steer} tuck=${msg.tuck}`);
        break;
      case 'score':
        // 模拟成绩回执
        setTimeout(() => {
          ws.send(JSON.stringify({
            type: 'score_ack',
            recordId: Math.floor(Math.random() * 1e6),
            best: Math.round(msg.score * 0.98),
            rank: Math.floor(Math.random() * 20) + 1,
          }));
        }, 300);
        break;
      default:
        break;
    }
  });

  ws.on('close', () => {
    console.log('[mock-ws] disconnect');
  });
});

console.log(`[mock-ws] listening on ws://127.0.0.1:${PORT}/ws`);
