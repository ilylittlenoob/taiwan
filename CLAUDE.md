# 台灣山路 Taiwan Mountain Roads

3D 瀏覽器駕駛遊戲。Vite + TypeScript + Three.js，物理用 Rapier，後製用 postprocessing。
介面文字與註解使用繁體中文；識別字用英文。

## 指令

- `npm run dev`：開發伺服器（http://localhost:5173）
- `npm test`：Vitest。包含無畫面的物理模擬：自動駕駛會用真正的車輛物理從鳶峰開到武嶺
- `npm run build`：型別檢查 + 打包
- `npm run package`：產生給別人玩的 `release/台灣山路/` 與 zip（啟動檔與說明在 `tools/release/`；瀏覽器不能直接開 index.html，要經由內附的本機伺服器）
- 推上 GitHub 的 `main` 後，`.github/workflows/pages.yml` 會跑測試、打包並發布到 GitHub Pages（`base: './'`，子路徑也能用）
- `node tools/build-wuling.mjs [--refresh]`：由 OSM 與 `data/dtm/` 的 20 m DTM 產生 `public/levels/wuling/`。輸出已附在專案內，資料沒變就不用重跑

- `npm run scan -- --level <id|all> [--no-drive] [--fix]`：關卡品質掃描（Node，不用瀏覽器）。第一層每 1 m 九個橫向點做靜態檢查，第二層用真正的車輛物理以 40、80 km/h 自動駕駛。報告在 `reports/scan-<關卡>-<日期>.html` 與 `.json`，會和上一次（`-latest.json`）比較新增與修好；`--fix` 把地形穿出與浮空、埋入的設施寫進 `public/levels/<id>/fixes.json` 再重掃。遊戲裡按 F4 跑同一份靜態檢查並在畫面上標出；報告的「在遊戲中開啟」連到 `/?level=<id>&at=<公尺>&scan=1`

改動 `vehicle/` 或 `levels/` 的數值後一定要跑 `npm test`。

**修改地形、道路、關卡物件之後，必須執行 npm run scan，紅色問題數量必須為 0 才算完成。**

## 進度

**目前優先：電腦版能玩的內容。** 做完一批交給使用者試玩，再進下一批。

| 內容 | 狀態 |
|---|---|
| 選單、設定、暫停（鍵盤／搖桿／滑鼠）、按鍵重新綁定 | 完成，待試玩 |
| 七台車（資料驅動）、前驅／後驅／四驅、渦輪、車庫、各車合成引擎聲 | 完成，待試玩 |
| 六台新車（Kaiju R35／R32、Bayern M4／M2、Stuttgart GT3／GT4）、電子四驅、驅動模式、四輪轉向、雙離合、自排版變速箱、V6／水平對臥／重型直六引擎聲 | 完成，待試玩 |
| 搖桿轉向、抓地、手煞車、聲音刺耳的調整 | 已依試玩意見修改，待再次試玩 |
| 武嶺（真實道路與地形；清晨、午後、冬季、星空）、測試環道（晴、雨、夜、隧道） | 完成，待試玩 |
| 擬真傳動：引擎慣量、離合器、渦輪遲滯、補油降檔、空氣密度 | 完成，待試玩 |
| 超高畫質細節：路面貼花與視差、3D 草葉、冷杉 impostor、SSGI、TAA、ray-march 雲海、星空、車內視角、照片模式 | 完成，待試玩 |
| 四級畫質、自訂項目、自動偵測、動態解析度、F3 效能面板 | 完成（WebGL） |
| 甩尾與反打：依滑移角解除轉向限制、回正力矩、反打輔助、ESC 三段 | 完成，待試玩 |
| 3D 空間音效：HRTF／立體聲／環繞、車內隔音、隧道殘響、混音群組 | 完成，待試聽（環繞與都卜勒未實測） |
| 車機：本機音樂與影片（走車內音響）、任何網址的影音、導航、車輛、天氣；車內視角影片貼在中控台螢幕 | 完成，待試玩 |
| GitHub Pages 線上版（推上 main 自動發布） | 完成：https://ilylittlenoob.github.io/taiwan/ |
| 右類比／滑鼠右鍵視角、看後方、鏡頭碰撞 | 完成，待試玩（真實搖桿未測） |
| 道路廊帶整地（切方、填方、擋土牆）、關卡品質掃描（npm run scan、F4） | 完成：武嶺、測試環道紅色 0 |
| 天氣與時間：Open-Meteo 即時同步、自訂、縮時；suncalc 日月位置；WeatherService / TimeOfDay / WeatherController | **下一步** |
| 玩法：限時、撞擊扣分、過彎加分；對向來車、機車、落石 | 未開始 |
| 北宜九彎十八拐、阿里山、太魯閣、清水斷崖 | 未開始（光影設定在 presets.ts 的 PLANNED） |
| 手機觸控、傾斜轉向、低階手機調校 | 延後 |
| WebGPU 版（全部 shader 要改寫成 TSL，含 GTAO、TAA） | 延後 |

