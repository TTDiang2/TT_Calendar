// TT Calendar Tauri 壳：负责拉起后端、选择空闲端口、并用 Job Object 绑定生命周期。
//
// 设计要点：
// - 打包态（release）由本进程 spawn `resources/backend/tt-calendar-backend.exe`；
//   开发态（debug）继续连本地 `uvicorn backend.main:app --port 8000`。
// - 端口在 8765..=8785 里挑一个能绑上的，通过 `--port` 传给后端，前端再经
//   `backend_base_url` 命令拿到完整地址。这样双开、端口被占都不会白屏。
// - 后端放进 Job Object 并设 KILL_ON_JOB_CLOSE：界面进程无论正常退出还是崩溃，
//   后端都会被一起回收，不会留下孤儿进程占着数据库。
#![cfg_attr(mobile, tauri::mobile_entry_point)]

use std::net::TcpListener;
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::Mutex;

use tauri::Manager;
use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
// 用 127.0.0.1 而不是 localhost：Windows 上 localhost 会先解析到 ::1，
// 而 uvicorn 默认只绑 IPv4，WebView2 里会连接失败（curl 走 IPv4 所以看不出来）。
const DEV_BASE_URL: &str = "http://127.0.0.1:8000";

struct BackendState {
    base_url: String,
    /// Job Object 句柄；0 表示创建失败或开发模式。
    job: isize,
    /// 持有 Child 只为了不让它被 drop 后变成僵尸进程。
    #[allow(dead_code)]
    child: Mutex<Option<Child>>,
}

fn app_home() -> PathBuf {
    if let Ok(home) = std::env::var("TT_CALENDAR_HOME") {
        if !home.is_empty() {
            return PathBuf::from(home);
        }
    }
    match std::env::var("APPDATA") {
        Ok(base) => PathBuf::from(base).join("TT Calendar"),
        Err(_) => PathBuf::from(".tt-calendar"),
    }
}

/// 与 tt_calendar/paths.py 的 resolve_plugins_dir 保持一致：放 Roaming。
fn plugins_home() -> PathBuf {
    if let Ok(dir) = std::env::var("TT_CALENDAR_PLUGINS_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    match std::env::var("APPDATA") {
        Ok(base) => PathBuf::from(base).join("TT Calendar").join("plugins"),
        Err(_) => app_home().join("plugins"),
    }
}

fn pick_port() -> u16 {
    for port in 8765..=8785u16 {
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
    // 全被占也不至于让配置为空；后端启动失败时前端会显示明确错误。
    8765
}

fn resolve_backend(app: &tauri::AppHandle) -> Option<PathBuf> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))?;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("backend").join("tt-calendar-backend.exe"));
    }
    // 便携/仓库内运行：onedir 产物放在 exe 同级的 tt-calendar-backend/ 目录
    // （与 dist/tt-calendar-backend 的结构一致，不会和 Python 源码目录 backend/ 混在一起）
    candidates.push(
        exe_dir
            .join("tt-calendar-backend")
            .join("tt-calendar-backend.exe"),
    );
    candidates.push(exe_dir.join("backend").join("tt-calendar-backend.exe"));
    // 兼容旧便携包：后端与界面平铺在同一目录
    candidates.push(exe_dir.join("tt-calendar-backend.exe"));
    candidates.into_iter().find(|p| p.is_file())
}

fn create_job() -> isize {
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            log::warn!("CreateJobObjectW failed");
            return 0;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::addr_of_mut!(info) as *const _,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok == 0 {
            log::warn!("SetInformationJobObject failed");
        }
        job as isize
    }
}

