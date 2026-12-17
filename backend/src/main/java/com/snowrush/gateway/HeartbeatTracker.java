package com.snowrush.gateway;

import io.netty.channel.Channel;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 心跳状态跟踪（跨通道共享）：channel -> 最近一次收到消息的时间戳。
 * 由 GatewayServer 的定时任务统一扫描超时通道。
 */
public class HeartbeatTracker {

    private final Map<Channel, Long> lastActivity = new ConcurrentHashMap<>();

    public void touch(Channel ch) {
        lastActivity.put(ch, System.currentTimeMillis());
    }

    public void remove(Channel ch) {
        lastActivity.remove(ch);
    }

    public Map<Channel, Long> snapshot() {
        return lastActivity;
    }
}
