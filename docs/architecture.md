# 火车记（Rail Folio）架构

个人乘车档案桌面应用：行程只存在本机，不经过自建后端。界面用 Web 技术实现，系统能力（文件、OCR、内嵌 12306 窗口）通过 Tauri 交给 Rust。

快速开始见仓库根目录 [README.md](../README.md)。界面与统计口径见 [product.md](product.md)。

## 技术栈

### 界面与构建

| 技术 | 版本（约） | 用途 |
|---|---|---|
| React | 19.1 | UI |
| TypeScript | 5.8 | 前端类型与业务逻辑 |
| Vite | 7.1 | 开发服务器与前端打包 |
| ECharts | 6.1 | 总览地图（geo + lines/scatter）、年度出行、花费与新增足迹图 |
| Vitest | 3.2 | 纯逻辑单元测试（Node 环境） |

根目录的 `package.json`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts` 是给这些工具读的配置，不是业务代码。

### 桌面壳

| 技术 | 版本（约） | 用途 |
|---|---|---|
| Tauri | 2.x | 把前端装进系统 WebView，提供 IPC |
| Rust | edition 2021 | 本机命令：档案 IO、OCR、12306 窗口 |
| tauri-plugin-dialog | 2 | 选文件 / 选文件夹 |
| tauri-plugin-opener | 2 | 用系统程序打开路径或链接 |
| serde / serde_json | 1 | Rust 侧 JSON |
| paddle-ocr-rs + ort | 0.6 / 2.0.0-rc.10 | PaddleOCR 的 ONNX 模型经 ONNX Runtime 做本机 OCR，两个平台共用 |
| ureq | 3 | 用户主动触发的模型下载（系统 TLS） |
| image / sha2 | 0.25 / 0.10 | 图片解码（含 EXIF 方向）、模型文件校验 |

应用标识 `com.railfolio.app`，产品名「火车记」。macOS 打 `.app` 和 DMG（`scripts/package-mac.sh`），Windows 打 NSIS 安装包。OCR 引擎在两个平台上相同，模型不进安装包，见下文「OCR」一节。

### 运行时数据与外部站点

| 来源 | 用途 |
|---|---|
| 本机 `trips.json` 或浏览器 `localStorage` | 用户档案 |
| `src/assets/stations.json` | 内置 12306 全量车站（电报码、城市、经纬度）。`city` 取地级市 / 直辖市；县级市、县、区的车站要写所属地级市（京山南 → 荆门），重庆各区县归重庆；省直辖县级市（仙桃、琼海等）和自治州 / 盟 / 地区内的车站沿用各自名称，不强并 |
| `src/assets/china.geo.json` | 总览地图省界，按需动态加载 |
| kyfw.12306.cn（用户自行登录） | 订单同步；应用不保存账号密码 |
| OpenStreetMap / 第三方车站坐标集 | 生成车站经纬度时用过，运行时不再访问 |

客里表与总里程统计已下线，来源与原始文件见 [deprecated.md](deprecated.md)。

## 运行形态

```
┌─────────────────────────────────────────────┐
│  火车记.app（Tauri WebView）                 │
│  ┌─────────────┐    invoke / Channel        │
│  │ React UI    │ ◄────────────────────────► │ Rust 命令
│  │ TypeScript  │                            │ 档案 / OCR / 12306
│  └─────────────┘                            └──────────┬──────────┘
│        │                                                │
│        │ 行程 JSON                                      │ ONNX OCR
│        ▼                                                │ 内嵌 WebView
│  ~/Library/Application Support/                         │
│    com.railfolio.app/trips.json                         ▼
└─────────────────────────────────────────────┘     kyfw.12306.cn
```

另有一条 **浏览器预览**：`npm run dev` 只跑 Vite。档案走 `localStorage`，没有 OCR、没有 12306 同步。用来看界面，不能当正式使用路径。

判断是否在 Tauri 里：`window` 上是否存在 `__TAURI_INTERNALS__`（`src/data/repository.ts`）。

## 目录

```
rail-folio/
  src/                    前端
    App.tsx               页签：总览 / 行程 / 年度回顾 / 添加行程 / 设置
    domain/               类型与无 IO 规则（指纹、城市、时长）
    data/                 档案读写、迁移、示例数据
    ingest/               OCR 文本 / 12306 订单 → 草稿
    stats/                总览与分析数字
    map/                  地图图层数据
    ui/                   页面与钩子
    assets/               车站表、底图
  src-tauri/              桌面壳
    src/commands.rs       档案、读目录
    src/ocr.rs            OCR 引擎、模型下载与导入
    src/sync12306/        12306 登录窗口与拉单
  docs/                   架构说明、产品规则
