package com.snowrush.domain;

import java.time.LocalDateTime;

/**
 * 一场完赛的 HexGL 竞速记录。
 * 排行榜按 total_ms 升序；最快单圈、极速、氮气带次数与碰撞次数用于结算展示。
 */
public class RaceRecord {
    private Long id;
    private Long userId;
    private String mode;
    private long totalMs;
    private long bestLapMs;
    private int laps;
    private int topSpeedKph;
    private int boostCount;
    private int collisions;
    private LocalDateTime createdAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public String getMode() { return mode; }
    public void setMode(String mode) { this.mode = mode; }
    public long getTotalMs() { return totalMs; }
    public void setTotalMs(long totalMs) { this.totalMs = totalMs; }
    public long getBestLapMs() { return bestLapMs; }
    public void setBestLapMs(long bestLapMs) { this.bestLapMs = bestLapMs; }
    public int getLaps() { return laps; }
    public void setLaps(int laps) { this.laps = laps; }
    public int getTopSpeedKph() { return topSpeedKph; }
    public void setTopSpeedKph(int topSpeedKph) { this.topSpeedKph = topSpeedKph; }
    public int getBoostCount() { return boostCount; }
    public void setBoostCount(int boostCount) { this.boostCount = boostCount; }
    public int getCollisions() { return collisions; }
    public void setCollisions(int collisions) { this.collisions = collisions; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
}
