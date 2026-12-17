-- 初始化数据：默认管理员账号（首次启动后请立即在管理端修改密码）
-- password_hash 由 BCrypt(cost=10) 生成，明文为 admin123（仅演示用；首次登录后请立即修改）
INSERT INTO admin_user (username, password_hash)
SELECT 'admin', '$2a$10$pb7JgpS./FF1jj19ge2hyeQR2rcu0jO.0sspFAOdaL3.0HsrCrB/q'
WHERE NOT EXISTS (SELECT 1 FROM admin_user WHERE username = 'admin');
