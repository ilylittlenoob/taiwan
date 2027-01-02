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
- `node tools/build-wuling-full.mjs [--refresh] [--range a-b]`：台14甲全程（霧社→武嶺）。`road.json`（道路、里程對照、地名、檢查點、OSM 建築）、`chunks/x_z.bin`（500 m 區塊，20 m 網格）、`far.bin`（100 m 遠景）；`--range` 只重算某段公里數的區塊
- `node tools/fetch-highway.mjs [--refresh]` 下載國道 OSM 到 `data/osm/highway-*.json`；`node tools/build-highway.mjs [--route n1s|n3n] [--range a-b] [--no-terrain]` 產生 `public/levels/highway/`：國1 南下、國3 北上各一條（單一行車方向），交流道（以出口編號校正里程）、服務區、ETC 門架、測速、橋梁、隧道、隔音牆、匝道；1 km 近景區塊、10 km 遠景區塊。OSM 主線的缺口（缺 ref、標錯 ref 的路段）列在工具的 `PATCH`；縱坡限制 5%。DTM 用 `openDtm` 分塊讀取，不會整個全島載入

- **全島底層**（`tools/world/`，遷移計畫在 `docs/台灣地圖遷移計畫.md`）：資料一律是 TWD97 TM2（EPSG:3826）公尺，放在 `public/world/`
  1. `python3 tools/fetch-overture.py taiwan 119.9,21.85,122.1,25.35 transportation/segment divisions/division_area`（不提交）
  2. `python3 tools/world/counties.py`：每個縣市有哪些 1 km 區塊；`python3 tools/world/build-roads.py`（約 1 分鐘）：全島單一路網 `roads/main.bin`（國道到鄉道），全部道路在 `data/world/roads.npz`（不提交）
  3. `node tools/world/build-terrain.mjs [--county 宜蘭縣] [--chunks 278_2670] [--part k/4]`：地形區塊，四份平行約半分鐘。主要道路附近 20 m，其他 100 m。官方 DTM 在大雪山北側缺 156 平方公里，由 `data/dtm-gap.bin.gz`（已提交，`node tools/world/fill-gap.mjs` 產生）補上
  4. `node tools/world/build-trip.mjs [lanyang]`：由路網與地形產生可以開的山路 `trips/<代號>.json`；改了之後 `npm run scan -- --level trip-lanyang`（13 段，可用 `trip-lanyang-3` 只掃一段；自動駕駛一段約 8 分鐘）
  5. `node tools/world/scan.mjs [--verbose]`：接縫、斷點、環島路線、和舊關卡的高度差，紅色要是 0（約 10 秒）
- **台14甲沿線的景點配置**：`node tools/build-sites.mjs` 由 `data/osm/sites.json`（OSM 輪廓與點位）與 DTM 產生 `src/levels/sites.json`（已提交）：停車場、平台、階梯、欄杆、公廁、告示牌、攝影機、管制紅綠燈、民宿、牧場草地、步道。`node tools/build-kms.mjs` 用里程牌校正 `wuling`、`wuling-full` 的里程與地點（這兩關的 road.json 重建之後要再跑）。改了之後掃描 `wuling`、`wuling-full`、`trip-lanyang-0`，並看 `tests/sites.test.ts`
- **武嶺亭**：`BPY_PYTHON=<python> node tools/build-site-models.mjs` 由 `tools/blender/wuling.py` 產生 `public/models/wuling.glb`（中、遠三級與矮牆、地坪、欄杆的材質樣片）和 `wuling-fine.glb`（最精細一級，只有超高、高畫質下載）。看圖：`<python> tools/blender/wuling.py --fonts data/fonts --shots <資料夾> --views photo1,photo2,photo3,dragon,side,top`。使用者的照片放在 `refs/`（不提交），只能對照，不可當貼圖
- **清境的民宿與綿羊**：`<python> tools/blender/qingjing.py --fonts data/fonts --out <raw.glb>`（約 2 分鐘）再 `node tools/build-site-models.mjs qingjing --raw <raw.glb>` → `public/models/qingjing.glb`、`qingjing-fine.glb`。五棟都是原創建築（使用者指定，不可複製真實民宿，店名是虛構的），每棟在腳本裡各寫完整、`_mid`、`_far` 三種（減面減不動有稜有角的房子）。共用的工具在 `tools/blender/scene.py`。看圖：`--shots <資料夾> --only chalet --views front,right,back,near`
- **翠峰派出所與 18K 管制點**：`<python> tools/blender/cuifeng.py --fonts data/fonts --out <raw.glb>` 再 `node tools/build-site-models.mjs cuifeng --raw <raw.glb>` → `public/models/cuifeng.glb`、`cuifeng-fine.glb`。蓋房子的零件（牆、屋頂、門窗、風化）在 `tools/blender/houses.py`，清境與翠峰共用
- **鳶峰**：`<python> tools/blender/yuanfeng.py --fonts data/fonts --out <raw.glb>` 再 `node tools/build-site-models.mjs yuanfeng --raw <raw.glb>` → `public/models/yuanfeng.glb`、`yuanfeng-fine.glb`（遊客中心與圓頂、彩色拱架、地名牌）。有自己模型檔的景點要加進 `SiteModels.ts` 的 `MODELED`
- **城市關卡**（hsinchu、taipei＝臺北＋新北、taoyuan、taichung、tainan、kaohsiung）全部的設定在 `src/city/cities.json`：原點（TM2）、範圍、起點、地名、自動駕駛路線、地標，與路網的修正（`shift` 挪動、`drop` 拿掉、`lift` 抬高、`merge` 接起兩個節點、`flat` 把陡坡上的岔路口拉平）。遊戲與工具讀同一份。產生一個城市（都可帶城市代號，省略就是 hsinchu）：
  1. `python3 tools/fetch-overture.py <城市> <範圍>`：Overture 的道路、建築、土地使用、門牌、地點 → `data/overture/<城市>/`（不提交）
  2. `node tools/crop-dtm.mjs <城市>`：由 `data/dtm/`、`data/dsm/`（內政部 20 m，全島或分幅，解壓到子資料夾）裁出 `data/<城市>-dtm.bin.gz`（已提交，平常不用重跑）
  3. `python3 tools/build-city.py <城市>`：街區、地形、穿山隧道 → `public/levels/<城市>/`（會刪掉整個資料夾重建，之後開發伺服器要重開）與整理前的路網 `data/overture/<城市>/city-roads.json`
  4. `node tools/bake-city.mjs <城市>`：解出路網的高低關係，寫出 `roads.json`。**3、4 都要跑**；只改 `shift`、`drop`、`lift`、`flat` 時跑 4 就好
  5. `python3 tools/infill.py <城市>`：補上輪廓資料漏掉的房子（依門牌排成街屋、DSM 量高度；約佔四成五），只改街區 `t/*.json`、`skyline.bin`，不動路網。**重跑 3 之後一定要再跑**，不然街上會空一大片
  6. `python3 tools/build-address.py <城市>`：導航搜尋用的門牌與地點 `address.txt`、`places.txt`
  7. `python3 tools/build-nocar.py <城市>`：禁止汽車的路段 `nocar.json`（傳送時避開）。**重跑 4 之後一定要再跑**（測試會比對路段數）
  8. `node tools/build-walks.mjs <城市> …`：人行道，寫進 `roads.json` 的 `walks`（1～3.5 分鐘，可以三個城市平行）。**重跑 4、5 之後一定要再跑**，不然整座城市沒有人行道、也沒有行人
  9. `python3 tools/fetch-lanes.py <城市>`（Overpass，常忙線，可重跑）下載車道數、速限、轉向車道與轉向限制 → `data/osm/lanes-<城市>.json`（不提交）；`node tools/build-lanes.mjs <城市>` 寫進 `roads.json` 的 `traffic`。**重跑 4 之後一定要再跑 build-lanes**；沒有資料的路依等級與路寬推估
  10. `npm run scan -- --level <城市>`（很久，可用 `--no-drive --part k/n` 平行、`--drive-only`）紅色要是 0
  樓高＝DSM − DTM，量不到的小房子跟鄰屋，再不行才依地區推估
- `npm run sim-traffic -- --city <城市> [--minutes 30] [--player parked|drive|none] [--hour 8]`：市區車流模擬（Node），統計互撞、撞上停著的玩家、闖紅燈、卡死、逆向；`--road hill|highway` 是台14甲與國道，`--player parked|drive|wrong|weave`。改 `junctions.ts`、`lanePath.ts`、`CityTraffic.ts`、`Traffic.ts` 後要跑：「撞上停著的玩家」「闖紅燈」「逆向」要是 0，互撞 30 分鐘在個位數。遊戲裡按 F6 看每台車的路徑、TTC、目標速度與決策
- 「新竹 2087」有兩個關卡：`hsinchu-2087` 是整個新竹市＋竹北市（資料在 `public/levels/neon/`，和城市關卡同一套工具，代號 `neon`：`fetch-overture`、`crop-dtm` 用新竹的資料，接著 `build-city.py neon` → `bake-city.mjs neon` → `infill.py neon` → `build-nocar.py neon` → `build-walks.mjs neon`；只改 `shift` 時從 `bake-city` 開始，後三步一定要重跑），`hsinchu-2087-street` 是手工安排的東門街（`node tools/fetch-neon.mjs` 產生 `src/neon/roads.json`，已提交）。真實的只有街道與房屋輪廓，高度、外觀、招牌、光源都由 `src/neon/` 在執行時產生。掃描：`npm run scan -- --level hsinchu-2087`（靜態檢查分三份約 5 分鐘，另有五條自動駕駛）、`--level hsinchu-2087-street`
- `node tools/fetch-region.mjs <緯度> <經度>`：下載還沒有地圖的地方（Overpass，半徑 2 km），`tools/region.py` 轉成 Overture 的欄位後沿用城市的建置工具，存到 `data/regions/region-…/`（不提交、不打包）。遊戲裡「下載此區域」經由 `vite.config.ts` 的 `/__regions` 執行它；缺 DTM 時用平地並標示「地形非真實」
- `node tools/crop-dsm.mjs`：由 `data/dsm/`（全島一個 tif 或各縣市分幅）算出國道兩側建築的實測高度 `data/highway-dsm.bin.gz`（已提交）。可以分批：這次沒涵蓋的格子保留原有內容。全線 419／419 格都是實測；重跑後要再跑 `build-scenery.py`
- `python3 tools/fetch-scenery.py` 下載國道兩側的建築與土地使用，`python3 tools/build-scenery.py` 產生 `public/levels/highway/scenery/`（4 km 一格，約 9 分鐘；輪廓資料漏掉的房子依門牌補上，規則和城市共用 `tools/infill_core.py`；`ONLY=格子,格子` 加上輸出資料夾可以只試幾格。景觀沒有碰撞體，掃描可用 `--no-drive`；重建後開發伺服器要重開）。檢視時可用 `/?level=highway&month=6` 指定水田的月份

