"""插件市场：registry 合并、安装校验、卸载边界。"""

from __future__ import annotations

import hashlib
import io
import json
import sqlite3
import zipfile

import pytest

from backend import plugins_api
from tt_calendar import config as app_config
from tt_calendar.sources import all_source_ids, reload_plugins

PLUGIN_CODE = b"""from tt_calendar.sources.base import Source

class DemoSource(Source):
    source_id = "demo_source"
    display_name = "Demo source"

    async def fetch(self, start, end, **kw):
        return [], None
"""


def _setup(tmp_path, monkeypatch, code=PLUGIN_CODE, **overrides):
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir()
    entry = {
        "source_id": "demo_source",
        "display_name": "Demo",
        "file": "demo_source.py",
        "url": plugins_api.ALLOWED_URL_PREFIX + "demo_source.py",
        "sha256": hashlib.sha256(code).hexdigest(),
        "size": len(code),
        "protocol_version": 2,
        "group": "demo",
        "needs_internet": True,
        "layers": [{"layer_id": "demo"}],
    }
    entry.update(overrides)
    registry = {"schema_version": 1, "protocol_version": 2, "plugins": [entry]}
    registry_bytes = json.dumps(registry).encode("utf-8")

    def fake_get(url, timeout=10.0):
        # 官方地址与各镜像都会命中同一个 fake：registry 按路径后缀识别，
        # 其余一律当插件文件内容（镜像 URL 的尾部路径与官方一致）。
        if url.endswith("/registry.json"):
            return registry_bytes
        return code

    monkeypatch.setattr(plugins_api, "_http_get", fake_get)
    reload_plugins()
    return entry


def test_list_merges_registry_and_local_state(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)

    before = plugins_api.list_plugins()
    assert before["ok"] is True
    assert before["offline"] is False
    assert before["plugins"][0]["installed"] is False
    assert before["plugins"][0]["layer_count"] == 1

    assert plugins_api.install("demo_source")["ok"] is True

    after = plugins_api.list_plugins()
    item = after["plugins"][0]
    assert item["installed"] is True
    assert item["update_available"] is False
    assert item["local_modified"] is False
    assert item["installed_sha"] == hashlib.sha256(PLUGIN_CODE).hexdigest()
    assert "demo_source" in all_source_ids()


def test_install_requires_official_url(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch, url="https://evil.example/demo_source.py")
    with pytest.raises(ValueError, match="官方仓库"):
        plugins_api.install("demo_source")
    assert not (tmp_path / "plugins" / "demo_source.py").exists()


def test_install_rejects_sha_mismatch(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch, sha256="0" * 64)
    with pytest.raises(ValueError, match="sha256"):
        plugins_api.install("demo_source")
    assert not (tmp_path / "plugins" / "demo_source.py").exists()


def test_install_recovers_from_stale_registry_cache(tmp_path, monkeypatch):
    """缓存里的指纹过期（插件源已更新）时应自动刷新重试，而不是报 sha256 不符。"""
    new_code = PLUGIN_CODE.replace(b'"Demo source"', b'"Demo source v2"')
    entry = _setup(tmp_path, monkeypatch)  # 旧指纹已进缓存
    assert plugins_api.fetch_registry() is not None

    new_entry = dict(entry, sha256=hashlib.sha256(new_code).hexdigest(), size=len(new_code))
    registry_new = json.dumps(
        {"schema_version": 1, "protocol_version": 2, "plugins": [new_entry]}
    ).encode("utf-8")

    def fake_get(url, timeout=10.0):
        return registry_new if url.endswith("/registry.json") else new_code

    monkeypatch.setattr(plugins_api, "_http_get", fake_get)

    assert plugins_api.install("demo_source")["ok"] is True
    installed = (tmp_path / "plugins" / "demo_source.py").read_bytes()
    assert hashlib.sha256(installed).hexdigest() == new_entry["sha256"]


