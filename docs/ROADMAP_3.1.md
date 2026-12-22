# 3.1 版本思路：插件市场 v2（草案 · 2026-12-22）

> 3.1 的主题已定为**插件市场**，不加别的功能。
> 原 3.1 草案（Mac 平台版）已存档到 `docs/PLAN_MAC_PORT.md`，顺延。
> 本文档只摆事实和方案，不排期；看完再决定先做哪一块。

---

## 结论先行

| 议题 | 结论 |
|---|---|
| 3.1 主题 | 插件市场 v2：独立页面 + 更顺的发布/安装链路 |
| 触发案例 | 用户自制的 `holiday_plugin`（休市日历），已在本地跑通 |
| 现在市场的问题 | 藏在设置页最底部；只有列表没有详情/搜索/分类；**只支持单文件 `.py`**；发布要作者自己跑 `gen_registry.py` 并回传 |
| 核心改动 | ① 插件包格式（支持 `py + 数据/资源`，兼容旧单 `.py`） ② 独立插件页面（tab：已安装 / 插件市场） ③ 发布流水线（CI 自动校验 + 生成 registry） |
| 本版不做 | Mac 版、提醒/托盘、其他功能 |

一句话：**现在市场是"能用的开关"，3.1 要做成"好逛、好装、好发的市场"。**

---

## 进度（2026-12-22 已落地）

- ✅ 插件包格式：`plugins/<source_id>/` + `plugin.json`（entry/数据文件），加载器支持；旧单 `.py` 兼容
- ✅ 市场后端：bundle 的列表 / 安装（安全解压 + 试导入）/ 更新 / 卸载 / 本地 `.zip` 上传
- ✅ 前端：顶栏订阅弹窗新增 tab「订阅 / 插件市场」；设置页不再内嵌插件市场
- ✅ 插件仓库：`gen_registry.py` 支持包目录并生成确定性 zip；`holidays.zip`（v1.0.0）已上架，registry `format: bundle`
- ✅ 本地验证：市场下载安装 → 发现 `holidays` → 21 图层（16 默认启用）→ 抓 47 条 / 入库 39 条 → 月视图可读
- ⏳ 后续打磨：市场卡片详情/搜索/分类、发布 CI 完善、更新提示

---

## 1. 现在的插件市场是怎么转的

### 1.1 数据从哪来

插件仓库独立：`TTDiang2/TT_Calendar_Plugins`。里面的 `registry.json` 不是手写的，
由仓库里 `tools/gen_registry.py` 直接 import 每个插件、读 `Source` 子类声明生成
（`source_id` / `display_name` / `file` / `url` / `sha256` / `size` / 图层清单等）。

### 1.2 为什么访问不了 GitHub 也能看到市场

`backend/plugins_api.py` 做了两层兜底：

1. **多源并发赛跑**（`_mirror_urls` + `_get_first`）：同一个地址展开成
   `raw.githubusercontent.com`（官方） → `cdn.jsdelivr.net/gh/...`（CDN 镜像） → `ghfast.top`（公共反代），
   同时请求，谁先回来用谁；总耗时压到一个超时的量级。
2. **本地缓存**：registry 拉到后写 `data/plugin_registry.json`，6 小时 TTL；
   网络全挂时回退缓存（**包括过期缓存**），所以断网也能看到上次的列表。

另外：插件文件下载后仍要做 **sha256 校验**（兼容 CRLF/LF 两种换行）+ 临时文件试导入验证
`source_id`，镜像被篡改也装不上。这就是"没 GitHub 也能用"的全部秘密，不是另有服务器。

### 1.3 现有插件协议与限制

- 插件 = `plugins/*.py` 里的一个 `Source` 子类：自声明 `layer_specs()`、刷新窗口、可选
  `field_specs()`。加载器（`tt_calendar/sources/__init__.py`）只扫 **顶层** `*.py`，坏插件记
  `load_errors()` 不拖垮启动。
- 市场只认 **单个 `.py` 文件**：`PLUGIN_FILE_RE = ^[a-z0-9_]+\.py$`，下载、校验、试导入、卸载
  全按一个文件来；上限 2 MB。
