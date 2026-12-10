# Google 地圖經 Worker 代理、全行程共用額度：規格（第二版，2026-12-09 投票後）

建議 effort：high（動到 `workers/`、金鑰、同步旗標）。狀態：**已投票（3:0 GO with changes）、Yolin 已說開工；§3 的上游選擇還在等 Yolin**。
起草者：Claude Dispatch 專案的「TripQuest」討論串。第一版草稿在 git 之外、已被本檔取代。
投票：3 個代理（Opus 5.5，獨立、互不知情；用 Opus 而非統籌者的模型是照 Yolin 2026-10-22 的子代理用量規則）。
本檔標 **〔投票〕** 的是三票或兩票指出、已採納的修改；標 **〔對照程式〕** 的是代理對著程式確認過的事實，行號是大約值，動工時自己再核。

依據：
- 盤點與金鑰意見：<https://claude.ai/artifact/BjV4DBgJjHp3XqiYt55amK>
- 條款與 Demo Key 試查：<https://claude.ai/artifact/VKfUvrGU6CvrLowbb9sZQh>

## 1. Yolin 的決定（原話）

- 2026-12-09 08:48：「金鑰的部分我覺得還是只限開行程者可以選擇是否開啟，之後行程中大家都用那個key」
- 2026-12-09 09:48：「乙方案，金鑰管控方式請比照目前已有的Claude 金鑰」
- 2026-12-09 14:02：「大致對，除了旅伴第一次用時不用顯示一次『位置會送到 Google』的告知」
- 2026-12-09 14:17：「同意，開投票並照規劃開工」（第一版範圍＝§7 的四項）
- 2026-12-09 14:41（經統籌轉達）：「先照一做，如果效果不好再嘗試二。因為目前找附近或找景點效果不好，搜景點會跑出同名但不是景點的地方，我認為需要MCP的評論數參考，附近停車場等等的資訊失誤率也很高，且查詢時間長…金鑰的部分我希望簡化，主要控制權還是在開房者上，因為有些家人不懂這些東西，通常一趟行程中只會由年輕人查並安排行程，其他人只會用到查附近及導航」

乙方案＝開行程者把 Google 金鑰交給 Worker，旅伴經 Worker 查 Google，**旅伴拿不到金鑰本身**。

### 1.1 2026-12-09 14:41 之後的修改（Yolin 定，覆蓋投票的部分照下面標）

1. **上游定案＝一**（Places API (New)＋Routes）。轉接層仍隔開，之後效果不好可能試二。（§3 從「等 Yolin」改成已定。）
2. **金鑰簡化、控制權只在開行程者**：
   - a. **沒有另外的「讓旅伴也能用」開關。** 開行程者在地圖加值卡為這趟「開啟」（貼金鑰，或這台已有預設金鑰時按一下開啟）＝全行程共用，一個動作。開啟時才上傳；`adoptDeviceKey` 複製金鑰本身仍不自動上傳。（覆蓋第二版 §5 的開關設計。）
   - b. **只有持管理碼者能關閉、更換、調上限。`DELETE /maps/key` 要管理碼。**（覆蓋投票 2:1 的「任何成員可刪」。）復原路徑只剩：到期自動刪、上游明確回 `API_KEY_INVALID` 自動刪、開行程者到 Google 後台停用金鑰。代價：開行程者手機遺失又沒有管理碼備份時，伺服器上那一份只能等到期（最長 60 天）或到 Google 後台停用金鑰。
   - c. **旅伴端零設定**：看不到金鑰、上限、開關；有開就直接能用，沒開就是現有的免費資料。
   - d. **依角色限制操作（Worker 端檢查，不是只藏按鈕）**：沒有管理碼的請求只能用 `nearby`；`resolve`、`status`、`search` 要帶管理碼才放行。
   - e. 卡上的說明與上限設定盡量少：預設值直接可用，「調整上限」收在次要位置。