def test_install_rejects_path_traversal(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch, file="../evil.py")
    with pytest.raises(ValueError, match="文件名"):
        plugins_api.install("demo_source")


def test_install_rejects_oversized_plugin(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    monkeypatch.setattr(plugins_api, "MAX_PLUGIN_BYTES", 20)
    with pytest.raises(ValueError, match="2 MB"):
        plugins_api.install("demo_source")


def test_install_rejects_wrong_source_id_and_cleans_temp(tmp_path, monkeypatch):
    other_code = PLUGIN_CODE.replace(b"demo_source", b"other_source")
    _setup(tmp_path, monkeypatch, code=other_code)
    with pytest.raises(ValueError, match="source_id"):
        plugins_api.install("demo_source")
    plugins_dir = tmp_path / "plugins"
    assert not (plugins_dir / "demo_source.py").exists()
    assert list(plugins_dir.glob("*.tmp")) == []
    assert list(plugins_dir.glob("_verify_*.py")) == []


def test_uninstall_only_registered_plugins(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    plugins_api.install("demo_source")
    plugins_api.uninstall("demo_source")
    assert not (tmp_path / "plugins" / "demo_source.py").exists()

    with pytest.raises(ValueError, match="registry"):
        plugins_api.uninstall("not_in_registry")


def test_offline_falls_back_to_cache(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    plugins_api.fetch_registry()

    def offline(url, timeout=10.0):
        raise OSError("network down")

    monkeypatch.setattr(plugins_api, "_http_get", offline)
    cached = plugins_api.fetch_registry(force=True)
    assert cached is not None
    assert cached["plugins"][0]["source_id"] == "demo_source"


def test_mirror_urls_cover_domestic_cdns():
    """官方地址要展开出境内可用镜像；非官方地址原样返回，不做改写。"""
    urls = plugins_api._mirror_urls(plugins_api.REGISTRY_URL)
    assert urls[0] == plugins_api.REGISTRY_URL
    assert any("cdn.jsdelivr.net" in u for u in urls)
    assert any("ghfast.top" in u for u in urls)
    assert any("gh-proxy.com" in u for u in urls)
    assert any("gh-proxy.com" in u for u in urls)
    # 每个镜像都必须指向同一个仓库/分支，不能是别的仓
    assert all("TTDiang2/TT_Calendar_Plugins" in u or "TTDiang2/TT_Calendar_Plugins@" in u for u in urls)

    foreign = "https://example.com/registry.json"
    assert plugins_api._mirror_urls(foreign) == [foreign]


def test_registry_falls_back_to_mirror_when_github_blocked(tmp_path, monkeypatch):
    """GitHub raw 不可达时，镜像照样能把 registry 拉下来（境内直连的核心诉求）。"""
    _setup(tmp_path, monkeypatch)

    def fake_get(url, timeout=10.0):
        if "raw.githubusercontent.com" in url:
            raise OSError("blocked")
        if url.endswith("/registry.json"):
            return json.dumps({"plugins": [{"source_id": "demo_source", "file": "demo_source.py"}]}).encode()
        return PLUGIN_CODE

    monkeypatch.setattr(plugins_api, "_http_get", fake_get)
    data = plugins_api.fetch_registry(force=True)
    assert data is not None
    assert data["plugins"][0]["source_id"] == "demo_source"


def test_install_from_upload_accepts_local_file(tmp_path, monkeypatch):
    """插件源整站不可达时，本地 .py 也能装（且必须试导入成功才落盘）。"""
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir()
    reload_plugins()

    result = plugins_api.install_from_upload("demo_source.py", PLUGIN_CODE)
    assert result["source_id"] == "demo_source"
    assert (tmp_path / "plugins" / "demo_source.py").read_bytes() == PLUGIN_CODE
    assert "demo_source" in all_source_ids()


def test_install_from_upload_rejects_bad_name_and_empty(tmp_path, monkeypatch):
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir()

    with pytest.raises(ValueError, match="路径分隔符"):
        plugins_api.install_from_upload("../evil.py", PLUGIN_CODE)
    with pytest.raises(ValueError, match="为空"):
        plugins_api.install_from_upload("demo_source.py", b"")


def test_install_from_upload_cleans_up_when_import_fails(tmp_path, monkeypatch):
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir()

    with pytest.raises(ValueError, match="导入失败"):
        plugins_api.install_from_upload("broken.py", b"this is not python(")
    assert list((tmp_path / "plugins").glob("_verify_*.py")) == []
    assert not (tmp_path / "plugins" / "broken.py").exists()


def test_sha_check_tolerates_newline_differences():
    """registry 里可能是 CRLF 版的哈希，实际下载是 LF——不能因此判为篡改。"""
    lf = b"print(1)\nprint(2)\n"
    crlf = lf.replace(b"\n", b"\r\n")
    sha_crlf = hashlib.sha256(crlf).hexdigest()
    sha_lf = hashlib.sha256(lf).hexdigest()

    assert plugins_api._matches_expected(lf, sha_crlf, len(crlf))
    assert plugins_api._matches_expected(crlf, sha_lf, len(lf))
    # 内容真的不同时仍然要拦住
    assert not plugins_api._matches_expected(b"print(3)\n", sha_lf, len(lf))


# ---------------------------------------------------------------------------
# 插件包（.zip：plugin.json + entry + 数据文件）
# ---------------------------------------------------------------------------

BUNDLE_CODE = b"""import json
from pathlib import Path
from tt_calendar.sources.base import Source
from tt_calendar.models import ImportResult

_DATA = json.loads((Path(__file__).resolve().parent / "data.json").read_text(encoding="utf-8"))

class BundleSource(Source):
    source_id = "demo_bundle"
    display_name = _DATA["name"]

    async def fetch(self, start, end, **kw):
        return [], ImportResult(source=self.source_id, layer_id="demo_bundle")
"""


def _make_bundle(extra_files: dict[str, bytes | str] | None = None,
                 manifest: dict | None = None) -> bytes:
    files: dict[str, bytes | str] = {
        "plugin.json": json.dumps(manifest or {"source_id": "demo_bundle", "entry": "main.py", "version": "1.0.0"}),
        "main.py": BUNDLE_CODE,
        "data.json": json.dumps({"name": "Demo Bundle"}),
    }
    files.update(extra_files or {})
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content.encode("utf-8") if isinstance(content, str) else content)
    return buf.getvalue()


def _setup_bundle(tmp_path, monkeypatch, zbytes: bytes, **overrides):
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir(exist_ok=True)
    entry = {
        "source_id": "demo_bundle",
        "display_name": "Demo Bundle",
        "file": "demo_bundle.zip",
        "format": "bundle",
        "url": plugins_api.ALLOWED_URL_PREFIX + "demo_bundle.zip",
        "sha256": hashlib.sha256(zbytes).hexdigest(),
        "size": len(zbytes),
        "protocol_version": 2,
        "version": "1.0.0",
        "description": "带数据文件的插件包",
        "author": "tester",
        "layers": [{"layer_id": "demo_bundle"}],
    }
    entry.update(overrides)
    registry_bytes = json.dumps({"schema_version": 1, "protocol_version": 2, "plugins": [entry]}).encode("utf-8")

    def fake_get(url, timeout=10.0):
        if url.endswith("/registry.json"):
            return registry_bytes
        return zbytes

    monkeypatch.setattr(plugins_api, "_http_get", fake_get)
    reload_plugins()
    return entry


def test_install_bundle_with_data_file_and_uninstall(tmp_path, monkeypatch):
    """多文件插件包：zip 解压到 plugins/<source_id>/，入口能与同目录数据文件一起工作。"""
    zbytes = _make_bundle()
    _setup_bundle(tmp_path, monkeypatch, zbytes)

    listed = plugins_api.list_plugins()["plugins"][0]
    assert listed["format"] == "bundle"
    assert listed["version"] == "1.0.0"
    assert listed["description"] == "带数据文件的插件包"
    assert listed["installed"] is False

    result = plugins_api.install("demo_bundle")
    assert result["ok"] is True and result["format"] == "bundle"

    pkg = tmp_path / "plugins" / "demo_bundle"
    assert (pkg / "plugin.json").is_file()
    assert (pkg / "data.json").is_file()
    assert (pkg / "main.py").is_file()

    from tt_calendar.sources import get_source

    src = get_source("demo_bundle")
    assert src is not None and src.display_name == "Demo Bundle"

    after = plugins_api.list_plugins()["plugins"][0]
    assert after["installed"] is True
    assert after["update_available"] is False
    assert after["installed_sha"] == hashlib.sha256(zbytes).hexdigest()

    con = sqlite3.connect(tmp_path / "data" / "calendar.db")
    con.row_factory = sqlite3.Row
    subs = con.execute("SELECT * FROM subscriptions WHERE source_key='demo_bundle'").fetchall()
    assert len(subs) == 1
    assert subs[0]["enabled"] == 1 and subs[0]["auto_update"] == 1
    assert subs[0]["status"] == "active"
    assert subs[0]["display_name"] == "Demo Bundle"
    con.close()

    plugins_api.uninstall("demo_bundle")
    assert not pkg.exists()
    assert "demo_bundle" not in all_source_ids()
    con = sqlite3.connect(tmp_path / "data" / "calendar.db")
    assert con.execute("SELECT COUNT(*) FROM subscriptions WHERE source_key='demo_bundle'").fetchone()[0] == 0
    con.close()


def test_install_single_creates_subscription_and_seeds_layers(tmp_path, monkeypatch):
    """单文件插件安装后也必须出现在订阅表里（否则订阅 tab 看不到、无法自动刷新）。"""
    _setup(tmp_path, monkeypatch)
    plugins_api.install("demo_source")
    con = sqlite3.connect(tmp_path / "data" / "calendar.db")
    con.row_factory = sqlite3.Row
    row = con.execute("SELECT * FROM subscriptions WHERE source_key='demo_source'").fetchone()
    assert row is not None
    assert row["display_name"] == "Demo source"
    assert row["enabled"] == 1 and row["auto_update"] == 1 and row["status"] == "active"
    con.close()


def test_bundle_rejects_zip_slip(tmp_path, monkeypatch):
    zbytes = _make_bundle({"../evil.txt": "x"})
    _setup_bundle(tmp_path, monkeypatch, zbytes)

    with pytest.raises(ValueError, match="非法路径"):
        plugins_api.install("demo_bundle")
    plugins_dir = tmp_path / "plugins"
    assert not (tmp_path / "evil.txt").exists()
    assert list(plugins_dir.glob("_extract_*")) == []
    assert not (plugins_dir / "demo_bundle").exists()


def test_bundle_rejects_mismatched_manifest_source_id(tmp_path, monkeypatch):
    zbytes = _make_bundle(manifest={"source_id": "other_id", "entry": "main.py"})
    _setup_bundle(tmp_path, monkeypatch, zbytes)

    with pytest.raises(ValueError, match="source_id"):
        plugins_api.install("demo_bundle")
    assert list((tmp_path / "plugins").glob("_extract_*")) == []


def test_install_from_upload_accepts_bundle(tmp_path, monkeypatch):
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir(exist_ok=True)
    reload_plugins()

    zbytes = _make_bundle()
    result = plugins_api.install_from_upload("demo_bundle.zip", zbytes)
    assert result["format"] == "bundle"
    assert result["source_id"] == "demo_bundle"
    assert (tmp_path / "plugins" / "demo_bundle" / "data.json").is_file()
    assert "demo_bundle" in all_source_ids()


def test_install_from_upload_rejects_bad_zip_name(tmp_path, monkeypatch):
    monkeypatch.setattr(app_config, "PLUGINS_DIR", tmp_path / "plugins")
    monkeypatch.setattr(app_config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(app_config, "DB_PATH", tmp_path / "data" / "calendar.db")
    (tmp_path / "data").mkdir(exist_ok=True)

    with pytest.raises(ValueError, match="zip"):
        plugins_api.install_from_upload("Evil.zip", _make_bundle())
    with pytest.raises(ValueError, match="路径分隔符"):
        plugins_api.install_from_upload("../evil.zip", _make_bundle())


def test_plugin_guide_includes_repo_url_and_bundle_spec():
    """随应用分发的手册必须包含插件仓库地址与新插件包规范。"""
    text = plugins_api.guide_text()
    assert "TT_Calendar_Plugins" in text
    assert "plugin.json" in text
    assert "bundle" in text
    assert "https://github.com/TTDiang2/TT_Calendar_Plugins" in text


def test_plugin_guide_endpoint_returns_downloadable_markdown():
    from backend.routes import get_plugin_guide

    resp = get_plugin_guide()
    assert resp.status_code == 200
    assert "TT_Calendar_Plugins" in resp.body.decode("utf-8")
    assert "attachment" in resp.headers["content-disposition"]


def test_list_plugins_force_bypasses_registry_cache(tmp_path, monkeypatch):
    """缓存里的旧 registry 缺少新上架插件时，force=true 必须绕过缓存拿到新列表。"""
    entry = _setup(tmp_path, monkeypatch)
    first = plugins_api.list_plugins()
    assert [p["source_id"] for p in first["plugins"]] == ["demo_source"]

    new_entry = dict(entry, source_id="new_plugin", display_name="New Plugin", file="new_plugin.py")
    registry_new = json.dumps(
        {"schema_version": 1, "protocol_version": 2, "plugins": [entry, new_entry]}
    ).encode("utf-8")

    def fake_get(url, timeout=10.0):
        if url.endswith("/registry.json"):
            return registry_new
        return PLUGIN_CODE

    monkeypatch.setattr(plugins_api, "_http_get", fake_get)

    # 6 小时缓存内默认仍走缓存
    cached = plugins_api.list_plugins()
    assert [p["source_id"] for p in cached["plugins"]] == ["demo_source"]
    # 手动刷新绕开缓存
    fresh = plugins_api.list_plugins(force=True)
    assert [p["source_id"] for p in fresh["plugins"]] == ["demo_source", "new_plugin"]


def test_list_plugins_force_bypasses_registry_cache(tmp_path, monkeypatch):
    """缓存里的旧 registry 缺少新上架插件时，force=true 必须绕过缓存拿到新列表。"""
    entry = _setup(tmp_path, monkeypatch)
    first = plugins_api.list_plugins()
    assert [p["source_id"] for p in first["plugins"]] == ["demo_source"]

    new_entry = dict(entry, source_id="new_plugin", display_name="New Plugin", file="new_plugin.py")
    registry_new = json.dumps(
        {"schema_version": 1, "protocol_version": 2, "plugins": [entry, new_entry]}
    ).encode("utf-8")

    def fake_get(url, timeout=10.0):
        if url.endswith("/registry.json"):
            return registry_new
        return PLUGIN_CODE

    monkeypatch.setattr(plugins_api, "_http_get", fake_get)

    # 6 小时缓存内默认仍走缓存
    cached = plugins_api.list_plugins()
    assert [p["source_id"] for p in cached["plugins"]] == ["demo_source"]
    # 手动刷新绕开缓存
    fresh = plugins_api.list_plugins(force=True)
    assert [p["source_id"] for p in fresh["plugins"]] == ["demo_source", "new_plugin"]
