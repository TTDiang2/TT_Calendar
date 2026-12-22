# Mac 平台版思路（原 3.1 草案 · 2026-12-09 · 已顺延）

> 2026-12-22 更新：3.1 的主题已改为**插件市场**（见 `docs/ROADMAP_3.1.md`），
> 本文档作为 Mac 移植的调研结论留存，后续启用时再看。以下正文未改。
>
> ---
>
# 3.1 版本思路（草案 · 2026-12-09）

> 这份文档只有一个目的：**把"3.1 做什么、账怎么算"摆清楚，然后等人拍板。**
> 不排期、不承诺、不动手。看完如果觉得方向不对，改文档比改代码便宜一百倍。
>
> 前置事实：`3.0.0` 已发布；移动端已有实现（另一仓库），不在本仓库范围。

---

## 结论先行

| 议题 | 结论 |
|---|---|
| 3.1 的主题 | **平台版：出 macOS 版**，不加新功能（已定调） |
| 有没有活干 | 有，而且不少：Rust 壳是全篇 Windows 专用，要拆双实现 |
| 能不能在没有 Mac 的情况下做完 | **能做出"CI 绿 + 出包"，做不出"我确认它能用"** |
| 最大的隐性坑 | 不是编译，是 **① 未签名直接崩 ② 无菜单导致 Cmd+C 失效 ③ 无边框窗口没有红绿灯** |
| 建议加的一道保险 | CI 从"能编译"升级为"能启动 + 能打 /health + 能截图"，多花约 1 天，省掉第一波差评 |
| 提醒/托盘/热键（原 3.1 计划） | **本版不做**，顺延到 3.2（理由见 §8） |
| 前置副产品 | 平台抽象层。它既是 Mac 版的必经之路，也能让 3.2 的托盘少踩一次坑 |

一句话：**这版是"移植版"，不是"功能版"。评价标准应该是"在 Mac 上像个 Mac 应用"，而不是"多会了什么"。**

---

## 1. 定调

已确认方向：**不加功能，只出 macOS 版。**

我认同的部分：

- 功能不堆，能把"一个版本只做一件事"贯彻到底，比什么都值钱
- 移动端已有实现，桌面三端补齐的收益是实的（同步、插件订阅都能直接复用）
- 现在的代码里已经有跨平台意识的痕迹：字体栈写了 `-apple-system`，快捷键里有 2 处 `metaKey`，`icon.icns` 也在配置里。不是从零开始

我要提醒的账（不是反对，是记账）：

- **"CI 通过 = 有 Mac 版"这个等式不成立。** 能编译、能启动、能用，是三件事。§3 有具体拆解
- **没有真机，就没有"验收"这一环。** 你能确认的只有"CI 说它成功了"，这在 3.0.0 的发布事故里已经吃过一次教训（2.5.8 后端起不来，是用户端才发现的）
- 所以这版真正的工程目标应该是：**把"能用"的判定尽量前移到 CI，让"用户报 bug"成为第二道防线而不是第一道**

---

## 2. 平台耦合点实测清单

以下全部是仓库实测结果，不是推测。

### 2.1 Python 后端（意外地轻）

| 位置 | 现状 | Mac 上的后果 | 改法 | 量 |
|---|---|---|---|---|
| `tt_calendar/sync/secrets.py:10` | `ctypes.WinDLL("crypt32.dll")`，**模块导入期执行** | `import` 即抛异常 → **后端启动就死** | 拆 `win_dpapi.py` / `mac_keychain.py`，入口按平台选 | 0.5 天 |
| `tt_calendar/paths.py:37,50` | 读 `%APPDATA%` | mac 无此环境变量 → 数据写进**相对路径**（可能在 .app 内部，被签名校验破坏） | 加 `sys.platform == "darwin"` 分支 → `~/Library/Application Support/TT Calendar` | 0.2 天 |
| `tt-calendar-backend.spec` | `backend\\main.py` 反斜杠、`upx=True` | 反斜杠路径在 mac 上仍能工作（Python 容错），但 UPX 对 mach-o 压缩会**破坏签名** | 路径改 `os.path.join`；mac 上 `upx=False` | 0.3 天 |

