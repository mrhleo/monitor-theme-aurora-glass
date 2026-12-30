# My World · 液体玻璃我的地球

> 原名 Aurora Glass · 极光玻璃，v1.2.0 起更名为 My World · 液体玻璃我的地球（主题 short 与仓库地址不变，更新不丢配置）。

为 [极简探针 Monitor](https://github.com/monitor-probe/monitor)（monitor-probe/monitor）制作的原创玻璃拟态公开状态页主题。首页全球节点板块可在「立体展示」（可拖拽旋转的真实 3D 地球仪，NASA 昼 / 夜地球贴图 + 大气辉光）与「平面展示」（平面展开世界地图）之间切换，节点按国家位置落点；液体玻璃毛玻璃卡片，夜间 / 白天明亮双模式，中文界面。

原生 HTML / CSS / JS，**零构建依赖**：`dist/` 里的文件就是最终产物，改完重新打包即可，不需要 npm install，也不需要 Vite / React。

![预览](preview.png)

## 功能

- **立体 / 平面双展示**：全球节点板块右上角可切换「立体展示 / 平面展示」，访客选择会被记住，也可在主题设置里指定默认。立体展示是自写 WebGL 渲染的真实 3D 地球——夜间明亮昼面 + 夜面城市灯光、白天更明亮的 Blue Marble 地球，带光照、昼夜分界、海洋高光、云层与菲涅尔大气辉光，自动缓慢旋转，可拖拽（带惯性）；平面展示是平面展开世界地图——陆地轮廓由昼面贴图采样生成，液体玻璃昼夜配色填充 + 海岸辉光 + 稀疏经纬线。两种展示节点都按国家代码的近似中心坐标落点（内置 132 个国家/地区坐标，同国多节点自动小偏移），在线光点呼吸脉冲、离线灰色，节点间有白色弧线光轨（平面为点状弧线），悬停看节点名、点击光点打开详情，图例与分组 / 大洲筛选口径一致；`prefers-reduced-motion` 时静止，WebGL 不可用时立体展示降级为静态贴图球。面板图例显示在线 / 离线数与覆盖国家数，可在主题设置中关闭。
- **总览统计**：紧凑 Hero 区（地球仪面板约占 1/3 宽），右侧 6 个长条框（每排 3 个、共 2 排，与地球仪等高）：第一排在线 / 全部节点、硬盘已用 / 总容量（附百分比与进度条）、CPU 使用率（在线节点平均，附最高使用率与设备），第二排实时上下行总速率（附最忙节点）、本月与今日流量、累计流量。CPU 使用率与硬盘只统计有数据的在线节点；按分组 / 大洲切换时总览随筛选统计。无地球仪时总览为 3 列 × 2 排。
- **节点卡片**：桌面端一行 4 个（中屏 3 个、平板 2 个、手机 1 个）。在线状态、地区、分组、系统 / 架构、CPU / 内存 / 磁盘进度条、流量额度进度（设了上限时）、实时速率、负载、运行时间、今日 / 本月流量、公开备注、价格与到期天数、离线时长。卡片不显示探测点延迟/丢包（详情里看）。
- **搜索 / 筛选 / 排序**：关键词搜索（按 `/` 快速聚焦）、在线 / 离线筛选、用户自设分组标签（左侧，读节点分组字段），排序支持默认 / 名称 / CPU / 内存 / 磁盘 / 本月流量 / 实时网速 / 到期时间。分组行右侧靠右对齐有**大洲筛选**（欧洲 / 亚洲 / 美洲 / 非洲 / 大洋洲，带台数）：某大洲下有机器才显示、没有自动隐藏；与分组、搜索、在线状态叠加筛选，总览与地球仪光点随筛选结果统计，再次点击已选大洲或「全部地区」取消。
- **节点详情**：点击卡片打开，含完整指标（内核、Swap、TCP/UDP/进程、流量重置日等，管理员登录时另显示主机名 / 地址 / 私有备注）和 Canvas 历史曲线（CPU·内存·磁盘、网络速率、延迟多线），时间范围按 Hub 的历史保留天数生成。
- **实时更新**：WebSocket（`/api/ws?gzip`，支持压缩帧）优先，断开自动重连并以 5 秒 REST 轮询兜底；页面切到后台暂停、切回前台立即刷新；接口出错显示 Hub 的中文错误信息，不伪造数据。
- **夜间 / 白天双模式**：夜间为深空夜色 + 极光光晕 + 深色液体玻璃，地球夜面灯光；白天为全套明亮玻璃——晴空蓝背景，总览框、节点卡片、顶栏与地球仪面板的框内颜色相应变亮与背景融为一体，地球昼面明亮渲染，像晴空下的液体玻璃。默认跟随系统，可在主题设置里指定，访客可用右上角按钮手动切换并记忆。5 种主题强调色可选（白天自动加深保证可读）。
- **液体玻璃立体感**：多层投影与景深、玻璃渐变描边与顶部内高光、卡片悬停微抬升、进度条光泽、地球仪面板深空层次与大气辉光。
- **响应式与无障碍**：手机单列、平板双列、桌面一行四卡；键盘焦点可见、`prefers-reduced-motion` 时停用背景动画、`backdrop-filter` 不支持时自动降级为高不透明底色。

## 安装

### 方式一：上传主题包（推荐）

1. 从本仓库的 [Releases](https://github.com/mrhleo/monitor-theme-aurora-glass/releases) 下载 `theme.tar.gz`（或自行打包，见下文）。
2. 登录 Monitor 后台，进入「主题」页，选择上传主题包，选中 `theme.tar.gz` 并启用 **My World · 液体玻璃我的地球**。

> 注意上传的是名为 `theme.tar.gz` 的主题包，不是源码压缩包。

### 方式二：从 GitHub 仓库安装

在后台「主题」页填入仓库地址即可一键安装 / 更新：

```text
https://github.com/mrhleo/monitor-theme-aurora-glass
```

### 方式三：手动放目录

把 `theme.tar.gz` 解压到 Hub 的主题目录下名为 `aurora-glass` 的子目录中（目录名必须与 `theme.json` 的 `short` 一致），例如一键部署的默认路径：

```bash
mkdir -p /opt/monitor/data/themes/aurora-glass
tar -xzf theme.tar.gz -C /opt/monitor/data/themes/aurora-glass
```

解压后应为 `aurora-glass/theme.json`、`aurora-glass/preview.png`、`aurora-glass/dist/index.html` 等。

### 反向代理

主题只有根路径一个页面（详情是弹窗，不占路由）。反代 / WAF 按路径放行时需放行：`/`、`/assets/*`、`/favicon.svg`、`/apple-touch-icon.png`，以及 Hub 的 `/api/*`（含 WebSocket 升级头）和 `/admin`。

## 主题设置

在后台「主题」页本主题卡片的设置按钮中修改，保存后刷新公开页生效。设置公开可读，只控制显示，不控制权限。

| 设置项 | 默认 | 说明 |
| --- | --- | --- |
| 默认配色 | 跟随系统 | 跟随系统 / 白天明亮 / 夜间；白天为全套明亮玻璃与背景融合，访客手动切换后以访客选择为准 |
| 主题强调色 | 海洋蓝 | 海洋蓝 / 翡翠绿 / 星云紫 / 琥珀橙 / 玫瑰粉 |
| 公告 | 空 | 页面顶部纯文本公告，留空不显示 |
| 显示地球仪 | 开 | 首页全球节点板块（立体 / 平面）与节点落点 |
| 节点默认展示 | 立体展示 | 立体展示 / 平面展示；访客在面板上切换后以访客选择为准并记忆 |
| 显示总览 | 开 | 节点列表上方的统计卡 |
| 显示价格与到期 | 开 | 卡片与详情中的价格、周期、到期天数 |
| 页脚文字 | 空 | 页面底部纯文本，留空不显示 |

## 演示模式

在状态页地址后加 `?demo=1` 即可用虚构节点预览效果（界面顶部有明确的「演示数据」标注），可叠加 `&node=1` 直接打开某节点详情，`&mode=light` / `&mode=dark` 预览白天 / 夜间，`&view=flat` / `&view=globe` 预览平面 / 立体展示。本地预览：

```bash
npm run serve        # 或 python3 -m http.server 4173 --directory dist
# 打开 http://127.0.0.1:4173/?demo=1
```

不加 `demo=1` 时页面只读真实接口；接口失败会显示错误状态，不会用演示数据冒充。

## 二次开发

```
monitor-glass-theme/
├── theme.json          # 主题清单：name/short/description/version/author/url + config 设置声明
├── preview.png         # 面板预览图（1280×800）
├── dist/               # 最终产物，Hub 直接当静态文件提供
│   ├── index.html      # 入口（favicon 固定引用 /favicon.svg 与 /apple-touch-icon.png）
│   ├── favicon.svg
│   ├── apple-touch-icon.png
│   └── assets/
│       ├── app.css     # 全部样式（CSS 变量驱动双模式背景、深色玻璃与强调色）
│       ├── app.js      # 全部逻辑（接口、渲染、地球仪、图表、演示数据）
│       ├── earth-day.jpg    # 地球昼面贴图（NASA Blue Marble，4096×2048）
│       └── earth-night.jpg  # 地球夜面贴图（NASA Earth at Night，4096×2048）
├── scripts/
│   ├── validate.mjs    # 校验 theme.json / config / 必需文件 / Hub 上限
│   └── pack.mjs        # 打包 release/theme.tar.gz（+ .sha256）
└── release/theme.tar.gz
```

```bash
npm run check   # JS 语法 + 主题规范校验
npm run pack    # 校验并打包到 release/theme.tar.gz
gzip -t release/theme.tar.gz   # 检查压缩流完整性（Hub 安装时也会校验）
```

改样式主要动 `dist/assets/app.css` 顶部的 CSS 变量；改文案 / 逻辑动 `dist/assets/app.js`。新增站点设置时，在 `theme.json` 的 `config` 里声明，并同步 `app.js` 顶部的 `DEFAULTS`。发布新版本时同步修改 `theme.json` 与 `package.json` 的 `version`。

## 对接的接口

全部为同源只读接口，与官方主题开发文档一致：

| 接口 | 用途 |
| --- | --- |
| `GET /api/me` | 站点名、登录状态、公开页开关、历史保留天数 |
| `GET /api/nodes` | 节点列表、实时指标、累计 / 本月 / 今日流量、价格与到期 |
| `GET /api/nodes/{id}/metrics?hours=&points=&series=` | 历史指标与延迟记录（`probes` 为探测点名称，`loss` 为丢包比例） |
| `GET /api/ws?gzip` | 每 2 秒推送节点快照（gzip 二进制帧，兼容旧 Hub 的文本帧） |
| `GET /api/themes/aurora-glass/config` | 站长保存的主题设置（未保存的项由主题默认值补齐） |

节点字段按「可能不存在」处理：离线或刚连接未上报时 `metrics` 为 `null`；坏数据只让该节点指标显示为不可用。所有服务端字符串都用 `textContent` 渲染，不拼 `innerHTML`。

## 参考与致谢

本主题的代码与设计为原创实现，开发时参考了以下资料核对格式与接口约定（未复制其代码与素材）：

- 官方主题开发文档：<https://monitor-document.pages.dev/dev/theme>
- 官方默认主题（接口与字段范本）：<https://github.com/monitor-probe/monitor-theme-default>
- [arimrs/monitor-theme-hello-world](https://github.com/arimrs/monitor-theme-hello-world)：优先参考其主题包结构、`theme.json` 配置声明方式与打包校验思路。
- [Ethan2258/monitor-theme-Glyphscape](https://github.com/Ethan2258/monitor-theme-Glyphscape)：参考其功能组织（分组、筛选排序）与打包规范检查项。

## 地球贴图来源与许可

地球仪贴图为 NASA 公共领域影像，经 three-globe 示例仓库镜像获取后压缩重采样，随主题包分发（不依赖 CDN）：

- 昼面 `earth-day.jpg`：NASA Blue Marble: Next Generation（Reto Stöckli / NASA Earth Observatory，MODIS 数据），<https://visibleearth.nasa.gov/collection/1484/blue-marble>
- 夜面 `earth-night.jpg`：NASA Earth at Night / Black Marble（NASA Earth Observatory / NOAA，Suomi NPP VIIRS 数据），<https://science.nasa.gov/svs/unprecedented-new-look-at-our-planet-at-night/>

NASA 影像一般不受版权保护，可自由使用（不得暗示 NASA 背书、不得使用 NASA 徽标）。主题代码本身为 MIT。

## 许可

MIT，见 [LICENSE](LICENSE)。