- **駕駛角色**（動漫風，使用者決定不做寫實真人）：`bash tools/fetch-anime.sh` 下載 VRoid 官方範例模型到 `data/anime/`（不提交）；`BPY_PYTHON=<python> node tools/build-human.mjs [a-face,a-hair-bob,c-fit-pilot,…] [--lod 0,1,2]` 產生可以混搭的零件 `public/models/human/<零件>-<0..2>.glb`（全部約 4 分鐘）：臉 `a`、`b`（女）、`c`（男），髮型 `hair-long|short|bob|tails|crop`、衣服 `fit-own|street|pilot` 各有女（a）、男（c）兩種身體。零件的內容寫在 `tools/blender/anime.py`（`BASES`、`--piece`）、`locks.py`（`STYLES`、`gather`）、`outfit.py`（`MAKE`）。`node tools/build-helmet.mjs` 由 Apex F 取出安全帽。路人仍用 `anime.py --who`（`PEOPLE`）。看坐在車裡的樣子用下面的動作檢視頁（`&who=sora-pilot` 或角色碼，`view=face|bust|side`）
- **服裝庫**：`node tools/build-wardrobe.mjs <圖庫的 data 資料夾>`（需要 `opencc-js`，`OPENCC=<套件資料夾>`）把「AI 姿勢圖庫中文版」的文字標籤換成「自由搭配」的款式代碼，寫出 `src/driver/wardrobe/library.json`（不含圖片；內衣睡衣、泳裝、性感穿搭與標示敏感的不收）。看衣服：`/debug/wear.html?sets=[{"ok":"coat"},{"bk":"kimono"}]&cols=7&who=mio&yaw=0.3&view=all|top|head|feet|low&pose=walk&lod=0|1|2`（寫代號，沒寫的用預設）
- 駕駛動作檢視：`/debug/driver.html?car=kaze86&view=cockpit|look|over|hands|rim|knob|feet|side|inner|front|outside&height=1.75`，按鈕可用 1、0.25、0.1 倍速播放每個換檔、打方向盤、手煞車；截圖用 `&act=2-3&at=0.18&clean=1`
- **路上的車、機車、行人**：`BPY_PYTHON=<python> node tools/build-traffic.mjs [hatch,bus,…]` 建 AI 車與機車（小客車是 `traffic_cars.py`，沿用 `street.py`；貨車客運 `traffic_heavy.py`；機車與安全帽 `traffic_scooter.py`；`traffic_bake.py` 烤成一個網格），減成三級寫進 `public/models/traffic.bin.gz`；只改減面用 `--pack`。`node tools/build-crowd.mjs [--keep]` 建路人與騎士（`anime.py` 的五個角色、三級精細度）→ `public/models/crowd.bin.gz`、`crowd.webp`。看外觀：`/debug/cars.html?traffic=1&view=rear&lod=0|1|2`、`/debug/crowd.html`
- `npm run scan-cars`（`node tools/scan-cars.mjs --car id,id` 只查幾台，可平行）：車輛模型穿模檢查（Node）：輪胎壓縮 3 cm（紅）／8 cm（黃）含前輪打滿、排氣管露出與噴火節點、內裝穿出車身、後照鏡貼合。改 `cars/` 的外型或 `buildCar.ts` 後要紅 0（`tests/carCheck.test.ts` 也會檢查）。AI 車款一起檢查（`src/traffic/modelCheck.ts`，三級都查）：法線朝外、破洞、車燈左右都有、尺寸與輪胎著地
- `BPY_PYTHON=<python> node tools/build-car.mjs <yoruha|akarai|gale|genbu|apexf> [--lod 0,1]`：用 Blender 重建原創車款，寫出 `public/models/<車>-<0..3>.glb`（四級約 44、20、10、7 萬面；每台約兩分鐘）。Blender 兩種來源都可以：`pip install bpy` 的 Python 3.13（`BPY_PYTHON`），或安裝好的 Blender（`BLENDER=<blender 執行檔>`）。看外觀：`<python> tools/blender/<車>.py --lod 1 --shots <資料夾> --views front34,rear34,cabin [--draft] [--open]`；存成 Blender 檔：`--blend <檔.blend>`
- 一般車款（Kaze 86、Kaiju R35 等十三台）也是 Blender 建的，共用 `tools/blender/street.py`（內裝 `street_cabin.py`），造型寫在 `street_cars.py` 的 `CARS[車輛 id]`，尺寸讀 `CarSpec`（`tools/car-specs.mjs` 匯出）。重建：`BPY_PYTHON=<python> node tools/build-car.mjs kaiju-r35`；看外觀：`<python> tools/blender/street.py --car kaiju-r35 --lod 2 --shots <資料夾> --views front34,cabin --draft`；`--meta` 印出 `eye`、`lamp`、`cabin.glow` 要填的位置。改了 `CarSpec.shape` 的尺寸也要重建
- `npm run scan -- --level taipei --no-drive --spots 'x,z;x,z'`：城市只掃這些位置所在的格子（約半分鐘），修路網時快速確認；定案前仍要整座掃
- 開發用車輛檢視：`/debug/cars.html?view=front|rear|side|top|nose|tail|inside|cabin|wheel&car=id,id`；`&traffic=1` 看 AI 車款（`&double=1` 兩面都畫，破圖因此消失就是面方向反了；`&lit=1` 亮燈）

