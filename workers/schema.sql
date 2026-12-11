-- TripQuest 同步伺服器 D1 schema
-- 執行：wrangler d1 execute tripquest --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS groups (
  id         TEXT PRIMARY KEY,
  secret     TEXT NOT NULL,          -- 128-bit 邀請祕鑰（hex）
  seq        INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS records (
  group_id   TEXT NOT NULL,
  id         TEXT NOT NULL,
  seq        INTEGER NOT NULL,       -- 伺服器指派的單調序號（同步游標）
  type       TEXT,
  updated_at INTEGER,
  device_id  TEXT,
  json       TEXT NOT NULL,
  PRIMARY KEY (group_id, id)
);

CREATE INDEX IF NOT EXISTS idx_records_group_seq ON records (group_id, seq);

-- 限流計數（v1.65）。固定視窗：k = 用途:對象、win = 視窗編號、n = 這個視窗內的次數。
-- 用 D1 而不是 Workers 的 Rate Limiting 綁定 —— 實測那個綁定在這個方案上不會計數
-- （40 次以上呼叫、額度 5/10 秒，永遠回 success:true）。
-- 地圖代理的金鑰（docs/SPEC_Google地圖代理.md §4.1）。刻意**不放 records**：/pull 結構上讀不到。
-- enc：AES-GCM 的 iv（12 位元組）＋密文，base64；AAD = group_id|trip_id；kek_v：用哪一版 MAPS_KEK 加密。
-- 管理碼只存雜湊；expires_at 由 Worker 夾住；每日 cron 刪過期列（worker.mjs 的 sweepMapsKeys）。
CREATE TABLE IF NOT EXISTS maps_keys (
  group_id   TEXT NOT NULL,
  trip_id    TEXT NOT NULL,
  enc        TEXT NOT NULL,
  kek_v      INTEGER NOT NULL,
  mask       TEXT NOT NULL,
  owner_hash TEXT NOT NULL,
  cap_day    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, trip_id)
);

-- v1.112（SPEC_Google地圖全面化 第二版；Yolin 2026-12-11 15:27 A 同意）：第二把金鑰，只給「瀏覽器畫 Google 地圖」用
-- （Maps JavaScript API，限制網址與 API）。一定會到旅伴的手機上（瀏覽器要帶著它載地圖）——所以跟代理那把分開存；
-- 生命週期跟著 maps_keys 那一列：那一列被刪（關閉、到期、金鑰失效）就一起刪。
CREATE TABLE IF NOT EXISTS maps_jskeys (
  group_id   TEXT NOT NULL,
  trip_id    TEXT NOT NULL,
  enc        TEXT NOT NULL,
  kek_v      INTEGER NOT NULL,
  mask       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, trip_id)
);

CREATE TABLE IF NOT EXISTS rl (
  k   TEXT PRIMARY KEY,
  n   INTEGER NOT NULL,
  win INTEGER NOT NULL
);