fn spawn_backend(
    exe: &Path,
    port: u16,
    home: &Path,
    plugins: &Path,
    job: isize,
) -> std::io::Result<Child> {
    // 后端 stderr 必须落盘。PyInstaller 在 Python 解释器起来之前就崩（最典型是
    // import 阶段的 ImportError）时，后端自己的 data/backend.log 根本没机会初始化，
    // 之前又把 stderr 丢进 null —— 现场只剩前端一句「后端启动失败」，查无可查。
    // 2.5.8 的 websockets namespace 包事故就是这么被藏了整整一周的。
    let stderr_path = home.join("data").join("backend.stderr.log");
    let _ = std::fs::create_dir_all(home.join("data"));
    let stderr_sink = match std::fs::File::create(&stderr_path) {
        Ok(f) => std::process::Stdio::from(f),
        Err(e) => {
            log::warn!("cannot open backend.stderr.log: {e}");
            std::process::Stdio::null()
        }
    };

    let mut cmd = std::process::Command::new(exe);
    cmd.arg("--port")
        .arg(port.to_string())
        .env("TT_CALENDAR_HOME", home)
        .env("TT_CALENDAR_PLUGINS_DIR", plugins)
        .env("TT_CALENDAR_PORT", port.to_string())
        .current_dir(exe.parent().unwrap_or_else(|| Path::new(".")))
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(stderr_sink);

    let child = cmd.spawn()?;
    if job != 0 {
        let ok = unsafe { AssignProcessToJobObject(job as HANDLE, child.as_raw_handle() as _) };
        if ok == 0 {
            log::warn!("AssignProcessToJobObject failed");
        }
    }
    Ok(child)
}

/// 后端进程是否还活着。
///
/// 前端在等 `/health` 的循环里顺带轮询它：进程秒退（打包缺模块、杀软拦截）
/// 就没必要把 45 秒超时耗完，可以立刻给出错误并引导看 backend.stderr.log。
#[tauri::command]
fn backend_alive(state: tauri::State<'_, BackendState>) -> bool {
    let mut guard = match state.child.lock() {
        Ok(g) => g,
        Err(_) => return true,
    };
    match guard.as_mut() {
        // 开发模式 / spawn 失败时没有子进程句柄，交给 HTTP 探测决定
        None => true,
        Some(child) => !matches!(child.try_wait(), Ok(Some(_))),
    }
}

/// 安装更新前，先把后端进程收干净。
///
/// 为什么必须做：NSIS 的 PREINSTALL 钩子要 `RMDir /r "$INSTDIR\backend"`，而 onedir
/// 后端的 `current_dir` 就是那个目录——只要进程还活着，Windows 就锁着它，目录删不掉。
/// 删不掉的残留正是 2.5.8 那次 `ImportError: cannot import name '__version__' from
/// 'websockets'` 的土壤（旧版独有文件留在 `_internal/` 里，污染模块解析）。
///
/// 时序：前端先 `download()` 下载完，再调这里，最后 `install()`。**不能提前调**，
/// 否则下载失败时应用就只剩个死后端，用户只能重启。
#[tauri::command]
fn prepare_for_update(state: tauri::State<'_, BackendState>) -> bool {
    let mut guard = match state.child.lock() {
        Ok(g) => g,
        Err(_) => return false,
    };
    let Some(child) = guard.as_mut() else {
        // 开发模式：后端不在我们的 Job 里，交给安装器
        return true;
    };
    if child.kill().is_err() {
        log::warn!("prepare_for_update: kill backend failed");
    }
    // 等它真的退出再放行，最长 5 秒。返回 false 表示没能收干净——
    // 前端不拦（安装器还有一次机会），但日志里要留痕。
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return true,
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Ok(None) => {
                log::warn!("prepare_for_update: backend still alive after 5s");
                return false;
            }
            Err(e) => {
                log::warn!("prepare_for_update: try_wait failed: {e}");
                return false;
            }
        }
    }
}

#[tauri::command]
fn backend_base_url(state: tauri::State<'_, BackendState>) -> String {
    state.base_url.clone()
}

#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

