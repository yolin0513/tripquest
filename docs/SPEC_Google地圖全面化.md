# Google 地圖全面化：規格（第二版，2026-12-11 投票後）

## ★★ Yolin 的決定（2026-12-11 15:27、15:32；優先於下面兩節）

- **A＝Y1～Y4 同意**：第二把金鑰（Maps JavaScript API、鎖網址）會到旅伴手機上；CSP 放寬（`'unsafe-eval'`、`blob:`、`worker-src blob:`、`frame-src *.google.com`）；設定頁一行「使用 Google 地圖」＋條款連結、不跳窗；Google 座標存在每台手機 30 天（不同步、不備份、到期重取）。
- **B＝乙（三件線上風險）**：「拿 Google 店名去查免費地圖」隨換地圖自然消失（有開 Google 的行程不再畫免費地圖）；「依評論數重排」與「Google 店名存成景點名」**照現在**——Yolin 知道風險、接受（最壞是金鑰被停用），是他知情後的決定。所以 Y5（改存搜尋字）、Y8（先出小修版）**不做**。
- **C5＝交通時間存約略值**：自動查一次後，存「方式＋四捨五入到 5 分鐘的時間」當這趟自己的估計，顯示「約」、可以手改、之後不每次重查；每段算一次查詢。四捨五入不會讓它變成合乎條款，跟 B 乙同一類，是知情後的決定（我 15:3x 的回報講明了，Yolin 可回「C5 不存」改成每次重查）。
- **C6＝沒開 Google 的行程照現在**（免費地圖）。
- **C7（15:32）＝生圖不進 App**：App 只做「📋 複製行程圖提示詞」（無字背景提示詞＋疊字用資料表），Yolin 貼到討論串，由 Claude 在電腦上用 codex 生圖、疊字。e2、e3 不做。隱私放寬：景點名（含自己打的）、住宿名、日期都可送，人名不送。流程寫在 `docs/ART_行程海報生圖流程.md` 第 1.0 節。Y9「只用景點庫名稱」因此作廢。

### v1.112.0 實際的做法（跟上面兩節不同的地方）

- **「有開 Google 的行程」**＝`mapsShared` 為真，**或任何一站有 Google 地點**（`googlePlaceId`）。後者讓「共用關了、到期了」的行程照樣不退回免費地圖（投票：退路只有清單）。判斷在 `js/gtrip.js` 的 `isGoogleTrip`。
- **底圖**：`js/gmapengine.js` 用 Maps JS 的 `Map`＋`OverlayView`（只拿投影），圖釘、標籤、回放照舊是我們自己的 DOM。**沒用 AdvancedMarker，所以不需要 Map ID**（Google Cloud 少一步）。
- **第二把金鑰**：Worker `PUT／DELETE／GET /maps/jskey`，存在新表 `maps_jskeys`（AES-GCM，AAD 加 `|js`，跟代理那把的密文不能互換）；GET 任何成員可拿、要代理那一列還在且沒到期；代理那一列被刪（關閉、到期、金鑰失效、cron）就一起刪。這是 `/maps` 唯一不洗金鑰樣式的回應（`jsKeyJson`）。開行程者這台貼的時候擋掉「跟代理同一把」。
- **座標**：Worker 新操作 `coords`（Place Details 只取 `id,location`＝Essentials），任何成員可用、每個 ID 算一次這趟每天的額度；客戶端 `js/gcoords.js` 存 localStorage `tripquest.gcoord`，30 天到期。
- **退路**：沒網路、沒設第二把、共用沒開／關了／到期、額度用完、載不起來 → 只列站名（`listOnly`），不畫免費地圖、也不畫示意圖。
- **還沒做**：`plan.js` 的時刻鏈與排順序仍用 OSRM（下一版「自動帶交通時間」一起換）；`gm_authFailure`（金鑰被 Google 拒）只在真的 Maps JS 才會觸發，測試的假載入器測不到（推論）。

## ★ 投票後修正（優先於下文；投票紀錄 `docs/VOTE_20261211_Google地圖全面化.md`）

3 個代理（Opus 5.5，已驗證）沒有一票否決方向，但指出第一版漏了好幾件會推翻 Yolin 12-09 決定的事，也有幾件事實寫錯。下文保留第一版原樣，衝突時照本節。

**事實更正**：
- 大眾運輸的 24 小時快取 12-11 已經拿掉（`transit.js` 94～96 行），§1.3 第 2 條與 D5 作廢。
- `search` 是 Text Search **Enterprise**（每月前 1,000 次免費，之後 US$35／千次），不是 Pro；`recommend` 是 Nearby Search Enterprise。
- 路線的 polyline 不算 Pro。
- 天沒有收合；總覽地圖每次畫頁都建一次；`fillLegMinutes` 每天都跑。§5「只查展開那天」不成立。
- `plan.js` 的時刻鏈、排順序、時間衝突用 OSRM 矩陣，有開 Google 的行程這頁也要改。
- P4 搜尋旅伴也能用（v1.104 起）。
- CSP 不只加一個網域：官方範例要 `'unsafe-eval'`、`blob:`、`worker-src blob:`、`frame-src *.google.com`。
- 參照網址要寫到 `/tripquest/*`；AdvancedMarker 要 Map ID（推論）。