3. **第一版範圍加 P4「搜尋景點用 Google 找」**（只有開行程者）：新操作 `search`，回候選的 place ID、名稱、地址、類型、評論數，依評論數排序，幫使用者分辨同名的非景點；評論數只顯示在候選清單、不存。Google 的座標不准寫進景點記錄、不准畫上 OSM 地圖：挑中後存名稱與 place ID，座標用 Google 回的正式名稱與地址去問 Nominatim（現有 `geocode.js` 的路），問不到就是沒有座標的景點（地圖上不畫，導航用 place ID）。評論數（`userRatingCount`）是 Enterprise 欄位，只在 `search` 與 `resolve` 要，`nearby` 不要。
4. **找附近（T1、T2）的順序**：這趟有開且連得上時，Google 結果優先顯示（一次請求），OSM 當退路與離線來源，保留切回 OSM 的按鈕。沒開時行為完全不變。兩者不合併成一張清單、Google 結果不快取、每筆標 Google。兩條路的查詢耗時要實測回報；沒有真金鑰就寫「沒量」，不估。

## 2. 投票結果

| 題目 | A | B | C | 定案 |
|---|---|---|---|---|
| 總評 | GO with changes | GO with changes | GO with changes | 做，照本檔修改 |
| Q1 推翻「金鑰不經 Worker」 | 成立 | 成立 | 成立 | 成立。三票各自檢查過：開行程者裝置代查（離線就斷）、OAuth 短效權杖（refresh token 還是得放伺服器，權限更大）、App Check（文件沒寫支援）都不可行 |
| Q2 存法 | KEK＋D1 可 | 可 | 可 | KEK 加密存 D1，加 AAD 與 KEK 版本欄（§4.1） |
| Q3 管理碼 | 不夠 | 不夠 | 基本夠要補 | 補搶佔與復原（§4.2） |
| Q4 參照網址 | ① | ① | ① | 教學改成只設 API 限制＋每日配額；**不做**由 Worker 偽造 Referer |
| Q5 併現有直連 | 不併 | 不併 | 不併 | 第一版不動 `transit.js`、`places.js` |
| Q6 上限 | 合理 | 架構可、數值重算 | 合理 | 三層保留，每分鐘那層改以「這趟」為單位（§4.3） |

## 3. 上游用哪一組 API（**2026-12-09 14:41 Yolin 定：一**；以下保留當時的比較）

兩票把這條列為阻斷：官方頁寫「You may only use Maps Experience agent tools with an LLM that is compliant with the Google Maps Platform Terms of Service」。
統籌者重讀原文：這句是在限制「搭配哪種 LLM」，同一頁也寫可以直接呼叫 REST 接進自己的 application；但這套工具整個是為 LLM 設計的，
我們是畫面直接查、中間沒有 LLM，**算不算合規屬條款解讀，不自己放寬**。

| 選項 | 上游 | 條款 | 計價（家庭規模都在免費額度內） |
|---|---|---|---|
| 一（建議） | Places API (New)＋Routes API，現有程式已在直連 | 一般 App 用途，沒有疑義 | 取 place ID 免費；`businessStatus` 算 Pro（每月前 5,000 次免費）；營業時間算 Enterprise（每月前 1,000 次免費） |
| 二 | mapstools（就是「地圖 MCP」的 REST） | 有上面那個疑點 | Essentials 每月前 10,000 次免費，試查時就回營業時間與 AI 摘要 |

**所以代理不做成「任意轉發某個工具」，而是做成固定的幾個操作（§4.3）**，上游是哪一組只影響 Worker 裡的轉接函式，客戶端不用跟著改。

## 4. Worker

### 4.1 儲存

新表（**不放 `records`**，`/pull` 結構上讀不到）：

```sql
CREATE TABLE IF NOT EXISTS maps_keys (
  group_id   TEXT NOT NULL,
  trip_id    TEXT NOT NULL,
  enc        TEXT NOT NULL,      -- AES-GCM：iv＋密文（base64）；AAD = group_id|trip_id
  kek_v      INTEGER NOT NULL,   -- 用哪一版 KEK 加密的（之後換 KEK 用）
  mask       TEXT NOT NULL,      -- 遮罩字串（AIza…xxxx），給 /maps/status 顯示用
  owner_hash TEXT NOT NULL,      -- SHA-256(管理碼)
  cap_day    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, trip_id)
);
```

- 〔投票〕AAD 綁 `group_id|trip_id`：密文被搬到別列就解不開。`kek_v` 讓 KEK 可以換。
- KEK：`wrangler secret put MAPS_KEK`，不進 repo、不進 `wrangler.toml`。
- 誠實的限度：`groups.secret` 本來就明文在 D1〔對照程式〕，KEK 與 D1 又在同一個 Cloudflare 帳號。
  加密只擋「D1 匯出檔外流」；真正的防線是 Google 後台的 API 限制＋每日配額（§6）。