好消息：`console=True` 在 mac 上产出的是 unix 可执行文件（不是 .app），目录结构与 Windows 的 onedir 几乎一致 —— 意味着 **sidecar 查找逻辑不用重写，只需去掉 `.exe` 后缀假设**。

### 2.2 Rust 壳（重灾区）

`frontend/src-tauri/src/lib.rs` 共 497 行，Windows 专用部分占了大半：

| 位置 | 现状 | Mac 上的后果 | 改法 |
|---|---|---|---|
| `:13,14` `std::os::windows::*` | 顶层 `use` | **编译直接失败** | 移进 `#[cfg(windows)]` |
| `:20-25` `windows_sys::*` | 顶层 `use` | 同上 | 同上 + `Cargo.toml` 改 target-specific 依赖 |
| `:97-117` `create_job()` | Job Object + KILL_ON_JOB_CLOSE | 无对应物 | mac 走 process group：spawn 时 `setpgid`，退出时 `kill(-pgid)` |
| `:147` `creation_flags(CREATE_NO_WINDOW)` | 隐藏控制台 | 不存在此 API | `#[cfg(windows)]` |
| `:82-93` `resolve_backend()` | 四处候选都拼死 `tt-calendar-backend.exe` | **找不到后端 → 白屏** | 抽 `BACKEND_BIN` 常量按平台取名 |
| `:47,60` `app_home()/plugins_home()` | 读 `APPDATA` | 退化成 `.tt-calendar` 相对路径 | 与 `paths.py` 同逻辑 |
| `:264-295` `windows_build()` + `RtlGetVersion` | `#[link(name="ntdll")]` | mac 上链接失败 | 整体 `#[cfg(windows)]` |
| `:364-389` `apply_window_rounding()` | `DwmSetWindowAttribute` | 无对应物（mac 窗口天生圆角） | mac 分支直接 `return` |
| `:307-351` `create_main_window()` | `decorations(false)` + `transparent` 分版本 | **见 §4，这是最危险的一处** | 按平台分三条分支 |
| `:484-495` `TerminateJobObject` | 退出时杀后端 | 无对应物 | mac 走 `kill(-pgid)` |

净开发量：**约 1.5 人天**，但这 1.5 天里有 80% 在 Windows 上只能"写完等 CI 验证"。

### 2.3 前端（比想象的轻）

| 项 | 实测 | 结论 |
|---|---|---|
| `ctrlKey` 硬编码 | **仅 3 处**（`App.tsx`、`TodoDetailPanel.tsx` + 1 个测试） | 抽一个 `isModKey(e)` 就行，半小时 |
| `metaKey` | 已有 2 处 | 说明当初就想过 |
| 字体栈 | 已含 `system-ui, -apple-system` | 不用动，mac 会自动用 SF Pro + PingFang |
| 自定义滚动条 | `index.css:110` 写死 `width: 8px` 常显 | mac 上会很违和（系统是 overlay 滚动条、闲置时隐藏），建议按平台降级 |
| 拖拽区域 | `data-tauri-drag-region` 仅 1 处 | 无边框窗口只有这一处能拖，改窗口形态时要确认它还在 |
| 平台判断 | **零**（没有 `platform()` 调用） | 要引入 `@tauri-apps/plugin-os` 或编译期注入，用于 §4 的窗口形态分支 |

---

## 3. 无真机怎么验收

这是整份文档最需要你关注的一节。先摆清边界。

### 3.1 能做到 vs 做不到

| 能力 | 无 Mac 能做到吗 | 说明 |
|---|---|---|
| 编出 .app / .dmg | ✅ 只能靠 GitHub Actions `macos-latest` | Windows 上**不可能**交叉编译（Tauri 和 PyInstaller 都不支持，WSL 也不行） |
| 验证"编译通过" | ✅ CI 日志 | 这是最弱的一级 |
| 验证"能启动" | 🟡 CI 里 `open -a` + 轮询 `/health` | macos runner 有 WindowServer，理论上能起 GUI；**成功率待实测** |
| 验证"界面渲染" | 🟡 Playwright **WebKit** 截图 | WebKit 就是 mac 上 Tauri 的渲染内核，覆盖度不错 |
| 验证"手感/时序" | ❌ | 触控板惯性、拖拽、全屏、多显示器、Retina 1px 边框 |
| 验证"安装体验" | ❌ | Gatekeeper 弹窗、首次启动、卸载残留 |
| 验证"崩溃后行为" | ❌ | 主进程被杀时后端是否成孤儿 |

