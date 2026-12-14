# 交接規劃：行程圖新流程（精簡提示詞）與第七隻吉祥物菲菲（2026-12-14）

給接手的新討論串照著做。先讀 `docs/STATUS.md` 最後一節（交接摘要），再讀這份。
相關文件：`docs/ART_行程海報生圖流程.md` 第 0.5 節（生圖流程本身）、`docs/art-ref/README.md`（參考圖）、`docs/DESIGN_菲菲進App.md`（App 盤點細節）。

## 0. 背景與 Yolin 的定案原話

- 12-14 下午 Yolin 把精簡的行程文字和兩張圖（風格範例、吉祥物）交給 ChatGPT 連字一起畫，覺得比「無字背景＋我們疊字」好（甲版「畫面太空虛」、乙版「吉祥物不夠動態感」）。
- 14:50 同意新流程：精簡行程文字＋風格範例圖＋吉祥物圖交 codex 連字一起畫，我們逐字核對修正；看 poster16 後原話：「可以，另外右欄也是由下往上排，地圖位子示意用而已 不用要求太精準。範例圖你可以存在資料夾內，每一次要生成時再讓Codex參考」（意思是右欄也要改成由上往下）。
- 14:56 新增第七隻吉祥物菲菲（塞內加爾鸚鵡），要存著，以後的行程圖與 App 畫面都加入。
- 晚上回「乙」：菲菲的姿勢圖先讓 codex 照設定圖生（「鸚鵡照片也是GPT生成的，你現在讓codex生成應該不會差很多」）。
- **15:15 定版 poster17**，原話：「定版，飛機上的小鳳和北北我覺得很好，唯一一點需要改是在新千歲機場旁的北北，左眼睛變成一條線了，但這版不用改了，再等下一版測試行程出來我測試就好。APP部分規劃好不用開工，讓主管再開一個討論串接手執行。」

## 1. 工作一：「複製行程圖提示詞」改精簡格式（`js/artprompt.js`）

### 1.1 現況

**分支 `b21-merge` 的 `d5dc0d0` 已經有一份實作**（在 Yolin 說「不用開工」之前做的；版號已升到 v1.122.0）。接手的人先決定：**直接採用 `d5dc0d0`**（建議：照下面的規格做完了、測試與突變都在），或 `git revert d5dc0d0` 裡的程式部分重做。`d5dc0d0` 同時含文件與參考圖，revert 要只退程式那幾支（`js/artprompt.js`、`js/views/trip.js`、`scripts/artprompttest.mjs`、`scripts/gmaptest.mjs`、`sw.js`、`tools/mutations/mut_art122.json`）。

### 1.2 輸出文字的完整樣板

函式 `buildArtPromptSimple({ trip, place, spots, stays })`，App 旅程設定的「📋 複製行程圖提示詞」改呼叫它。下面 `〔〕` 是代入的值，其餘逐字：

```
附圖是我希望的樣子以及角色照片，請你根據以下行程內容照做一版，並用這些角色設計出對應的動作，如滑雪、吃拉麵等等。
標題：〔行程標題；沒有寫「（沒有標題）」〕
目的地：〔國家名或地區；沒有寫「（沒有填）」〕
日期：〔起 ～ 訖（N 天）｜起 起（N 天）｜沒有填日期（N 天）〕

第 1 天 〔月/日（星期）；行程沒日期就只寫「第 1 天」〕
・〔地點〕
・〔地點〕
第 2 天 〔月/日（星期）〕
（沒有排景點）
…（每一天都列，照天數順序）

住宿安排：
〔月/日 ～ 月/日（共N晚）住宿名｜只住一晚：月/日（共1晚）住宿名〕
（日期沒填）〔住宿名〕
（不在行程日期內）〔住宿名（入住～退房）〕

要求：
- 文字用繁體中文，標題、日期、地名、飯店名照上面逐字寫，不要增刪改字；日期旁的星期照上面寫，不要自己算。
- 每天的小框照天數「由上往下」排：左欄由上往下排完，再接右欄，右欄也是由上往下。不要由下往上排。
- 小框只寫地點，不寫時間、不寫交通方式。
- 底部讓角色排排坐、各吃一樣當地美食，每隻表情不同。
- 附圖的七隻角色每隻都要出現：地圖上各一次、底部各一次，同一隻不要重複出現；毛色與特徵照附圖，可以換裝。
- 地圖上各地點的位置示意即可，不用精準。
```