- 每個群組最多 20 列〔投票〕（防亂灌）。

### 4.2 端點

共同規矩〔投票，三票都點名〕：
- `/maps/*` **一律先驗群組祕鑰、而且不准建立新群組**。現有 PUT 會走進建群組的分支、未知群組還會先寫一筆 `newgroup` 計數〔對照程式：`worker.mjs` 約 200–212、502 行〕，不能照抄。
- **驗證通過之後**才准寫任何計數；沒通過驗證的請求不碰行程計數器。
- `tripId` 必須是這個群組裡真的存在的行程記錄。
- 金鑰只放上游請求的 `X-Goog-Api-Key` 標頭，永不進網址；所有回應（含最外層 500，現在會原樣回 `e.message`〔約 231 行〕）先洗掉金鑰樣式字串。
- Worker 不 `console.log` 查詢內容、位置、Google 回應。
- `deviceId` 放 JSON body（CORS 現在只允許 `authorization,content-type,x-content-type`〔約 634 行〕，自訂標頭會被預檢擋掉）。

| 端點 | 誰能用 | 做什麼 |
|---|---|---|
| `PUT /maps/key?t=<tripId>` `{key, owner, capDay, endDate}` | 沒有列：任何成員（實際上只有開行程者的卡會送）；已有列：`owner` 要對得上（`timingSafeEqual`），否則 409 | 先用這把金鑰打一次免費的取 ID 查詢確認能用，再加密存。這次測試也算一次、PUT 本身要限流（每群組每分鐘 3 次）。永不回傳金鑰 |
| `PATCH /maps/key?t=` `{owner, capDay?, endDate?}` | 持管理碼者 | 只改上限或到期日，不用重送金鑰〔投票〕 |
| `DELETE /maps/key?t=` `{owner}` | **持管理碼者**（2026-12-09 14:41 Yolin 定，覆蓋投票 2:1 的「任何成員」） | 刪除那一列。管理碼不符 409 |
| `GET /maps/status?t=` | 任何成員 | `{ on, mask, usedToday, capDay, expiresAt }`。`usedToday` 要比對視窗編號，不然會讀到昨天的數字。旅伴的畫面只用 `on`，不顯示其他欄位 |
| `POST /maps/q?t=` `{op, args, deviceId, owner?}` | `nearby`：任何成員；`resolve`／`status`／`search`：要帶對的管理碼（Yolin 定），否則 403 | 固定操作的代理（§4.3） |

- 管理碼：開行程者手機產生的 128-bit 亂數，只存 `tripSecrets`；Worker 只存雜湊。取代不可靠的 `createdByDevice`
  （會同步、可被覆寫；舊行程沒有這欄時 `isTripCreator` 對每個人都回 true〔對照程式：`ai-config.js` 約 65–68 行〕，所以舊行程全家都看得到貼金鑰的畫面——搶佔多半是無心的）。
- 已知後果（要跟 Yolin 講）：任何成員刪掉之後，任何看得到輸入欄的人都能貼自己的金鑰成為新的管理者。花的是他自己的額度，不是開行程者的。
- `expires_at` 由 Worker 夾住：`min(endDate＋3 天, 現在＋60 天)`；沒有或不合法的日期＝現在＋30 天。**不採信客戶端算好的時間戳**。`capDay` 夾在 10～1000。
- 自動刪除：只有上游明確回「金鑰無效」（`API_KEY_INVALID`）才刪。API 沒啟用、帳單、參照網址被擋也會回 403，**那些不准刪**（否則設定錯一次金鑰就不見）；改成把原因洗過後回給客戶端。
- 到期：現有每日 cron（03:00 UTC）加 `sweepMapsKeys` 刪過期列。

### 4.3 固定操作與上限

| `op` | 用途 | 參數（Worker 夾住） | 回給客戶端 |
|---|---|---|---|
| `resolve` | P1 景點配 place ID | 最多 20 個名稱，各帶可選的位置偏好 | 每個名稱的候選：place ID、名稱、地址、評論數（用來挑本尊，不顯示、不存） |
| `status` | P2 歇業與營業時間 | 最多 20 個 place ID | 是否歇業、當週營業時間與例外日、Google 地圖連結 |
| `search` | P4 搜尋景點（只有持管理碼者，Yolin 14:41 加） | 一個關鍵字（≤ 80 字）、可選的位置偏好，最多 10 筆 | 候選：place ID、名稱、地址、類型、評論數；依評論數排序。評論數只顯示在候選清單、不存 |
| `nearby` | T1、T2 找附近 | 類別（白名單：parking、convenience、fuel、hospital、pharmacy、police）、中心、半徑上限 5 公里、最多 5 筆 | 名稱、地址、座標、是否營業中、Google 地圖連結 |

