"""数据导入源注册中心（订阅插件协议）。

所有订阅源都是插件，由用户放进 `plugins/` 目录（应用目录/项目根旁），支持两种形态：

1. 单文件插件：`plugins/<anything>.py`，内含 Source 子类（旧格式，继续兼容）
2. 插件包：`plugins/<dir>/plugin.json`（manifest）+ 入口 `.py` + 数据/资源文件
   —— manifest 的 `entry` 指向入口文件，同目录数据可用 `Path(__file__).parent / "x.json"` 读取

TT Calendar 主仓库不再内置任何官方插件 —— 插件从社区插件仓库获取
（https://github.com/TTDiang2/TT_Calendar_Plugins）。插件"抓什么 / 图层怎么建 /
字段怎么显示"全部自描述，核心代码不认识具体源。

核心代码（routes/db/UI）通过 list_sources()/get_source() 与源交互。
坏插件只记日志，不影响应用启动。
"""

from __future__ import annotations

import importlib.util
import json
import logging
import sys
from pathlib import Path

from .base import Source, collect_sources, protocol_incompatibility

log = logging.getLogger(__name__)

# 插件包 manifest 文件名（固定，放在包目录根下）
PACKAGE_MANIFEST = "plugin.json"

# 插件缓存：{source_id: type[Source]}；发现失败只记日志
_PLUGINS: dict[str, type[Source]] | None = None

# 加载失败明细：{文件名: 异常文本}。只写日志的话，用户在订阅面板看到的
# 永远是「pending_adaptation」，会误以为需要重新适配，而不是「插件坏了」。
_LOAD_ERRORS: dict[str, str] | None = None


def _plugins_dir():
    """插件目录：源码模式在仓库 plugins/，打包模式在 %APPDATA%\\TT Calendar\\plugins。"""
    from .. import config as cfg

    return cfg.PLUGINS_DIR


def reload_plugins() -> None:
    """清空发现缓存，下次 list_sources() 重新扫描目录（安装/卸载插件后调用）。"""
    global _PLUGINS, _LOAD_ERRORS
    _PLUGINS = None
    _LOAD_ERRORS = None


def load_errors() -> dict[str, str]:
    """当前插件目录里加载失败的文件 → 原因（会触发一次发现）。"""
    _discover_plugins()
    return dict(_LOAD_ERRORS or {})


def _register_sources(
    module: object, label: str, found: dict[str, type[Source]]
) -> None:
    for cls in collect_sources(module):
        if not cls.source_id:
            continue
        reason = protocol_incompatibility(cls)
        if reason:
            log.error("plugin %s: source %r 未启用 — %s",
                      label, cls.source_id, reason)
            continue
        if cls.source_id in found:
            log.warning("plugin %s: source_id %r 重复，跳过", label, cls.source_id)
            continue
        found[cls.source_id] = cls
        log.info("plugin source discovered: %s (%s)", cls.source_id, label)


def _load_plugin_module(path: Path, mod_name: str) -> object:
    spec = importlib.util.spec_from_file_location(mod_name, path)
    if spec is None or spec.loader is None:
        raise ValueError(f"无法加载插件文件：{path.name}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop(mod_name, None)
        raise
    return module


def _package_entries(pdir: Path) -> list[Path]:
    """插件包目录：含 plugin.json 的子目录（忽略下划线/点开头的隐藏目录）。"""
    out: list[Path] = []
    for entry in sorted(pdir.iterdir()):
        if not entry.is_dir() or entry.name.startswith(("_", ".")):
            continue
        if (entry / PACKAGE_MANIFEST).is_file():
            out.append(entry)
    return out


def _load_package(pkg: Path, found: dict[str, type[Source]], errors: dict[str, str]) -> None:
    label = f"{pkg.name}/{PACKAGE_MANIFEST}"
    try:
        manifest = json.loads((pkg / PACKAGE_MANIFEST).read_text(encoding="utf-8"))
        if not isinstance(manifest, dict):
            raise ValueError("plugin.json 必须是 JSON 对象")
        entry = manifest.get("entry")
        if not isinstance(entry, str) or not entry.strip():
            raise ValueError("plugin.json 缺少 entry（入口 .py 相对路径）")
        root = pkg.resolve()
        entry_path = (pkg / entry).resolve()
        if root not in entry_path.parents or entry_path.suffix != ".py" or not entry_path.is_file():
            raise ValueError(f"entry 不合法或不存在：{entry}")
        module = _load_plugin_module(entry_path, f"tt_plugin_pkg_{pkg.name}")
        declared_id = manifest.get("source_id")
        classes = collect_sources(module)
        if isinstance(declared_id, str) and declared_id:
            if not any(cls.source_id == declared_id for cls in classes):
                raise ValueError(
                    f"plugin.json 声明的 source_id={declared_id!r} 与插件代码不一致"
                )
        _register_sources(module, label, found)
    except Exception as e:  # 插件坏掉不能拖垮应用
        log.error("plugin load failed %s: %s", label, e)
        errors[label] = f"{type(e).__name__}: {e}"


def _discover_plugins() -> dict[str, type[Source]]:
    """懒扫描 plugins/，加载单文件插件与插件包并收集 Source 子类（幂等）。

    单文件插件用文件加载而非包导入：插件目录无需 __init__.py，模块名带 stem
    前缀避免冲突；插件包只加载 manifest 的 entry，不扫描包内其它 .py
    （避免把 gen_*.py 之类的维护脚本当插件加载）。
    """
    global _PLUGINS, _LOAD_ERRORS
    if _PLUGINS is not None:
        return _PLUGINS
    found: dict[str, type[Source]] = {}
    errors: dict[str, str] = {}
    pdir = _plugins_dir()
    if pdir.is_dir():
        for path in sorted(pdir.glob("*.py")):
            if path.name.startswith("_"):
                continue
            try:
                module = _load_plugin_module(path, f"tt_plugin_{path.stem}")
                _register_sources(module, path.name, found)
            except Exception as e:  # 插件坏掉不能拖垮应用
                log.error("plugin load failed %s: %s", path.name, e)
                errors[path.name] = f"{type(e).__name__}: {e}"
        for pkg in _package_entries(pdir):
            _load_package(pkg, found, errors)
    _PLUGINS = found
    _LOAD_ERRORS = errors
    return found


def list_sources() -> list[type[Source]]:
    """全部可用源类。"""
    return list(_discover_plugins().values())


def get_source(source_id: str) -> Source | None:
    """按 source_id 实例化一个源；未注册返回 None。"""
    for cls in list_sources():
        if cls.source_id == source_id:
            return cls()
    return None


def register_source(source_id: str, cls: type[Source]) -> None:
    """运行时注册（供测试/高级集成用）。"""
    if source_id != cls.source_id:
        raise ValueError("source_id 必须与类属性一致")
    global _PLUGINS
    if _PLUGINS is None:
        _PLUGINS = {}
    _PLUGINS[source_id] = cls


def all_source_ids() -> list[str]:
    return [cls.source_id for cls in list_sources()]
