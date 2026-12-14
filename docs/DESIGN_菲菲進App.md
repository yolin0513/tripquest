# 第七隻吉祥物「菲菲」進 App：盤點與建議（v1.122.0，2026-12-14）

**狀態：只盤點、建議，App 程式沒動。** 依據：Yolin 12-14 14:56 新增菲菲（塞內加爾鸚鵡），要在以後的行程圖與 App 畫面加入；設定圖 `docs/art-ref/mascot7_feifei_sheet.jpg`（Yolin 給的原圖）。Yolin 12-14 晚上回「乙」：先讓 codex 照設定圖生姿勢圖，不等他另傳原圖。

## 一、六隻現在在 App 的哪裡（讀程式，2026-12-14 `b21-merge`）

App 裡的吉祥物**全部是 SVG 向量**（程式碼裡的座標字串），不是點陣圖：粗深色外框 `#2f2c2a`、平塗上色、腮紅，畫布 200×240；深色主題另加 5 單位白邊濾鏡。後期的姿勢（v1.99.0 起）是照 GPT 生的參考圖逐塊描成向量、顏色換成 App 的色碼。

| 出場處 | 檔案 | 哪一隻 | 形式 |
|---|---|---|---|
| 頁首標題左邊（只有頭） | `js/glyphs.js` `MASCOT_SPOT.header`、`mascotHead()` | 鬍鬍 | 全身圖裁頭 |
| 空白頁「還沒有旅程」 | `MASCOT_SPOT.empty`、`js/views/home.js` | 棉棉（圖載不到時）；有旅程時鬍鬍從行李箱探頭 | 全身 `mascot()`、探頭圖 |
| 載入中 | `MASCOT_SPOT.loading` | 阿灰（望遠鏡） | 全身 |
| 完成任務慶祝 | `MASCOT_SPOT.done`、`js/addphoto.js` | 小鳳 | 全身、探頭 |
| 行程回顧標題 | `MASCOT_SPOT.recap` | 北北 | 全身 |
| 設定頁「關於」 | `MASCOT_SPOT.settings` | 湯圓 | 全身 |
| 底部五個分頁圖示 | `js/tabicons.js` `TAB_MASCOT` | 主頁湯圓、任務小鳳、行程阿灰、照片鬍鬍、分帳棉棉 | 圓形徽章裡的小姿勢 |
| 景點探頭圖（依類型） | `js/peeks.js` `CAT_PEEK` | 美食小鳳、夜市北北、自然北北、打卡鬍鬍 | 探頭圖（扣在照片上緣） |
| 天氣探頭 | `js/peeks.js`、`js/says.js` | 下雨鬍鬍撐傘、下雪湯圓踩雪板 | 探頭圖 |
| 完成時刻提示 | `js/ui.js` `toastDone`、`js/views/stays.js`、`js/views/findspot.js` | 存住宿鬍鬍（行李箱）、加景點鬍鬍（地圖） | 探頭圖 |
| 照片空白頁 | `js/views/people.js` | 鬍鬍揮手 | 探頭圖 |
| 對話框說話的那隻 | `js/says.js` | 依台詞 | 全身縮小 |
| 行程海報頁首 | `media/art/d/poster-header.jpg`（登記在 `media/art/manifest.json`） | 六隻 | **點陣圖**（ChatGPT 生、Yolin 手動操作） |

鬍鬍出場最多（他是主角）；棉棉只有空白頁與分帳分頁兩處，出場最少。

## 二、菲菲可以加在哪（建議）

Yolin 11-12 定「大家平等、次數差不多」，所以菲菲要分到自己的位置，而不是七隻一起擠。建議（由小到大）：

1. **分帳分頁圖示換成菲菲抱硬幣**（棉棉保留空白頁）——**建議先做這個**：分頁天天看得到、只要一個小姿勢；棉棉目前只有兩處，換掉一處後剩一處，要再補一處給棉棉（例如設定頁換棉棉、湯圓保留主頁分頁）。
2. **新的完成時刻**：記一筆分帳完成 → 菲菲抱硬幣探頭（`toastDone`，跟存住宿、加景點同一套）。
3. **行程圖相關**：「複製行程圖提示詞」複製完的提示加菲菲（她本來就是從行程圖加進來的）。
4. **對話框台詞**：`says.js` 讓菲菲也能當說話的那隻。
5. **行程海報頁首**（點陣圖）：要重生一張七隻的頁首，走 ART_生圖素材 第 7b 節那一路（ChatGPT、Yolin 手動）或 codex，另外決定。

## 三、需要哪些圖

| 用在 | 要的圖 | 來源 |
|---|---|---|
| 全身 `mascot('feifei')`、頭 `mascotHead`、徽章 `mascotBadge` | 正面站姿向量（200×240 畫布） | 設定圖左邊那張大的正面站姿，直接描成向量 |
| 分帳分頁 | 抱硬幣的小姿勢向量 | codex 姿勢圖第 4 格 |
| 探頭圖（完成時刻） | 從下緣探頭、翅膀扣邊 | codex 姿勢圖第 2 格 |
| 其他（揮手、拿卡片、拖行李、看地圖、慶祝、吃麵、撐傘） | 備用 | codex 姿勢圖其餘格 |

codex 姿勢圖：`.logs/feifei-1214/feifei_9grid.png`（不進 repo；照 `docs/art-ref/README.md` 的約定，codex 延伸生的圖不放進 `docs/art-ref/`）。提示詞 `prompt_feifei9.txt` 同一個資料夾。

## 四、為什麼這一版不動手

- 加一隻不是加一張圖：要描向量（`glyphs.js` 的 `ART`）、加動作（`MOVES`）、決定出場處（`MASCOT_SPOT`／`TAB_MASCOT`，牽涉「平等」的重新分配，是 Yolin 的決定）、補原創性檢查（`docs/吉祥物原創性檢查.md`，鸚鵡跟小鳳同是鸚鵡科，要寫明兩隻怎麼分）。
- 會動到的測試（`mascottest`、`arttransparenttest`、`tabicontest`、`peektest`、`saytest` 等）都開瀏覽器，屬重負載，要許可才跑；`arttransparenttest` 的母體是 `MASCOT_KINDS`（登記制），新加一隻會自動被量。
- 所以先交盤點、建議與姿勢圖，等 Yolin 選出場處再開一版做。

## 五、等 Yolin 決定

- 菲菲先放哪裡：建議第 1 項（分帳分頁抱硬幣）＋第 2 項（記帳完成探頭）；棉棉補哪一處。
- 姿勢圖（`feifei_9grid.png`）的樣子可不可以當描向量的依據。