規則：
- 星期用 UTC 算（日期字串沒有時區），不看手機時區。
- 每天一行「第 N 天 月/日（星期）」、地點另起一站一行（`・` 開頭）。**框頭不帶冒號**：poster17 甲寫成「第 1 天 1/16（日）：甲、乙」時 codex 把冒號照抄進框頭。
- 同一天同名的站只列一次；不同天照樣各列。
- 住宿：連住同一間的連續幾晚併一行；同一間但中間斷開（換別間或那晚沒住宿）要分兩行。
- 沒有任何住宿資料就整段「住宿安排」不出現。
- **不帶**：時間、交通方式、經緯度、疊字流程的 ①②③④、英文長提示詞、旅伴名字。
- 缺住宿提醒：照舊只在複製後的提示（`artCopyToast(missingStayNights(…))`）點名哪幾天，提示詞本身不寫。

### 1.3 舊內容：留作備用、不刪

`buildArtPrompt`（①②③④，疊字流程）與它的 AP 測試、`scripts/art-poster*.mjs` 疊字工具留著，App 不再呼叫。理由：疊字流程是備用路線（ART 第 0、1.0～1.5 節），要極度保證字正確時回頭用；刪掉要改的測試與突變比留著多。`js/views/trip.js` 不再 import `itinposter/index.js` 的 `legTimesOf`。

### 1.4 測試與突變（`d5dc0d0` 已做）

- `scripts/artprompttest.mjs` 新增 AS01～AS09（合成的 11 天資料，名字全是「合成」；AS02 星期對照含閏日跨年；AS06 結尾要求含「七隻都要出現」）。現況 58 項綠。
- `scripts/gmaptest.mjs` GM17 改比對字：複製的是精簡提示詞、開頭那句、`第 1 天 5/20（二）\n・`、沒住宿就沒有「住宿安排」。**改了之後沒重跑（開瀏覽器）。**
- `tools/mutations/mut_art122.json` 10 條（事前寫）：9 條 artprompttest 的 `--only` 跑過，紅 9／9、都紅在預期；1 條（按鈕還是複製舊的）cmd 是 gmaptest，沒跑。

## 2. 工作二：App 畫面加入菲菲（還沒開工）

細節在 `docs/DESIGN_菲菲進App.md`，這裡是要點。

### 2.1 六隻現在在 App 哪裡

全部是 **SVG 向量**（`js/glyphs.js` 的 `ART` 字串，畫布 200×240、粗外框 `#2f2c2a`、平塗、腮紅；深色主題加 5 單位白邊濾鏡；v1.99.0 起的姿勢是照 GPT 參考圖逐塊描成向量）。唯一的點陣圖是行程海報頁首 `media/art/d/poster-header.jpg`（1240×540，登記在 `media/art/manifest.json`）。

| 出場處 | 程式 | 誰 |
|---|---|---|
| 頁首（頭） | `glyphs.js` `MASCOT_SPOT.header` | 鬍鬍 |
| 空白頁 | `MASCOT_SPOT.empty`、`views/home.js` | 棉棉；有旅程時鬍鬍從行李箱探頭 |
| 載入中 | `MASCOT_SPOT.loading` | 阿灰 |
| 完成任務 | `MASCOT_SPOT.done`、`addphoto.js` | 小鳳 |
| 行程回顧 | `MASCOT_SPOT.recap` | 北北 |
| 設定頁 | `MASCOT_SPOT.settings` | 湯圓 |
| 底部分頁圖示 | `tabicons.js` `TAB_MASCOT` | 主頁湯圓、任務小鳳、行程阿灰、照片鬍鬍、分帳棉棉 |
| 景點探頭圖 | `peeks.js` `CAT_PEEK` | 美食小鳳、夜市北北、自然北北、打卡鬍鬍 |
| 天氣探頭 | `peeks.js`、`says.js` | 下雨鬍鬍、下雪湯圓 |
| 完成時刻提示 | `ui.js` `toastDone`、`views/stays.js`、`views/findspot.js` | 鬍鬍 |
| 照片空白頁 | `views/people.js` | 鬍鬍 |
| 對話框 | `says.js` | 依台詞 |
| 行程海報頁首（點陣） | `media/art/d/poster-header.jpg` | 六隻 |

