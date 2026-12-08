<div align="center">

# 🗓️ TT Calendar

**Your calendar and your todos, on the same grid.**

A local-first Windows desktop calendar — no account, no mandatory internet, no subscription fee.

**English · [简体中文](README.zh-CN.md)**

[![Release](https://img.shields.io/badge/Release-v3.0.0-3D6BFB)](https://github.com/TTDiang2/TT_Calendar/releases)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2B-blue)]()
[![License](https://img.shields.io/badge/License-MIT-green)]()

> Download → install → double-click. **No Python required**, no sign-up, no configuration.

<img src="docs/images/月视图-工作热力图.png" alt="Month view: every finished todo leaves a shade of green, a whole month reads as a work heatmap" width="100%">

</div>

---

## Why another calendar

**Calendars can't hold tasks.** A calendar event is shaped like "9:00–10:00, do X". "What has to get done this week" doesn't fit — jam it in and it becomes a 9 a.m. alarm.

**Todo apps can't show time.** A tidy list still won't tell you that Thursday is already full, Wednesday is empty, and this month is a mess.

TT Calendar's answer: **don't split it into two apps, and don't staple two tabs together.** Events, todos and important dates are painted on the same calendar — one day cell is both "what's scheduled" and "what's due".

- **Month view shows time** — each day is shaded by how many todos land on it, so overload is visible before you commit
- **Five views show the work** — the same todos, arranged as list / matrix / kanban / gantt / stickies
- **One dataset, two angles** — tick a todo off and the day visibly lightens; block a full day on the calendar and the todo side knows you're booked

And **every line of source is in this repo — 100 % modifiable.** Don't like something? Describe it to any AI coding assistant and it gets built. That's not marketing: most of what's in this README grew that way.

---

## ✨ Highlights

**Time**

- 🗓️ **Four calendar views** — month / week / day / year, with drag-and-drop rescheduling
- 🎨 **Work heatmap** — finished work leaves a shade of green on its day; a month of it *is* a heatmap
- 📝 **Time-boxed events** — start/end times, multi-day spans, per-category colors. No bloated forms
- ⏳ **Anniversary countdowns** — mark a date once; 99 / 100 / 365 / 520 / 1000 days count themselves down
- 🌔 **Chinese lunar calendar** — lunar dates, solar terms, public holidays and make-up workdays
- 🔍 **Global search** — hit `/`, jump anywhere. Events pulled from subscriptions are searchable too

**Work**

- ✅ **Five todo views** — list / matrix (four quadrants) / kanban / gantt / stickies, plus a "Today" board
- 🎯 **Auto-sorted by due date × importance** — change a due date and the order fixes itself
- 🧱 **Four-quadrant matrix** — important/urgent sorted automatically, so what you're avoiding floats up

**Data & delivery**

- 🔐 **100 % local** — SQLite in your own user folder
- ☁️ **Optional multi-device sync** — your own private GitHub / Gitee repo as the sync drive, three-way merge, no server in between
- 🧩 **Subscription plugins** — subscribe to whatever calendar you care about; plugins are shared across the community
- 🔄 **Auto-update** — silent check on launch, another across midnight, a modal only when there's something new, with "remind me later"
- 🌏 **Eight UI languages** — 简体中文 / 繁體中文 / English / 日本語 / 한국어 / Français / Español / Русский

---

## 📸 A look

### Calendar

| This month · where today sits |
|---|
| ![Current month view](docs/images/月视图-当月.png) |

> Today is ringed in blue. **Behind it: green** (finished work stays in the grid, the shade is how
> much got done that day). **Ahead: warm tones** (scheduled, not done yet). **Beyond: blank**
> (nothing planned). Scroll back a month and you get the wall of greens at the top.

| Week · seven-column plan board | Day · date spine + agenda |
|---|---|
| ![Week view](docs/images/周视图.png) | ![Day view](docs/images/日视图.png) |

| Year · a year of work, as a heatmap |
|---|
| ![Year view](docs/images/年视图.png) |

| Countdowns · milestones auto-generate 99 / 100 / 365 / 520 / 1000 days |
|---|
| ![Countdown view](docs/images/倒数日.png) |

### Todos · five ways to lay them out

| List | Matrix (four quadrants) |
|---|---|
| ![Todo list view](docs/images/待办-列表.png) | ![Todo matrix view](docs/images/待办-矩阵.png) |

| Kanban | Gantt |
|---|---|
| ![Todo kanban view](docs/images/待办-看板.png) | ![Todo gantt view](docs/images/待办-甘特.png) |

| Stickies (built for todos whose notes are longer than their titles) |
|---|
| ![Todo stickies view](docs/images/待办-便签.png) |

Same todos, another arrangement, another job: clear the backlog in list, decide what's next in
matrix, push a project in kanban, estimate in gantt, keep them in sight as stickies.

### Create · search · subscribe

| New entry (double-click a day: schedule / coloring / todo in one dialog) | Right-click menu |
|---|---|
| ![New entry dialog](docs/images/新建事件.png) | ![Context menu](docs/images/右键菜单.png) |

| Subscribe to an external source | Search (subscription events included) |
|---|---|
| ![Subscription dialog](docs/images/订阅.png) | ![Event search](docs/images/搜索.png) |

### Plugins: install two, and the calendar gains two more worlds

The marketplace lives in Settings — install, update, uninstall in one click. A source *is* a plugin:
a single `.py` file. Take the ones you want; skipping them changes nothing about the app.

| Plugin marketplace (install / update in-app) | Settings · multi-device sync (private GitHub / Gitee repo) |
|---|---|
| ![Plugin manager](docs/images/插件管理.png) | ![Sync settings](docs/images/数据同步.png) |

Install them and the same month view reads like this:

| Investing.com · economic calendar (US + China, 3-star and up) | Jisilu · convertible bonds (subscribe / list / convert / last trading day) |
|---|---|
| ![Plugin: investing calendar](docs/images/插件-投资日历.png) | ![Plugin: convertible bonds](docs/images/插件-可转债.png) |

> **Left: macro data lands on the grid.** Only 3-star-and-above releases show up, coloured by country;
> open a day and the right drawer lists every release — time, actual, forecast, previous.
> No second tab, no finance site.
>
> **Right: the dates that matter for convertible bonds.** When a new bond opens for subscription,
> when it lists, when it hits the last conversion day, when the downward-revision meeting is —
> all on the grid, each with its bond code.
>
> Both write only to your local database; nothing is uploaded. Refresh on demand or on a schedule.

---

## ⚡ Installation

### Download (recommended)

Grab the latest build from **[GitHub Releases](https://github.com/TTDiang2/TT_Calendar/releases)**:

| File | Role |
|---|---|
| `TT-Calendar-Setup-x.y.z.exe` | **Most people want this** — double-click, next, done, no admin prompt |
| `TT-Calendar-Portable-x.y.z.zip` | Portable — unzip anywhere, no registry writes |
| `TT-Calendar-x.y.z.msi` | Managed deployment (GPO / Intune / SCCM), per-machine, needs admin |

Installed per-user, adds a Start-menu shortcut, uninstallable from Windows Settings. User data lives in
`%APPDATA%\TT Calendar` and is **kept** across upgrades and uninstalls.

> **Don't install the exe and the msi on the same machine.** The updater manifest points at the NSIS package, so an MSI install that runs "Check for updates" gets an NSIS install on top and leaves two uninstall entries.

> ✅ **No Python needed** — the backend bundles a full Python runtime
> ✅ No registration, no mandatory internet, no configuration
> ✅ Since 3.0.0: in-app auto-update — silent check on launch, again across midnight, a modal only when there's news

### Run from source (development)

```bash
# 8000 is the dev port; the packaged sidecar pins 8765. The two are told apart by
# import.meta.env.PROD in frontend/src/api/client.ts — don't "unify" them.
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

```bash
cd frontend
npm ci        # matches CI; npm install may resolve a different tree when the lockfile drifts
npm run dev
```

Open http://localhost:5173, or run `npm run tauri:dev` for the desktop window.

---

## 🖱️ First steps

| Action | Result |
|---|---|
| **Double-click** a date | Create an entry (one dialog for dots / coloring, multi-day spans, and an optional todo) |
| **Right-click** a date | Quick menu: new event / edit schedule / set busyness |
| **Drag** a day cell | Move the whole day's plan to another day |
| **← / →** | Previous / next month (week or day in those views) |
| **T** | Jump back to today |
| **N** | Quickly create an event on the selected date |
| **/** | Global search — Enter jumps to the result |
| **Sidebar layer switches** | Toggle data layers: holidays, investment calendars, etc. |

### Layers

Turn off what you don't want, turn on what you do:

- **Busyness tinting** — five green shades by todo density
- **Todos / Todos · done** — paint todo due dates into the calendar
- **Important dates** — manually flagged days with countdown and reminder
- **Chinese public holidays** — legal holidays and make-up workdays, auto-marked
- **Investment calendars** — IPOs, convertible bonds, dividends, REITs, index options, economic data — pulled on demand
- **Custom check-ins** — habits like "early sleep", "daily reading"

---

## 🧩 Subscription plugins: subscribe to whatever calendar you want

A subscription source is a **plugin**: a single Python file describing *what to fetch* and *how to display it*.
Plugins aren't baked into the app — they live in a dedicated repository and install in one click.

### 📦 Plugin repository: [TTDiang2/TT_Calendar_Plugins](https://github.com/TTDiang2/TT_Calendar_Plugins)

Ready to use: **investing.com economic calendar**, **Jisilu investment calendar** (convertible bonds, IPOs, dividends, REITs, index options…), plus whatever the community adds.

### Install one (three steps, in-app)

1. Open **Settings → Plugins → Refresh**
2. Find the source you want and hit **Install** (a permission warning appears first — it runs with the app's own privileges)
3. The layers show up in the sidebar; hit "Update now" in the subscription panel to pull data

Offline? Use **Install from local file** and pick a `.py`.

### Write & share your own

- **~100 lines** — fetch events → declare layers → declare how fields render. No core changes, no frontend code
- **Verify without rebuilding** — drop it in `plugins/`, restart, and the layers appear
- **Share it** — open a PR against the plugin repository so nobody rebuilds the wheel

Full protocol: **[Plugin Development Guide](docs/SUBSCRIPTION_PLUGIN_GUIDE.md)**.

> ⚠️ A plugin is Python code running **with the app's own permissions**: it can read all your calendar data and reach the network. Only install sources you trust.

---

## 🏗️ Architecture

```
TT Calendar.exe (Tauri 2 main process)
        │ picks a port, spawns the backend, owns its lifetime via Job Object, single instance
        │ WebView2 hosts the React UI
        ▼  REST (127.0.0.1:8765+)
tt-calendar-backend.exe (FastAPI · embedded Python · PyInstaller onedir)
        ▼
%APPDATA%\TT Calendar\data\calendar.db   (SQLite)
%APPDATA%\TT Calendar\plugins\*.py       (subscription plugins, installed in-app)
```

| Layer | Tech |
|---|---|
| UI | React · TypeScript · Tailwind CSS · Tauri 2 |
| Backend | FastAPI · SQLite (onedir build, starts in ~2 s) |
| Process orchestration | Tauri main process (Rust) — the separate launcher is gone |
| Plugins | Python `Source` protocol, discovered from the user's `plugins/` folder |

Deep dives: [Architecture](docs/ARCHITECTURE.md) · [Design philosophy](docs/PHILOSOPHY.md) ·
[Plugin guide](docs/SUBSCRIPTION_PLUGIN_GUIDE.md) · [Sync protocol](docs/SYNC_PROTOCOL.md) ·
[Release manual](docs/RELEASE.md)

---

## 🔒 Data & privacy

- Data lives in `%APPDATA%\TT Calendar\data\calendar.db` (SQLite), not next to the install — **survives upgrades and uninstalls**
- Hot-backed up daily to `data\backups\`, 14 days retained
- No accounts, no telemetry, no network reporting
- External layers are fetched on demand only; update checks run once at launch and once across midnight
- "Export diagnostics" collects version, paths and log excerpts — **no** calendar content, config or credentials

### Multi-device sync (optional)

Want it on more than one machine? Use your own private repo as the sync drive:

- **GitHub** and **Gitee** (direct in mainland China, no proxy) channels
- Snapshot + three-way merge + tombstones; row reordering doesn't create empty commits
- Tokens encrypted locally with Windows DPAPI, never uploaded
- Setup: [SYNC_SETUP.md](docs/SYNC_SETUP.md)

### Trust boundary

**This is a personal, single-user desktop app.** It is not built for multi-user or server deployment, and the API deliberately has no login.

**Defended**, because a malicious **web page** is the realistic threat: `TrustedHostMiddleware`
blocks DNS rebinding; an `Origin` allowlist rejects cross-site `/api/*` requests; `script-src 'self'`
with no `unsafe-inline`, and devtools are off in release builds.

**Not defended:** any process running as *you* can call `127.0.0.1:8765` with no credentials. A session
token wouldn't change that — your own plugins and scripts already have exactly the same access. Ship this
to other people's machines and that assumption breaks; you'd need real authentication first.

---

## 🗺️ Roadmap

| Direction | Status |
|---|---|
| **Mobile** | Route decided (Tauri 2 iOS/Android, reusing the same React frontend and sync contract, interoperable with desktop), **not released yet** |
| **Always-on mode** | Close-to-tray + global hotkey + launch at login (today it's still "close means quit") |
| **More sources** | Futures, earnings, sports… whatever grows in the plugin repo |

The mobile decision record lives in [MOBILE_ROUTE_V2.md](docs/MOBILE_ROUTE_V2.md).

---

## 🛠️ Made to be modified

Module boundaries are clean on purpose — most features touch one or two files:

```
├── frontend/            # UI (React + Tauri)
├── backend/             # REST API (FastAPI)
├── tt_calendar/         # core logic (Python)
├── plugins/             # locally installed subscription plugins (from TT_Calendar_Plugins)
├── scripts/             # helpers
└── tests/               # automated tests
```

**Add a feature?** Just tell your AI assistant:

> "Add lunar solar terms to the month view sidebar."
> "Make todos repeat weekly."
> "Support a new calendar source as a plugin."

**Ship it?** One command:

```bat
build_release.bat
```

Builds the frontend, desktop app and backend, then emits the NSIS installer, MSI and portable zip under `release/`.

---

## 🤝 Contributing

- Found a bug or want a feature? Open an [issue](../../issues)
- Wrote a useful subscription plugin? **Share it** — a plugin is a single file. See the [Plugin Development Guide](docs/SUBSCRIPTION_PLUGIN_GUIDE.md)
- Documentation lives alongside code under `docs/`

---

## 📄 License

MIT License — do whatever you want, keep the attribution.
