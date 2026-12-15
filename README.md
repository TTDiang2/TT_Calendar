<div align="center">

# TT Calendar

**Make Every Day Count.**

A free, open-source Windows calendar for events, tasks, and countdowns. Works offline. No account required.

**English** · [简体中文](README.zh-CN.md) &nbsp; [![Release](https://img.shields.io/badge/Release-v3.0.0-2563EB)](https://github.com/TTDiang2/TT_Calendar/releases/latest) [![MIT license](https://img.shields.io/badge/License-MIT-00835F)](LICENSE)

**[Download for Windows](https://github.com/TTDiang2/TT_Calendar/releases/latest)** · [Watch the tour (0:41)](docs/media/en/tt-calendar.mp4)

</div>

[![Watch the English tour of TT Calendar, showing tasks and events on the same calendar](docs/media/en/cover.webp)](docs/media/en/tt-calendar.mp4?raw=true)

## Where can you fit another task this week?

You have a team meeting on Tuesday morning and a client call that afternoon. You also need to review a supplier contract by Friday. Plan to start the review on Tuesday and set Friday as the deadline. The month view shows both dates alongside your meetings.

![November in Classic with Soft coloring. The 17th shows both completed and open tasks, with work planned for the 18th through the 20th](docs/media/en/month.png)

**Look at the 17th, outlined in blue.** Green shows work you finished that day. Yellow shows open tasks planned for or due that day. Today can show both. In this example, only the 18th through the 20th have upcoming tasks. The 10 a.m. exhibition on the 21st is an event, so it leaves the background clear.

Each color has five shades. The shade reflects task count, importance, complexity, and whether tasks are planned or due that day. To match the screenshots, open **Settings → Appearance**, set **Theme palette** to **Classic**, and choose **Soft** under **Calendar coloring**. Custom colors in **To-do busyness** override the theme.

<details>
<summary>See the week, day, and year views</summary>

| Compare seven days | Follow the day’s agenda |
| --- | --- |
| ![Week of November 16–22](docs/media/en/week.png) | ![Team meeting, client call, and gym on November 17](docs/media/en/day.png) |

**Year** shows all twelve months. Each day gets one color. If today has both open and completed tasks, yellow takes priority. Select a date to open that month.

![2026 heatmap with completed work in green and upcoming tasks in yellow](docs/media/en/year.png)

</details>

## One list. Five views.

Capture tasks in **[List](docs/media/en/list.png)** and sort out what’s urgent in **[Matrix](docs/media/en/matrix.png)**. Switch to **[Kanban](docs/media/en/kanban.png)** to check progress or **[Gantt](docs/media/en/gantt.png)** to compare timelines. Use **[Stickies](docs/media/en/stickies.png)** to keep notes and checklists in sight. Every view uses the same tasks. Open **Today** for a quick check of what’s left to do.

![The same tasks in Stickies, List, Matrix, Kanban, and Gantt views](docs/media/en/views.webp)

## How many days until the trip?

Add your departure date to **Countdowns**. The sidebar shows how long you have until the next big day. Birthdays can repeat every year, and anniversaries can include milestones like day 100 or day 1,000.

![Three days until Kyoto, alongside a birthday, Christmas, and a project launch](docs/media/en/countdowns.webp)

## Add market events to your calendar

**Investing.com** shows when economic data comes out, along with actual, forecast, and previous values. **Jisilu** tracks Chinese convertible bond subscriptions, listings, and conversion dates. Enable either layer and pick a date to see its events alongside your own.

![Sample data from Investing.com and Jisilu showing a US retail sales release and a bond listing on the same day](docs/media/en/plugins.webp)

Open **Settings → Plugins**, choose **Refresh**, and install a source. In **Subscriptions**, select **Update now**, then enable the layer in the sidebar. Refreshing data requires an internet connection.

You can also write a plugin for a sports schedule, an exhibition calendar, or another source. A single Python file defines how to fetch and display events. Plugins run with the app’s permissions and can read your calendar and access the network. **Only install plugins you trust.**

You can also use **Install from file** to load a local `.py` plugin.

[Official plugins](https://github.com/TTDiang2/TT_Calendar_Plugins) · [Plugin development guide](docs/SUBSCRIPTION_PLUGIN_GUIDE.md)

## Download and install

Open **Assets** on the [latest release](https://github.com/TTDiang2/TT_Calendar/releases/latest). All packages run on Windows 10 or later and include the Python runtime.

| Choose this for | File |
| --- | --- |
| **Everyday use · recommended** | `TT-Calendar-Setup-x.y.z.exe` installs for your Windows user without administrator rights. |
| Running without installation | Extract the entire `TT-Calendar-Portable-x.y.z.zip` archive and open `TT Calendar.exe`. |
| Managed deployments | `TT-Calendar-x.y.z.msi` requires administrator rights. |

Use one installation method per computer. If you deploy via MSI, update through the same channel. The in-app updater uses the EXE installer and can leave a second uninstall entry.

### First steps

- Double-click a date to add an event, or select a date and press **N**.
- Press **T** for today, **← / →** to navigate, and **/** to search events.
- Toggle layers for Chinese holidays, adjusted workdays, and tasks. Add your own layers to track habits like reading or exercise.

Available in English, 简体中文, 繁體中文, 日本語, 한국어, Français, Español, and Русский.

## Data, backups, and sync

Your calendar lives on your computer by default. The app creates a backup the first time you open it each day. TT Calendar keeps the latest 14 daily backups and leaves your data in place when you upgrade or uninstall.

| Contents | Default Windows location |
| --- | --- |
| SQLite database | `%APPDATA%\TT Calendar\data\calendar.db` |
| Daily backups and manual snapshots | `%APPDATA%\TT Calendar\backups\` |
| Installed plugins | `%APPDATA%\TT Calendar\plugins\` |

To sync across computers, connect your own private GitHub or Gitee repository in **Settings → Data sync**. Synced data is stored in plain text in that repository. Windows encrypts the access token locally. Keep the repository private and limit who can access it. [Sync setup](docs/SYNC_SETUP.md) · [Sync protocol](docs/SYNC_PROTOCOL.md)

Everyday use works offline. Update checks, subscription refreshes, and remote sync use the network. The local API is designed for a single user and accepts requests from other programs on your computer without authentication. Keep it off the public internet.

## Development and contributions

<details>
<summary>Run from source or build Windows packages</summary>

The desktop app uses React, TypeScript, and Tauri 2 with a FastAPI backend and SQLite. These steps use Python 3.10 and Node.js 24, matching CI.

Start the backend from the repository root.

```powershell
python -m pip install -r requirements.txt
python -m uvicorn backend.main:app --reload --port 8000
```

Open a second terminal at the repository root and start the frontend.

```powershell
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173>. To debug the desktop app with Rust and the Tauri build tools installed, stop the frontend dev server and run `npm run tauri:dev` in `frontend`. Tauri starts the frontend automatically. Leave the backend running.

Development uses port 8000. Packaged builds start their own backend on an available local port from 8765 to 8785. To build packages, run `.\build_release.bat` from the repository root. See the [release guide](docs/RELEASE.md).

</details>

[Changelog](CHANGELOG.md) · [Report a bug or suggest a feature](https://github.com/TTDiang2/TT_Calendar/issues) · [Architecture](docs/ARCHITECTURE.md) · [Design philosophy](docs/PHILOSOPHY.md) · [Developer guide](docs/AGENT_GUIDE.md) · [MIT license](LICENSE)