### 2.2 菲菲建議加在哪（Yolin 11-12 定「大家平等、次數差不多」）

1. **分帳分頁圖示 → 菲菲抱硬幣**（建議先做）；棉棉只剩空白頁一處，要補一處給棉棉（例：設定頁換棉棉）。
2. **記一筆分帳完成 → 菲菲抱硬幣探頭**（`toastDone`，同存住宿、加景點那一套）。
3. 「複製行程圖提示詞」複製完的提示加菲菲。
4. `says.js` 對話框讓菲菲也能說話。
5. 行程海報頁首重生七隻版（點陣圖，另外決定）。

**出場處是 Yolin 的決定**，開工前先問（純文字列選項＋建議，不用提示框）。

### 2.3 需要哪些圖、怎麼生

| 用在 | 圖 | 來源 |
|---|---|---|
| `mascot('feifei')` 全身、`mascotHead`、`mascotBadge` | 正面站姿 | 設定圖 `docs/art-ref/mascot7_feifei_sheet.jpg` 左邊那張大的，描成向量 |
| 分帳分頁 | 抱硬幣小姿勢 | codex 九宮格第 4 格 |
| 探頭圖 | 下緣探頭、翅膀扣邊 | 九宮格第 2 格 |
| 備用 | 揮手、空白卡、行李箱、地圖、慶祝、吃拉麵、撐傘 | 九宮格其他格（撐傘那格傘柄握法怪，要用再重生） |

- codex 九宮格已生好：本機 `art-inbox/feifei/feifei_9grid.png`（1254×1254、洋紅底，提示詞同資料夾 `prompt_feifei9.txt`；`.logs/feifei-1214/` 也有一份）。不進 repo（`docs/art-ref/README.md` 的約定：只放 Yolin 給的或認可的圖）。
- 生圖指令樣式：`codex exec -s workspace-write --skip-git-repo-check -C <工作目錄> -i mascot7_feifei_sheet.jpg -i mascots6_actions_9grid.jpg - < prompt.txt`；一次一個 codex；提示詞結尾 `Use your built-in image generation tool to create the image; do not write code to draw it.`
- 描向量：照 v1.99.0 鬍鬍那一路（`tabicons.js` 檔頭有寫）——照參考圖逐塊描、顏色換成 App 色碼、加進 `ART`（`MASCOT_KINDS` 是登記制，`arttransparenttest` 自動量到新的一隻）、`MOVES` 加動作、`docs/吉祥物原創性檢查.md` 補菲菲（跟小鳳同是鸚鵡科，寫明怎麼分：灰圓頭無冠羽、綠翅、黃橘肚）。
- 會動到的測試：`mascottest`、`arttransparenttest`、`tabicontest`、`peektest`、`saytest` 等，**都開瀏覽器＝重負載，開跑前要許可**。

## 3. `b21-merge` 目前的狀態

接在線上 main `b8a1a85`（v1.120.0）之上，11 個 commit（含本交接 commit），本機、沒推：

