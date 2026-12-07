; NSIS 安装钩子：升级前清空旧的 onedir 后端目录
;
; 为什么必须删：
;   NSIS 覆盖安装只会写同名文件，**不会删除旧版本独有的文件**。PyInstaller
;   onedir 的目录布局会随依赖版本漂移（2.5.8 比 2.5.5 少了 167 个文件），
;   残留物留在 `backend/_internal/` 里就会污染 Python 的模块解析。
;
;   真实事故（2.5.8 → 2.6 升级窗口）：
;   旧版残留的 `_internal/websockets/`（只有 speedups.pyd，没有 __init__.py）
;   被 uvicorn 的 importlib 探测当成「websockets 可用」，随后
;   `from websockets import __version__` 抛 ImportError，后端进程秒退，
;   前端只显示「后端启动失败」——日志里一片空白，因为 stderr 当时被丢弃了。
;
; 为什么可以整目录删：
;   `$INSTDIR\backend` 全部是安装产物，不含任何用户数据。用户数据在
;   %APPDATA%\TT Calendar（数据库、插件、备份），安装器从不碰它。
!macro NSIS_HOOK_PREINSTALL
  DetailPrint "清理旧版本后端目录..."
  RMDir /r "$INSTDIR\backend"
!macroend