**投票改掉的設計**：
- **v1.112 換地圖**：有 place ID 的站要同版改用 Google 座標；沒有 place ID 的站不畫、只列清單（不把 Nominatim 座標畫上 Google 地圖）。
- **開過 Google 的行程不能退回 OSM**：到期、額度用完、被關掉都不行，退路只有清單。
- **座標**：每台自己用 place ID 取，只存本機，不同步、不進備份、30 天到期刪掉（2:1 同步，分歧採保守）。
- **§1.2 待投票的六列**：全部保守。
  - 示意圖不畫；
  - 海報不放 Google 算的時間；
  - 天氣、回顧影片用景點庫座標或照片 GPS；
  - 分享與備份只帶 place ID；
  - 退回 Overpass 時只用自己的 GPS 當中心。
- **第 5 點**：
  - 大眾運輸對應到 `train` 或 `bus` 要定；
  - 「最快」排除 `car`，或改用當天的預設方式；
  - 預選的方式要使用者按過才寫入；
  - 記憶體快取放模組層；
  - **現有上限（這趟每天 200、每支裝置每天 50）一定會撞到，要另外計數或調高**。
- **e1**：提示詞只用**對得上景點庫的名稱**，使用者自己打的不送（ART 4.5、4.9）。App 自動組提示詞屬 ART 4.1 第 3 件，要 Yolin 決定。

**費用重算**（一趟 5 天、4 人、25 站；推論）：
- 地圖載入約 800 次（整頁重畫也算，第一版低估一半）；
- 車程每次開頁重查約 1,500 次；
- 搜尋約 50 次（Enterprise）；
- 座標每台各取，約 200 次。
- 家庭規模全部在免費額度內，**多花 0 元**。
- 免費額度用完的最壞情況：約 US$5.6＋7.5＋1.75＋1 ≈ **US$16**（約台幣 500 元）。

**線上已經有、跟換不換地圖無關的三件條款風險**（建議先修）：
1. P4 把 Google 的名稱加市町村送去 Nominatim（`findspot.js` 約 492～499 行），查到的座標記成 osm，其實是依 Google 內容查的（3.2.3(a)、(c)）。
2. Google 結果依評論數重排，景點庫同名項排到 Google 前面（3.2.3(g)「不准修改搜尋結果」，保守看）。
3. Google 的名稱存進景點名（3.2.3(a)(iii)）。

**要 Yolin 決定的**（取代第 8 節）：
- **Y1**：第二把金鑰會到旅伴手機上，推翻 12-09「旅伴拿不到金鑰」。
- **Y2**：CSP 要加 `'unsafe-eval'` 等，放寬目前保護金鑰的防線。
- **Y3**：條款要求在 App 條款裡寫明用了 Google、事先告知會收集什麼，推翻「旅伴不顯示任何告知」。
- **Y4**：Google 座標存在每台手機 30 天，推翻 12-09「只有 place ID 可以寫進記錄」。
- **Y5**：名稱改成「存使用者打的搜尋字，Google 的名稱只在連線時即時顯示」（三票提的丁）。
- **Y6**：車程分鐘數不存、每次重查，另外計數。
- **Y7**：沒開 Google 的行程照現在。
- **Y8**：上面三件線上風險要不要先修。
- **Y9**：e1 只用景點庫名稱、App 自動組提示詞。

---

（以下是第一版，投票前）

# Google 地圖全面化：規格草案（2026-12-11 晚，投票前）

**來源**：Yolin 2026-12-11 下午提的第 5、6 點與兩次追問，由協調者轉來。原話照錄：
- 13:58「5.加入景點及安排時可以透過Google map自動帶出建議的交通方式及時間嗎？ 6.加入景點後有先說有座標 有些說找不到地點，有些有任務、有些需要再去設定頁按補齊，搞得太亂了，能不能不要免費資料庫了？一率走Google 資料」
- 14:03「5同意自動查一次，顯示最快的方式和時間，你可以手動改掉 6乙，請評估一趟旅程會多多少費用?」（6乙＝App 內的地圖整個換成 Google 地圖）
- 14:06～14:14 問到生圖：「改用GOOGLE地圖後對於輸出提示詞給codex產出精美的行程圖是否更有利?」「大概流程是有關寫提示詞配上像"北海道"地點、吉祥物圖片讓codex產出乾淨的精美圖片後再由你貼上景點等文字」「好，一起評估」

**本檔的狀態**：只是規格，還沒寫程式。要先經 3 代理投票，再請 Yolin 決定第 8 節列的事。

**前一版說錯的地方**：我之前提的 6甲（「存 Google 座標、拿掉 OSM」）違反條款，已經撤回。原因有兩個：Google 座標最多只能存 30 天（附錄 A 第 4、5 條），而且 Places 與 Routes 的內容不准跟非 Google 的地圖一起用（附錄 A 第 2、3、8 條）。