/// 界面缩放。
///
/// 用 WebView 整体缩放而不是只改根字号：字号里有 200 处是绝对 px
/// （text-[11px] / text-[10px] 之类），只调根字号它们完全不跟；整体缩放
/// 连侧栏宽度、格子最小宽度一起按比例走，窗口 1949 宽时调 125% 就等价于
/// 回到 1560 的 CSS 视口，比例立刻恢复。
///
/// 快捷键由前端按档位绑定（不用 WebView2 自带的 20% 大步进），所以这里
/// 只暴露一个带范围校验的设值入口。
#[tauri::command]
fn set_ui_zoom(window: tauri::WebviewWindow, scale: f64) -> Result<(), String> {
    if !(0.5..=3.0).contains(&scale) {
        return Err(format!("缩放比例超出范围: {scale}"));
    }
    window.set_zoom(scale).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// 窗口圆角
// ---------------------------------------------------------------------------
//
// 两条完全不同的实现路径，取决于系统版本：
//
// - Win11（build >= 22000）：DWM 的 DWMWA_WINDOW_CORNER_PREFERENCE 直接给窗口
//   系统级圆角——带抗锯齿、带阴影、最大化时自动变方角，不用自己管。
// - Win10（含 1809 LTSC）：DWM 没有这个属性，只能 SetWindowRgn 按窗口区域硬裁。
//   边缘是 1px 阶梯（没有抗锯齿），因为半径小（8px）肉眼基本看不出，但确实圆了。
//   代价是缩放窗口时窗口区域不会自动跟着变，所以要在 Resized 事件里重设。
//
// 这也是用户在老 Win10 上看到「不是圆角」的根因：Win11 上无边框窗口默认有
// 系统圆角，Win10 上同一个二进制就是个直角矩形。

#[repr(C)]
struct OsVersionInfoW {
    dw_os_version_info_size: u32,
    dw_major_version: u32,
    dw_minor_version: u32,
    dw_build_number: u32,
    dw_platform_id: u32,
    sz_csd_version: [u16; 128],
}

#[link(name = "ntdll")]
extern "system" {
    // RtlGetVersion 不读兼容性清单，拿到的才是真实 build（GetVersionEx 会被 manifest 骗）。
    fn RtlGetVersion(version_info: *mut OsVersionInfoW) -> i32;
}

fn windows_build() -> u32 {
    let mut info = OsVersionInfoW {
        dw_os_version_info_size: std::mem::size_of::<OsVersionInfoW>() as u32,
        dw_major_version: 0,
        dw_minor_version: 0,
        dw_build_number: 0,
        dw_platform_id: 0,
        sz_csd_version: [0; 128],
    };
    let ok = unsafe { RtlGetVersion(&mut info) };
    if ok == 0 {
        info.dw_build_number
    } else {
        0
    }
}

/// DWMWA_WINDOW_CORNER_PREFERENCE；没有现成常量就自己写（值由 Windows SDK 22000 固定）。
const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
const DWMWCP_ROUND: u32 = 2;

/// 主窗口是动态创建的：Win10 和 Win11 需要不同的窗口属性，而 `transparent` / `shadow`
/// 只在创建那一刻生效，写在 `tauri.conf.json` 里就只能二选一。
///
/// - Win11：不透明 + 保留 DWM 阴影，圆角由 DWM 负责（见 apply_window_rounding）。
/// - Win10：`transparent` 打开、原生阴影关掉，圆角改由前端 CSS 画。
///   阴影必须跟着关：不关的话圆角外面会露出一个方形阴影轮廓，比直角还难看。
fn create_main_window(app: &tauri::App, css_round: bool) -> tauri::Result<tauri::WebviewWindow> {
    let mut builder = tauri::WebviewWindowBuilder::new(
        app,
        "main",
        tauri::WebviewUrl::App("index.html".into()),
    )
    .title("TT Calendar")
    .inner_size(1400.0, 900.0)
    .min_inner_size(960.0, 600.0)
    .resizable(true)
    .decorations(false)
    .transparent(css_round)
    .shadow(!css_round)
    .drag_and_drop(false);

    if css_round {
        // 注入到文档最前面，React 挂载前就打好标记，避免首帧画成直角、
        // 下一帧才变圆角那种「跳一下」。CSS 侧见 index.css 的 html[data-shell="rounded"]。
        //
        // 必须多路兜底：这个脚本在「文档创建」那一刻执行，此时 <html> 可能还没解析
        // 出来，直接写 documentElement.dataset 会抛 TypeError，标记就丢了。dev 模式
        // 因为走 Vite 中转、文档创建到解构之间有空隙，碰巧能成功；release 从
        // tauri.localhost 直接读，快得多，反而容易赶上 documentElement 还是 null。
        builder = builder.initialization_script(
            r#"(function () {
  function mark() {
    try {
      if (document.documentElement && !document.documentElement.dataset.shell) {
        document.documentElement.dataset.shell = "rounded";
      }
    } catch (e) {}
  }
  mark();
  if (!document.documentElement || !document.documentElement.dataset.shell) {
    document.addEventListener("readystatechange", mark, { once: true });
    document.addEventListener("DOMContentLoaded", mark, { once: true });
    setTimeout(mark, 0);
    setTimeout(mark, 50);
  }
})();"#,
        );
    }

    builder.build()
}