- `npm run scan -- --level hsinchu --bridges [--part k/n] [--spots 'x,z']`：每座橋、高架、匝道靠兩側各用 70 km/h 開一次，快速道路用 250 km/h 開到底；卡住、四輪離地是紅色。改了 `settle.ts`、`tile.ts` 或城市的橋之後要跑（分四份約 3 分鐘）
- `npm run scan -- --level <id|all|highway-n1s|highway-n1s-3> [--no-drive] [--fix]`：關卡品質掃描（`all` 只掃國道第一段；`highway-<路線>` 掃全部分段）（Node，不用瀏覽器）。第一層每 1 m 九個橫向點做靜態檢查，第二層用真正的車輛物理以 40、80 km/h 自動駕駛。報告在 `reports/scan-<關卡>-<日期>.html` 與 `.json`，會和上一次（`-latest.json`）比較新增與修好；新竹（`--level hsinchu`）沿著每條街檢查，再自動駕駛六條路線；`--part k/n` 只跑其中一份（可平行），`--drive-only` 只跑自動駕駛。`--fix` 把地形穿出與浮空、埋入的設施寫進 `public/levels/<id>/fixes.json` 再重掃。遊戲裡按 F4 跑同一份靜態檢查並在畫面上標出；報告的「在遊戲中開啟」連到 `/?level=<id>&at=<公尺>&scan=1`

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
| 四級畫質（只調整內容，不降解析度）、解析度獨立設定、自訂項目、自動偵測、F3 效能面板 | 完成（WebGL），待真機確認 fps |
| 甩尾與反打：依滑移角解除轉向限制、回正力矩、反打輔助、ESC 三段 | 完成，待試玩 |
| 3D 空間音效：HRTF／立體聲／環繞、車內隔音、隧道殘響、混音群組 | 完成，待試聽（環繞與都卜勒未實測） |
| 車機：本機音樂與影片（走車內音響）、任何網址的影音、導航、車輛、天氣；車內視角影片貼在中控台螢幕 | 完成，待試玩 |
| GitHub Pages 線上版（推上 main 自動發布） | 完成：https://ilylittlenoob.github.io/taiwan/ |
| 右類比／滑鼠右鍵視角、看後方、鏡頭碰撞 | 完成，待試玩（真實搖桿未測） |
| 道路廊帶整地（切方、填方、擋土牆）、關卡品質掃描（npm run scan、F4） | 完成：武嶺、測試環道紅色 0 |
| 台14甲全程（霧社→武嶺 31 km）：分段載入（Web Worker）、依海拔的植被與農地、霧社與清境 OSM 建築、分段計時、單段挑戰、存檔續玩、自由駕駛 | 完成，待試玩（浮動原點延到國道：本關最遠離原點約 10 km，float32 誤差約 1 mm） |
| 國道第一批：國1 南下 349 km 可開（15 段浮動原點換段）、三車道、中央分隔與防眩板、隔音牆、出口與服務區預告、里程與百公尺牌、ETC 門架與通行費、測速照相與罰單、速限 | 完成，待試玩（15 段掃描紅 0） |
| 國道第二批：對向車道、高架橋墩、雙孔隧道、國3 北上（18 段）與南北環線、服務區（停車場、餐廳、加油站；加油、存檔、換車、快速移動）、AI 車流（小客車、休旅、貨車、聯結車、客運；方向燈換道、超車、下匝道、尖峰與湖口塞車）、油量與拖吊、守法模式安全分數、全島地圖、行程統計、換段不卡頓 | 完成，待試玩 |
| 車輛外觀：各車依真實車款的燈組、格柵、進氣口、尾燈（`shape.graphics`）、輪拱外擴、後照鏡、依年代的內裝（`shape.interior`）；AI 車改成台灣常見車款（掀背、房車、計程車、跨界休旅、休旅）；穿模檢查 `npm run scan-cars` 紅 0 | 完成，待試玩 |
| 「從家裡出發」：真實新竹縣市（竹東、竹科、新竹市、竹北）的街道、建築、招牌、電線、地標；家與車庫的開場；市區車流、機車、紅綠燈；導航與轉彎提示；從交流道接上國道 | 完成，待試玩（紅 0、黃 8：地下道引道與陡坡路口）。地形是內政部 20 m DTM（路堤、堤防、溪谷都是實測），樓高由 DSM 量出，遠方有天際線。改裝還沒做 |
| 不跳載入畫面上下國道、城市道路豎曲線（不再起飛）、撞擊物理（車流彈開、機車與騎士飛出、電線桿與樹撞斷） | 完成，待試玩 |
| 國道兩旁真實景觀：兩側 2 km 的土地使用（水田、魚塭、甘蔗、香蕉、果園、街區、工業區、次生林、河川）、200 m 內完整建築、2 km 內方塊建築與天際線、遠方夜燈、水田依月份變化 | 完成，待試玩。全線（419／419 格）的樓高都由 DSM 量出，量不到的小房子跟鄰屋；漏掉的房子已依門牌補上（多 28 萬棟） |
| 開車逛城市：臺北＋新北、桃園、臺中、臺南、高雄（和新竹同一套：真實街道、建築、門牌搜尋、車流、紅綠燈、接國道），臺北的穿山隧道、101、中正紀念堂、高雄 85 大樓 | 完成，待試玩。沒有捷運高架列車、過港隧道 |
| 全島導航：任何城市、國道、山路之間都能導航（新竹→台北、台北→台中、高雄→武嶺…），自動接國道、下交流道、換城市地圖；搜尋涵蓋六個城市；「快轉到交流道前」 | 完成，待試玩。國6、台14（霧峰→霧社）沒有地圖，直接接過去 |
| 導航：車機導航頁輸入地址、路名、地點（各城市的門牌，國道與山路選前方的交流道、服務區、景點）；駕駛畫面的小地圖、中控台螢幕、車機都有轉彎箭頭、距離、預估時間；抵達、結束導航、偏離重新規劃 | 完成，待試玩 |
| 快速傳送、選擇出發地點：全螢幕地圖（點選、拖圖釘、搜尋地址、常用與最近地點）、車道與方向預覽、返回上一個位置、重置到最近道路、下載還沒有地圖的區域（只有本機開發伺服器） | 完成，待試玩（搖桿以模擬訊號測過；下載的區域建築較少，因為 OSM 的輪廓不全） |
| 無縫台灣地圖：全島地形區塊、單一路網、掃描 | 底層完成（紅 0） |
| 武嶺 → 大禹嶺 → 梨山 → 思源埡口 → 宜蘭市（149 km，和台14甲全程接在一起，往回開也可以，沒有載入畫面） | 道路與地形完成，待試玩；景點、建築、河川還沒做 |
| 台中 → 國3 → 國6 → 埔里 → 霧社；宜蘭、花蓮、台東全縣；南迴 | 未開始 |
| 台14甲景點重做（`docs/台14甲景點確認清單.md`） | 座標已確認。武嶺（停車場可以開進去、平台可以走上去）與昆陽的位置配置、隘口管制紅綠燈、水晶宮結冰、雪季管制點完成，武嶺亭（標高 3275 公尺的石牌）與觀景平台的矮牆、欄杆、地坪依使用者的三張照片用 Blender 建模，使用者已確認；公廁、階梯、停車場還沒有照片，是簡單量體。清境（五棟原創民宿、青青草原與觀山牧區的草地、步道、柵欄、會走動吃草的羊群）完成，使用者已確認；風車、綿羊城堡、票亭、高空觀景步道等照片。抵達景點的卡片與「探索進度」頁完成。翠峰（派出所、18K 管制點的傘棚、避車彎、柳杉與薄霧的霧林帶）完成，使用者已確認；鳶峰（停車場、觀景台、遊客中心與星空劇場外觀、圓頂天文台、彩色拱架）依使用者的照片完成，待使用者確認。下一個是昆陽 |
| 服務區建築內部（加油車道、換車車庫） | 進行中（`levels/serviceArea.ts` 配置寫好，還沒接上） |
| 四台原創賽博龐克車（夜刃、赤雷、風城、玄武）：Blender 腳本建模、四級精細度、剪刀門／一般車門、主動尾翼、會動的儀表螢幕與類比指針、全息地圖、底盤燈、可升降懸吊、混合動力 | 完成，待使用者看圖與試玩後修改 |
| 其他十三台車改用 Blender 重做（外觀、內裝、指針儀表、四級精細度；掀燈、可動尾翼）；四台原創車減面後的破碎反光一起修好 | 完成，待試玩。AI 車流沒有重做 |
| 駕駛角色第一階段：手握方向盤與換手、H 檔換檔、手煞車、踩踏板、看彎內、呼吸眨眼 | 完成，十七台車都能坐 |
| 動漫風駕駛：長直髮女生三套衣服（黑背心寬褲、酒紅賽車服、針織外套）、原創角色澪（藍色短髮、深藍駕駛服）、男生一套；車庫可以換駕駛 | 完成，待使用者看圖確認 |
| 路上的車、機車、行人重做：AI 車十一款與機車改用 Blender 建模，路人與騎士是和駕駛同一套的動漫人物，有走路、等紅燈、撐傘、騎車、摔倒的動作；山路的遊客與單車騎士一起換掉 | 完成，待使用者看圖確認 |
| 「角色」頁：性別與臉型、身材（身材範本、身高、體重、肌肉、肩寬、胸腰臀圍、四肢粗細與長度…）、五官、膚色、髮型髮色、眼睛、服裝配色、手套、安全帽；即時預覽、存多組、角色碼、匯入自己的 .glb／.vrm | 完成，待使用者看圖確認 |
| 服裝庫與「自由搭配」：上衣、外套、下身、鞋襪、帽子與配件 32 項各自挑（二十多種花樣、四十種顏色），一千四百多套現成搭配可以分類瀏覽與搜尋；男女、各種身材都能穿，坐車、走路都跟著動 | 完成，待使用者看圖確認 |
| 下車走動（F，走、跑、回到車旁上車）、暫停選單直接換車 | 完成，待試玩 |
| 自動駕駛（G：照導航開，紅綠燈、讓路、變換車道、閃障礙、急彎倒車調整、自己開出車庫；國道與山路也可以）、定速跟車（H）、自動緊急煞車、保守／一般／積極三種開法 | 完成，待試玩（只用模擬與瀏覽器測過） |
| 駕駛角色其餘階段：後照鏡與車窗反射看得到駕駛 | 未開始，每階段等使用者確認 |
| 新地圖「新竹 2087」：東門城前 200 公尺的一條街與圓環（迎曦門、騎樓店面、空橋、高架、空中交通、行人撐傘、招牌光源、濕路面倒影；深夜小雨、黃昏雨後、深夜暴雨、黎明濃霧） | 第一段完成，待使用者看圖確認後再擴大（紅 0）。未在真機量過 fps |
| 「新竹 2087」擴大到整個新竹市與竹北市（19.5 × 19.5 km）：真實街道、房屋輪廓全部改成未來風，車子附近才換成有騎樓與店面的精細版；行人、飛行車、四種時段；原本的東門街保留為另一個關卡 | 完成，待試玩（紅 0）。沒有做頭前溪、車站等地標的專屬造型 |
| 城市與 2087 的正規人行道（緣石、地磚、導盲磚、轉角、巷口的行人穿越線），行人只走人行道；低畫質的車輛模型不再穿模 | 完成，待試玩 |
| 低速急彎全油門不加速（差速器、循跡控制、一檔離合器） | 完成，待試玩。`tests/lowspeed.test.ts` 每台車 0～30 km/h × 方向盤 0／50／100% |
| 台灣交通系統：車道層級路網、同步號誌（黃燈、全紅、左轉箭頭、行人倒數、深夜閃光、連續綠燈）、IDM＋MOBIL、機車鑽車縫與兩段式左轉、依碰撞時間閃避玩家、山路對向車、F6 面板 | 完成，待試玩 |
| 四台新車：Apex F、Dirt Hunter（四驅拉力車）、Volt X（四馬達電動超跑）、Zero Custom（改裝系統：十六類零件、輪框與姿態、車漆與貼膜、六種引擎、變速箱、傳動、底盤；設定組與分享碼） | 完成，待試玩（只用模擬測過，未在真機量 fps） |
| 賺錢、其他車的改裝 | 未開始 |
| 天氣與時間：十種天氣、Open-Meteo 即時同步（十四個固定觀測點）、台灣現在時間、自訂時刻、時間流速到 600 倍；真實的太陽、月亮（月相）、星空；路面逐漸濕、乾、積雪；雷雨 | 完成，待試玩 |
| 玩法：限時、撞擊扣分、過彎加分；對向來車、機車、落石 | 未開始 |
| 北宜九彎十八拐、阿里山、太魯閣、清水斷崖 | 未開始（光影設定在 presets.ts 的 PLANNED） |
| 整個遊戲的效能：超高畫質目標 RTX 4070 跑 100 fps 以上（雲霧半解析度步進、陰影輪流更新、靜態零件與地形合併、行駛中的載入分到很多幀） | 完成，待使用者在 4070 上確認 fps（這裡沒有顯示卡，只量過相對成本） |
| 手機觸控：轉向、油門、煞車、手煞車與功能按鈕（多指、滑動切換），選單與車機的手機版面，`?touch=1/0`、`?eruda=1` | 完成，待真機試玩 |
| 賽車方向盤：自動辨識、校正精靈、角度、按鈕、離合器踏板、H 檔把 | 完成，待真機試玩（只用模擬訊號測過；沒有力回饋） |
| 傾斜轉向、低階手機調校 | 延後 |
| WebGPU 版（全部 shader 要改寫成 TSL，含 GTAO、TAA） | 延後 |

## 架構