**相關文件**：
- `docs/SPEC_Google地圖代理.md`：Worker 代理、金鑰、上限。本檔沿用那一版的做法，那份的決定本檔一律不推翻。
- `docs/ART_行程海報生圖流程.md`：生圖。第 7 節的 e 是在那份第 4 節之上再評估。

條款原文、網址與讀取日期都在附錄 A。凡是寫「條款解讀」的地方，都照前一份規格的規矩：**不自己放寬，交給投票與 Yolin**。

---

## 0. 結論先講

1. **Routes 的內容（每段車程幾分鐘）不能放在畫著 OSM 地圖的畫面上**（附錄 A 第 3 條）。現在的行程分頁同時有 OSM 地圖與每站的到達時間，所以：
   - 有開 Google 的行程，第 5 點不能比第 6乙 先上；最晚要同一版上。
   - 版本順序因此是：Maps JS 換地圖 → 第 5 點 → 第 6 點的介面。
2. **一趟會多花多少（Yolin 問的）**：家庭規模（每月幾趟、每趟 4 人左右），全部落在每月免費額度內，多花 **US$0**。
   - 免費額度用完之後才開始算錢。以每趟 5 天、4 人、25 站估：
     - 地圖載入約 400 次 × US$7／千次 ≈ US$2.8；
     - 車程查詢約 150 次 × US$5／千次 ≈ US$0.75；
     - 補座標約 25 次 × US$5／千次 ≈ US$0.13。
   - 合計**一趟最多約 US$3.7（約台幣 120 元）**。計算見第 5 節，次數是推論。
3. **改用 Google 之後，生圖並不會更有利**。條款不准拿 Google 的內容去「產生內容」，也不准存到服務以外（附錄 A 第 8 條 a、c）。
   - 名稱、類型、車程寫進生圖提示詞都在這個範圍內；條款裡唯一的 AI 例外（第 10 節）只適用 Maps Experience Agent Tools，我們沒用。
   - 建議：提示詞只用行程自己的資料，也就是使用者確認過的名稱、他設定的目的地、天數、他選的交通方式。
   - 第 7 節建議 e2：App 產生提示詞，Yolin 自己去 Codex／ChatGPT 生圖，再把背景上傳，由 App 疊字。

---

## 1. 現況盤點（讀程式得到的，實測讀過）

### 1.1 座標從哪來

`spot.lat/lng` 有三種來源，記在 `geoSrc`：
- 景點資料庫 `db`：我們自己的資料；
- 維基 `wiki`；
- Nominatim `osm`。

用 Google 搜尋挑中的景點，只存 `googlePlaceId`，座標照舊去問 Nominatim（`findspot.js` 約 566 行；前一份規格 §5 P4）。

### 1.2 誰在讀景點的座標

（`grep -rl "\.lat\b" js`，32 個檔，以下挑跟景點有關的）

| 讀的地方 | 用途 | 換成 Google 座標以後（條款解讀） |
|---|---|---|
| `realmap.js`、`overmap.js`、`tilemap.js` | OSM 圖磚＋圖釘（每天、總覽、回放） | 不能畫在 OSM 上（附錄 A 第 2、8e 條）→ 要改成 Maps JS |
| `daymap.js` | 示意圖（沒網路時的退路）、回放 | 示意圖本身算不算「地圖」？**待投票**。保守的做法是不畫 |
| `route.js` | 拿座標去問 OSRM（OpenStreetMap 的路線服務）算車程，也算直線距離 | 送到非 Google 的服務＝「在服務以外使用」（第 8a 條）→ 要改成問 Routes |
| `itinposter/index.js` | 用 OSRM 矩陣算海報上的「約幾點到」、天氣 | 同上；而且海報匯出成 PNG／PDF，是把 Routes 的內容存到服務以外（第 8a 條）。**待投票** |
| `weather.js`／`views/weather.js` | 景點座標的平均送到 Open-Meteo | 送 Google 座標到第三方：**待投票** |
| `nearby.js`、`views/nearby.js`、`views/sos.js` | 以景點或自己的位置當中心，問 Overpass／Google | 用自己的 GPS 當中心不受影響；用景點座標當中心則**待投票** |
| `geocode.js` `locateSpot`、`fillTripCoords` | 找座標、補齊、重新定位的候選 | 第 6 點要拿掉的那一條路 |
| `memory.js`、`trailer.js`、`recap.js` | 回顧影片的路線、總里程 | 影片是匯出檔，把 Google 座標畫進去＝存到服務以外，而且「依 Google 內容產生內容」（第 8a、8c 條）。**待投票** |
| `share.js` | 分享連結與備份把座標帶出去 | 帶出去的是 Google 座標＝轉分享（第 8a 條 i「reshare」）。**待投票** |
| `maps.js` | 組「用 Google 地圖導航」的連結 | 有 place ID 就用 place ID，不用座標（已經這樣做） |
| `quests/generate.js` | 景點資料庫的座標帶進任務 | 景點資料庫是自己的資料，不受影響 |

