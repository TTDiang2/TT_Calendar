<div align="center">

# TT Calendar

**每一天，都算数。**

Windows 桌面日历，把日程、待办和倒数日放在一起。免费开源，无需注册，离线可用。

[English](README.md) · **简体中文** &nbsp; [![当前版本](https://img.shields.io/badge/Release-v3.0.0-2563EB)](https://github.com/TTDiang2/TT_Calendar/releases/latest) [![MIT 许可证](https://img.shields.io/badge/License-MIT-00835F)](LICENSE)

**[下载 Windows 版](https://github.com/TTDiang2/TT_Calendar/releases/latest)**　·　[观看宣传片（41 秒）](docs/media/zh-CN/tt-calendar.mp4)

</div>

[![观看中文宣传片，看看日程和待办如何显示在同一张日历上](docs/media/zh-CN/cover.webp)](docs/media/zh-CN/tt-calendar.mp4?raw=true)

## 这周还有哪天能排新任务？

周二上午开例会，下午跟客户沟通，周五还得审完供应商合同。把会议记成日程，给「审核合同」这项待办设置周二开始、周五截止。再有人来约时间，打开月历就能看到这周哪天有空。

![经典主题、柔和配色的月历。11 月 17 日同时有已完成和未完成的待办，18 至 20 日有计划](docs/media/zh-CN/month.png)

**看蓝框里的 17 日。** 绿色记录当天勾掉的待办，黄色表示计划在当天做或当天到期、还没完成的待办。今天可以同时出现两种颜色。图中接下来只有 18 至 20 日排了待办，21 日虽然没涂黄，仍然有看展的日程。

颜色深浅分五档。除了待办数量，重要度、复杂度、计划日和截止日也会影响深浅。想用图里的配色，在 **设置 → 外观** 中把「主题配色」选为 **经典**，「日历涂色」选为 **柔和**。如果之前在「待办忙度」里单独改过颜色，自定义色会优先生效。

<details>
<summary>展开查看周视图、日视图和全年热力图</summary>

| 周视图 · 对照七天的安排 | 日视图 · 按时间查看当天日程 |
| --- | --- |
| ![11 月 16 至 22 日的周计划](docs/media/zh-CN/week.png) | ![11 月 17 日的例会、客户沟通和健身](docs/media/zh-CN/day.png) |

**年视图**把十二个月放在一起，每天只显示一种颜色。今天如果既有计划又有完成记录，会优先显示黄色。点击任意一天，就能跳到对应月份。

![2026 年的待办热力图，绿色显示已完成的工作，黄色显示接下来的计划](docs/media/zh-CN/year.png)

</details>

## 同一份待办，五种视图

在[**列表**](docs/media/zh-CN/list.png)里记下任务，用[**矩阵**](docs/media/zh-CN/matrix.png)分清轻重缓急。推进项目时，切到[**看板**](docs/media/zh-CN/kanban.png)看进度，切到[**甘特图**](docs/media/zh-CN/gantt.png)看工期。要把会议笔记、清单和参考资料摊开来看，就用[**便签墙**](docs/media/zh-CN/stickies.png)。切换视图不用复制任务。只想看今天还剩什么，就打开「今日」。

![同一批待办依次切换便签、列表、四象限矩阵、看板和甘特图](docs/media/zh-CN/views.webp)

## 离出发还有几天？

在**倒数日**里记下出发日期，日历侧栏就会显示离下一个重要日子还有多久。生日可以设为每年重复，纪念日还可以追踪第 100 天、第 1,000 天这样的里程碑。

![倒数日示例，3 天后去京都旅行，右侧是妈妈的生日、圣诞节和项目上线](docs/media/zh-CN/countdowns.webp)

## 把投资日历加进来

**英为财情**可以查看经济数据的发布时间、今值、预测值和前值。**集思录**可以跟踪可转债申购、上市和转股等日期。打开对应图层，点一下日期，就能在日程旁边看到当天的事件。

![英为财情和集思录插件开启后，同一天显示美国零售销售数据和可转债上市事件，图中为示例数据](docs/media/zh-CN/plugins.webp)

在 **设置 → 插件** 点「刷新列表」，选择来源并安装。到「订阅」里点「立即更新」，再在左侧栏打开相应图层。获取新数据需要联网。

也可以为比赛赛程、展览排期等日历源写插件。一个 Python 文件就能定义如何获取和展示事件。插件与应用权限相同，能读取日历数据和访问网络，**请只安装可信来源的插件**。

已有本地 `.py` 插件时，可以直接选择「从本地文件安装」。

[官方插件仓库](https://github.com/TTDiang2/TT_Calendar_Plugins) · [插件开发指南](docs/SUBSCRIPTION_PLUGIN_GUIDE.md)

## 下载与安装

在 [最新发布页](https://github.com/TTDiang2/TT_Calendar/releases/latest) 展开 **Assets**，按文件名选择。Windows 10 及以上版本可以直接使用，无需另装 Python。

| 适用场景 | 选择的文件 |
| --- | --- |
| **日常使用，推荐** | `TT-Calendar-Setup-x.y.z.exe`，为当前用户安装，无需管理员权限 |
| 免安装 | `TT-Calendar-Portable-x.y.z.zip`，完整解压后打开 `TT Calendar.exe` |
| 企业批量部署 | `TT-Calendar-x.y.z.msi`，需要管理员权限 |

同一台电脑请选择一种安装方式。MSI 部署请沿用原来的部署渠道升级，应用内更新使用 EXE 安装包，混用可能产生两条卸载记录。

### 第一次打开

- 双击日期新建日程。选中日期后按 **N** 也能打开新建窗口。
- 按 **T** 回到今天，按 **← / →** 翻到上一页或下一页，按 **/** 搜索事件。
- 在左侧栏切换节假日、调休和待办图层，也可以新建图层，记录阅读、运动等习惯。

界面支持简体中文、繁體中文、English、日本語、한국어、Français、Español 和 Русский。

## 数据、备份与同步

应用默认把数据保存在本机。每天首次启动时自动备份，保留最近 14 份每日备份。升级或卸载应用会保留用户数据。

| 内容 | Windows 默认位置 |
| --- | --- |
| SQLite 数据库 | `%APPDATA%\TT Calendar\data\calendar.db` |
| 每日备份和手动快照 | `%APPDATA%\TT Calendar\backups\` |
| 已安装的插件 | `%APPDATA%\TT Calendar\plugins\` |

在多台电脑上使用时，可以在 **设置 → 数据同步** 连接自己的 GitHub 或 Gitee 私有仓库。同步内容以明文保存在该仓库中，访问令牌由 Windows 在本机加密保存。请使用自己的私有仓库，并限制访问权限。[同步设置](docs/SYNC_SETUP.md) · [同步协议](docs/SYNC_PROTOCOL.md)

日常记录可以离线使用。检查更新、刷新订阅和远程同步会访问网络。应用面向个人电脑，本机 API 无需登录，同一台电脑上的其他程序也能调用它。请勿把这个接口暴露到公网。

## 开发与贡献

<details>
<summary>从源码运行或构建 Windows 安装包</summary>

项目使用 React、TypeScript 和 Tauri 2，后端是 FastAPI 与 SQLite。下面的命令使用与 CI 一致的 Python 3.10 和 Node.js 24。

在仓库根目录启动后端。

```powershell
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --reload --port 8000
```

打开第二个终端，从仓库根目录启动前端。

```powershell
cd frontend
npm ci
npm run dev
```

浏览器打开 <http://localhost:5173>。需要调试桌面窗口时，准备好 Rust 和 Tauri 构建环境，停止前端开发服务器，在 `frontend` 下运行 `npm run tauri:dev`。该命令会自动启动前端，后端请保持运行。

开发版连接本机 8000 端口。安装版由 Tauri 启动内置后端，在 8765 至 8785 之间选择可用端口。在仓库根目录运行 `.\build_release.bat` 可构建发布包，详见[发布手册](docs/RELEASE.md)。

</details>

[更新日志](CHANGELOG.md) · [报告问题或提建议](https://github.com/TTDiang2/TT_Calendar/issues) · [架构](docs/ARCHITECTURE.md) · [设计思路](docs/PHILOSOPHY.md) · [开发指引](docs/AGENT_GUIDE.md) · [MIT 许可证](LICENSE)