```
tools/                 離線產生關卡資料（dtm.mjs 讀 DTM、build-wuling.mjs）
  blender/             原創車款的建模腳本：kit.py（基本工具）、mats.py（材質與貼圖）、car.py（車殼 Shell、內裝 Cabin 等共用零件）、每台車一個檔（夜刃分成 yoruha_*.py）
public/models/         上面產生的 .glb，不要手改
data/dtm/              使用者下載的 DTM 原始檔，不要修改或刪除
public/levels/wuling/  road.json、heightmap.bin（uint16，海拔 ×16）
src/
  main.ts              進入點：載入 Rapier、偵測畫質、建立 Game
  core/
    Game.ts            狀態（title / driving / paused）、關卡載入與釋放、串接所有系統
    Loop.ts            固定步長（120 Hz）物理 + 可變更新率畫面、FPS 上限
    quality.ts         全部畫質數值、自訂項目（只有內容與精細度，不含解析度）
    resolution.ts      渲染像素比、銳化強度、動態解析度
    Ahead.ts           快到交流道時在背景準備下一張地圖（關卡、物理世界、車流），開到了直接換過去
    pause.ts           分步工作：drain 一次做完、gently 讓出主執行緒慢慢做
    autoQuality.ts     detect-gpu 判斷起始畫質、開場 5 秒實測
    Renderer.ts        WebGLRenderer + 後製、車身即時反射
    effects.ts volumetrics.ts  自製後製效果
    screenLight.ts Taa.ts  SSGI、接觸陰影；TAA
    PassTimers.ts      GPU 計時；群組設 userData.timer 就會列成場景細項
    cheapen.ts         低畫質改用 Lambert 材質
    Settings.ts        設定存取（localStorage）
    Landmarks.ts       抵達景點的簡介與探索進度
  input/               InputManager 是唯一的輸入出口（KeyboardSource、GamepadSource、TouchSource、WheelSource 方向盤）；bindings.ts 定義動作與預設按鍵
  audio/               GameAudio.ts 是唯一入口；Mixer.ts 定位、群組、殘響與聲源上限；spatial.ts 純計算
    CarAudio.ts CarSense.ts Ambience.ts CabinSpeakers.ts engineWave.ts  車輛、碰撞與路面、環境、車內喇叭、引擎波形
  media/               MusicPlayer.ts、Queue.ts、library.ts（選檔與記住資料夾）、tags.ts（標籤解析）、WebPlayer.ts（網址播放）、webUrl.ts（判斷網址種類）、youtube.ts
  vehicle/
    cars/              每台車一個設定檔；types.ts 是欄位說明，index.ts 自動收集
    VehicleSim.ts      物理，只讀 CarSpec，不依賴畫面
    Powertrain.ts      引擎、離合器、變速箱、渦輪、空氣密度
    Smoke.ts           輪胎煙與冷車排氣
    Sparks.ts          底板磨地的火花
    CarStatus.ts       車機顯示的油耗、水溫、胎溫（只供顯示，不影響操控）
    carSurface.ts      金屬片車漆、髒污、玻璃水珠、胎壁變形
    lookMath.ts        視角的死區曲線與角度範圍
    FreeCamera.ts      照片模式的鏡頭
    buildCar.ts        車身產生器，依 CarSpec.shape 組出外型；graphics 是貼在車身上的 2D 圖形（燈組、格柵），內裝依 shape.interior
    cars/parts.ts      graphics 的小工具（lamp、round、rect、slats、ellipse）
    glbCar.ts          Blender 車款的載入與整理（節點與材質的命名規則寫在檔頭）、座艙光、底盤燈
    carCheck.ts        穿模檢查（npm run scan-cars）
    CarVisual.ts Turntable.ts ChaseCamera.ts
  levels/
    types.ts Level.ts  LevelDefinition；關卡清單 LEVELS；組場景
    wuling.ts testTrack.ts cities.ts（六個城市共用）
    RoadPath.ts TerrainField.ts roadside.ts RoadCollision.ts CameraBlock.ts tunnelShape.ts  純計算
    registry.ts        關卡清單 LEVELS、loadLevel、levelCore（道路＋地形＋整地，主執行緒與 worker 共用）
    Stream.ts terrainWorker.ts  長路線分段載入：每 500 m 一段，車子周圍 quality.stream 公尺內建畫面、350 m 內建碰撞；細地形、路緣坡面與植物位置在 worker 算；粗地形一直載入
    wulingFull.ts Buildings.ts  台14甲全程；OSM 建築輪廓做成街屋與民宿
    scenery/           國道兩旁的景觀：data.ts（讀資料、水田季節）、ground.ts（地面 shader）、houses.ts（路旁完整建築，worker 算）、SceneryView.ts（遠處方塊、天際線、夜燈）
    Corridor.ts        道路廊帶整地：路面下 0.3 m、山側 45° 切方、谷側填方，平滑接回原地形。路緣坡面、地形網格、路邊設施、草、鏡頭、地面碰撞體都用它的高度
    scan/              關卡品質掃描：scan.ts（靜態檢查）、drive.ts（自動駕駛）、report.ts（HTML／JSON）、SurfaceIndex.ts（三角形格點查詢）、cli.ts（tools/scan.mjs 用 Vite SSR 執行）
    surfaceTextures.ts decals.ts GrassBlades.ts firs.ts  超高畫質的貼圖、貼花、草葉、冷杉
    RoadMesh.ts TerrainMesh.ts Vegetation.ts Landmarks.ts Props.ts Tunnel.ts geometry.ts
  city/                城市關卡：路線只是導航用，街道另外由路網產生
    cities.json landmarks.ts  各城市的設定；citySetup、CITY_IDS
    CityData.ts        路網、地面高度、找路、轉彎提示、號誌時相（純計算）
    settle.ts          只給 tools/bake-city.mjs 用：國道縱坡、上下層淨空、路口接平、豎曲線（坡度轉折磨圓）
    smooth.ts          只給 tools/bake-city.mjs 用：街道的轉折換成圓弧（cities.json 的 smooth: true，目前只有新竹）
    search.ts          地址與地點搜尋（純計算，全在本機比對）
    rails.ts           高架鐵路的軌面高度（純計算）
    tile.ts cityWorker.ts CityStream.ts  500 m 一格的街道與建築網格（worker 產生）、依距離載入
    Breakables.ts      撞得斷的電線桿、路燈、號誌、樹、路邊停的車
    walks.ts stroll.ts walkPlan.ts  人行道的形狀、行人怎麼走、哪裡有人行道（後者只給 tools/build-walks.mjs 用）
    CityPeople.ts      人行道上的行人（2087 也用）
    CityLevel.ts CityTraffic.ts navMap.ts cityScan.ts  關卡、市區車流、導航地圖、掃描
    junctions.ts lanePath.ts crosswalk.ts SignalLights.ts trafficSim.ts  路口與號誌時相、車道與過路口的曲線、行人過馬路、燈、車流模擬
    home.ts HomeModel.ts  家的配置與外觀參數（HOME_STYLE）
    kit.ts landmarks.ts LandmarkModels.ts  共用材質與模型、地標
    boxes.ts           方塊建築（國道兩旁共用）、新竹天際線 Skyline
  world/               全島底層（純計算）：chunks.ts 1 km 區塊的格式、network.ts 單一路網與找路、trips.ts 地點與環島路線、trip.ts 把路線切成一段一段的關卡
  neon/                「新竹 2087」（獨立地圖，和 city/ 的新竹互不影響，只共用路網與車流的程式）
    layout.ts plan.ts    路網、基地、整區的配置（純計算，`planNeon(精細度)`）；buildings.ts modules.ts structures.ts 建築、立面模組、城門與高架；shops.ts 一樓的未來風店面（門面形狀、室內零件、立體投影 `ghost`）；megatower.ts 大條道路旁的超高大樓（基地在 `layout.ts` 的 `landmarks` 先留）
    mesh.ts kit.ts       網格產生器；招牌、燈管等零件，擺零件的同時登記光源與碰撞體
    lights.ts materials.ts  光源的分區貼圖、烘焙的平均亮度；全部 shader（牆面紋路、窗內房間、招牌、濕路面倒影）
    art.ts signs.ts      招牌、廣告的貼圖；虛構店名；life.ts 行人、飛行車、蒸氣、水花
    NeonLevel.ts scan.ts 關卡本體、關卡掃描
    town/              全市版（NeonTown 繼承 CityLevel）：future.ts 把真實輪廓變成未來的樓（外殼、店面在哪些牆，純計算，`futures`、`buildNeonTile`）；near.ts 62.5 m 一格的騎樓、店面、立面（`planCell`）與光照範圍；nearWorker.ts、NearStream.ts 在車子附近載入；TownKit.ts 外牆、遠景、水田的 shader；TownLife.ts 行人與飛行車
  crowd/               路人與騎士（一個網格、實例化，動作放在貼圖裡由 GPU 算）：clips.ts 動作（純計算，每段由骨架姿勢產生）、Crowd.ts 載入與畫、Scooters.ts 機車、bicycle.ts 單車、Umbrellas.ts 雨傘、Wayside.ts 山路旁的遊客與騎士
  driver/              駕駛角色
    types.ts           掛載點 `DriverMounts`（CarSpec.driver）、H 檔的檔位位置
    rig.ts             骨架姿勢（記「相對於建模姿勢轉多少」，不管骨頭自己的軸向）、兩節 IK；hands.ts 手指照物體表面彎到剛好貼上
    Driver.ts          全部動作：換手、換檔、手煞車、踏板、座椅調整、身體（純計算）；measure.ts 由網格量手指粗細
    DriverVisual.ts    載入模型、套到骨頭、轉動檔桿與踏板；check.ts 穿模檢查（scan-cars 會跑）
    look.ts            角色的全部項目 `FIELDS`、現成的角色 `PRESETS`、身材範本、角色碼（純計算）；store.ts 存起來的角色
    wardrobe/          自由搭配的衣服與服裝庫
    figure.ts          體型與五官：整個空間連續變形（純計算）；assemble.ts 把零件組成一個人並套上變形
    toon.ts wear.ts    著色、換顏色、描邊、安全帽；Studio.ts 「角色」頁站著的預覽；adopt.ts 匯入自己的模型
  nav/                 跨城市導航：journey.ts（規劃）、links.json（接點）、Finder.ts（全島搜尋）、scoutWorker.ts（下哪個交流道）
                       spawn.ts（出生點：車道、方向、坡度，純計算）、atlas.ts（經緯度 → 哪張地圖）、geocode.ts（地址查詢介面與 Nominatim）、localGeocoder.ts（內建門牌）、history.ts（最近地點與快取）
  env/
    presets.ts lighting.ts  環境數值；各時刻的光線
    atmosphere.ts      改寫 three 共用 shader：高度霧、多級陰影、雲影、濕／雪／冰
    SkyControl.ts      天氣與時間的設定 → 套到 Environment；conditions.ts 各種天氣的數值與漸變；solar.ts 太陽月亮；stations.ts 觀測點
    WeatherService.ts  Open-Meteo 即時天氣，每個觀測點各存一份
    Environment.ts SunShadows.ts skyDome.ts stars.ts CloudSea.ts Precipitation.ts Headlights.ts
  ui/                  Menu.ts（通用選單）、pages.ts（各頁內容）、garage.ts（車庫）、photo.ts（照片模式）、Hud.ts、MiniMap.ts（F3）、NavMap.ts（駕駛時的導航小地圖）、nav.ts（轉彎指引，純計算）、sky.ts（天氣與時間的選項）、DebugPanel.ts、glyphs.ts、StartMap.ts（選擇出發地點、快速傳送的全螢幕地圖）
    headunit/          HeadUnit.ts（2D 介面）、pano.ts 與 carScreens.ts（Blender 車款的儀表螢幕，四種版面）、screen.ts（中控台貼圖、地圖、開機動畫）、frame.ts（GPS 與純計算）
tests/
```

