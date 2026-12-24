把每台服务器变成一张贴在墙上的手写便利贴。

## v1.1.4 更新日志

- **流量单位按节点配额基准自适应（GB / GiB）**：
  - `formatTraffic` 与 `calculateTrafficUsage` 根据节点配置的 `traffic_limit` 自动推断基准单位：`GB` / `TB` 配额按十进制 `GB`（`1,000,000,000`）显示，`GiB` / `TiB` 配额按二进制 `GiB`（`1,073,741,824`）显示；
  - 同步更新 `PaperCard` 与 `Instance` 详情页的上下行总流量与配额展示，保持内存、显存、磁盘与瞬时速率原有格式不变；
  - 保留 `formatTrafficGB` 兼容导出。

## 安装

在 Komari 后台 **设置 → 主题** 上传下面的 ZIP，或在 **市场 → 主题市场** 中搜索 `Adhesive Note`。

安装包的 SHA-256 见附件 `.sha256` 文件。

需要 Komari 1.0.7 及以上。