**任務打卡沒有用座標算距離**：`haversine` 的呼叫點只有 geocode、nearby、pos、recap、route，沒有一支是任務打卡。所以第 8c 條 iv 的例子（拿 Places 座標做「點是否落在範圍裡」的分析）目前碰不到。這點是讀程式得到的，**實測**。

### 1.3 已經存在、跟條款可能衝突的地方（不在這一版，列給 Yolin）

1. **名稱**：P4 用 Google 搜尋挑中的景點，把 Google 的名稱寫進景點的 `name`。第 8a 條 iii 寫「不准複製並儲存店家名稱」。第 6 點會讓這變成常態，**要決定**（第 8 節 D4）。
2. **大眾運輸的快取**：`transit.js` 把 Routes 的結果在 IndexedDB 存 24 小時。前一份規格 §9 已經列過，還沒決定。
   - 這些結果顯示在「調整行程」頁（`plan.js` 約 722 行），那一頁沒有 OSM 地圖，所以不碰第 3 條；只有快取的問題。

### 1.4 CSP 與 service worker

（讀 `index.html`、`sw.js`，實測讀過）
- **CSP**：`script-src 'self'`。Maps JS 要從 `maps.googleapis.com` 載程式，所以要加上這個網域；Google 文件還列了 `maps.gstatic.com` 等，**推論、沒核對**。
  - `img-src https:` 與 `connect-src https:` 本來就放行。
  - `style-src` 本來就有 `'unsafe-inline'`。
- **service worker**：只快取 `tile.openstreetmap.org`（獨立的 `TILE_CACHE`）。跨網域的請求一律直接走網路，不進快取（約 202 行），所以 Google 的程式與圖磚本來就不會被存。這正好符合第 8a 條 i「不准預先抓、不准存」。

---

## 2. a：地圖換成 Maps JavaScript API

### 2.1 範圍

| 畫面 | 現在 | 換成 |
|---|---|---|
| 每天的路線圖與回放（`realmap.js`＋`daymap.js` 的 `dayPlayer`） | OSM 圖磚＋SVG 圖釘＋直線虛線；回放時游標沿直線走 | Google 地圖＋AdvancedMarker；站與站之間先維持直線虛線（Polyline）。要不要畫真的路線（Routes 的 polyline，算 Pro 以上，推論）另外決定 |
| 總覽（`overmap.js`） | 同上，每天一種顏色 | 同上 |
| 找附近（T1、T2）、SOS | 清單＋Google 地圖連結 | 清單不變。要不要加一張小地圖：建議**不加**，次數會多出來 |
| 行程海報的路線圖 | 示意的路，不照真的方位，也不用地圖 | 不換。海報本來就不是地圖，問題在時間怎麼來，見 §1.2 |
| 重新定位的候選（`spot.js`） | Nominatim 的候選清單 | 改用 Google 的 `search`，挑中的存 place ID |

### 2.2 有開 Google 與沒開的行程

- 有開（開行程者在卡上按了「開啟 Google 地圖」）：照本節。
- 沒開：**完全照現在**，還是 OSM＋Nominatim＋OSRM。兩條路並存，見第 8 節 D3。

### 2.3 離線

- Google 的圖磚不准預先抓、不准存（第 8a 條 i、ii）。離線時就沒有地圖，改顯示「目前沒有網路，地圖要連上網才看得到」，下面照樣列出當天的站名與時間。
- 示意圖要不要保留，**待投票**：
  - 保守的解讀：Google 座標畫成示意圖也算「非 Google 的地圖」，所以不畫，只留清單。
  - 寬鬆的解讀：示意圖不是地圖，可以畫。
  - 我的建議是保守。

### 2.4 金鑰

- 現在代理用的金鑰，應用程式限制是「無」（前一份規格 §6：代理的請求不是瀏覽器發的）。這把**不能**給瀏覽器用。
- Maps JS 一定要在瀏覽器裡帶金鑰，看得到就等於公開。所以要**第二把金鑰**：
  - 應用程式限制：HTTP 參照網址，只放 App 的網址（GitHub Pages 那個網域）；
  - API 限制：只勾 Maps JavaScript API。
- **金鑰怎麼發到旅伴手機，兩個選項（待投票）**：
  - **甲**：Worker 存這把金鑰，跟代理那把一樣綁在這趟。旅伴拿行程的身分向 Worker 要，Worker 回給他（`GET /maps/jskey?t=`）。
    - 好處：旅伴零設定（前一份規格 1.1c）。開行程者在卡上多貼一次。
    - 缺點：金鑰會到所有旅伴手機上。這把鎖了網址與 API，被拿走也只能在我們的網域載地圖，風險推論是低。
  - **乙**：寫死在 App 裡，由 Yolin 一人出這把。
    - 好處：最簡單。
    - 缺點：所有行程的地圖次數都算 Yolin 的，而且推翻「每個建立者用自己的金鑰」（AI_INTEGRATION 第二輪）。
  - 建議甲。