### 3.2 建议的三级探针（成本递增，收益递减）

**L1 · 能编译**（必须）

- `cargo check --target aarch64-apple-darwin` + `tauri build`
- `pytest` 在 mac 上能跑多少算多少
- 成本：CI 配置 2 小时，每轮约 15 分钟

**L2 · 能启动**（强烈建议，这是本版的关键增量）

- 起 app → 循环 poll `http://127.0.0.1:8765/health`（最多 60s）
- 顺便 `curl /api/health` 确认数据库可读写
- 失败则 `cat` 后端 stderr 日志 + 打印 `~/Library/Application Support/TT Calendar/`
- 这一级能一次性拦住 §2 里 90% 的"结构性错误"
- 成本：半天；每轮多 1–2 分钟

**L3 · 能看**（可选）

- Playwright WebKit 连 `localhost:8765` 之外的前端？不行 —— 打包态是自定义协议，没有 HTTP 入口
- 替代：dev 模式下 `npm run dev` + WebKit 截图，验证的是"渲染层没问题"，不是"打包态没问题"
- 成本：1 天；边际收益最低，可以后补

**我的建议：做 L1 + L2，L3 先放着。** 因为 L2 恰好卡在"用户能不能打开"这个生死线上，而 L3 验证的东西 L2 加上日志已经能推断大半。

### 3.3 "等有 mac 用户再反馈"的真实风险

这个策略本身没问题，但它把**第一波用户体验当成了测试**。如果真这么走，最可能出现的失败形态是这六个（按概率排序）：

1. 双击 .app → **"已损坏，移到废纸篓"**（未签名 + quarantine 属性）
2. 能打开 → **白屏**（sidecar 路径还带着 `.exe`，找不到后端）
3. 界面出来了 → **后端没起来**（`secrets.py` 的 DPAPI 导入就崩）
4. 后端起来了 → 数据写进奇怪的地方（`APPDATA` 不存在，退化成相对路径）
5. 输入框里 **Cmd+C / Cmd+V 不工作**（没有菜单，见 §4.2）
6. 关不掉窗口（没有红绿灯，见 §4.1）

这六条里有五条能被 L2 探针直接拦住。**花半天换掉五条差评，我认为值得。**

---

## 4. 窗口与菜单：半盲开发最容易翻车的两块

### 4.1 无边框窗口在 mac 上没有红绿灯

现状：主窗口是代码动态创建的，`decorations(false)` + 分 Win10/Win11 两种形态（圆角靠 DWM 或 CSS）。

问题是 mac 上 `decorations(false)` 会**连红绿灯三个按钮一起去掉**，窗口就关不掉了（只能 Cmd+Q，但用户不会去猜）。

三条路：

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| A · 保留原生装饰 | mac 上 `decorations(true)` | 最稳，红绿灯、双击标题栏缩放、全屏全免费 | 前端自绘的标题栏会和原生标题栏**叠成两层**，除非改布局 |
| B · Overlay 标题栏（推荐） | `decorations(true)` + `titleBarStyle: Overlay` + `hiddenTitle` | 红绿灯浮在左上，内容能延伸到顶部，看起来像原生现代 mac 应用 | 前端左上角要留 ~80px 安全区；拖拽区域要重新确认 |
| C · 自绘红绿灯 | 保持无边框，自己画三个圆 | 视觉完全一致 | 悬停态、点击态、绿键的全屏动画全要自己实现，半盲开发基本等于找死 |

**我的看法：选 B。** 它是"看起来对"和"敢在没真机的情况下做"的交点。C 在半盲条件下不现实。

### 4.2 Rust 侧完全没有菜单