## 架構

```
tools/                 離線產生關卡資料（dtm.mjs 讀 DTM、build-wuling.mjs）
data/dtm/              使用者下載的 DTM 原始檔，不要修改或刪除
public/levels/wuling/  road.json、heightmap.bin（uint16，海拔 ×16）
src/
  main.ts              進入點：載入 Rapier、偵測畫質、建立 Game
  core/
    Game.ts            狀態（title / driving / paused）、關卡載入與釋放、串接所有系統
    Loop.ts            固定步長（120 Hz）物理 + 可變更新率畫面、FPS 上限
    quality.ts         全部畫質數值、自訂項目、動態解析度
    autoQuality.ts     detect-gpu 判斷起始畫質、開場 5 秒實測
    Renderer.ts        WebGLRenderer + 後製、車身即時反射
    effects.ts volumetrics.ts  自製後製效果
    screenLight.ts Taa.ts  SSGI、接觸陰影；TAA
    PassTimers.ts      GPU 計時；群組設 userData.timer 就會列成場景細項
    cheapen.ts         低畫質改用 Lambert 材質
    Settings.ts        設定存取（localStorage）
  input/               InputManager 是唯一的輸入出口；bindings.ts 定義動作與預設按鍵
  audio/               GameAudio.ts 是唯一入口；Mixer.ts 定位、群組、殘響與聲源上限；spatial.ts 純計算
    CarAudio.ts CarSense.ts Ambience.ts CabinSpeakers.ts engineWave.ts  車輛、碰撞與路面、環境、車內喇叭、引擎波形
  media/               MusicPlayer.ts、Queue.ts、library.ts（選檔與記住資料夾）、tags.ts（標籤解析）、WebPlayer.ts（網址播放）、webUrl.ts（判斷網址種類）、youtube.ts
  vehicle/
    cars/              每台車一個設定檔；types.ts 是欄位說明，index.ts 自動收集
    VehicleSim.ts      物理，只讀 CarSpec，不依賴畫面
    Powertrain.ts      引擎、離合器、變速箱、渦輪、空氣密度
    CarStatus.ts       車機顯示的油耗、水溫、胎溫（只供顯示，不影響操控）
    carSurface.ts      金屬片車漆、髒污、玻璃水珠、胎壁變形
    lookMath.ts        視角的死區曲線與角度範圍
    FreeCamera.ts      照片模式的鏡頭
    buildCar.ts        車身產生器，依 CarSpec.shape 組出外型
    CarVisual.ts Turntable.ts ChaseCamera.ts
  levels/
    types.ts Level.ts  LevelDefinition；關卡清單 LEVELS；組場景
    wuling.ts testTrack.ts
    RoadPath.ts TerrainField.ts roadside.ts RoadCollision.ts CameraBlock.ts tunnelShape.ts  純計算
    Corridor.ts        道路廊帶整地：路面下 0.3 m、山側 45° 切方、谷側填方，平滑接回原地形。路緣坡面、地形網格、路邊設施、草、鏡頭、地面碰撞體都用它的高度
    scan/              關卡品質掃描：scan.ts（靜態檢查）、drive.ts（自動駕駛）、report.ts（HTML／JSON）、SurfaceIndex.ts（三角形格點查詢）、cli.ts（tools/scan.mjs 用 Vite SSR 執行）
    surfaceTextures.ts decals.ts GrassBlades.ts firs.ts  超高畫質的貼圖、貼花、草葉、冷杉
    RoadMesh.ts TerrainMesh.ts Vegetation.ts Landmarks.ts Props.ts Tunnel.ts geometry.ts
  env/
    presets.ts lighting.ts  環境數值；各時刻的光線
    atmosphere.ts      改寫 three 共用 shader：高度霧、多級陰影、雲影、濕／雪／冰
    WeatherService.ts  武嶺即時天氣（目前只給車機用，還沒接到場景）
    Environment.ts SunShadows.ts skyDome.ts stars.ts CloudSea.ts Precipitation.ts Headlights.ts
  ui/                  Menu.ts（通用選單）、pages.ts（各頁內容）、garage.ts（車庫）、photo.ts（照片模式）、Hud.ts、MiniMap.ts、DebugPanel.ts、glyphs.ts
    headunit/          HeadUnit.ts（2D 介面）、screen.ts（中控台貼圖、地圖、開機動畫）、frame.ts（GPS 與純計算）
tests/
```