- 市场 UI 在 `SettingsDialog` 的最下面（`<PluginManager />`，挨着"更新"和"诊断"）：
  一个 `max-h-[300px]` 的列表 + 四个按钮（刷新 / 打开插件目录 / 从本地文件安装 / 安装/卸载）。
  没有详情、没有搜索、没有分类、没有版本号、没有作者信息。

---

## 2. holiday_plugin 暴露的问题（实测）

用户放到 `plugins/holiday_plugin/` 的插件事儿：**三个文件**

| 文件 | 作用 | 是否该随插件发布 |
|---|---|---|
| `holidays.py` | 源：`source_id="holidays"`，21 个图层（中国内地休市/调休 + 19 个海外市场） | ✅ |
| `holidays_data.json` | 27 KB 年度快照（海外市场假日 + 内地兜底） | ✅ 运行时必需 |
| `gen_holidays_data.py` | 生成快照的维护脚本（依赖 pandas / exchange_calendars） | ❌ 不能放 `plugins/` 根目录，会被当插件扫到并报错 |

实测结论：

1. **原样放在 `plugins/holiday_plugin/` 不生效** —— 加载器只 `glob("*.py")` 顶层，不会递归子目录。
2. 把 `holidays.py` + `holidays_data.json` 复制到 `plugins/` 顶层后就跑通了：
   - 发现 `holidays`；播种 21 个图层（16 个默认启用，`tr/sa/mx/ar/cl` 5 个默认关）
   - 用 2026-12-20 ~ 2027-01-10 试抓：拉到 47 条事件（内地在线刷新走 holiday-cn 的 jsDelivr 镜像，海外读快照），
     按启用图层入库 39 条，月视图接口能读到
3. **但当前市场装不了它**：市场只下载单个 `.py`，不会带 `holidays_data.json`；试导入时会因
   找不到 JSON 报错。这就是 v3.1 第一个要解决的结构问题。

**短期可行**：把 `holidays_data.json` 内嵌进 `holidays.py`（zlib+base64 后约 5.7 KB），
单文件立刻能按现有市场流程上架。**长期正解**：插件包格式（见 §4）。

---

## 3. 产品形态：独立插件页面

你的想法（"依赖插件页面，切 tab 看市场里的插件"）方向是对的。建议结构：

```
侧栏/顶栏一级入口「插件」
└── 插件页
    ├── Tab 1：已安装        本地有哪些、版本、可更新、启用的图层、打开目录、卸载
    └── Tab 2：插件市场      官方 registry 的可见列表：卡片 + 搜索 + 分类 + 安装/更新
        └── 点卡片 → 详情抽屉/弹窗：介绍、图层清单、需不需要联网/凭据、权限提示、更新日志
```

要点：

- **卡片**：图标/首字母、显示名、一句话简介、作者、版本、分类/标签、大小、图层数、是否已安装/可更新、主要动作按钮。
  当前 `list_plugins()` 只返回 `source_id / display_name / group / needs_internet / file / size /
  layer_count / installed / update_available`，要加 `description / author / version / category / icon / changelog`。
- **搜索 + 分类筛选 + 排序**（推荐/最新/名称）；现在的 `max-h-[300px]` 列表撑不住插件变多。
- **状态提示**：显示数据源是"官方 / 镜像 / 本地缓存"、上次更新时间；离线时明确提示但保留缓存列表（现在已有 `offline` 字段，可沿用）。
- **设置页**：保留一个"插件管理 → 打开插件页"的入口即可，不再把整个市场塞在设置最底部。
- **本地安装入口**：保留"从本地文件安装"，并升级为支持 `.py` 和插件包（`.zip`）。

---

## 4. 发布链路：让作者更省心

现在作者要：写 Source 子类 → 把 `.py` 放插件仓库根目录 → 自己装好 `tt_calendar` 依赖跑
`tools/gen_registry.py` → 提交。对不熟 Python 的作者不友好，而且带数据文件的插件根本进不去。

建议方向：