实测：`lib.rs` 里 `grep Menu` **零命中**。

这在 Windows 上无所谓（快捷键靠前端 `keydown`）。但在 mac 上：

> **没有 Edit 菜单项，WebKit 的 Cmd+C / Cmd+V / Cmd+A 全部不工作。** 这不是"体验差"，是"输入框里没法复制粘贴"。

这是 Tauri 的已知行为（编辑命令通过菜单的 key equivalent 分发）。修法是在 setup 里挂 `Menu::default(app.handle())`，它会自动生成 App / Edit / Window / Help 菜单和对应的 mac 快捷键。

顺带解决的：Cmd+Q / Cmd+W / Cmd+H 的语义。

**这一条必须在 L2 探针之前做完**，否则第一波用户会以为"这应用连复制都不行"。

---

## 5. 签名与分发：唯一的真金白银门槛

| 方案 | 成本 | 用户看到什么 |
|---|---|---|
| 不签名 | 0 | Apple Silicon 上 **直接崩**（`Code Signature Invalid`，因为 PyInstaller 捆绑的一堆 .so 没签名） |
| **ad-hoc 自签**（`codesign --force --deep -s -`） | 0 | 能跑，但双击提示**"无法验证开发者"** → 必须右键 → 打开。**每次更新都要重复一次** |
| Developer ID 签名 + 公证 | **$99/年** | 双击直接开，像正常软件 |

补充事实：

- ad-hoc 是**必需的下限**，不是可选项 —— Apple Silicon 的 dyld 会拒绝加载未签名的 bundled dylib
- PyInstaller 的 onefile/onedir 里有几十个 .dylib，`--deep` 是唯一省事的方式，虽不推荐但在这个场景可用
- 公证（`notarytool`）需要 Apple ID + Team ID + app-specific password 或 API key，$99 账号是前提
- 分发形态：`.dmg`（拖到 Applications）+ `.app.tar.gz`（给 updater 用），**注意 mac 没有"便携版"** —— .app 是 bundle，数据放进去会被签名校验判为篡改，所以数据固定落 `Application Support`

**这件事必须你先拍板**，因为它决定 README 怎么写、CI 怎么配、第一批用户的体验长什么样。

---

## 6. 更新机制要多平台化

现有 `scripts/gen_latest_json.py` 只生成 `windows-x86_64` 一个平台键。Tauri updater 的 `latest.json` 是多平台结构：

```
platforms:
  windows-x86_64: { signature, url }
  darwin-aarch64: { signature, url }   ← 新增
  darwin-x86_64:  { signature, url }   ← 如果要支持 Intel
```

要做的：

- 签名产物形态不同：mac 的 updater 包是 `.app.tar.gz`，签名文件是 `.sig`
- `gen_latest_json.py` 要支持合并多平台（`--platform darwin-aarch64 --stage-dir ...`）
- 同一个 tag 下，Windows job 和 mac job 都要能往同一个 release 写资产 → release.yml 改成 matrix 或双 job + `needs`
- **Intel 要不要一起出？** CI 上 `macos-13` 是 Intel runner，能出 x86_64 包。代价是构建时间翻倍、测试面翻倍。我的建议：**先只出 Apple Silicon（aarch64）**，Intel 等真的有人要再说（2020 年后的 Mac 全是 arm64）

---

## 7. 明确不做（划界）

为了让这版不膨胀，以下都不做，写在这里当挡箭牌：

- ❌ 不做 mac 原生 vibrancy / 毛玻璃背景（需要重做整套配色在透明底上的表现，半盲条件下必翻车）
- ❌ 不做触控板手势（双指翻月）
- ❌ 不做 mac App Store 上架（要 Sandbox + 另一套签名）
- ❌ 不做 Intel 版（除非有人明确要）
- ❌ 不做菜单栏常驻 / 托盘 / 全局热键（那是 3.2）
- ❌ 不重写 UI（现有前端在 WebKit 上的兼容性待 L1 验证，但字体栈已经写对了）
- ❌ 不做数据迁移工具（mac 是全新安装，没有历史数据）

---

