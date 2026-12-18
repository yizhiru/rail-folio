# <img src="public/icon.png" width="44" height="44" align="center" alt=""> 火车记 · Rail Folio

把坐过的火车画在地图上，按年份回顾旅程，或把一段时间的足迹做成视频。行程档案保存在本机。

**[下载最新版](https://github.com/yizhiru/rail-folio/releases/latest)** · macOS 通用版（Apple 芯片与 Intel）和 Windows x64 · [1.4.1 更新说明](docs/releases/1.4.1.md)

## 使用

- **添加行程**　同步 12306 订单、识别车票图片、粘贴文本、手动录入或导入 JSON / CSV。图片识别首次需安装约 22 MB 的模型，之后可离线使用。
- **探索地图**　全屏查看已出行记录，按日期、地点、车型或标签筛选。放大地图可查看更多地名，点击地点或线路可查看详情。弧线仅示意起终点，线越粗，沿该方向乘车的次数越多。
- **分享足迹**　在总览或年度回顾中导出 PNG，或选择最近一年、全部行程、自定义日期等时间段，在本机生成横屏或竖屏视频。视频默认只显示城市和月份，支持导出前预览。
- **备份与恢复**　在「设置」中导出完整 JSON、恢复历史备份或找回已删除的行程。CSV 适合用表格整理行程。

## 开发

安装 Node.js、Rust 和[平台构建工具](docs/architecture.md#构建环境)后运行：

```bash
npm ci
npm run tauri dev
```

[产品与统计口径](docs/product.md) · [架构与测试](docs/architecture.md) · [打包](docs/architecture.md#打包)

车站信息来自 12306，坐标参考 OpenStreetMap、[pooobaby/train](https://github.com/pooobaby/train) 和 heywhale 数据集，部分站点可能存在偏差。