## 重要約定

- **新增或修改車輛（玩家的車與 AI 車）之後，必須執行 npm run scan-cars，紅色必須為 0。**
- **隱私**：家的住址與座標只能放在 `config/home.local.json`（已在 .gitignore），不可提交，也不可出現在畫面、存檔、報告、測試或註解；畫面只顯示「家」。
- **城市路網**：不要手改 `roads.json`；高低不對就改 `settle.ts` 再重跑 `bake-city.mjs`（六個城市都要重跑、重掃），只有一處解不開就加進 `cities.json` 的 `shift`、`drop`、`lift`、`merge`。改 `tile.ts` 後六個城市都要重掃。
- **城市的坡度**：`settle.ts` 的 `FAST`、`curves` 依各等級常見車速限制路面往下彎的曲率（0.35 g），開快車才不會起飛。快速道路依 220 km/h 設計，台68 開 250 也貼著路面（`tests/bridges.test.ts`）；`cities.json` 有填 `expressway` 的城市才啟用（連同下面並排匝道的規則）；臺北匝道太密、已依舊規則逐點調好，沒有填。磨圓後高架疊得近的地方可能差幾十公分，用 `cities.json` 的 `lift` 逐點調。
- **並排的高低路面**：由同高處分出去、一直並排的匝道不是上下層（`solve` 的 `beside`），當成上下層的話主線會被抬高幾公尺，匯入處留下台階，車子會卡住。剩下的落差由 `tile.ts` 的 `ramp` 補緩坡（靠近護欄、落差超過 1.2 m 時逐漸收窄，2 m 以上不補），不可留直的台階；掃描的 `gentle` 會檢查坡面有沒有高過路緣石的坎。
- **城市的路寬**：`build-city.py` 的 `HALF` 是各等級下限、`WIDE` 是上限，依兩旁房子的距離決定（同一條街一致），房子跟著新的路寬切；改這兩個表要從 `build-city.py` 重跑。`settle.ts` 先用較窄的 `LEAN`、`squeeze` 解高低關係（用寬的路解會多出幾十處錯層），定案後 `widths` 才放寬到不碰高度不同的別條路為止，沿線漸變（`Edge.w` 各頂點半寬，`half` 是最寬處）。量「離路邊多遠」一律用當地的寬度：`city.at().half`、`city.nearest().half`，不要用 `edge.half`。
- **人行道**：`walkPlan.ts`（只給工具用）量路緣到房子之間的空地決定哪裡有、多寬（各等級上限 `CAP`，最窄 0.9 m），不會為了人行道縮小路寬；橋、隧道、快速道路、巷弄、郊外、分隔島沒有。形狀一律由 `walks.ts` 算（`rim`、`widthOf`、`rise`、`bendShape`），網格（`tile.ts` 的 `sidewalks`）、行人、掃描共用。路口的接續是 `Bend`：轉角、直接相連、走過巷口的行人穿越線。行人（`CityPeople`、`stroll.ts`）只能走在 `Run` 與 `Bend` 上，不可自己加橫向偏移；電線桿、路燈立在緣石旁 0.36 m（`post`）。看 `tests/walks.test.ts`。
- **城市的護欄**：`tile.ts` 的 `railRuns` 決定哪些里程有護欄。橋與引道、同一條路的前後段用 `through(city, node)` 配對，兩段在節點的寬度與邊緣方向（`offsets`）相同，護欄才接得起來；過了橋頭沿引道延伸，斷開的一端逐漸降低。鐵路的高度在 `rails.ts`（從橋下穿過或抬到橋上）。
- **補上的房子**（`tools/infill.py`）：每格 `t/*.json` 的 `n` 是來源輪廓的棟數，之後的都是補的，可以重跑。離路面至少 1 m（橋 3 m），用整理後的路寬，所以要在 `bake-city.mjs` 之後；路寬改大後要重跑。
- **公開版的起點**（`cities.json` 的 `start`）是公開地點，不可用任何人的住址。新竹是使用者指定的竹中車站正對面（車站模型是 `LandmarkModels.ts` 的 `railstation`，月台高度要配合 `CityStream.railway` 的高架軌面）；其他城市選平坦、不在學校裡、離大路近的路。只改 `start` 時，`public/levels/<城市>/city.json` 的 `home` 要一起改。
- **城市的其他起點**：`cities.json` 的 `starts`（區域座標，只能是公開地點）加一筆，再到 `registry.ts` 加一個 `LevelEntry`（`loadTown(城市, 起點)`，`start` 是選單上的名稱）。和原本共用同一張地圖（`def.id` 不變），掃描用 `--level hsinchu-jubei`。
- **城市的穿山隧道**（`Edge.tunnel`）：地面不為它整平（`City.ground` 會略過），洞口的地面三角形由 `tile.ts` 拿掉；路面、內壁、洞口在 `tunnel()`。覆土不到 8 m 的部分做成路塹。平地的「地下道」不是隧道，是挖深的平面道路。路邊落差 2 m 以上會自動加護欄。
- **城市的樹與停車格**：樹一律經過 `hitsRoad`（樹冠不可伸進車道、不可穿出橋面），`CROWNS` 要和 `kit.ts` 的模型一致；停車格一律用 `parkingSlots`（橋、隧道、橋頭、引道沒有），標線、停著的車與車流的靠邊距離都讀它。掃描會檢查樹（紅色）。山路與國道的植物用 `Vegetation.ts` 的 `REACH`。
- **城市的路線會變**：導航後 `level.road` 會換成別的長度，不可直接用 `roadIndex` 去讀關卡建立時的陣列（`ice`、`echo` 要用 `iceAt`、`echoAt`）；曾經讀到 undefined，抓地力變成 NaN，畫面全黑卡死。下載失敗的格子要放開並重試，不然車子會一直等路面。
- **新竹 2087**：招牌只用 `signs.ts` 的虛構店名。發光的東西一律用 `Kit` 的 `strip`、`fascia`、`blade` 等，才會同時登記光源（`lamps`）照亮路面與車身；光源不是 three 的燈，放在貼圖裡由 `NeonMaterials.light` 加進材質，外來的材質（車子、車流）經過 `adopt`。只有離車子最近的幾盞路燈（`quality.neonShadows`）換成有陰影的聚光燈。`planNeon` 各精細度的碰撞體、機車、號誌必須相同（測試會檢查），所以只影響畫面的亂數不可和配置共用。法線不可為零：算不出來的法線會變成無效數值，經過倒影與 bloom 擴散成整片黑。倒影：超高即時畫鏡像，其他等級由 `NeonLevel.reflections` 預拍，時刻或雲量改變才重拍。自己畫到貼圖時要經過 `snapshot`（後製會關掉 `gl.autoClear`，不打開就會疊在舊畫面上，車子停著看不出來）。貼圖單元上限 16，車漆與碳纖維已經用到 14，加貼圖前先算。
- **新竹 2087 全市版**：遠處的樓是一層外殼（窗戶、店面都畫在 shader 裡），車子靠近才由 `NearStream` 換成 `planCell` 的真實店面，同時收起外殼的那一段（`skins`、`parts`），兩邊的 `cell` 與 `cut` 高度必須一致，不然會破洞或重疊。店面、招牌只能放在 `fronts` 選出來的牆：緊貼車道、旁邊有高架的牆不可以有凸出物，改由 `TownKit` 在牆上畫壁燈、鐵捲門、海報；橋下的房子高度受 `ceiling` 限制。光照範圍（224 m）跟著車子每 24 m 換一次，地面坡度由 `Area` 的 `gx`、`gz` 扣掉。資料 `neon` 標示 `future: true`，不列入 `CITY_IDS`、跨城市導航與地址搜尋；開著它時傳送留在 2087（`atlas.locate`）。改 `future.ts`、`near.ts` 後跑 `tests/neonTown.test.ts` 與掃描。
- **不沿路線開的關卡**：`Level.open` 為 true 時沒有終點，也不會因為離開路線被放回去；`Level.net` 提供路網就有市區車流；`adorn`、`welcome`、`reflect` 是關卡自己的光與反射的掛勾，不要寫進 Game。
- **跨城市導航**：`src/nav/journey.ts`（純計算）由最後的目的地決定這張地圖上要開到哪裡（`Hop`），`Game.follow` 每次換地圖都重算，`Game.connect` 在接點換地圖。城市與國道的接點在 `src/nav/links.json`，改了路網、`cities.json` 的 `joins`（被地圖邊界切斷的匝道）或國道後要跑 `node tools/build-links.mjs`。從國道哪裡下去由 `scoutWorker.ts` 在背景算（要載入整座城市的街道，不可在主執行緒）；換到城市後車子還在國道上，路線經過的國道路段在 `CityWorld.pass`，不會又跳回國道關卡。搜尋在 `Finder.ts`。`tests/journey.test.ts` 檢查三十種城市組合。
- **導航**：目的地離家 60 m 內一律當作「家」，不可顯示地址，也不可存進最近的目的地。車機導航輸入的文字不可送到任何網站。目的地在路的中間：`planRoute` 算到那裡為止（`tests/city.test.ts`）。
- **傳送**：所有傳送（出發地點、快速傳送、返回、重置）都走 `Game.spawnAt(lat, lng, heading?, 選項)` 或它底下的 `travel`，不可自己搬車。出生點由 `nav/spawn.ts` 決定（車道中央、行車方向、離路口 15 m、避開橋、隧道、國道主線與禁止汽車的路，`special` 才放行），路面碰撞體載入後才放車，15 秒（`Budget`）沒好就回原位。改路網、`spawn.ts` 後看 `tests/spawn.test.ts`（30 個出生點用真正的車輛物理）。
- **號誌與路口**：`city/junctions.ts`（純計算）把靠得近的節點併成一個路口（`Junction`），時相、全紅、左轉箭頭、行人綠燈、幹道連續綠燈都由 `lightOf`、`walkOf` 算，燈（`SignalLights.ts`）、車流、行人（`crosswalk.ts`）讀同一份，不可各自計時。路口裡面的短路段（`inner`）不設燈號，進來的車才不會停在路口中間。`Zone` 是車子要一次通過的一塊，沒有號誌的岔路口也有。看 `tests/trafficSim.test.ts`。
- **車道**：橫向位置一律用 `lanePath.ts` 的 `laneAt`（各處的路寬與左邊界不同）。對向的單行道畫得太近、或前面接成一條路時，`Edge.left`、`lefts` 把內側車道往右縮，不然兩個方向會對撞；標線（`tile.ts`）也讀它。停止線 `planCurve` 會再退到不擋橫向車道的地方。
- **市區車流**（`CityTraffic.ts`）：進路口要先拿到通行權（`request`、`holds`），出口塞住不進去；拿到才走，所以不會在路口裡相撞。玩家是 `PlayerCar`，和一般車一樣被偵測（`foresee` 算 TTC，門檻在 `traffic/drive.ts` 的 `TTC`），煞車不超過 `BRAKE_LIMIT`。停著的玩家：按喇叭、等、`around` 借道繞過。150 m 內才有剛體，更遠的四步動一次。車子只在看不到的地方出現與收掉（`seen`）。
- **出發地點的山路**：`atlas.ts` 的 `mountain`（台14甲全程）與 `trip`（武嶺 → 宜蘭，`Target` 帶 `leg`）；新增由全島路網產生的路線時要一起加進 `Atlas`、`StartMap` 的常用地點與 `localGeocoder`。看 `tests/world.test.ts`。
- **地址查詢**：只有「選擇出發地點／快速傳送」按下「搜尋」時才會送到 Nominatim（內建門牌找不到才送），不可邊打字邊查，每秒最多一次，結果存快取；換別家就實作 `Geocoder` 並改 `StartMap` 的 `Chain`。搜尋與最近地點只存在 localStorage，不進存檔；家附近（`HIDE`）的一律不存，只顯示「家」。
- **天氣**：場景一律讀 `env.preset`（每幀會變），不要讀 `mode.env`（關卡原本的設定）。天氣服務只能送 `stations.ts` 的固定座標。加法混色的 ShaderMaterial 不可寫入 alpha，畫面會出現暗斑。
- **DTM 保留路堤、不含橋面**：從路堤下穿過的路，`build-city.py` 用兩側地面的高度（箱涵）；橋頭凹陷會填平。改這些規則後要重跑 `bake-city.mjs` 與新竹掃描（靜態＋六條自動駕駛）。
- **座標**：公尺、Y 向上。車頭朝本地 +Z，所以本地右方是 **-X**。`steer > 0` 是右轉；道路曲率 `k > 0` 是右彎；橫向偏移 `offset > 0` 是道路右側。台灣靠右行駛。
- **輸入**：遊戲邏輯只能讀 `InputManager`，不可直接碰鍵盤事件或 `navigator.getGamepads()`。`throttle`/`brake` 0~1、`steer` -1~1。
- **觸控**：狀態在 `input/TouchSource.ts`，按鈕圖層在 `ui/TouchControls.ts`、版面在 `ui/touch.css`（`html.touch` 是觸控裝置，`#ui.touching` 是駕駛中且按鈕看得到）。偵測到搖桿不可隱藏按鈕，要有真的輸入（`GamepadSource.stirred`）才淡出；觸控裝置上沒動過的搖桿一律不採用（假搖桿的軸會卡住），讀類比軸用 `gamepad.axes`。手機的聲音要在 `pointerup` 才能解鎖。`touchReport()` 印出診斷。
- **方向盤**：`input/WheelSource.ts`。由名稱與廠商代號認出（`isWheel`），搖桿那邊會略過它；每個裝置存一份校正 `settings.input.wheel.profiles`，羅技 G29／G920／G923 有內建配置，其他先跑「設定 → 方向盤 → 校正」（`Calibration`，純計算）。`drive.direct` 為 true 時前輪直接照手上的角度轉，`VehicleSim.steer` 不套速度限制與反打輔助；改用鍵盤或搖桿轉向就自動變回來。沒動過的踏板 Chrome 會回報 0，動過才採用。瀏覽器的 Gamepad API 不能做力回饋。測試在 `tests/wheel.test.ts`。
- **扳機**：一律讀 `button.value`。Chrome 在扳機剛壓下時 `pressed` 就是 true，用它會失去半油門。
- **物理**：`VehicleSim`、`RoadPath`、`RoadCollision`、`TerrainField`、`roadside` 不可依賴 DOM 或 WebGL，測試要能在 Node 執行。
- **物理步長**固定 1/120 秒。所有力先由同一時刻的狀態算完，再一起施加。
- **路面抓地力**經由 `VehicleSim.gripScale` 調整（之後的雨、雪用這個）。
- **Blender 車款**：腳本座標和遊戲相同（x 是駕駛側、y 向上、z 往車頭，公尺，y = 0 是地面）。車身是特徵線 → 控制網格 → Mirror + Subdivision，最後才用布林切出鈑件（縫 3.6 mm），不可用方塊拼。改了外型要用 `build-car.mjs` 重建四級，再跑 `scan-cars`。材質名稱不可帶 `.001`（遊戲靠名稱認材質）。座艙光算在材質裡（`glbCar.ts` 的 `glowLit`），不要加真的光源。螢幕版面、車門、座艙光、底盤燈寫在 `CarSpec.cabin`。
- **減面的誤差以公尺計**（`tools/build-car.mjs` 的 `CAP`，各級 0.2、0.5、0.9、2 mm）：以前用相對誤差，最低一級的車殼會偏掉幾公分，貼在上面的飾條、車牌、輪拱全部穿出來。寧可超過目標面數，也不可放寬；法線權重（`PANEL_WEIGHT`）低於 0.2 會長出尖刺狀的破面。最低一級由第 2 級的模型減下來。
- **減面要連法線一起算**（`tools/build-car.mjs` 的 `simplify`，車身鈑件權重較高）：只看位置的話，鈑件縫邊會出現破碎的反光。車頂、後飾板這種異色鈑件用 `Shell.take` 從車殼切出來，不可另外貼一片，減面後會互相穿出。
- **輔助駕駛**（`nav/Copilot.ts`）：玩家的車以「影子車」（`pilot`）登記在 `CityTraffic`／`Traffic` 裡，用和 AI 車完全相同的判斷決定車速與路徑，再由 `nav/pilot.ts` 的 `Hands` 換成油門、煞車、方向盤，交給真正的車輛物理；不可直接搬車。沒有開啟時車流的結果必須和以前完全相同（`pilot` 為 null）。轉方向盤、踩煞車、拉手煞車就還給玩家；緊急煞車預設關閉。改了要跑 `tests/pilot.test.ts`、`tests/pilotAuto.test.ts`，以及 `npm run sim-pilot -- --city <城市> --from x,z --to x,z --seconds 300 [--trace 5] [--car id] [--style calm|normal|brisk]`（山路、國道用 `--level wuling-full --at <公尺>`），撞牆、接觸、闖紅燈要是 0。
- **下車走動**：`driver/Walker.ts`（純計算，碰撞用 `WALKER_GROUP`）、`driver/OnFoot.ts`（畫面），動作 `exit`（F）。
- **主畫面與車庫**：主畫面一律是早上。車庫與角色頁由 `Game.showGarage` 擺位置，車子固定不動，按住右鍵才轉（`input.showroom`），角色站在空的一側（`openSide`），那附近的車與行人先收起來（`Level.vacate`）。
- **車門**：側面的飾條、塗裝要經過 `street.py` 的 `with_doors` 沿門縫切開，跟著車門動；看開門用 `--open`。
- **翻車**：`VehicleSim.righting` 在側傾超過約 12° 時把車身扶正，超過翻倒的角度就不管了。車內視角的高度用 `eyeLevel`（矮的角色也看得到路），側傾只取一半。
- **駕駛**：人物只跟著物理做動作，不可反過來拖慢操作。車上會動的節點：`shift_lever`、`handbrake_lever`、`pedal_clutch/brake/throttle`、`seat_driver`（`Cabin.node` 產生）；掛載點的數字由 `<python> tools/blender/street.py --car <id> --lod 2 --driver` 印出。車內鏡頭在角色的眼睛，只藏頭部的材質（`DriverVisual` 的 `HEAD`）。改動後 `scan-cars` 用 1.50、1.75、1.95 m 與最極端的兩種身材各播一遍全部動作，`tests/driver.test.ts` 檢查時間軸。新的車一定要填 `CarSpec.driver`：座椅、踏板、排檔桿用 `Cabin.node` 做成會動的節點，數字由建車腳本加 `--driver` 印出（四台原創車也是）。膝蓋會碰到方向盤時 `Driver` 會自動調高轉向柱。
- **角色模型**：來源是 VRoid 官方範例（AvatarSample_A、B、C），可修改、可再散布、可商用，但不可用於仇恨或反社會用途。`anime.py` 把骨架換成駕駛動作用的名稱（手臂與腿各分兩節），頭髮、裙子的骨頭併進身體；每個頂點都要有權重（沒有的會拉成長刺）。臉有眨眼的形狀（`blink`），不減面。衣服鞋子不可有品牌標誌；角色一律原創，不做現成動漫作品的人物。
- **角色的衣服與著色**：自己做的衣服在 `tools/blender/outfit.py`（由身體網格長出來，`MAKE` 加一個函式就是一套新衣服；胸前用 `span` 撐平、`soften` 抹平權重，坐下來才不會擠出摺痕）。著色與描邊在 `src/driver/toon.ts`：用場景原本的燈光與陰影，只把明暗交界收俐落。現成的駕駛列在 `look.ts` 的 `PRESETS`，新增後 `scan-cars` 會一起檢查。
- **自由搭配**（`src/driver/wardrobe/`，純計算）：衣服不是模型檔，載入角色時由身體網格（零件 `a-fit-base`、`c-fit-base`）長出來。`options.ts` 全部選項（接在 `FIELDS` 後面，只能往後加），`mannequin.ts` 量身體、`sew.ts` 剪裁、`trimmings.ts` 帽子與配件、`shoes.ts` 鞋子、`clothe.ts` 合成網格並經過體型變形，`weave.ts` 的花樣在 shader 裡以公尺計算，`library.ts` 讀服裝庫。剪裁一律用布片的 `q`（皮膚上的位置）；貼在衣服表面的東西用 `front`、`strip`、`patch`，不可自己讀高度圖（查不到時會飛到身體後面）。被外層蓋住的裡層要 `trimUnder`。大袖與披帛掛在 `drapeL/R` 骨頭上（`rig.ts` 的 `hang`，永遠往下垂）；後背包、燕尾這種坐下會卡到椅子的放 `stow`，坐車時不畫。改了要跑 `tests/wardrobe.test.ts` 與 `scan-cars`。
- **自訂角色**：`settings.driver` 存現成角色的代號或角色碼（`look.ts` 的 `encodeLook`）；`FIELDS` 已發布，項目與選項只能往後加。體型與五官不是 shape key：`figure.ts` 的 `warpOf` 是一個連續、不翻面的空間變形，身體、衣服、頭髮、關節全部經過它，所以衣服自動跟著變；改了要看 `tests/people.test.ts`（行列式要大於 0.25），再跑 `scan-cars`（最矮瘦、最高壯各坐一次每台車）。換顏色在 `toon.ts` 的 `dyeing`：頭髮貼圖只有深淺、皮膚貼圖的透明度標出頭皮上的頭髮、駕駛服貼圖是四個分區；用 `userData.patch` 讓低畫質的材質也有效。匯入的模型由 `adopt.ts` 依 VRM 對照表或骨頭名稱換成駕駛的骨架，只存在 IndexedDB，不可上傳
- **路上的車與人**：`src/traffic/baked.ts` 讀 `traffic.bin.gz`，每款一個網格、一種材質（顏色、車燈種類寫在頂點），`src/crowd/Crowd.ts` 讀 `crowd.bin.gz`；`main.ts` 要先載入才能建關卡（測試由 `tests/setup.ts` 載入）。會動的人與車要加進 `sun.movers`。改動作後看 `tests/crowd.test.ts`（腳不可滑、不可離地、手要握到把手）；減面、烘焙後看 `tests/modelCheck.test.ts` 並三級都截圖看過。
- **每輪一具馬達**（Volt X，`drive.awd.quad`）：`VehicleSim.quadSplit` 依各輪負重、側向力用剩的抓地力分配扭力，過彎外側多推（`awd.yaw`），沒有差速器，循跡控制由各輪自己收力。儀表是 `screen: 'volt'`，造型額外零件在 `tools/blender/street_extra.py`（Dirt Hunter 的燈架、進氣斗也在這裡）。看 `tests/newCars.test.ts`。
- **單座賽車**（Apex F，`apexf.py`、`apexf_cabin.py`）：`cabin.doors: 'none'`（沒有車門、玻璃、雨刷、車機螢幕，網址影片固定在角落小視窗）、`screen: 'formula'`（只有方向盤上的螢幕）；`arms_FL…` 是跟著懸吊行程轉的懸吊臂，`helmet` 節點（原點在兩眼中點）由 `DriverVisual` 掛在駕駛頭上。`CarSpec.warmup` 讓胎溫、煞車溫度影響抓地與煞車，`floorGap` 是底板離地高度，壓到底會磨地、冒火花並拖慢車速；沒填的車完全不受影響。數值看 `tests/apexF.test.ts`。
- **改裝車 Zero Custom**（`src/vehicle/custom/`）：`parts.ts` 是全部項目的表 `FIELDS`（選項或範圍，值都是整數編號，分享碼照順序編碼，已發布後只能往後加），`derive.ts` 由改裝內容算出整份 `CarSpec`（馬力曲線、重量、配重、風阻、散熱、輪距）、估算 0～100 與極速、警告文字，`store.ts` 目前的改裝與設定組（localStorage，`CARS` 裡的規格會被換掉，所以用 `carById`，不可自己記住 `CarSpec`），`mount.ts` 依內容顯示零件、換輪框、做輪胎、改漆面，介面在 `ui/tuning.ts`。前三個是純計算。
- **改裝車的零件**：全部在同一個 .glb，節點 `part_<類別>_<編號>`（從 1 起算，`FIELDS` 的值從 0），由 `tools/blender/zero_parts.py` 產生，共用接縫與掛載範圍（檔頭有寫）；新零件只能在自己的範圍內變化。只看幾種：`street.py --car zero-custom --pick front=3,wing=5`。換零件不重新載入模型（`CarVisual.restyle`）。`scan-cars` 用 `custom/check.ts` 檢查：兩兩零件的每一種搭配、每級 500 種亂數組合的輪胎與輪圈（尺寸、ET、外傾角、車高、打滿）、八套完整檢查；只查某一級用 `ZLOD=2 npm run scan-cars -- --car zero-custom`（可平行）。引擎太熱會掉馬力（`CarSpec.cooling`、`Powertrain.hot`）。數值看 `tests/custom.test.ts`。
- **指針儀表的車**：`cabin.screen: 'analog'`，一定要有 `needle_rpm`、`needle_speed`；中間有小螢幕的才有 `pano_screen`。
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
- **驅動模組**（`cars/types.ts`）：`drive.awd.active` 電子分配（後輪打滑或要求的驅動力超過後輪抓地時把扭力移到前輪，`rate` 為分配速度）、`drive.awd.modes` 自訂驅動模式名稱與前輪分配（`rwd: true` 為兩驅）、`rearSteer` 四輪轉向、`dct` 雙離合（換檔不切斷動力）、`electric` 單速電動、`hybrid` 混合動力（曲線是總輸出）、`suspension.lift` 依驅動模式升降車高、`auto` 設定成自排時改用的另一組變速箱。各模組的行為在 `tests/modules.test.ts`。
- **隨機**一律用 `math.ts` 的固定種子亂數，場景每次要相同。
- **新增關卡**＝新增一個 `LevelDefinition` 並加進 `LEVELS`（`registry.ts`），關卡專屬邏輯不要寫進 Game。開發時可用 `/?level=test` 指定標題畫面的關卡。
- **雙向的長路線**（`def.leg`，`src/world/trip.ts`）：每段 12 km，前後重疊 3 km，`Game.roadJoint` 依行進方向在背景準備前一段或後一段，到 `at` 里程時 `swapLeg` 換過去。台14甲全程的尾端接 `trip-lanyang-0`，重疊的 3 km 沿用舊的路面，昆陽、武嶺的停車場兩邊要在同一個位置（`sites.json`）。計時挑戰與導航中不換段。途中換省道的里程、路線牌在 `def.roads`（`kmAt`、`routeAt`）。看 `tests/world.test.ts`。
- **跨海拔的路**（`preset.descent`，`descend(env, 世界 y=0 的海拔)`）：雲海、谷地霧、積雪依車子高度連續變化（`Environment.update`、`snowAt`），山上的雲霧設定不可直接套到低海拔。常起霧的埡口填 `def.fogs`。
- **長路線**＝`LevelDefinition.stream`。建構函式都收 `Span`（取樣點範圍），分段建出來要和整條一起建完全相同：亂數以每組的起點當種子，不可跨段共用一個亂數。共用的材質與模型標 `userData.shared`，段落釋放時不 dispose。worker 會自己 `loadLevel` 再 `levelCore`，所以純計算的部分不可依賴主執行緒的狀態（例如 `ATMO`）。車子放到新位置前呼叫 `level.prepare(x, z)`。
- **檢查點**：`LevelDefinition.checkpoints` 與 `LevelEntry.stops`（選單用）要一致；成績與存檔在 localStorage（`RouteTimer.ts`）。
- **路邊設施不要手動擺**：改 `roadside.ts` 的規則，關卡資料只給參數。國道的設施在 `planMotorwayProps`，邊緣在 `planMotorwayEdges`。
- **道路斷面**：一律讀 `road.w`（`lane`、`rail`、`edge`、`spawn`、`markings`），不要用全域的 `ROAD`（那只是山路的預設值）。國道用 `motorway(車道數)`：單一行車方向，中心線在鋪面中央，左側是中央分隔。
- **國道的景觀**：土地代號 `Land`（`scenery/data.ts`）要和 `tools/build-scenery.py` 一致。植物依 `Scenery.at` 種在對的土地上（`Vegetation.ts` 的 `planted`）。地面圖案在 shader 裡以公尺計算，換材質時由 `material.userData.patch` 重新套用（`cheapen.ts`）。建築離路緣至少 7 m，沒有碰撞體。
- **國道的橋與隧道**：高架段（`TerrainField.deck`）地形不墊高，橋墩由 `Bridges.ts` 依路廊高度擺；隧道（`TerrainField.tunnel`）山體保留在隧道上方，國道用 `tunnelBores` 雙孔。服務區是 `Lot`（kind 'service'），那一側的護欄改成 'open'，停車場地面用 `lotSurfaces`（畫面與碰撞同一份）。國道各段的修正檔在 `public/levels/highway-<路線>-<段>/fixes.json`。
- **撞擊**：車流平常是運動學，`src/traffic/Crash.ts` 在快撞上時換成動態剛體，讓 Rapier 依質量（`MASS`）交換動量，兩邊都會彈開；撞開後由 `tumble` 換算回里程，後車會停下來，站得好好的就開回車道。機車連人帶車飛出去（`throwRider`）。會動的碎片用 `DEBRIS_GROUP`，靜態碰撞體的篩選一律用 `SOLID`。街上的東西由 `Breakables` 在車子靠近時才建碰撞體，撞斷後從實例網格拿掉並記在 `broken`；新增撞得斷的東西＝`CityStream.spots` 給 `kind`，再到 `BODY` 填尺寸與質量。武嶺與國道的樹在護欄外，碰不到。看 `tests/crash.test.ts`。
- **換地圖不可跳載入畫面**：城市→國道（`Game.gateway`、`enterHighway`）、國道→城市（`enterCity`）都先由 `Ahead` 在背景準備，換過去時車子用 `VehicleSim.move` 搬到新的物理世界，天空與鏡頭延續（`Game.enter`）。還沒準備好就繼續開，快到地圖邊緣才退回載入畫面。背景要做的重工作一律寫成 generator 分步做，一步不可超過幾十毫秒。
- **國道玩法**（山路的雙向車流也是 `Traffic.ts`，關卡填 `traffic: true` 就有，可在設定關掉）：`MotorwayTrip`（純計算、有測試）管通行費、罰單、守法模式扣分與存檔格式；油量用 `CarStatus.floor`（國道開油量系統時為 0）。車流在 `src/traffic/Traffic.ts`（車款的尺寸、比例在 `models.ts`，外型由 Blender 建；`Fleet.ts` 依距離換三級精細度）：IDM 跟車、沒有物理（運動學碰撞體），換段用 `rebase`、換路線用 `reset`；行為看 `tests/traffic.test.ts`。
- **國道換段不可卡**：下一段用 `Level.steps` 分成好幾個工作建，`Level.warm` 每幾步預建換段點附近一段，最後用 `Game.upload` 分批以真材質畫到 64×64 的畫布（ANGLE 第一次真的畫才轉換頂點資料）。改這裡要在瀏覽器量換段那一幀（窗格要看得到）。
- **國道的浮動原點**：`highway.ts` 把路線切成 24 km 一段（前後重疊 3 km），每段的座標原點在該段中心。開到換段點前 3 km 在背景建好下一段，到換段點時 `Game.swapLeg` 換掉關卡並用 `VehicleSim.shift`、`ChaseCamera.shift` 平移車子與鏡頭。跨段的資料（通行費、罰單）一律用路線里程 `leg.from + s`（`MotorwayTrip`）。
- **景點的鋪面**（`src/levels/sites.ts`，純計算）：`Sites` 掛在 `TerrainField.sites`，整地（`ground`、`level`、`lid`）、護欄開口（`openings`）、碰撞（`solids`）、畫面（`SiteModels.ts`）、掃描都讀它。`def.sites` 由 `sitesOn` 依座標找，重疊的兩段路才會一樣，不可手寫里程。`raised` 的平台底下不墊土、四周是擋土牆。武嶺亭掛在 `SiteModels.mounts` 的 `sign-3275`，由 `WulingModels.ts` 非同步載入（關卡釋放後 `userData.gone` 為 true 就丟掉）；標 `userData.skin` 的網格先用素色，載入後換上同名貼圖，`SKIN.size` 要和 `wuling.py` 的公尺數一致。觀景平台的欄杆（`stone`）是矮牆加欄杆，由 `stoneRail` 沿輪廓產生。`from: '配置'` 的項目沒有資料可核對。
- **景點的階梯與擺設**：階梯的 `base` 是從另一塊鋪面走上來（沒填就是從路邊，護欄會留開口）、`ramp` 是坡道、`wall` 兩側石砌矮牆；鋪面的 `tone` 是顏色（brick、plank），`cut` 先挖低旁邊的坡；`spots` 的 `model` 只有模型，碰撞另外用 `hidden` 的 `blocks`；欄杆 `bars` 是直立鐵條、`bare` 只有矮牆。
- **牧場**（`Meadow`、`Path`）：草地的範圍與步道取自 OSM，草色在 `TerrainMesh.paint`，草地上的地形網格一律 48 格。碰撞由 `RoadCollision.pastureSteps` 分很多幀建，不可放回 `solids`（一次要 0.4 秒）。步道高度在 `Sites.pave`：橫向跟著坡面傾斜，陡的一段做成階梯。柵欄（`hedge`）是實例化的，碰撞是薄面。羊在 `Flock.ts`，位置由 `planFlock` 決定，動作在 shader 裡算；量化過的模型座標要先換成小數再乘縮放。牧場裡的 OSM 房屋畫成一層木屋，等照片。
- **馬路中間的柱子**（`def.island`，翠峰的傘棚，景點的 `gate`）：車流（含自動駕駛的影子車）由 `Traffic.room` 往外讓 0.5 m；碰撞在 `Sites.solids`，位置要和 `cuifeng.py` 的 `gate` 一致。看 `tests/sites.test.ts`。
- **霧林帶**：`def.fogs` 填 `always`，晴天也留薄霧（`thinFog`），並種柳杉與林下的箭竹、灌木（`Vegetation.ts`）。
- **藏起來的車**：`Renderer` 的車身反射會暫時關掉車子再打開，車子原本就藏著時（「角色」頁）一律不算，不然會閃出來和人疊在一起。
- **景點的模型**（`Lodges.ts`，一個景點一組）：1.4 km 內才下載，夜裡的窗、燈、招牌、玻璃屋的室內（材質 `glass`、`glow`、`signs`、`room`）自己發光。門前的鋪面比路低時，`Sites.clear` 會自動往後退，留出邊坡的寬度。
- **抵達景點**（`core/Landmarks.ts`，純計算）：`sites.json` 的每個景點都要在 `INTRO` 寫簡介，去過的只存在 localStorage。
- **隘口紅綠燈**：時相在 `traffic/passLight.ts`，`def.gates` 是兩個停止線；車流（含自動駕駛的影子車）與燈讀同一份，車流密度夠高才啟用。
- **結冰**：`shadedIce` 的 `lean` 是左右厚薄，畫面與抓地力都用 `frostAt`／`Level.iceAt(i, offset)`；整段結冰的路填 `def.glaze`。
- **地形高度**：路旁 26 m 內一律由 `Corridor` 決定，不要再直接讀 `TerrainField` 擺東西。地形網格在坡面底下壓低 1.6 m，近路網格 48 格、其他 16／8／4 格（都整除 48），相鄰網格邊界頂點對齊較粗的一邊，不會有接縫。地面碰撞體就是畫面上的路緣坡面網格（`Level.groundGeometries()`）。
- `installAtmosphere()` 必須在任何材質建立之前呼叫一次。材質用 `weathered(mat, 類型)` 才會有濕、雪、冰與風。
- three 的 shader 裡 float 不可和整數比較；改 shader 後要在瀏覽器確認 console 沒有錯誤，編譯失敗只會讓物件變黑。
- 場景每次重建都會整批 dispose：`levels/` 不可有模組層級的共用材質或貼圖。
- **解析度和畫質等級無關**（使用者指定）：`quality.ts` 不可出現解析度；渲染像素比只由 `resolution.ts` 決定，任何情況不低於 1.0，預設「平衡」，只有玩家選「效能」或開動態解析度（下限 0.85 倍）才會降低，而且要銳化。效能不夠時找出最吃效能的效果去調整，不可動解析度。每個等級都要有抗鋸齒、色調映射、看得清楚的標線與路牌；貼圖最低 1024。HUD、選單、地圖一律用原生解析度。
- **低畫質的陰影**：車子附近 50 m 是即時的，其他是 `SunShadows` 烘焙的一張（走 70 m、太陽移動或載入新景物才重畫）；會動的東西要列在 `sun.movers`，不然影子會留在地上。視距以外由 `ATMO[19]` 的霧遮住，留下遠山剪影。
- **後製的最後一步要畫到畫面上**：停用最後一個 pass 時要把 `renderToScreen` 交給前一個，不然整個畫面是黑的。
- **效能**：超高畫質的目標是 RTX 4070 有 100 fps 以上。行駛中載入的東西一律寫成 generator 交給 `pause.ts` 的 `Gradually`（或同樣的做法），每幀約 1.5 ms、最多放一個大網格（`yield true`）；頂點顏色與外接球在 worker 先算（`city/meshPrep.ts`）；worker 還沒準備好時不可在主執行緒補算遠處的路段（會停住半秒）。部分更新用 `addUpdateRange`。
- **繪製指令**：不會動的小零件用 `levels/mergeStatic.ts` 依材質合併（要單獨控制的標 `userData.keep`），離路遠的地形網格用 `joinTiles` 合併（掃描仍讀沒合併的）。
- **體積雲霧**（`volumetrics.ts`）每 2×2 像素算一次，再依深度放大；輸出是「畫面 × veil ＋ col」。景深只在照片模式。沒有作用的後製步驟要停用（`enabled = false`），不要只把強度設成 0。
- **指針與雨刷**：Blender 車款的節點本身帶著朝向，轉動要乘在原本的四元數上，不可直接寫 `rotation.z`（`tests/gauges.test.ts`）。引擎蓋視角的位置由 `hoodPosition` 依外型算。
- 畫質數值只寫在 `quality.ts`。新效果預設只在超高開啟；共用 shader 裡的新計算要能在其他等級關掉，中、低才不會變慢。
- shader 的步進迴圈裡取貼圖用 `textureLod`；`texture()` 會讓 GPU 無法略過迴圈（體積雲曾因此慢 4 倍）。
- 車上的小零件不投影；名稱列在 `buildCar.ts` 的 `CABIN_PARTS`、`FINE_PARTS`。
- 量 GPU 時間時瀏覽器窗格必須看得到，隱藏時會降頻，數字無效。
- 材質額外使用的貼圖放進 `material.userData.textures`，關卡釋放時才會一起 dispose。
- 手工設計的關卡：髮夾彎半徑不可小於 16 m，不相鄰路段至少相距 26 m。武嶺取自真實道路，最小半徑約 9.8 m。
- 貼圖、車輛與聲音都由程式產生（四台原創車由 `tools/blender/` 的腳本產生 .glb）；外部資料只有 OSM、DTM 等地圖資料、人物的 VRoid 官方範例模型，以及執行時的 Open-Meteo 天氣與 YouTube 播放器，授權標示在「關於」頁，不可移除。