- **Yolin（或開行程者）要在 Google Cloud 做的步驟**（甲）：
  1. Google Cloud 主控台 →「API 和服務」→「程式庫」→ 啟用「Maps JavaScript API」。
  2. 「憑證」→「建立憑證」→「API 金鑰」。
  3. 打開這把新金鑰：
     - 「應用程式限制」選「網站」，新增 App 的網址（例：`https://<帳號>.github.io/*`）；
     - 「API 限制」選「限制金鑰」，只勾「Maps JavaScript API」→ 儲存。
  4. 「配額與系統限制」→「Maps JavaScript API」→ 把每天的載入次數上限調低，例如每天 500。
  5. App 的「Google 地圖」卡上貼這把（跟代理那把分開兩格）。
- 預算警示只會寄信、不會停止計費，不能當上限用（前一份規格 §6）。

### 2.5 測試

- 不准用真的金鑰。照 `__TQ_TILE_URL` 的慣例，加 `window.__TQ_GMAPS_LOADER`：測試時換成假的 `google.maps`，記下畫了哪些 marker 與 polyline、載入了幾次。
- 突變照慣例事前寫，例如「沒開的行程也載 Google」「離線時畫示意圖」「Google 座標畫上 OSM」。

---

## 3. b：第 5 點，自動帶出交通方式與時間

### 3.1 流程（Yolin：「自動查一次，顯示最快的方式和時間，你可以手動改掉」）

- **何時查**：加入一站、或重排之後，對「前一站 → 這一站」這一段查一次。有異動的段才查，其他段不重查。
- **新的 Worker 操作**：`legs`。
  - 輸入：起點與終點的 place ID（沒有 place ID 的那一站不查，那一段照現在留白，寫「這站沒有 Google 地點，查不到車程」）。
  - 出發時間取當天預定的時間（沒有就不帶）。
  - Worker 對同一段問三種：走路、開車、大眾運輸，各一次 `computeRoutes`。回最快的那一種與分鐘數，另外兩種也回，讓使用者改的時候看得到。
  - 一段算 3 次。
- **計次**：
  - 三種都只用基本功能（不帶 `TRAFFIC_AWARE`），算 **Compute Routes Essentials**（每月前 10,000 次免費）。
  - 大眾運輸算哪一級，官方頁沒寫明，**推論**是 Essentials：頁面上 Pro 的觸發條件只列了 `TRAFFIC_AWARE`。
  - 走代理的每天上限（前一份規格 §4.3）一起算。
- **使用者改**：沿用現在的「怎麼去」選單（`legs.js` 的 `legMode`＋`legFrom`）。自動帶入的方式先選好，使用者改了就照他的。
  - 「最快」的定義：分鐘數最少。走路超過 30 分鐘就不當最快（推論、可調），免得建議長輩走 40 分鐘。

### 3.2 怎麼存才在條款內（待投票，也要 Yolin 決定，第 8 節 D2）

Routes 的內容，條款只准存經緯度 30 天與 place ID（附錄 A 第 3、6 條）。分鐘數不在可以存的範圍內。

- **甲（建議）**：只存**方式**，也就是 `legMode`。這是使用者的選擇，自動帶入只是預選。
  - 分鐘數不存，每次打開畫面重查。
  - 同一頁、同一次開啟留在記憶體裡（「只活在當下畫面」，跟前一份規格 §5 相同）。
  - 代價：每次開行程分頁都會重查有方式的那幾段，次數會多。估算見第 5 節。
- **乙**：方式與分鐘數都存，分鐘數標成「使用者確認過的」。
  - 條款沒有這種例外。地址驗證那一節有「換成使用者確認或修正的資料」，但只適用 Address Validation API。**不建議**。
- **丙**：分鐘數由使用者自己打，Google 只當參考、顯示在旁邊不存。
  - 使用者多一步，跟「自動」的要求不合。

### 3.3 跟現在的估時怎麼並存

- 現在走路與開車的估時來自 OSRM（`route.js`）。有開 Google 的行程，把 Google 座標送去 OSRM 屬於第 8a 條，所以改成全部問 Routes。
- 沒開的行程照現在。

---

## 4. c：第 6 點，加入之後只有一種狀態

### 4.1 有開 Google 的行程

- 加入景點只走 Google 的 `search`。挑中之後：
  - 存 place ID 與名稱（名稱見 D4）；
  - 座標用 Place Details 取，存 30 天（附錄 A 第 4 條）。
- 畫面上只說一句：「已加入『某某』」。拿掉：
  - 「有座標」；
  - 「找不到地點」；
  - 設定頁的「補齊」（`trip.js` 約 2242 行，重新產生任務）；
  - 調整行程頁的「📍 自動找出景點位置」（`plan.js` 約 98 行）。
