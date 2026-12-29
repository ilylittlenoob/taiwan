# 用 Blender 和 Claude Code 改車

四台原創車（夜刃、赤雷、風城、玄武）不是手動拉出來的，是 Python 腳本叫 Blender 做的。
你只要跟 Claude Code 說想改什麼，它改腳本、重建模型、渲染圖片給你看。你也可以自己打開來看或改。

## 一、在自己的電腦準備（只做一次，以 Windows 為例）

1. 安裝 [Blender](https://www.blender.org/download/)（腳本是用 5.3 做的）、[Node.js](https://nodejs.org/) LTS、[Git](https://git-scm.com/)。
2. 安裝 Claude Code：到 <https://code.claude.com/docs> 照說明安裝桌面版或指令版。
3. 開 PowerShell，下載專案：

   ```powershell
   git clone https://github.com/ilylittlenoob/taiwan.git
   cd taiwan
   npm install
   ```

4. 告訴專案 Blender 在哪裡（資料夾的版本號照你裝的改）：

   ```powershell
   $env:BLENDER = "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"
   ```

   這一行只對目前的視窗有效，關掉重開要再打一次。

## 二、請 Claude Code 改

在 `taiwan` 資料夾開 Claude Code，直接用中文說。說得越具體越好：

| 不好改的說法 | 好改的說法 |
|---|---|
| 夜刃再帥一點 | 夜刃的車尾降低 3 公分，尾燈改成一整條，中間斷開 10 公分 |
| 玄武怪怪的 | 玄武的車頂燈排太高，往下 4 公分，燈從 8 顆改成 6 顆 |
| 內裝不好看 | 風城的儀表台從米色改成深綠，座椅格紋的橘色變細 |

最後加一句：「改完渲染 front34、rear34、cabin 給我看，我確認後再重建四級模型並跑 scan-cars。」

也可以直接貼截圖，用小畫家圈出要改的地方。

## 三、自己動手

看渲染圖（約一兩分鐘；`--draft` 是快速版，拿掉就是正式版）：

```powershell
& $env:BLENDER -b -P tools/blender/gale.py -- --lod 1 --draft --shots renders --views front34,cabin
```

可以用的角度：`front34 front side rear34 rear top low high`（外觀）、`cabin cabin_wide cabin_seat`（車內）。

存成 Blender 檔，打開來轉著看：

```powershell
& $env:BLENDER -b -P tools/blender/gale.py -- --lod 1 --blend gale.blend
& $env:BLENDER gale.blend
```

在 Blender 裡：滑鼠中鍵拖曳是旋轉，Shift＋中鍵是平移，滾輪是縮放，點零件後按數字鍵盤的「.」會對準它，按 `Z` 選「材質預覽」看顏色。

> 直接在 Blender 裡改形狀不會存回腳本，下次重建就不見了。看到想改的地方，把零件名稱（右上角清單有）和要改多少告訴 Claude Code，由它改腳本。

放進遊戲並檢查：

```powershell
node tools/build-car.mjs gale      # 重建四級模型
npm run scan-cars                  # 穿模檢查，紅色要是 0
npm run dev                        # 打開 http://localhost:5173 ，到車庫選車
```

## 四、想改的東西在哪裡

| 想改 | 檔案 | 找什麼 |
|---|---|---|
| 車身線條 | `tools/blender/<車>.py`（夜刃是 `yoruha_body.py`） | `SPEC` 的 `lines`：每條線是 (前後, 左右, 高度) 的點，單位公尺 |
| 顏色、材質 | 同一個檔案最後面 | `THEME`；車漆的選項在 `src/vehicle/cars/<車>.ts` 的 `paints` |
| 車燈、尾翼、保險桿 | 同上 | `lights`、`trim`、`bumpers` |
| 內裝 | 同上（夜刃是 `yoruha_cabin.py`） | `cabin` |
| 馬力、重量、操控 | `src/vehicle/cars/<車>.ts` | 改完要跑 `npm test` |
| 儀表螢幕的畫面 | `src/ui/headunit/carScreens.ts`、`pano.ts` | |
