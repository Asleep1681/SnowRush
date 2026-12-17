package com.snowrush.domain;

import java.time.LocalDateTime;

public class GameRecord {
    private Long id;
    private Long userId;
    private String mode;
    private int score;
    private long timeMs;
    private int distanceM;
    private int coins;
    private LocalDateTime createdAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public String getMode() { return mode; }
    public void setMode(String mode) { this.mode = mode; }
    public int getScore() { return score; }
    public void setScore(int score) { this.score = score; }
    public long getTimeMs() { return timeMs; }
    public void setTimeMs(long timeMs) { this.timeMs = timeMs; }
    public int getDistanceM() { return distanceM; }
    public void setDistanceM(int distanceM) { this.distanceM = distanceM; }
    public int getCoins() { return coins; }
    public void setCoins(int coins) { this.coins = coins; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
}