## 重要約定

- **座標**：公尺、Y 向上。車頭朝本地 +Z，所以本地右方是 **-X**。`steer > 0` 是右轉；道路曲率 `k > 0` 是右彎；橫向偏移 `offset > 0` 是道路右側。台灣靠右行駛。
- **輸入**：遊戲邏輯只能讀 `InputManager`，不可直接碰鍵盤事件或 `navigator.getGamepads()`。`throttle`/`brake` 0~1、`steer` -1~1。
- **扳機**：一律讀 `button.value`。Chrome 在扳機剛壓下時 `pressed` 就是 true，用它會失去半油門。
- **物理**：`VehicleSim`、`RoadPath`、`RoadCollision`、`TerrainField`、`roadside` 不可依賴 DOM 或 WebGL，測試要能在 Node 執行。
- **物理步長**固定 1/120 秒。所有力先由同一時刻的狀態算完，再一起施加。
- **路面抓地力**經由 `VehicleSim.gripScale` 調整（之後的雨、雪用這個）。
- **新增車輛**＝在 `vehicle/cars/` 新增一個檔案，不用改其他程式。換成外部模型填 `modelUrl`，換成錄音填 `sound.samples`。只用虛構名稱。
- **轉向**：搖桿行程對應前輪側滑角（抓地力），不是固定的轉向角；手感在 `steer.rate`、`steer.reach` 與 `tire.peakFront` 調整。車身穩定輔助只阻尼「轉得比路線快」的部分。
- **甩尾**：車身滑移角 6～10° 之間逐漸放開到全轉向角；放手時前輪自動朝行進方向對齊。改輪胎衰退（`falloff`）、手煞車或 ESC 後要看 `tests/drift.test.ts`，F3 面板的 `[轉向]` 會列出滑移角與 yaw rate。
- **車機的聲音**：本機音樂與「電腦裡的影片」接到 `CabinSpeakers`（車內喇叭定位、悶音、殘響）；網址播放的影音聲音由瀏覽器直接輸出，瀏覽器不讓遊戲處理其他網站的聲音。`createMediaElementSource` 每個元素只能呼叫一次。
- **音效**：發聲一律經由 `Mixer` 的 `spot`（持續）或 `shot`（一次），不要自己接到 destination。AudioContext 固定 48 kHz：192 kHz 音效卡上 Chrome 的 HRTF 會放大約 4 倍而爆音。
- **車機**：開啟時狀態為 `unit`，物理暫停、音樂繼續。網址播放的視窗（`.web-player`）獨立於面板，不可搬動 DOM 位置（iframe 會重新載入）。YouTube 依服務條款不可遮蓋、不可只留聲音，所以關掉車機後仍要看得到：車內視角時用 CSS matrix3d 貼在中控台螢幕上（`CarVisual.dashQuad` 四角有一角出畫面就改回角落小視窗），其他視角在角落，看不到時（照片模式、主選單）一定要暫停；`youtube.ts` 不可加上隱藏控制列的參數。
- **車內視角的中控台螢幕**要在 16:9 以下的畫面完整入鏡：車內鏡頭在比 16:9 窄的畫面保持 16:9 的左右視野。移動 `buildCar.ts` 的車機位置後，每台車都要確認 `dashQuad` 不是 null，而且螢幕左緣不和方向盤（`steering_rim`）重疊：影片是 HTML，會畫在方向盤前面。
- **搖桿按鍵**：View 是車機、十字鍵是音量與切歌；車燈 B、差速器 L3、看後方 R3；回到路上是長按 View（短按在放開時才觸發）。
- **視角**：鏡頭只讀 `InputManager.view`（`lookX` 正為往右、`lookY` 正為往上）。追尾鏡頭用 `CameraBlock` 由道路資料計算遮擋；新增路邊牆面或隧道形狀時要一起更新。改鏡頭後看 `tests/camera.test.ts`。
- **聲音**：使用者覺得高頻刺耳，引擎聲 3 kHz 以上的能量要低於 1%（有測試）。
- **平衡**：大馬力不一定最快。改車輛數值後看 `tests/cars.test.ts`，`tests/pilot.ts` 可量各路段秒數。`npm run laptimes -- [--car id,id] [--cond dry,rain,snow]` 會為每台車找出不撞護欄的最快過彎、開完武嶺全程，表格存在 `reports/laptimes*.md`（約 10 分鐘，三種路面可分開平行跑）。目標：乾燥時輕的中置／後置車在髮夾彎最快，大型四驅（R35、M4）在雨天、雪地領先。
- **驅動模組**（`cars/types.ts`）：`drive.awd.active` 電子分配（後輪打滑或要求的驅動力超過後輪抓地時把扭力移到前輪，`rate` 為分配速度）、`drive.awd.modes` 自訂驅動模式名稱與前輪分配（`rwd: true` 為兩驅）、`rearSteer` 四輪轉向、`dct` 雙離合（換檔不切斷動力）、`auto` 設定成自排時改用的另一組變速箱。各模組的行為在 `tests/modules.test.ts`。
- **隨機**一律用 `math.ts` 的固定種子亂數，場景每次要相同。
- **新增關卡**＝新增一個 `LevelDefinition` 並加進 `LEVELS`，關卡專屬邏輯不要寫進 Game。開發時可用 `/?level=test` 指定標題畫面的關卡。
- **路邊設施不要手動擺**：改 `roadside.ts` 的規則，關卡資料只給參數。
- **地形高度**：路旁 26 m 內一律由 `Corridor` 決定，不要再直接讀 `TerrainField` 擺東西。地形網格在坡面底下壓低 1.6 m，近路網格 48 格、其他 16／8／4 格（都整除 48），相鄰網格邊界頂點對齊較粗的一邊，不會有接縫。地面碰撞體就是畫面上的路緣坡面網格（`Level.groundGeometries()`）。
- `installAtmosphere()` 必須在任何材質建立之前呼叫一次。材質用 `weathered(mat, 類型)` 才會有濕、雪、冰與風。
- three 的 shader 裡 float 不可和整數比較；改 shader 後要在瀏覽器確認 console 沒有錯誤，編譯失敗只會讓物件變黑。
- 場景每次重建都會整批 dispose：`levels/` 不可有模組層級的共用材質或貼圖。
- 畫質數值只寫在 `quality.ts`。新效果預設只在超高開啟；共用 shader 裡的新計算要能在其他等級關掉，中、低才不會變慢。
- shader 的步進迴圈裡取貼圖用 `textureLod`；`texture()` 會讓 GPU 無法略過迴圈（體積雲曾因此慢 4 倍）。
- 車上的小零件不投影；名稱列在 `buildCar.ts` 的 `CABIN_PARTS`、`FINE_PARTS`。
- 量 GPU 時間時瀏覽器窗格必須看得到，隱藏時會降頻，數字無效。
- 材質額外使用的貼圖放進 `material.userData.textures`，關卡釋放時才會一起 dispose。
- 手工設計的關卡：髮夾彎半徑不可小於 16 m，不相鄰路段至少相距 26 m。武嶺取自真實道路，最小半徑約 9.8 m。
- 貼圖、車輛與聲音都由程式產生；外部資料只有武嶺的 OSM 與 DTM，以及執行時的 Open-Meteo 天氣與 YouTube 播放器，授權標示在「關於」頁，不可移除。
