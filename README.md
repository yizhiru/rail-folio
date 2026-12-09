# 火车记 · Rail Folio

个人乘车档案桌面应用，行程保存在本机。支持地图与年度统计、JSON/CSV 导入导出、12306 订单同步，以及本机截图 OCR（macOS 与 Windows 通用，离线运行）。

## 下载

在 [Releases](https://github.com/yizhiru/rail-folio/releases/latest) 下载 macOS 通用版或 Windows 64 位安装包。macOS 打开 DMG 后，将「火车记」拖到「应用程序」。

macOS 版本采用 ad-hoc 签名、未经 Apple 公证；Windows 安装包未签名，首次运行可能提示未知开发者。

## 开发

```bash
npm install
npm run tauri dev   # 启动桌面应用
npm test            # 运行测试
```

### OCR 模型

车票图片识别用 PaddleOCR（PP-OCRv5 mobile）的 ONNX 模型，经 ONNX Runtime 在本机推理，macOS 与 Windows 行为一致。模型约 22 MB，**不随安装包分发**：首次使用时在「导入」页的「OCR 模型」里点「下载模型」（依次尝试 ModelScope、hf-mirror.com、huggingface.co，下载后校验 SHA-256，哪个源通就用哪个），或自己下载三个 `.onnx` 文件后点「导入模型文件」。模型存放在应用数据目录的 `ocr-models/` 下（可在界面里「打开模型目录」）。HEIC 图片仅 macOS 支持；Windows 请先转成 JPG / PNG。

### 构建环境

首次编译需要 C++ 工具链（`paddle-ocr-rs` 依赖的 `clipper-sys`）：macOS 需要 Xcode Command Line Tools，Windows 需要 MSVC。编译时 `ort-sys` 会从 `cdn.pyke.io` 下载 ONNX Runtime 静态库；网络不通时，可以先手动下载并解压到 `ort-sys` 的缓存目录（macOS 为 `~/Library/Caches/ort.pyke.io/dfbin/<目标>/<SHA-256>/`，具体 URL 和哈希见 `ort-sys` 源码里的 `dist.txt`）。

`npm run dev` 可预览网页界面，数据存于浏览器，不支持 OCR 和 12306 同步。订单同步需在桌面应用中自行登录，应用不保存账号密码。

## 打包

在对应平台执行：

| 平台 | 命令 |
|---|---|
| macOS 本机架构 | `npm run package:mac` |
| macOS 通用版 | `bash scripts/package-mac.sh universal-apple-darwin` |
| Windows x64 | `npm run package:win` |

产物位于 `src-tauri/target/` 下的 `release/bundle/`（指定目标时位于 `<目标>/release/bundle/`）。macOS 打包前严格校验所有架构的应用签名。推送形如 `1.2.0` 的版本号标签（不带 `v` 前缀，需与 `tauri.conf.json` 的版本一致）会自动构建并发布安装包。

## 数据与文档

档案位置：

- macOS：`~/Library/Application Support/com.railfolio.app/trips.json`
- Windows：`%APPDATA%\com.railfolio.app\trips.json`

车站信息来自 12306，坐标参考 OpenStreetMap、[pooobaby/train](https://github.com/pooobaby/train) 和 heywhale 数据集，部分站点坐标可能不准确。

详见 [架构说明](docs/architecture.md) 与 [界面及统计口径](docs/product.md)。