1. **插件包格式**（兼容旧单 `.py`）
   - 包 = 一个目录或 `.zip`：`plugin.json`（元数据 + 入口文件声明）+ 代码 + 数据/资源
   - `manifest` 起码有：`source_id / name / version / author / description / category / tags / entry / protocol_version / files`
   - 加载器按 manifest 的 `entry` 加载（**不要**扫描包内所有 `.py`，否则 `gen_*.py` 这种辅助脚本会被误加载）
   - 安装 = 下载 zip → sha256 校验 → 解压到 `plugins/<source_id>/`（防 zip-slip / 符号链接 / 大小上限）→ 试导入验证 → 完成
   - 卸载 = 整目录删除（只允许 registry 登记过的）
   - 旧单 `.py` 插件继续原样工作
2. **发布自动化**
   - 插件仓库上 CI（GitHub Actions）：PR 时在干净环境跑导入校验（唯一 `source_id`、协议版本、体积、sha256）并自动重新生成 `registry.json`，取代作者手跑 `gen_registry.py`
   - 提供模板仓库 / 提交指南 / 一键打包脚本（把 `holiday_plugin/` 这种"py + json"打成 zip）
   - registry 增加元数据字段（`version / description / author / category / tags / icon / changelog`），向后兼容：旧客户端读 JSON 会忽略未知字段；**但旧客户端不会装 zip 包**，所以包格式条目需要声明最低客户端版本（例如 `min_app_version: "3.1.0"`），旧客户端列表里要么隐藏要么标"需升级"
3. **版本与更新**
   - 现在 `update_available` 靠 sha256 比较（文件变了就算更新）；有 `version` 后卡片能显示版本号/更新日志，更新提示更像回事

---

## 5. 建议的里程碑（不排期，只列依赖顺序）

| 阶段 | 内容 | 说明 |
|---|---|---|
| M1 · 地基 | 插件包格式（目录/zip + manifest）、加载器支持、市场安装/卸载、holidays 上架 | 先把"带数据的插件上不了架"解决；holiday 插件正好当第一个真实用例 |
| M2 · 页面 | 独立插件页面 + 两个 tab + 卡片/搜索/分类/详情 | 视觉活，风险低，可并行 |
| M3 · 发布 | 插件仓库 CI 自动校验/生成 registry、打包脚本、提交模板 | 让下一位作者不用碰 `gen_registry.py` |
| M4 · 打磨 | 更新提醒、本地包安装、离线/镜像状态展示 | 收尾 |

---

## 6. 待拍板 / 已拍板

| # | 问题 | 结论 |
|---|---|---|
| 1 | holidays 插件怎么上架 | ✅ 已按 M1 包格式上架（`holidays.zip`，版本 1.0.0） |
| 2 | 插件页面入口 | ✅ 订阅弹窗内加 tab（订阅 / 插件市场），设置页不再内嵌市场 |
| 3 | 包格式 | ✅ zip + `plugin.json`（`format: "bundle"`），旧单 `.py` 继续支持 |
| 4 | 元数据范围 | 已落 `version / description / author / category`（可选）；图标/更新日志后续补水 |
| 5 | 插件仓库改造 | ✅ `gen_registry.py` 已支持包 + 生成 zip；`validate.yml` CI 雏形已加 |
| 6 | 老客户端兼容 | 旧版 3.0 按 `PLUGIN_FILE_RE` 过滤 `.zip` 条目 → 自动忽略，不会装坏；无需额外字段 |

---

## 附：本地已做的处理（2026-12-22）

- 旧临时副本（`plugins/holidays.py` + `plugins/holidays_data.json` 顶层平铺）已删除；改为通过新市场流程安装到 `plugins/holidays/`（含 `plugin.json` / `.tt_installed.json`），`plugins/*/` 已加入 `.gitignore`；
- `plugins/holiday_plugin/` 保留作原始源目录（加载器不会扫没有 `plugin.json` 的普通子目录）；
- 已用隔离数据目录 + 真实市场源验证：jsDelivr 下载 `holidays.zip` → 校验 sha256 → 解压 → 试导入 → 21 图层播种 → 47 条事件抓取 / 39 条入库 → 月视图可读；
- 插件仓库 `TT_Calendar_Plugins` 已推送提交 `3c76ae2`（工具 + holidays 包 + registry + CI）；应用仓库改动尚未提交。
