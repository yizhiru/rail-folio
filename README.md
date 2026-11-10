# 火车记 · Rail Folio

个人乘车档案桌面应用，行程保存在本机。支持地图与年度统计、JSON/CSV 导入导出、12306 订单同步，以及 macOS 本机截图 OCR。

## 下载

在 [Releases](https://github.com/yizhiru/rail-folio/releases/latest) 下载 macOS 通用版或 Windows 64 位安装包。macOS 打开 DMG 后，将「火车记」拖到「应用程序」。

macOS 版本采用 ad-hoc 签名、未经 Apple 公证；Windows 安装包未签名，首次运行可能提示未知开发者。

## 开发

```bash
npm install
npm run tauri dev   # 启动桌面应用
npm test            # 运行测试
```

`npm run dev` 可预览网页界面，数据存于浏览器，不支持 OCR 和 12306 同步。订单同步需在桌面应用中自行登录，应用不保存账号密码。

## 打包

在对应平台执行：

| 平台 | 命令 |
|---|---|
| macOS 本机架构 | `npm run package:mac` |
| macOS 通用版 | `bash scripts/package-mac.sh universal-apple-darwin` |
| Windows x64 | `npm run package:win` |

产物位于 `src-tauri/target/` 下的 `release/bundle/`（指定目标时位于 `<目标>/release/bundle/`）。macOS 打包前严格校验所有架构的应用签名。推送 `v*` 标签会自动构建并发布安装包。

## 数据与文档

档案位置：

- macOS：`~/Library/Application Support/com.railfolio.app/trips.json`
- Windows：`%APPDATA%\com.railfolio.app\trips.json`

车站信息来自 12306，坐标参考 OpenStreetMap、[pooobaby/train](https://github.com/pooobaby/train) 和 heywhale 数据集，部分站点坐标可能不准确。

详见 [架构说明](docs/architecture.md) 与 [界面及统计口径](docs/product.md)。