/// Win11 的 DWM 圆角。
///
/// Win10 分支现在是空的，这是有意的：`DWMWA_WINDOW_CORNER_PREFERENCE` 是 Win11
/// build 22000 引入的专有 API，Win10 调了会直接失败，所以圆角交给前端 CSS。
///
/// 这里原先用 `CreateRoundRectRgn` + `SetWindowRgn` 硬裁，两个代价都很实在：
///   1) 带非空 region 的窗口会被系统当成「不使用视觉样式的特殊窗口」，DWM 会沿
///      区域补画一条 1px 边框。region 画到 (0,0)-(w+1,h+1)，左边和上边正好压在
///      客户区边界上，于是那条边框只在左边露出来 —— 就是 Win10 上看到的「贴着
///      左边缘的一条灰竖条」。
///   2) 每次 Resized 都得重建一次 region 并强制重绘，拖动窗口/最大化时明显掉帧。
fn apply_window_rounding(window: &tauri::WebviewWindow) {
    if windows_build() < 22000 {
        return;
    }

    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute;

    let Ok(raw) = window.hwnd() else {
        return;
    };
    let hwnd = raw.0 as HWND;

    let pref = DWMWCP_ROUND;
    let hr = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &pref as *const u32 as *const core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
    };
    if hr != 0 {
        log::warn!("DwmSetWindowAttribute(corner) failed: 0x{hr:08x}");
    }
}

pub fn run() {
    tauri::Builder::default()
        // 必须第一个注册：第二实例在 setup 之前就退出，避免重复拉起后端。
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        // 自动更新：前端 updater 的 downloadAndInstall 需要 Rust 侧注册插件；
        // 装完用 process 插件的 relaunch 重启（比自定义 restart_app 更贴合插件语义）。
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            backend_base_url,
            backend_alive,
            restart_app,
            prepare_for_update,
            set_ui_zoom
        ])
        .setup(|app| {
            let home = app_home();
            let plugins = plugins_home();
            let _ = std::fs::create_dir_all(&home);
            let _ = std::fs::create_dir_all(&plugins);

            let (base_url, job, child) = if cfg!(debug_assertions) {
                (DEV_BASE_URL.to_string(), 0, None)
            } else {
                match resolve_backend(&app.handle()) {
                    Some(exe) => {
                        let port = pick_port();
                        let job = create_job();
                        match spawn_backend(&exe, port, &home, &plugins, job) {
                            Ok(child) => {
                                log::info!("backend spawned on port {port}: {}", exe.display());
                                (format!("http://127.0.0.1:{port}"), job, Some(child))
                            }
                            Err(e) => {
                                log::error!("backend spawn failed: {e}");
                                (format!("http://127.0.0.1:{port}"), job, None)
                            }
                        }
                    }
                    None => {
                        log::error!("backend executable not found");
                        (DEV_BASE_URL.to_string(), 0, None)
                    }
                }
            };

            app.manage(BackendState {
                base_url,
                job,
                child: Mutex::new(child),
            });

            // 窗口不再由 tauri.conf.json 的 windows 数组创建：Win10 要
            // transparent + 关原生阴影，Win11 不要，而这些属性只在创建时生效。
            //
            // TT_FORCE_CSS_ROUND=1 可以在 Win11 上强制走 CSS 圆角那条路，用来验证
            // 透明窗口的实际表现（四角是否露底色、有没有黑边），不用真去找台 Win10。
            let css_round =
                windows_build() < 22000 || std::env::var_os("TT_FORCE_CSS_ROUND").is_some();
            let window = create_main_window(app, css_round)?;
            apply_window_rounding(&window);

            // 默认 1400×900 是按常见笔记本的逻辑分辨率定的；1366×768 这类小屏
            // 直接开会被屏幕裁掉一截，所以按可用工作区收一次再居中。
            if let Ok(Some(monitor)) = window.current_monitor() {
                let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
                let target_w = 1400.0f64.min(size.width * 0.92);
                let target_h = 900.0f64.min(size.height * 0.88);
                if target_w < 1400.0 || target_h < 900.0 {
                    let _ = window.set_size(tauri::LogicalSize::new(
                        target_w.max(960.0),
                        target_h.max(600.0),
                    ));
                    let _ = window.center();
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<BackendState>() {
                    if state.job != 0 {
                        unsafe {
                            windows_sys::Win32::System::JobObjects::TerminateJobObject(
                                state.job as HANDLE,
                                0,
                            );
                        }
                    }
                }
            }
        });
}