```

依赖方向约定为：`ui` → `data` / `ingest` / `stats` / `map` → `domain`。页面不直接 `invoke` Rust，一律经过 `repository.ts`。

## 核心数据

档案版本当前为 **5**（`ARCHIVE_VERSION`）。读盘时 `normalizeArchive` 按版本迁移。v4 增加可选的 `arrivalDayOffset`（跨日天数，0–30 整数），旧记录未填时继续按时刻推断。v5 增加可选的状态、旅行、标签和回收站。

```ts
Archive { version, trips: Trip[], customStations: Station[], trash?: Trip[] }
Trip    { id, date, trainNo, category, fromStationId, toStationId,
          departureTime?, arrivalTime?, arrivalDayOffset?, status?, tags?, journey?, seatClass?, ticketPrice?, distanceKm?, notes?, source, fingerprint }
Station { id /* 电报码 */, name, city, province?, lng?, lat? }
```

- **指纹** `date|车次|出发站|到达站`：同步与入库去重。同一指纹再导入时，只把档案里空着的时刻、席别、票价等补上，已有值不覆盖；没有任何新信息才跳过。
- **车站**：内置表 + 档案里的 `customStations`；OCR 遇到未知站名会生成 `custom:站名`。相邻两站去空格后若被更长站名盖住（`合肥西安` 先命中合肥西），会退回较短的拆法。
- **城市**：优先用车站的 `city`（12306 地级市口径）；只有自定义站才用站名推导。
- **来源** `ocr` | `12306-screenshot` | `12306` | `manual` | `json-import` | `demo`。

档案先写入带进程 ID 和序号的独立临时文件，落盘后重命名。已有档案每天首次修改前复制到 `history/daily-YYYY-MM-DD.json`，整档恢复前保存 `history/restore-<毫秒时间戳>.json`，共同保留最近 14 份。备份失败则中止写入。导出文件不能覆盖本机档案和历史备份。

JSON 解析失败时复制原件到 `trips.corrupt-<时间戳>.json`。版本不兼容、内容异常或读取失败时保留原件，并进入只读模式。可预览并另存有效备份。迁移或修正指纹前复制原始档案到 `trips.before-migration-<时间戳>.json`，备份失败则停止加载。

## 前端分层

`App` 持有两份状态：

- `useArchive`：档案的唯一写入入口；`ArchiveWriter` 串行计算并写盘，成功后才发布内存快照。失败保持最后成功状态，重试重新写盘；自定义车站随引用它的行程一起保存。
- `useIngest`：挂在 App 而不是导入页，切页签不会丢掉草稿。

| 页 | 做什么 |
|---|---|
| 总览 | 次数、车站数、城市数、乘车时长；ECharts 地图与图表；常坐线路 |
| 行程 | 虚拟滚动、搜索、筛选、冲突核对、批量删除与导出 |
| 年度回顾 | 年度地图、图表、首末程和同比变化，支持生成分享图 |
| 添加行程 | 12306、图片、文本、手动录入与文件导入 |
| 设置 | JSON 备份恢复、CSV 导出、回收站、OCR 模型、示例 |

`statusOf` 统一判断行程状态。App 将已出行记录传给统计、地图和分享模块。旧版示例排除在个人统计和去重索引之外。新示例仅在内存中构建。

导入草稿是 `TripDraft`：识别结果可改，勾选后才变成 `Trip`。12306 同步按指纹跳过档案里已有且无法补充空字段的行程，以及当前核对列表里已有的行。同一趟车再导入时，会补上当时缺少的票价、席别、时刻等。

乘车时长只累计同时有开车与到达时刻的行程（`domain/duration.ts`），缺任一时刻则不计入；展示为 `11 h 11 min`，精确到分钟，不折成天。总花费只累计填写了 `ticketPrice` 的行程。

## Rust 命令

由主窗口经 IPC 调用（`capabilities/default.json` 只授权 `main`）：

| 命令 | 作用 |
|---|---|
| `load_archive` / `save_archive` / `backup_archive` | 档案文件 |
| `archive_info` / `read_history` | 当前路径、历史文件列表和备份预览 |
| `ocr_images` | 并行 OCR，每张完成通过 Channel 推前端；模型未安装时返回错误 |
| `ocr_model_status` / `ocr_download_models` / `ocr_import_models` / `ocr_open_model_dir` | OCR 模型的状态、下载（Channel 推进度）、手动导入、打开目录 |
| `list_images` | 目录下图片（深度 ≤ 2，最多 200 张） |
| `read_text_file` / `write_text_file` | 读写用户选定的文本文件；CSV 和 JSON 使用 `write_text_file`，分享图使用 `write_binary_file` |
| `sync_12306_orders` | 打开或复用 12306 窗口，登录后同源拉单 |

### OCR

`src-tauri/src/ocr.rs`，macOS 与 Windows 同一实现，不再依赖系统 OCR（原先的 Vision 已移除）。

- **模型**：PP-OCRv5 mobile 的文字检测、识别，加方向分类，共 3 个 `.onnx`（约 22 MB），不放进安装包。存放在 `<应用数据目录>/ocr-models/`，文件名固定。
- **获取方式**：用户在设置页点「下载模型」（`ureq` 依次尝试 ModelScope、hf-mirror.com、huggingface.co，各源提供的是同一份文件（SHA-256 一致），先写 `.part`，校验通过才改名生效；某个源失败或整体超过 5 分钟就换下一个）；或自行下载后「导入模型文件」。导入按文件名里的 `det` / `cls` / `rec` 归类，试加载成功后才覆盖现有模型。模型从内存加载，不受路径里非 ASCII 字符影响。
- **推理**：每个识别线程独占一个 `OcrLite`（`detect` 需要 `&mut`），用完放回池里复用；模型文件变化时清空。最多 4 个并行线程，ONNX 线程数按核数均分。检测时长边缩到 1280，识别用原图裁剪；开启方向分类并带回滚。
- **图片**：`image` 解码并按 EXIF 方向摆正，长边超过 3600 先缩小。HEIC / HEIF 仅 macOS，借系统自带的 `sips` 转成 PNG；Windows 提示先转格式。
- **文本拼装**：`blocks_to_text` 把文本块按阅读顺序分行，同一水平带内按 x 排序、空格连接，行间换行；置信度低于 0.3 的块丢弃。PaddleOCR 输出的词间不带空格、金额符号可能是全角 `￥`，解析器（`parseTicket.ts`）已按这种形态测试。
- **前端**：识别前先查模型状态，未安装时保留图片路径，安装后继续识别（`useIngest`）。

构建时 `ort` 固定在 `=2.0.0-rc.10`：rc.15 的预编译库表里 macOS 只有 CoreML 版本、Windows 只有 DirectML 等版本，也没有 Intel Mac，而 rc.10 提供两个架构的 macOS 与 Windows 无附加特性的静态库。升级 `ort` 要连同 `paddle-ocr-rs` 一起验证。

12306 同步：新建 WebView 加载 `kyfw.12306.cn` 登录页，用户在窗口内登录。确认登录后打开订单页 `train_order.html`，再注入脚本请求 `checkUser` / `login/conf`、`queryMyOrderNoComplete`、`queryMyOrder`（未出行按订票日期与乘车日期，历史按约 30 天一段往前查，接口拒绝更早的日期就停止）。账号密码不回传到应用；cookie 留在该 WebView。拉回的原始票面由 `src/ingest/from12306.ts` 收成草稿，并按用户填写的乘车人姓名（`passengerDTO.passenger_name`）过滤，同一订单里其他乘车人的票不入核对列表；姓名存在 `localStorage`。

## 测试与构建

- `npm run check` 运行类型检查和 Vitest。`npm run test:e2e` 在独立的 Playwright 浏览器上下文中启动测试，使用本机 Chrome，CI 使用 Chromium。测试覆盖 960×640 和 1280×840 布局，截图放在 `test-results/`。
- 在 macOS 的 Bash 中先运行 `source scripts/macos-sdk.sh`，以便为缺少默认 libc++ 搜索路径的工具链设置头文件路径。
- 可选的真实 OCR 回归需要先运行浏览器测试生成匿名票面，再运行 `cargo test --locked --manifest-path src-tauri/Cargo.toml anonymous_ticket_recognition -- --ignored`。测试会联网下载、校验模型并在临时目录中运行识别。
- 行程用 ID 和指纹索引批量合并，车站名及前缀按车站表缓存。拼音库按需加载，长列表只渲染可见区域和少量相邻行。OCR 结果按批次加入核对表。

- `cargo test --offline --manifest-path src-tauri/Cargo.toml`：验证原子写入、失败清理和并发临时文件隔离，以及 OCR 的文本拼装与模型文件归类。设置 `RAIL_FOLIO_OCR_MODELS`（模型目录）与 `RAIL_FOLIO_OCR_IMAGE`（图片）可额外跑真实模型冒烟测试；`-- --ignored` 会联网验证模型下载与校验。
- 保存事务与恢复测试覆盖失败重试、并发提交、版本不兼容、异常记录和迁移备份失败。
- 页面按需加载；地图图层与图例共享聚合结果，缩放时复用聚合结果。
- `npm test`：Vitest，覆盖指纹、城市、解析、档案迁移、12306 票面映射、统计等，不启动窗口。
- `npm run build`：`tsc && vite build`，输出 `dist/`，供 `tauri build` 打进应用。

CSV 导出文件（`src/data/tripsCsv.ts`）是一张 CSV 行程表，与本机档案 `trips.json` 是两种格式：本机档案按电报码存车站、带 id 与指纹，供程序内部使用；CSV 只有站名与用户可见字段。`parseImportText` 能读 CSV 和新旧 JSON 档案。

前端与 Rust 之间的契约是 `invoke` 的命令名和 JSON 形状；没有 OpenAPI，改命令时两边一起改。

## 构建环境

首次编译需要 C++ 工具链（`paddle-ocr-rs` 依赖的 `clipper-sys`）：macOS 需要 Xcode Command Line Tools，Windows 需要 MSVC。编译时 `ort-sys` 会从 `cdn.pyke.io` 下载 ONNX Runtime 静态库；网络不通时，可以先手动下载并解压到 `ort-sys` 的缓存目录（macOS 为 `~/Library/Caches/ort.pyke.io/dfbin/<目标>/<SHA-256>/`，具体 URL 和哈希见 `ort-sys` 源码里的 `dist.txt`）。

`npm run dev` 可预览网页界面，数据存于浏览器，不支持 OCR 和 12306 同步。订单同步需在桌面应用中自行登录，应用不保存账号密码。

## 打包

在对应平台执行：

| 平台 | 命令 |
|---|---|
| macOS 本机架构 | `npm run package:mac` |
| macOS 通用版 | `bash scripts/package-mac.sh universal-apple-darwin` |
| Windows x64 | `npm run package:win` |

产物位于 `src-tauri/target/` 下的 `release/bundle/`（指定目标时位于 `<目标>/release/bundle/`）。macOS 打包前严格校验所有架构的应用签名。推送形如 `1.3.0` 的版本号标签（不带 `v` 前缀，需与 `tauri.conf.json` 的版本一致）会自动构建并发布安装包。