## 8. 为什么不把"提醒"塞进 3.1

`ROADMAP_3.0.0.md §4` 已经把账算过了，这里只补一条新理由：

提醒的核心难点是 **AUMID（Windows toast 的应用标识）**。这是一个 Windows 专属概念，在 mac 上对应的是 `UNUserNotificationCenter` + 授权弹窗 + 通知中心权限。**两边是两套完全不同的实现，没有任何可复用的部分。**

如果 3.1 同时做 Mac 和提醒，你会得到：

- 两个平台 × 两套通知机制 × 两套退出语义（mac 关窗不退应用是常态，Windows 关窗退应用是常态）
- 一个版本里有两个"最容易不响"的功能同时上线

**建议：3.1 只做平台，3.2 再做提醒，并且 3.2 可以只先做 Windows（毕竟你的用户基线在那儿）。** 这样每一版都只有一个"新器官"。

---

## 9. 完成定义（DoD）

这版什么时候算做完？建议用下面这份清单，而不是"能打包"。

**必修**

- [ ] `secrets.py` 平台拆分，mac 上 `import` 不崩
- [ ] `paths.py` / `app_home()` 走 `Application Support`
- [ ] `lib.rs` 全部 Windows 代码进 `#[cfg(windows)]`，mac 分支可编译
- [ ] 后端进程生命周期：mac 上退出时 `kill(-pgid)`，不留孤儿
- [ ] 菜单挂上 `Menu::default`（Cmd+C/V/Q/W 可用）
- [ ] 窗口形态：Overlay 标题栏 + 红绿灯可见 + 前端左上角安全区
- [ ] `resolve_backend` 去掉 `.exe` 硬编码
- [ ] ad-hoc 签名进 CI（`codesign --force --deep -s -`）

**必验**

- [ ] L1：CI 绿，出 `.dmg` + `.app.tar.gz`
- [ ] L2：CI 里 app 能起、`/health` 返回 200、日志无 traceback
- [ ] `codesign -dv --verbose=4` 输出显示已签名
- [ ] 至少一次**真人**打开过（朋友/云 mac 都行，只要能说一句"能开、能点、能关"）

**必改的文档**

- [ ] `README.md` / `README.zh-CN.md`：下载表格加 macOS，标注"右键打开"或"已公证"
- [ ] `docs/RELEASE.md`：mac 构建与签名流程
- [ ] `CHANGELOG.md`

**发布动作**

- [ ] `version.json` → 3.1.0，两侧 Cargo/npm 同步（Tauri 版本一致性检查会卡）
- [ ] `latest.json` 加 `darwin-aarch64` 键
- [ ] 打 tag 前确认 Windows 产物路径未受影响

---

## 10. 待你拍板

这四个问题不定，写代码就是猜。

| # | 问题 | 选项 | 我的倾向 |
|---|---|---|---|
| 1 | 签名花不花 $99 | ① 花，干净分发 ② 不花，ad-hoc + 右键打开 | ② 先跑通，**等真有 mac 用户下载了再花**（$99 是年费，早买一年白花钱） |
| 2 | 出不出 Intel 版 | ① 只 aarch64 ② 双架构 | ① 只 aarch64 |
| 3 | 最低支持到 macOS 几点几 | Tauri 2 默认 10.13 | 跟默认走，不额外声明 |
| 4 | 要不要做 L2 探针 | ① 做（+半天） ② 只做 L1 | ① 做，这是这版唯一能替你"看见"的东西 |

---

## 附：这份文档的自我怀疑

写完回头看，最不确定的是 §3.1 里"macos runner 能起 GUI app"这一条。它在理论上成立（runner 有 WindowServer 会话），但 GitHub 的 mac runner 是无人值守的，Tauri 应用启动时可能需要窗口服务器焦点。**这一条要先用一个 5 分钟的空壳实验验证**，再决定 L2 探针值不值得做。

如果 L2 跑不起来，退路是：把后端单独拉起来测（`--port 8765` + `/health`），绕过 GUI 层。这样至少能拦住 §2.1 那三条 Python 侧错误（也就是最容易死的那几条）。
