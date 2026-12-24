// 旧单人竞速 PC 端网关：手机热点抖动后必须自动重连并恢复 paired。
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = 0;
    FakeWebSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(obj) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
  send(text) {
    this.sent.push(text);
  }
  serverClose() {
    this.readyState = 3;
    this.onclose?.({});
  }
  close() {
    this.closed += 1;
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({});
  }
}

test('PC 单人网关自动重连：保留配对码与 token，重连后恢复 paired；手动 close 不再重连', async () => {
  FakeWebSocket.instances = [];
  const originalLocation = globalThis.location;
  const originalStorage = globalThis.localStorage;
  const originalWebSocket = globalThis.WebSocket;
  globalThis.location = new URL('https://localhost:8443/');
  globalThis.localStorage = { getItem: (key) => (key === 'snow_rush_token' ? 'test-jwt' : null) };
  globalThis.WebSocket = FakeWebSocket;
  const { NetClient } = await import('../src/net/ws.js');
  const { CONFIG } = await import('../src/config.js');
  const oldBase = CONFIG.net.reconnectBaseMs;
  const oldMax = CONFIG.net.reconnectMaxMs;
  CONFIG.net.reconnectBaseMs = 100;
  CONFIG.net.reconnectMaxMs = 200;
  try {
    const statuses = [];
    const net = new NetClient(() => {}, (status) => statuses.push(status));
    net.connect({ role: 'player', code: '6941' });
    assert.equal(FakeWebSocket.instances.length, 1);
    const first = FakeWebSocket.instances[0];
    assert.match(first.url, /role=player/);
    assert.match(first.url, /code=6941/);
    assert.match(first.url, /token=test-jwt/);
    first.open();
    first.receive({ type: 'paired', ok: true, code: '6941' });
    assert.equal(net.connected, true);
    assert.equal(net.paired, true);
    assert.ok(statuses.includes('paired'));

    // 模拟旧配对 10 分钟到期/手机热点抖动导致链路被断开。
    first.serverClose();
    assert.equal(net.connected, false);
    assert.equal(net.paired, false);
    assert.ok(statuses.includes('closed'));
    assert.ok(statuses.includes('reconnecting'));
    assert.equal(FakeWebSocket.instances.length, 1, '必须先退避，不能同步风暴重连');
    await sleep(150);
    assert.equal(FakeWebSocket.instances.length, 2);
    const second = FakeWebSocket.instances[1];
    assert.equal(second.url, first.url, '重连必须继续使用同一配对码与 token');
    second.open();
    second.receive({ type: 'paired', ok: true, code: '6941' });
    assert.equal(net.paired, true, '电脑端恢复到可转发手柄输入状态');

    net.close();
    const countAfterClose = FakeWebSocket.instances.length;
    await sleep(100);
    assert.equal(FakeWebSocket.instances.length, countAfterClose, '主动关闭后不得后台重连');
  } finally {
    CONFIG.net.reconnectBaseMs = oldBase;
    CONFIG.net.reconnectMaxMs = oldMax;
    if (originalLocation === undefined) delete globalThis.location; else globalThis.location = originalLocation;
    if (originalStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = originalStorage;
    if (originalWebSocket === undefined) delete globalThis.WebSocket; else globalThis.WebSocket = originalWebSocket;
  }
});
