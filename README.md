# 桌寵 DeskPet

放自己的圖片 / GIF / Live2D 當桌面寵物，會跟著滑鼠、對鍵盤有反應。Windows / macOS 都能用（Electron）。

## 功能（參考 Bongo Cat、Shimeji、Neko、Live2D 桌寵的常見玩法）

| 類型 | 內容 |
|---|---|
| 自訂角色 | 圖片 / GIF / APNG / WebP；Live2D（Cubism 3/4/5 的 `.model3.json`）；沒放素材時有內建小貓 |
| 跟隨滑鼠 | 身體傾斜擺動、面向滑鼠（左右翻轉）、Live2D 眼睛與頭轉向、追著游標跑（Neko） |
| 鍵盤反應 | 任何程式裡敲鍵盤都會觸發（全域）；「按鍵」與「按鍵（輪流）」交替，像 Bongo Cat 左右手；可替特定按鍵設專屬動作 |
| 狀態 | 待機、摸摸、點擊、拖曳、按鍵、走路、睡覺；每個狀態可放專屬素材，沒放的會用程式動畫補上（彈跳、搖擺、呼吸） |
| 行為 | 閒置後睡覺、隨機走動、放開後掉到工作列（重力）、滾輪縮放 |
| 對話 | 氣泡、時段問候、自訂台詞、定時提醒（喝水 / 休息） |
| 桌面整合 | 透明無邊框、永遠置頂、只有點到角色才互動（透明處滑鼠穿過去）、純裝飾穿透模式、系統匣、開機啟動、換螢幕自動回到可見範圍 |

## 執行

**電腦有 Node.js（22 以上）：**

```
npm install
npm start
```

**電腦沒有 Node.js → 用 GitHub 自動打包成 .exe：**

1. 建一個 GitHub repo，把整個資料夾（包含 `.github`）上傳。
2. 到 repo 的 Actions → Build Windows app → Run workflow。
3. 跑完後在該次執行頁面最下方的 Artifacts 下載 `DeskPet`，裡面有安裝版（Setup）和免安裝版（Portable）。

## 使用

- 左鍵拖曳移動、點一下互動、滾輪縮放、右鍵開選單。
- 系統匣圖示：點一下開設定，右鍵看選單（隱藏 / 穿透 / 結束）。
- **設定 → 動作素材**：替各狀態選檔案。只放「待機」一張圖就能動。點擊用的 GIF 會剛好播完一次。
- **設定 → Live2D**：選模型資料夾裡的 `.model3.json`，程式會把用到的檔案複製到自己的資料夾（原檔可以刪）。在「事件對應」指定動作組和表情。
- **設定 → 按鍵規則**：新增 → 按下要指定的鍵 → 選素材（圖片模式）或動作 / 表情（Live2D）。
- 素材與設定都存在使用者資料夾（設定 → 系統 → 開啟資料夾）。

## Live2D 核心元件

Live2D 官方授權不允許隨專案散布 Cubism Core，所以第一次切到 Live2D 模式時，程式會從官方網址
`https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js` 下載一次並快取（需要網路）。
離線的話可以自己把這個檔案放進資料夾的 `assets/vendor/`。模型本身的使用範圍請依模型作者的授權。
目前不支援舊版 Cubism 2 模型（`.model.json`）。

## 隱私

全域按鍵偵測（uiohook-napi）只把「按了哪個鍵的編號」傳給寵物視窗來觸發動畫，不記錄、不儲存、不上傳。
除了下載 Live2D 核心元件，程式不會連網。

## 疑難排解

- 背景變成黑色：顯示卡驅動問題，試試 `npx electron . --disable-gpu`。
- macOS 按鍵沒反應：系統設定 → 隱私權與安全性 → 輔助使用，允許本程式。
- 點寵物沒反應：設定 → 系統 → 關掉「只有點到角色才有反應」。
- 本機執行 `npm run dist` 出現 symbolic link 錯誤：開啟 Windows 的「開發人員模式」，或改用上面的 GitHub 打包。
- 右鍵選單打不開：改用系統匣圖示的選單。

## 專案結構

```
main/main.js       視窗、游標 / 拖曳 / 追逐 / 走動 / 重力 / 睡眠主迴圈、全域按鍵、素材匯入、系統匣
main/preload.js    安全橋接（contextIsolation）
main/lib.js        設定預設值、GIF 長度解析、Live2D 檔案清單
renderer/pet.*     寵物視窗：狀態機、命中測試、跟隨、Live2D、氣泡
renderer/settings.* 設定視窗
scripts/vendor.js  安裝後把 PixiJS / pixi-live2d-display 複製到 renderer/vendor
```