- **座標 30 天到期**：在景點記錄裡存 `gcoordAt`（取座標的日期）。
  - 打開行程時發現超過 25 天，就用 place ID 重取。Place Details 只取 `location` 這個欄位，算 Place Details Essentials，每月前 10,000 次免費（實測讀過官方的欄位表）。
  - 到期還沒重取（例如離線）就把座標清掉，不留舊的。
  - 重取由誰做：只由開行程者那台做，結果同步出去（跟前一份規格 P1 同一個理由：每台各取，會把每裝置的上限用完）。**待投票**。旅伴那台各自取，比較符合「只活在當下」，但次數 ×4。
- **任務在背景產生**：加入之後馬上產生，不再等座標或補齊。
  - 景點資料庫的任務照舊。
  - 不在景點資料庫的，產生通用任務，也就是現在沒有座標時的那種。

### 4.2 Nominatim、Overpass、景點資料庫怎麼處理

- **Nominatim**：有開的行程不再用。沒開的行程照舊。
- **Overpass**（找附近）：前一份規格 T1、T2 的決定是「Google 優先、OSM 當退路與離線來源，保留切回 OSM 的按鈕」，維持不變。
  - 但 OSM 的點如果要畫在 Google 地圖上，屬於第 8e 條 iii「把 Google 地圖連到非 Google 的地圖內容」。**待投票**。現在找附近沒有地圖，所以不碰。
- **景點資料庫**：自己的資料，留著。
  - 搜尋時照舊並列在 Google 結果下面。挑景點資料庫的就存它的座標（不受 30 天限制）。有對到 place ID 就一起存。
  - 自己的座標畫在 Google 地圖上，算「自己的內容」，推論可以。

### 4.3 沒開 Google 的行程

完全照現在，包括 Nominatim、補齊、「有座標」這些字。Yolin 的話是「一率走Google 資料」，但「沒開」就代表沒有金鑰可以用。選項見第 8 節 D3。

---

## 5. 一趟多花多少（Yolin 14:03 問的）

**假設**（推論，可以改）：每趟 5 天、4 人、25 站，每天約 5 站。單價來自官方定價頁（附錄 A 第 9 條，實測讀過）。

| 項目 | SKU | 一趟約幾次（推論） | 每月免費 | 超過之後的單價 |
|---|---|---|---|---|
| 地圖載入 | Dynamic Maps | 4 人 ×（行前約 30 次＋旅途中約 50 次）≈ **320～400** | 10,000 | US$7／千次 |
| 第 5 點的車程，§3.2 甲（每次開頁重查） | Compute Routes Essentials | 加入與重排：25 段 × 3 種 × 約 2 輪 ≈ 150。開頁重查：每天的頁 4 人 × 約 10 次 × 5 段 ≈ 200／天，一趟約 **1,000～1,200** | 10,000 | US$5／千次 |
| 第 5 點的車程，§3.2 乙（存下來） | 同上 | 約 **150** | 10,000 | US$5／千次 |
| 座標 30 天重取 | Place Details Essentials | 25 站 × 行前與旅途約 2 次 ≈ **50** | 10,000 | US$5／千次（推論，跟 Essentials 同價位，沒核對） |
| 加入景點的搜尋 | Text Search Pro（現在的 `search` 帶位置） | 約 **50** | 5,000 | 前一份規格已在用 |

- **結論**：家庭規模每月一兩趟，全部在免費額度內，**多花 US$0**。
- **最壞的情況**（免費額度被別的事用完）：
  - 甲：約 US$2.8＋6＋0.25 ≈ **US$9**；
  - 乙：約 US$2.8＋0.75＋0.25 ≈ **US$3.8**。
- §3.2 甲比較貴，次數主要來自「開頁就重查」。降次數的辦法：只查畫面上展開的那天（路線圖預設收起、每天預設收起本來就是這樣），而且同一次開啟只查一次。

---

## 6. d：版本切法與舊資料

| 版本 | 內容 | 要不要先部署 Worker |
|---|---|---|
| v1.112 | 有開的行程，地圖換成 Maps JS（§2）。第二把金鑰的儲存與發放（`/maps/jskey`）。CSP 加上 Google 的網域 | **要**（新端點） |
| v1.113 | 第 5 點：`legs` 操作、自動帶入方式（§3） | **要**（新操作、新上限） |
| v1.114 | 第 6 點的介面：只有一種狀態、座標 30 天重取、背景產生任務（§4） | 看重取由誰做；Worker 只是轉送的話，**不用** |
| v1.115 | 生圖 e2（§7） | 不用 |

- **舊資料**：已經存的 `geoSrc` 為 osm 或 wiki 的座標，是 OSM 與維基的資料，不是 Google 的，條款上可以留。
  - 但這些點如果要畫在 Google 地圖上，屬於「非 Google 的地圖內容」放在 Google 地圖上。**待投票**。
  - 處理辦法：有 place ID 的，第一次打開時改用 Google 座標；沒有 place ID 的，跑一次前一份規格的 P1 配對（要使用者確認）。