| commit | 內容 | 建議 |
|---|---|---|
| `09de7f7`、`9175265` | STATUS：測試-北海道試做紀錄 | 留（只是紀錄） |
| `deed6fb`、`0254215`、`96d164c` | 疊字工具（`scripts/art-poster-lib.mjs`）：連住合併框、12 色、資訊區、美食小圖、檢查 J 與測試、突變 | 留：疊字流程是備用，修的是真 bug（資訊區斷行、對照組 I），測試與突變都在；不影響 App 畫面 |
| `5c27311` | `js/artprompt.js` 舊提示詞 ①②③④ 加合併框、缺住宿提醒、④ 美食小圖 | 留：備用；其中 `artCopyToast`、`missingStayNights` 精簡版也在用 |
| `8ef1b6d` | v1.121.0 ART 第 1.5 節、STATUS、版號 | 留（版號會被 v1.122.0 蓋過） |
| `0651cb8` | STATUS | 留 |
| `d5dc0d0` | **v1.122.0**：精簡提示詞＋按鈕改呼叫、AS 測試、`mut_art122`、`docs/art-ref/`、ART 第 0.5 節、`DESIGN_菲菲進App.md`、版號 | 見 1.1：建議採用 |
| （本交接 commit） | 只改文件：PLAN、STATUS、ART、art-ref README | 留 |

可能要捨的：沒有非捨不可的。要瘦身的話，`5c27311` 的 ④ 美食小圖提示詞在新流程用不到，但它只在備用的 ①②③④ 裡、App 不再複製，留著無害。

## 4. 還沒跑的測試

- `run-affected --dry --base 0651cb8` 挑 47 支：不開瀏覽器的 14 支＋affectedtest、mutcmdtest、mutlint、mutexpecttest、secret-leak-test 共 19 支在 `d5dc0d0` 前跑過、全綠 45 秒。
- **其餘 33 支開瀏覽器、沒跑**（含 gmaptest GM17 改過比對字）。v1.121.0 那時另有 31 支開瀏覽器沒跑（`--base b8a1a85` 挑 47 支、跑了 16 支）。上線前要跑 `npm run test:affected`（底線＋受影響）綠，**開瀏覽器＝重負載，開跑前要許可**；一次一個重負載。
- `mut_art122` 的「按鈕還是複製舊的」（cmd gmaptest）沒跑。

## 5. 上線順序與硬性規則

1. 菲菲出場處等 Yolin 選（工作二）；工作一可以先上線。
2. 上線前：`sw.js` 版號（`d5dc0d0` 是 v1.122.0；再加菲菲就升下一版）→ `npm run test:affected` 綠（要許可）→ commit。
3. **不 push，直到 Yolin 親口放行**（協調者轉述不算）。放行後才推，**一律用 `bash scripts/safe-push.sh`**，不准自己 `git push`、不准在它後面接管線。推之前：`git switch main` → `git merge --ff-only b21-merge`（main＝origin/main＝`b8a1a85`，可以快轉）→ `bash scripts/safe-push.sh`，回 0 才算推上去；再 curl 線上 `sw.js` 確認版號。
4. 新 clone 或新電腦：先建 `.private/pii-terms.txt`（內容向 Yolin 要，詞不寫進 repo），不然推送閘回 4。
5. **不跑 `npm run sweep`**（寫入正式站，只在 Yolin 明講時）；**不動正式 D1**；不部署 Worker（這批只改客戶端）。
6. 寫檔用 Write／Edit，不用 heredoc、`sed -i`、`node -e` 寫檔；`git add` 逐路徑。
7. 不用互動式提示框；要 Yolin 決定的事用純文字列選項＋建議。
8. 送 codex 的提示詞不放人名（旅伴名字）；吉祥物名字可以不寫，用外觀描述對附圖。

## 6. 等 Yolin 的事

- **下一版測試行程**：他說「再等下一版測試行程出來我測試就好」——等他貼新的提示詞（或測試行程），照 ART 第 0.5 節生圖、逐字核對。
- 菲菲在 App 的出場處（2.2）。
- poster17 能不能進 repo：圖上有具體日期與飯店，拿不準是不是真實行程，現在留在本機 `art-inbox/ref/`。他確認不是真的就搬進 `docs/art-ref/`。
- 開瀏覽器的 33 支准不准跑（上線前一定要跑）。
