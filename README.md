# 火车记 · Rail Folio

把坐过的火车画在地图上，按年份回顾走过的城市、常坐的线路和旅途花费。行程档案保存在本机。

**[下载最新版](https://github.com/yizhiru/rail-folio/releases/latest)** · macOS 通用版（Apple 芯片与 Intel）和 Windows x64

## 使用

- **添加行程**　同步 12306 订单、识别车票图片、粘贴文本、手动录入或导入 JSON / CSV。图片识别首次需安装约 22 MB 的模型，之后可离线使用。
- **查看足迹**　点击地图上的城市、车站或线路查看行程。总览和年度回顾只统计已出行记录，分享图片默认隐藏花费。
- **备份与恢复**　在「设置」中导出完整 JSON、恢复历史备份或找回已删除的行程。CSV 适合用表格整理行程。

## 开发

安装 Node.js、Rust 和[平台构建工具](docs/architecture.md#构建环境)后运行：

```bash
npm ci
npm run tauri dev
```

[产品与统计口径](docs/product.md) · [架构与测试](docs/architecture.md) · [打包](docs/architecture.md#打包)

车站信息来自 12306，坐标参考 OpenStreetMap、[pooobaby/train](https://github.com/pooobaby/train) 和 heywhale 数据集，部分站点可能存在偏差。