- **正式機 D1 一筆都不動**。要改舊行程的資料，先問 Yolin（CLAUDE.md 授權邊界）。改動是使用者在 App 裡按確認之後，經同步寫回去，不由我們直接改資料庫。
- `merge.js` 要加 `gcoordAt` 這組欄位的話：Worker 先部署（CLAUDE.md 規則 5）。

---

## 7. e：生圖流程搬進 App

**背景**：11 月的丙方案（`docs/ART_行程海報生圖流程.md`）是：
1. 生一張沒有字的水彩背景、一張吉祥物九宮格；
2. 切圖、去背、改色；
3. 從行程資料疊字，字一定要對。

### e1：產生提示詞

- **條款**：
  - 把 Google 的名稱、類型、車程寫進提示詞，是把 Google 的內容拿到服務以外去產生內容（第 8a 條 i、第 8c 條）。
  - 條款裡唯一准許 AI 用 Google 內容的是第 10 節「Maps Experience Agent Tools」，我們沒有用（附錄 A 第 7 條）。
  - **沒有任何一條明文准許**。所以照「不自己放寬」，結論是不行。
  - 不是引用第 8c 條 vii（那條講的是訓練模型），而是引用第 8a 條 i 與第 8c 條本文。
- **替代做法（建議）**：提示詞只用行程自己的資料：
  - 使用者確認過的景點名（使用者自己打的，或 D4 決定可以存的名稱）；
  - 他設定的目的地國家或地區（例「北海道」）；
  - 季節或月份、天數；
  - 他選的交通方式（沒有分鐘數）。
- 這跟 ART 檔 4.5 節「只送什麼、不送什麼」一致。
- 所以「改用 Google 對生圖更有利嗎」的答案是：**沒有更有利**。比較有利的只有一件事：名字比較正確，因為使用者挑的是本尊。
- **工作量**：小。填空函式加測試，加一個「複製提示詞」按鈕。
  - 突變：「提示詞帶進 Google 的類型」必須紅。
- **風險**：低。

### e2：上傳背景，App 疊字

- 使用者在 Codex／ChatGPT 生好背景，在海報頁按「用自己的背景」上傳。App 用 `js/itinposter` 的 `layout.js` 與 `draw.js` 疊字。
- **能不能重用**：大部分可以。字、框、吉祥物（`peekFlat`）本來就照行程資料畫。差別是背景從程式畫的紙紋換成上傳的圖。
- ART 檔 4.3 節的四件事還沒有解法，要先選做法：
  - **模型不一定照提示詞留空白**：框與文字一律放在不透明的卡片上，不依賴背景留的空位。
  - **站與路線放哪**：App 版不在背景上畫站點，每天的資訊只放在框裡。
  - 對比照 B18 逐點量。
- **工作量**：中。上傳、裁成 2:3、存在手機（IndexedDB，不同步）、版面多一種模式、測試。
- **風險**：中。背景畫了字或角色畫錯，App 判斷不了，只能給使用者看預覽、讓他重傳。

### e3：全自動，Worker 呼叫生圖 API

- **費用**（ART 檔 4.4 節，功能研究報告 2026-11-16 的數字，推論）：
  - 方圖一張約 US$0.025～0.21；一趟 2～6 張，約 US$0.05～1.3，沒算輸入費。
  - 直式 1024×1536 的價格沒查證。
- **要 Yolin 決定的**（ART 檔 4.8 節）：
  - 誰付、誰註冊 OpenAI 帳號；
  - 金鑰放 Worker 還是建立者自己的；
  - 推翻兩個已經投過票的決議（AI_INTEGRATION 第二輪「Worker 退出 AI 路徑」、「混合快取不每趟生成」）；
  - 同不同意把景點名送到 OpenAI。
- **工作量**：大。Worker 端點、計量、切圖與去背改寫成瀏覽器版、預覽與重生、失敗時退回原本的海報。
- **風險**：高。要付費，畫錯沒辦法自動判斷。

### 建議

先做 e1＋e2，約 v1.115。e3 等 e2 用過幾趟、Yolin 覺得值得再談。

---

## 8. 要 Yolin 決定的（投票後再整理成選項）

- **D1 第二把金鑰怎麼給旅伴**：甲＝Worker 存、發給這趟的成員（建議）；乙＝App 寫死、Yolin 出。
- **D2 第 5 點的分鐘數存不存**：甲＝不存，每次開頁重查（建議，條款最穩，最壞一趟約 US$9）；乙＝存（條款沒有依據）；丙＝使用者自己打。
- **D3 沒開 Google 的行程**：
  - 甲＝照現在，保留 OSM、Nominatim、補齊（建議）；
  - 乙＝規定一定要開 Google 才能排行程；
  - 丙＝由 Yolin 出一把共用的，所有行程預設開。
- **D4 Google 的名稱能不能存進景點名**：條款第 8a 條 iii 寫不准存店家名稱。
  - 甲＝存使用者看過、可以改的名字，當成使用者的資料。這是現在的做法，條款解讀有風險。
  - 乙＝不存，每次用 place ID 取名稱，要花次數，離線就沒有名字。
  - 丙＝讓使用者確認或改過名字才存。
