# Changelog

本项目所有值得记录的变更。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [3.0.0] - 2026-12-08

从 2.3.0 到 3.0.0 是三个月、160 个提交。中间 2.4.0～2.6.0 这条高速迭代线没有逐个记
在这里（发得太快，都在 commit 与 tag 注释里），下面按主题合并说明。

一句话概括：**从「能用的日历」变成「能装、能升级、能扩展的桌面应用」。**

### 🚀 产品化（本次里程碑）

- **分发的三种形态**：NSIS 安装包、MSI、便携版 zip，均由 CI 在打 `v*` tag 时自动构建
- **主进程接管后端生命周期**：Tauri 主进程负责拉起 sidecar 后端（动态端口探测）并用
  Job Object 兜住，应用退出时子进程不会残留；重复启动由单实例插件接管，直接唤起已有窗口
- **数据目录迁到 `%APPDATA%\TT Calendar`**：卸载不再递归删数据；首次启动自动导入便携版数据
- **应用内自动更新**：三级更新源（GitHub / ghfast / gh-proxy）+ Gitee 镜像，安装包签名校验；
  启动 5 秒后自检、跨天再检，有新版本弹窗提醒，可「稍后提醒」
- **插件市场**：设置页一键安装/更新/卸载，registry 校验 SHA-256，可打开插件目录
- **诊断与备份**：一键导出诊断包（含真实版本号）、每日 SQLite 热备份保留 14 天
- **首次启动引导**与旧库导入

### 🔌 订阅与插件

- 订阅源彻底插件化：任何外部日历源 = 一个 `Source` 子类，放入 `plugins/` 即注册，官方与第三方双轨
- 英为财情经济日历（Cloudflare 站点 + cookie 注入）、集思录投资日历适配
- 图层声明式播种、`field_specs()` 字段规格化，插件无需写前端；插件协议带版本号，不兼容时给出可读原因

### ☁️ 多端同步

- 新增 **Gitee 私有仓库通道**，境内直连不需要代理；与 GitHub 通道共用同一套三方合并逻辑
- 快照 + 合并 + tombstone 删除同步；行顺序变化不再制造空 commit

### 🎨 界面

- 五视图重做：周视图改 7 列计划板、日视图改日期书脊 + 议程、待办矩阵改四象限仪表盘、
  看板改固定泳道 + 空列投放区、甘特改排期视图（未排期集中收纳）
- 主题配色语义化，外壳与调色板全面跟随；无边框窗口改自绘标题栏 + 统一动效
- 待办「今日」容量计、右详情栏改抽屉、跨视图切换动效

### 🪟 Windows 兼容

- **Win10 修复**：去掉 `SetWindowRgn` 强裁（灰竖条与拖拽掉帧的根因），改用透明窗口 + WebView
  CSS 圆角；Win11 仍走 DWM 原生圆角
- 图标补白色圆角底板，深色任务栏不再「隐身」
- 界面可缩放、侧栏跟窗口走；启动前清理旧进程，修掉重复启动的 WebView2 黑屏

### 🐞 稳定性（几次真事故）

- **升级后后端起不来**：CI 打包漏装 `websockets` + 覆盖安装残留旧文件 + Python 把它当
  namespace 包，三层叠加才炸。补齐依赖、安装前清空旧 backend 目录、更新时序改为
  「下载 → 收后端 → 安装」，并让后端 stderr 落盘（详见 `docs/EXE_LOADING_TROUBLESHOOT.md` §10）
- **日历不自己翻页**：「今天」改为活口，跨零点自动翻页，休眠唤醒与窗口聚焦都会纠偏
- 打包版插件加载失败（缺 `tt_calendar.utils.text_utils`、缺 `tzdata`）等问题逐个补齐

### 🌏 国际化

- 补齐 zh-Hant / fr / es / ru 四套字典（各 560 条），界面语言可在设置中切换

## [2.3.0] - 2026-09-07

### 🧩 订阅插件系统（本次里程碑）

- **订阅源插件化**：任何外部日历源 = 一个 `Source` 子类（`plugins/*.py`），放入 `plugins/` 目录即注册，无需改核心代码
- **插件独立仓库**：插件不再捆绑在 TT Calendar 主程序里，统一发布在 **TT_Calendar_Plugins** 社区插件仓库（当前收录：英为财情经济日历、集思录投资日历），主仓库 README 说明安装步骤
- **统一刷新调度**：注册表驱动，刷新窗口由各源声明；routes 不再硬编码任何具体源
- **图层声明式播种**：`Source.layer_specs()` 声明图层，核心播种器遍历注册表，不覆盖用户手动开关
- **字段 UI 规格化**：`field_specs()` 描述 extra 字段如何展示（meta / 重要性星级 / 多列数值 / 徽标），前端 `SourceFields` 按规格渲染，插件无需写前端
- **订阅元数据 API**：`GET /api/sources` 下发全部可用源与字段规格
- **新增 [插件开发指南](docs/SUBSCRIPTION_PLUGIN_GUIDE.md)**，方便社区共享订阅插件

### ➕ Added

- **英为财情（investing.com）经济日历适配**：全新 v2 occurrences API、curl_cffi 模拟 Chrome 指纹绕过 Cloudflare、浏览器 cookie 注入、按国家分图层（16 国校准 + 兜底图层）、超页日期窗口拆分
- **待办多视图**：矩阵（含"有空"象限）/ 看板（按重要度/标签着色 + 完成折叠）/ 甘特（月视图）/ 便签墙 / 罐子视图
- **待办操作增强**：双击列表行/便签打开笔记编辑弹窗、保存按钮 + Ctrl+Enter、列表重命名、每日提醒横幅（未计划今日完成项）
- **订阅总开关**：一键隐藏某订阅的全部图层与事件（侧栏 + 日历圆点）
- **日程多日支持**：统一新建弹窗、多日涂色/事件按天展开、连续条加粗渐变、自动建待办（opt-in）
- **数据同步增强**：GitHub 双向同步完善（空仓库引导、pull_overwrite 覆盖本地专属表、启动同步配置、关闭前同步）
- **农历/节气**：内置农历日历支持
- **测试基建**：Vitest + Testing Library、CDP 驱动 Edge 端到端测试

### 🔧 Fixed

- 待办新建防重复提交（空 id + effect 竞态）
- 待办编辑丢失（effect cleanup 时 flush 待写改动）
- 月视图初始月份写死为 8 月（改为按当前日期打开）
- Tauri exe 内嵌旧 dist 的发布问题（sidecar 三份副本同步）
- 后端打包缺 borax（hiddenimports 补齐）

### 🏗️ 架构

- 后端 `Source` 抽象 + `plugins/` 目录发现（`_OFFICIAL` 官方插件 + 第三方扫描双轨）
- `tt_calendar/sources/` 收敛为协议 + 注册中心，不再含任何具体源代码
- `ensure_default_layer_configs` / `_refresh_one_subscription` 通用化

## [2.2.0] - 2026-08-15

**多设备同步（GitHub 私有仓库）**：快照 + 三方合并 + tombstone 删除同步。

（完整历史版本记录：见 git tag `v2.2.0` 及更早提交说明。）

<!-- 链接区 -->
[2.3.0]: https://github.com/TTDiang2/TT_Calendar/releases/tag/v2.3.0
[2.2.0]: https://github.com/TTDiang2/TT_Calendar/releases/tag/v2.2.0