- 回應一律 `cache-control: no-store`；Worker 不快取。
- 上限三層，**計數出錯就擋下、不放行**〔投票，三票都點名：現有 `limited()` 是 `catch { return null }`，約 70 行；那是同步用的取捨，花錢的路不能沿用〕：
  這趟每天 `capDay`（預設 200）、每支裝置每天 50、這趟每分鐘 20。429 的文字依層別寫（現有文字寫死成「同步太頻繁」〔約 72 行〕）。
- 「每天」＝UTC 日，台灣早上 8 點歸零，介面要寫出來。`deviceId` 可偽造，所以「這趟每天」才是真的上限。
- 新的計數種類要讓 `sweepRateLimits` 清得到。
- D1 寫入：一次查詢 3 筆計數寫入；一天 200 次＝600 筆，離每日 10 萬很遠。

## 5. 客戶端

- **一把金鑰、一張卡**（v1.71 才把兩把合成一把，不走回頭路）：沿用現有「地圖加值」卡與 `tripSecrets.mapsKey`。
  ~~卡上多一個開關「讓旅伴也能用」~~（2026-12-09 14:41 Yolin 改：**沒有另外的開關**）——開行程者在卡上為這趟「開啟 Google 地圖（全行程共用）」＝`PUT /maps/key`，一個動作；「關閉」＝帶管理碼的 `DELETE`。旅伴的畫面沒有任何金鑰、上限、開關。
- 〔投票；2026-12-10 Yolin 本人改：建行程頁勾「這趟開啟 Google（全行程共用）」就建好即上傳，複製本身仍不上傳，見 STATUS v1.103.4〕`adoptDeviceKey` 把裝置預設金鑰複製進新行程時**永遠不自動上傳**；上傳只發生在開行程者親手按「開啟」的時候。
- 〔投票〕清除順序：按「🔑 清除」時先 `DELETE` Worker 那一份、成功後才刪本機（否則管理碼先沒了、Worker 上留孤兒）。
  連不上時明講「伺服器上那一份還沒刪到」，不默默只刪本機。`wipeAllTripKeys` 同理。
- 上傳失敗＝沒開成功，畫面停在「沒開」並講原因，不留半套狀態。
- 上限設定收在次要位置（「調整上限」），預設值直接可用（Yolin 14:41）。
- 旅伴怎麼知道有開：行程上一個**全新的**同步欄位（例：`mapsShared`），在 `merge.js` 的 `TRACKED.trip` 自成一組。
  〔對照程式，更正第一版〕`sanitizeF` 從 v1.73.2 起放行不認得的欄位組（上限 8 個），不必改白名單；但 `merge.js` 一動，照 CLAUDE.md 規則 5 仍是 **Worker 先部署**。不准拿既有欄位升級成追蹤組。旗標只是提示，真正的開關是 `/maps/status`。
- **旅伴不顯示任何告知或同意畫面**（Yolin 定）。開行程者卡上現有那句「你查的地點與景點座標會送到 Google」補上「旅伴查的也會」。每筆結果旁本來就要標「Google」（條款）。
- 兩條路的上限各管各的，卡上分開寫：直連（大眾運輸、停車場再查一次，只有開行程者）仍是本機每月 300 次；經代理的是 Worker 的每天上限。
- P1 只由開行程者那台跑一次，結果的 place ID 寫進景點記錄同步出去〔投票：每台各跑會把每裝置每天 50 次用完〕。配對要讓使用者確認、不自動寫入；同名分身取評論數最多的當預選；區域型景點與菜名不硬配。
- Google 的結果只活在當下畫面；**只有 place ID 可以寫進記錄**。座標不准畫到 OSM 地圖上。
- 沒開、額度用完、到期、離線：退回現有免費資料，並講出是哪一種。SOS 頁不准因此空白。
- 單機模式與自架 LAN server 沒有代理：開關不出現，維持現狀。
- 文案：`keyNotice` 的「金鑰只存在這支手機」〔`ai-config.js` 約 71 行〕要改成講實話（開啟 Google 地圖共用時，會加密存一份在同步伺服器）。
- P4 搜尋景點（只有開行程者，Yolin 14:41 加）：候選依評論數排序，評論數只在候選清單顯示；挑中後存名稱與 place ID，座標用 Google 回的正式名稱與地址問 Nominatim，問不到就沒有座標（導航用 place ID）。
- T1、T2：有開且連得上時 Google 結果優先、OSM 當退路與離線來源、保留切回 OSM 的按鈕；不合併清單、不快取、每筆標 Google。