- **D5 已經存在的大眾運輸 24 小時快取**（前一份規格 §9）：要不要一起拿掉。

## 9. 投票要回答的題目

| 題 | 問題 |
|---|---|
| Q1 | §0 第 1 點的版本順序（地圖先於第 5 點）對不對？有沒有更好的切法？ |
| Q2 | §1.2 表中每一列「待投票」的條款解讀：示意圖、海報時間、天氣、影片、分享、找附近中心，各自要不要改？ |
| Q3 | §2.3 離線：只留清單，還是保留示意圖？ |
| Q4 | §2.4 金鑰甲或乙？Yolin 的步驟有沒有漏？ |
| Q5 | §3 `legs` 的設計：一段 3 次 `computeRoutes`，還是用 Route Matrix；走路 30 分鐘的門檻；D2 怎麼選？ |
| Q6 | §4.1 座標 30 天重取：開行程者那台取後同步，還是每台各取？同步座標本身算不算「存」？ |
| Q7 | §5 的估算有沒有低估？特別是地圖載入的次數。 |
| Q8 | §7 e1 的條款結論（不准把 Google 的名稱、類型、車程寫進提示詞）對不對？建議 e1＋e2 先做，同不同意？ |
| Q9 | 有沒有漏掉會讓整個方向不成立的東西？ |

---

## 附錄 A：條款原文（2026-12-11 用內建瀏覽器讀取官方頁面）

網址：
- 服務條款（Terms of Service）：<https://cloud.google.com/maps-platform/terms>
- 各服務專屬條款（Service Specific Terms）：<https://cloud.google.com/maps-platform/terms/maps-service-terms>
- 定價：<https://developers.google.com/maps/billing-and-pricing/pricing>
- Routes 計費：<https://developers.google.com/maps/documentation/routes/usage-and-billing>
- Places 欄位與 SKU：<https://developers.google.com/maps/documentation/places/web-service/data-fields>

以下每條只摘短句；完整的條文請看原頁。

1. **ID 可以存**（Service Specific Terms 第 3 節）：「Customer may cache (a) place_id from Places API, Directions API, Geolocation API and Routes API」。
2. **Places 不准跟非 Google 的地圖一起用**（第 15.2 節）：「Customer must not use Google Maps Content from the Places API in conjunction with a non-Google map.」
3. **Routes 不准跟非 Google 的地圖一起用**（第 20.2 節）：「Customer must not use Google Maps Content from the Routes API in conjunction with a non-Google map.」第 20.1 節則准許「without a corresponding Google Map」，也就是沒有地圖的畫面可以用。
4. **Places 的座標最多存 30 天**（第 15.3 節）：「temporarily cache latitude and longitude values from the Places API for up to 30 consecutive calendar days」。
5. **Routes 的座標最多存 30 天**（第 20.3 節）：同樣是 30 天，只限經緯度。
6. **其他內容一律不准存**（Terms of Service 3.2.3(b)）：「Customer will not cache Google Maps Content except as expressly permitted under the Maps Service Specific Terms.」
7. **AI 的例外只給 Maps Experience Agent Tools**（Service Specific Terms 第 10.2 節）：「As a limited exception: 10.2.1 to the prohibition on using Google Maps Content to create content」。這條只適用 Maps Experience Agent Tools 產生的 Grounded Output。
8. **Terms of Service 3.2.3 濫用限制**：
   - (a) 不准刮取資料：「will not export, extract, or otherwise scrape Google Maps Content for use outside the Services」。例子：
     - (i)「pre-fetch, index, store, reshare, or rehost」；
     - (ii) 大量下載圖磚、路線等；
     - (iii)「copy and save business names, addresses, or user reviews」。
   - (c) 不准依 Google 內容產生內容：「will not create content based on Google Maps Content」。例子：
     - (iv) 拿 Places 座標做「點是否落在範圍裡」的分析；
     - (vi) 把車程轉成語音；
     - (vii) 拿來訓練或改進 AI 模型。
   - (e) 不准跟非 Google 的地圖一起用：「will not use the Google Maps Core Services with or near a non-Google Map」。例子：
     - (i) 把 Places 內容畫在非 Google 的地圖上；
     - (iii)「link a Google Map to non-Google Maps Content or a non-Google Map」。
9. **定價**（定價頁，每月免費額度，之後每千次的單價）：
   - Dynamic Maps：10,000 次，US$7；
   - Compute Routes Essentials：10,000 次，US$5；
   - Compute Routes Pro：5,000 次，US$10；
   - Compute Routes Enterprise：1,000 次，US$15。
   - Routes 計費頁寫明「Pro：使用進階功能（例如 TRAFFIC_AWARE…）」；大眾運輸沒列在 Pro 的觸發條件裡。
   - Places 欄位表：`location` 屬於 Place Details Essentials，但用 Text Search 取就算 Pro。