## 6. 金鑰的 Google 後台設定（教學文字要改）

- 經代理的請求不是瀏覽器發的，鎖了「HTTP 參照網址」的金鑰會被拒絕。教學改成：**應用程式限制選「無」、API 限制只勾用得到的幾支、每支 API 的每日配額調低（不低於 App 裡設的每天上限）**。
  現在叫使用者鎖參照網址的三處要改〔對照程式：`ai-config.js` 約 213 行、`transit.js` 約 190 行、`places.js` 的錯誤文字〕。
- 預算警示只會通知、不會停止計費，不能當上限。
- 正式用要 Yolin 開 Google Cloud 專案並綁卡（付費服務，上線前先問）。Demo Key 只能測試。

## 7. 第一版範圍（Yolin 已同意）

P1 景點配 place ID、P2 歇業與打烊提醒、T1 找附近第二意見（停車場、便利商店、加油站）、T2 SOS 醫院藥局警局，
以及 **P4 搜尋景點用 Google 找**（只有開行程者；2026-12-09 14:41 Yolin 加）。
T3（附近餐廳、咖啡）第二版。

## 8. 驗收與部署

- 〔投票，三票都點名〕現有 `secret-leak-test` 跑的是 `python http.server`、同步是單機模式，**根本沒有 Worker**，LAN server 也沒有 `/maps`。
  要另建 Worker 層的測試（直接 import `worker.mjs` 配假的 D1 與假的 `fetch`，或 miniflare；做法由實作者定，定了寫進 STATUS）。
- Worker 測試至少要有：祕鑰不符不碰 `maps_keys` 也不寫計數；不存在的群組不會被建立；白名單外的 `op` 與類別 400；參數被夾住；
  管理碼不符 409；~~任何成員可刪~~ 刪除要管理碼、沒管理碼只能用 nearby（Yolin 14:41 改）；三層上限各自 429 且文字不同；計數出錯時擋下；過期列被 cron 刪；`/pull`、`/maps/status`、`/maps/q`、500 回應都不含金鑰；
  金鑰不出現在上游網址；只有 `API_KEY_INVALID` 會觸發自動刪。每條回歸斷言要有突變證明會紅。
- 客戶端：沒開時零個對 `/maps/*` 的請求；`adoptDeviceKey` 不觸發上傳；清除順序；四種退回情況各有畫面文字。
  `secret-leak-test` 現有斷言不受影響（本機仍留 `mapsKey`）。
- 部署順序：`schema.sql` 加表 → `wrangler secret put MAPS_KEK` → **Worker 先部署** → 客戶端後推。推送照 `safe-push.sh`，**推之前先問 Yolin**。
- 文件一起改：README、`docs/AI_INTEGRATION.md`、`workers/wrangler.toml` 與 `worker.mjs` 檔頭的「不經 Worker」。

## 9. 不在這一版、但投票時看到的既有問題（另案，先問 Yolin）

- `transit.js` 把 Routes 的結果在 IndexedDB 快取 24 小時〔約 144–170 行〕。三票都指出這跟「Google 內容只活在當下畫面」的規矩不一致。
  是否違反 Routes 的條款是推論、沒有查證；要不要拿掉快取（代價：同一天反覆開頁會重複花次數）另外決定。
- 不做旅伴告知：兩票註記「分享位置給家人」有整頁同意、送 Google 卻沒有，前後標準不一。Yolin 已定案，只記錄。

## 10. 待 Yolin 決定

- ~~§3 上游選一或二（建議一）。~~ 2026-12-09 14:41 Yolin 定：一。
- 是否開 Google Cloud 專案並綁卡（上線前）。
- §9 的大眾運輸快取要不要處理。
