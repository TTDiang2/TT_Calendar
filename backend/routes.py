"""所有 HTTP 端点：视图聚合 / CRUD / 搜索 / 图层 / 倒计时 / 导入。"""

from __future__ import annotations

import csv
import inspect
import io
import json
import logging
import re
import uuid
from datetime import date as date_t, datetime, timedelta
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from tt_calendar import backup, db, onboarding
from tt_calendar import config as app_config
from tt_calendar.models import ColoringEntry, Event, LayerConfig, Mark, ScheduleEntry, ScheduleItem, Todo, TodoList
from tt_calendar.sources import get_source, load_errors
from tt_calendar.sources.base import sub_filter_pattern
from tt_calendar.utils.date_utils import parse_date

from backend import aggregator, diagnostics, plugins_api
from backend.deps import get_db
from tt_calendar.sync import engine as sync_engine

router = APIRouter()
log = logging.getLogger(__name__)

# GitHub 的 owner / repo 名不允许这些字符，故可用作白名单锚点。
# 用 \Z 而非 $ 收尾：Python 的 $ 允许「末尾恰好一个换行」，会让 "owner/repo\n"
# 这类值蒙混过关。
_REPO_RE = re.compile(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\Z")
# 充实度档位阈值：非负是硬约束。首档若为负，`score >= thresholds[0]` 对任何分数
# 恒真，所有日期都会被染成最高档——且升序校验也拦不住（负数同样可以升序）。
_NonNegative = Annotated[float, Field(ge=0)]
_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]+\Z")


def _branch_ok(branch: str) -> bool:
    """分支名合法性。除字符集外还要挡下路径语义：
    git ref 里 ".." 属于保留序列，且 libgit2/服务端在拼接路径时可能据此跳目录。
    """
    return bool(_BRANCH_RE.match(branch)) and ".." not in branch \
        and not branch.startswith("/") and not branch.endswith("/")


# ---------------------------------------------------------------------------
# 视图聚合
# ---------------------------------------------------------------------------


@router.get("/view/month/{year}/{month}")
def get_month_view(year: int, month: int, conn=Depends(get_db)):
    days = aggregator.month_days(year, month)
    return aggregator.build_view(conn, year, month, days)


@router.get("/view/year/{year}")
def get_year_view(year: int, conn=Depends(get_db)):
    return aggregator.build_year_view(conn, year)


@router.get("/view/week/{start_date}")
def get_week_view(start_date: str, conn=Depends(get_db)):
    anchor = parse_date(start_date)
    days = aggregator.week_days(anchor)
    return aggregator.build_view(conn, anchor.year, anchor.month, days)


@router.get("/view/day/{d}")
def get_day_view(d: str, conn=Depends(get_db)):
    anchor = parse_date(d)
    return aggregator.build_view(conn, anchor.year, anchor.month, [anchor])


# ---------------------------------------------------------------------------
# 事件 CRUD
# ---------------------------------------------------------------------------


@router.post("/events")
def create_event(ev: Event, conn=Depends(get_db)):
    db.upsert_event(conn, ev)
    conn.commit()
    return ev


@router.put("/events/{event_id}")
def update_event(event_id: int, ev: Event, conn=Depends(get_db)):
    ev.id = event_id
    db.upsert_event(conn, ev)
    conn.commit()
    return ev


@router.delete("/events/{event_id}")
def delete_event(event_id: int, conn=Depends(get_db)):
    db.delete_event(conn, event_id)
    conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 日程
# ---------------------------------------------------------------------------


@router.put("/schedule/{d}")
def upsert_schedule(d: str, entry: ScheduleEntry, conn=Depends(get_db)):
    entry.date = parse_date(d)
    if not any([entry.am, entry.pm, entry.ev]):
        db.delete_schedule(conn, entry.date)
    else:
        db.upsert_schedule(conn, entry)
    conn.commit()
    return entry


@router.get("/schedule-items/{d}")
def list_schedule_items(d: str, conn=Depends(get_db)):
    anchor = parse_date(d)
    items = db.fetch_schedule_items_between(conn, anchor, anchor)
    return [i.model_dump(mode="json") for i in items]


@router.post("/schedule-items")
def create_schedule_item(item: ScheduleItem, conn=Depends(get_db)):
    saved = db.upsert_schedule_item(conn, item)
    conn.commit()
    return saved.model_dump(mode="json")


@router.put("/schedule-items/{item_id}")
def update_schedule_item(item_id: int, item: ScheduleItem, conn=Depends(get_db)):
    item.id = item_id
    saved = db.upsert_schedule_item(conn, item)
    conn.commit()
    return saved.model_dump(mode="json")


@router.delete("/schedule-items/{item_id}")
def delete_schedule_item(item_id: int, conn=Depends(get_db)):
    db.delete_schedule_item(conn, item_id)
    conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 充实度
# ---------------------------------------------------------------------------


class ColoringBody(BaseModel):
    # 0..4 是硬约束而非约定：db 的 coloring.level 列注释、前端 COLORING_COLORS
    # 的索引都按 5 档写死，越界会取到 undefined 并把非法值持久化进库。
    level: int = Field(ge=0, le=4)


@router.put("/coloring/{d}")
def upsert_coloring(d: str, body: ColoringBody, conn=Depends(get_db)):
    entry = ColoringEntry(date=parse_date(d), level=body.level)
    db.upsert_coloring(conn, entry)
    conn.commit()
    return {"ok": True}


@router.delete("/coloring/{d}")
def delete_coloring(d: str, conn=Depends(get_db)):
    db.delete_coloring(conn, parse_date(d))
    conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 涂色标记（打卡 / 自定义完成度）
# ---------------------------------------------------------------------------


class MarkBody(BaseModel):
    # layer_id 会进 SQL 与层名映射，note 直接落库渲染；两者都不该无上限。
    layer_id: str = Field(min_length=1, max_length=64)
    date: str = Field(min_length=1, max_length=32)
    # None = solid（打勾）；0..4 = graded，与 coloring 同为 5 档
    level: Optional[int] = Field(default=None, ge=0, le=4)
    note: Optional[str] = Field(default=None, max_length=500)


@router.post("/marks")
def upsert_mark(body: MarkBody, conn=Depends(get_db)):
    mark = Mark(
        layer_id=body.layer_id,
        date=parse_date(body.date),
        level=body.level,
        note=body.note,
    )
    db.upsert_mark(conn, mark)
    conn.commit()
    return {"ok": True}


@router.delete("/marks/{layer_id}/{date}")
def delete_mark(layer_id: str, date: str, conn=Depends(get_db)):
    db.delete_mark(conn, layer_id, parse_date(date))
    conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 图层
# ---------------------------------------------------------------------------


class LayerToggleBody(BaseModel):
    enabled: bool


class LayerSubActionRule(BaseModel):
    qtype: str
    sub_action: str | None = None  # null = 该 qtype 下所有子动作


class LayerConfigBody(BaseModel):
    enabled: bool | None = None
    sub_qtypes: list[LayerSubActionRule] | None = None  # null/[] = 不过滤
    min_importance: int | None = None  # 0 = 不过滤（保留键）；>0 = 最低重要性星级


@router.get("/layers")
def list_layers(conn=Depends(get_db)):
    return [l.model_dump(mode="json") for l in db.fetch_layer_configs(conn)]


@router.put("/layers/{layer_id}")
def update_layer(layer_id: str, body: LayerToggleBody, conn=Depends(get_db)):
    for l in db.fetch_layer_configs(conn):
        if l.layer_id == layer_id:
            l.enabled = body.enabled
            db.upsert_layer_config(conn, l)
            conn.commit()
            return l.model_dump(mode="json")
    raise HTTPException(404, f"layer {layer_id} not found")


@router.put("/layers/{layer_id}/config")
def update_layer_config(layer_id: str, body: LayerConfigBody, conn=Depends(get_db)):
    for l in db.fetch_layer_configs(conn):
        if l.layer_id == layer_id:
            if body.enabled is not None:
                l.enabled = body.enabled
            if body.sub_qtypes is not None:
                cfg = dict(l.config or {})
                if body.sub_qtypes:
                    cfg["sub_qtypes"] = [r.model_dump(exclude_none=True) for r in body.sub_qtypes]
                else:
                    cfg.pop("sub_qtypes", None)
                l.config = cfg
            if body.min_importance is not None:
                cfg = dict(l.config or {})
                cfg["min_importance"] = max(0, int(body.min_importance))
                l.config = cfg
            db.upsert_layer_config(conn, l)
            conn.commit()
            return l.model_dump(mode="json")
    raise HTTPException(404, f"layer {layer_id} not found")


@router.get("/layers/{layer_id}/sub-actions")
def list_layer_sub_actions(layer_id: str, conn=Depends(get_db)):
    """扫描该图层下出现过的子动作，供设置页勾选。

    分组值与子动作的提取方式由图层自己声明（layer_config.config_json.sub_filter），
    核心不硬编码任何具体源；未声明该规则的图层不支持子动作过滤。
    """
    row = conn.execute(
        "SELECT config_json FROM layer_config WHERE layer_id = ?", (layer_id,)
    ).fetchone()
    if not row:
        raise HTTPException(404, f"layer {layer_id} not found")
    try:
        layer_cfg = json.loads(row["config_json"]) if row["config_json"] else {}
    except (TypeError, ValueError):
        layer_cfg = {}
    if not isinstance(layer_cfg, dict):
        layer_cfg = {}
    sf = sub_filter_pattern(layer_cfg)
    if sf is None:
        raise HTTPException(400, "该图层未声明子动作规则，不支持子动作过滤")
    group_key, pattern = sf
    rows = conn.execute(
        "SELECT title FROM events WHERE layer_id = ?",
        (layer_id,),
    ).fetchall()
    sub_actions = sorted({
        m.group(1) for (t,) in rows if (m := pattern.match(t or ""))
    })
    # 键名沿用历史的 qtype（= 声明里的 group_key 对应的分组值）
    return [{"qtype": layer_cfg.get(group_key), "sub_action": sa} for sa in sub_actions]


class CreateLayerBody(BaseModel):
    display_name: str
    color: str | None = None
    kind: str = "color"
    group: str | None = None
    config: dict = {}


@router.post("/layers")
def create_layer(body: CreateLayerBody, conn=Depends(get_db)):
    layer_id = f"custom_{uuid.uuid4().hex[:12]}"
    layer = LayerConfig(
        layer_id=layer_id,
        display_name=body.display_name,
        enabled=True,
        color=body.color,
        sort_order=10,
        kind=body.kind,
        group=body.group,
        config=body.config,
    )
    db.upsert_layer_config(conn, layer)
    conn.commit()
    return layer.model_dump(mode="json")


@router.delete("/layers/{layer_id}")
def delete_layer(layer_id: str, conn=Depends(get_db)):
    layer = next((l for l in db.fetch_layer_configs(conn) if l.layer_id == layer_id), None)
    if layer is None:
        raise HTTPException(404, f"layer {layer_id} not found")
    if not layer_id.startswith("custom_"):
        raise HTTPException(400, "内置图层不可删除")
    db.delete_layer_config(conn, layer_id)
    conn.execute("DELETE FROM events WHERE layer_id = ?", (layer_id,))
    conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# 拖拽改期
# ---------------------------------------------------------------------------


class MoveDayBody(BaseModel):
    src: str
    dst: str


@router.post("/move-day")
def move_day(body: MoveDayBody, conn=Depends(get_db)):
    src = parse_date(body.src)
    dst = parse_date(body.dst)
    moved_events, moved_schedule = db.move_day_content(conn, src, dst)
    conn.commit()
    return {"moved_events": moved_events, "moved_schedule": moved_schedule}


# ---------------------------------------------------------------------------
# 搜索
# ---------------------------------------------------------------------------


@router.get("/search")
def search(q: str = Query(..., min_length=1), conn=Depends(get_db)):
    cur = conn.cursor()
    rows = cur.execute(
        "SELECT * FROM events WHERE title LIKE ? OR description LIKE ? "
        "ORDER BY date DESC LIMIT 100",
        (f"%{q}%", f"%{q}%"),
    ).fetchall()
    from tt_calendar.db import _row_to_event
    return [e.model_dump(mode="json") for e in (_row_to_event(r) for r in rows)]


# ---------------------------------------------------------------------------
# 倒数日（独立 countdown 表）
# ---------------------------------------------------------------------------


@router.get("/countdown")
def countdown(conn=Depends(get_db)):
    # text=中文拼串（兼容保留）；banner=结构化形态（前端按语言组装）
    return {"text": aggregator.build_countdown(conn),
            "banner": aggregator.build_countdown_banner(conn)}


@router.get("/countdown/list")
def countdown_list(conn=Depends(get_db)):
    return aggregator.build_countdown_list(conn)


class CountdownIn(BaseModel):
    name: str
    category: str = "其他"
    base_date: str
    repeat_yearly: bool = False
    repeat_type: str = "solar"      # solar | lunar
    milestone_rule: Optional[str] = None
    never_expire: bool = False
    notes: Optional[str] = None
    color: Optional[str] = None
    sort_order: int = 0


@router.post("/countdown")
def create_countdown(body: CountdownIn, conn=Depends(get_db)):
    cd = _countdown_from_in(body)
    db.upsert_countdown(conn, cd)
    db.sync_countdown_events(conn)
    conn.commit()
    return _countdown_to_json(conn, cd)


@router.put("/countdown/{cd_id}")
def update_countdown(cd_id: int, body: CountdownIn, conn=Depends(get_db)):
    existing = conn.execute("SELECT id FROM countdown WHERE id = ?", (cd_id,)).fetchone()
    if not existing:
        raise HTTPException(404, "countdown not found")
    cd = _countdown_from_in(body)
    cd.id = cd_id
    db.upsert_countdown(conn, cd)
    db.sync_countdown_events(conn)
    conn.commit()
    return _countdown_to_json(conn, cd)


@router.delete("/countdown/{cd_id}")
def delete_countdown(cd_id: int, conn=Depends(get_db)):
    db.delete_countdown(conn, cd_id)
    db.sync_countdown_events(conn)
    conn.commit()
    return {"ok": True}


def _countdown_from_in(body: CountdownIn):
    from tt_calendar.models import Countdown

    return Countdown(
        name=body.name.strip(),
        category=body.category.strip() or "其他",
        base_date=parse_date(body.base_date),
        repeat_yearly=body.repeat_yearly,
        repeat_type=body.repeat_type if body.repeat_type in ("solar", "lunar") else "solar",
        milestone_rule=(body.milestone_rule or "").strip() or None,
        never_expire=body.never_expire,
        notes=body.notes,
        color=body.color,
        sort_order=body.sort_order,
    )


def _countdown_to_json(conn, cd):
    target_id = cd.id
    for item in aggregator.build_countdown_list(conn):
        if item["id"] == target_id:
            return item
    return cd.model_dump(mode="json")


# ---------------------------------------------------------------------------
# 设置：待办忙度算法配置
# ---------------------------------------------------------------------------


@router.get("/settings/todo-busy")
def get_todo_busy_config(conn=Depends(get_db)):
    return db.get_todo_busy_config(conn)


class _GradesPatch(BaseModel):
    high: Optional[float] = None
    medium: Optional[float] = None
    low: Optional[float] = None


class _WeightsPatch(BaseModel):
    due_date: Optional[float] = Field(default=None, ge=0, le=100)
    planned_date: Optional[float] = Field(default=None, ge=0, le=100)
    importance: Optional[_GradesPatch] = None
    complexity: Optional[_GradesPatch] = None


class TodoBusyConfigBody(BaseModel):
    """部分更新载荷。

    extra="forbid" 是这里的关键：原先签名是 `body: dict`，任意键都会被
    `DEFAULT | body` 塞进配置并落库。
    """

    model_config = ConfigDict(extra="forbid")

    weights: Optional[_WeightsPatch] = None
    thresholds: Optional[list[_NonNegative]] = Field(default=None, min_length=5, max_length=5)
    predict_colors: Optional[list[str]] = Field(default=None, min_length=5, max_length=5)
    done_colors: Optional[list[str]] = Field(default=None, min_length=5, max_length=5)


class _Grades(BaseModel):
    # 三档权重的界与 due_date/planned_date 同口径。缺了它，负权重会让 score 变负，
    # 而 aggregator 的 `return level if score >= thresholds[0] else None` 恒不成立
    # —— 当天充实度色块静默消失，接口照样返回 200。
    high: float = Field(ge=0, le=100)
    medium: float = Field(ge=0, le=100)
    low: float = Field(ge=0, le=100)


class _Weights(BaseModel):
    due_date: float = Field(ge=0, le=100)
    planned_date: float = Field(ge=0, le=100)
    importance: _Grades
    complexity: _Grades


class _TodoBusyMerged(BaseModel):
    """合并后的完整配置，按下游 aggregator 的实际取值形状校验。"""

    model_config = ConfigDict(extra="forbid")

    weights: _Weights
    thresholds: list[_NonNegative] = Field(min_length=5, max_length=5)
    predict_colors: list[str] = Field(min_length=5, max_length=5)
    done_colors: list[str] = Field(min_length=5, max_length=5)

    @field_validator("predict_colors", "done_colors")
    @classmethod
    def _hex_color(cls, v: list[str]) -> list[str]:
        # 颜色最终作为 CSS 值渲染，非十六进制串可逃逸出色值位置做样式注入
        for c in v:
            if not re.fullmatch(r"#[0-9A-Fa-f]{6}", c):
                raise ValueError(f"颜色须为 #RRGGBB 形式：{c!r}")
        return v

    @field_validator("thresholds")
    @classmethod
    def _ascending(cls, v: list[float]) -> list[float]:
        # aggregator 从 i=4 倒序找第一个 score >= thresholds[i]，升序是语义前提
        if any(b < a for a, b in zip(v, v[1:])):
            raise ValueError("thresholds 须升序")
        return v


def _deep_merge(base: dict, patch: dict) -> dict:
    out = dict(base)
    for k, v in patch.items():
        out[k] = _deep_merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


@router.put("/settings/todo-busy")
def put_todo_busy_config(body: TodoBusyConfigBody, conn=Depends(get_db)):
    merged = _deep_merge(db.DEFAULT_TODO_BUSY_CONFIG,
                         body.model_dump(exclude_none=True))
    try:
        cfg = _TodoBusyMerged.model_validate(merged).model_dump()
    except ValidationError as e:
        raise HTTPException(400, f"配置不合法：{e}")
    db.set_todo_busy_config(conn, cfg)
    conn.commit()
    return cfg


@router.post("/settings/todo-busy/recompute")
def recompute_day_busy_all(conn=Depends(get_db)):
    """调参后全量重算 day_busy：扫所有 todo 的受影响日期，逐个重算 predict + done。"""
    return {"days_written": _recompute_day_busy(conn)}


# ---------------------------------------------------------------------------
# 设置：每日提醒配置
# ---------------------------------------------------------------------------


@router.get("/settings/todo-reminder")
def get_todo_reminder_config(conn=Depends(get_db)):
    return db.get_todo_reminder_config(conn)


class TodoReminderConfigBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: Optional[bool] = None
    # 小时允许 1 位：下游是 split(":") + int()，"9:05" 本就能正常工作，
    # 硬要求两位会把这类合法输入挡在门外。
    time: Optional[str] = Field(default=None, pattern=r"^([01]?\d|2[0-3]):[0-5]\d$")


@router.put("/settings/todo-reminder")
def put_todo_reminder_config(body: TodoReminderConfigBody, conn=Depends(get_db)):
    cfg = db.get_todo_reminder_config(conn)
    patch = body.model_dump(exclude_none=True)
    if "enabled" in patch:
        # 原先是 bool(body["enabled"])：JSON 客户端传 "false"/"0" 会因非空字符串
        # 恒真而把提醒打开，与调用方的意图正好相反。交给 Pydantic 严格取布尔。
        cfg["enabled"] = patch["enabled"]
    if "time" in patch:
        cfg["time"] = patch["time"]
    db.set_todo_reminder_config(conn, cfg)
    conn.commit()
    return db.get_todo_reminder_config(conn)


def _recompute_day_busy(conn) -> int:
    cfg = db.get_todo_busy_config(conn)
    rows = conn.execute(
        "SELECT id, due_date, planned_date, completed_at FROM todo "
        "WHERE due_date IS NOT NULL OR planned_date IS NOT NULL OR completed_at IS NOT NULL"
    ).fetchall()
    dates: set[date_t] = set()
    dirty: list[str] = []
    for r in rows:
        for col in ("due_date", "planned_date"):
            if r[col]:
                try:
                    dates.add(parse_date(r[col]))
                except Exception as e:
                    dirty.append(f"todo#{r['id']}.{col}={r[col]!r} ({e})")
        if r["completed_at"]:
            try:
                dates.add(datetime.fromisoformat(r["completed_at"]).date())
            except Exception as e:
                dirty.append(f"todo#{r['id']}.completed_at={r['completed_at']!r} ({e})")
    if dirty:
        # 这些天的充实度色块会永久缺失。原先 except: pass 把它吞得干干净净，
        # 用户只会看到「那天没颜色」，日志里一个字都没有——正是 backend.log
        # 存在之后也不该留的洞。
        log.warning("重建 day_busy 跳过 %d 个脏日期（对应色块将缺失）：%s",
                    len(dirty), "; ".join(dirty[:5]))
    written = 0
    for d in dates:
        predict_todos = [t for t in db.fetch_todos_between(conn, d, d).get(d, [])
                         if t.status != "completed"]
        done_todos = db.fetch_todos_completed_on(conn, d)
        predict_level = aggregator.compute_todo_busy_level(d, predict_todos, cfg, mode="predict")
        done_level = aggregator.compute_todo_busy_level(d, done_todos, cfg, mode="done")
        db.upsert_day_busy(conn, d, predict_level, done_level)
        written += 1
    return written


# ---------------------------------------------------------------------------
# 多端同步
# ---------------------------------------------------------------------------


@router.get("/sync/status")
def sync_status(conn=Depends(get_db)):
    st = sync_engine.last_status(conn)
    return {"configured": sync_engine.is_configured(conn), **st}


@router.get("/sync/config")
def sync_get_config(conn=Depends(get_db)):
    cfg = sync_engine.get_sync_config(conn)
    return {"provider": cfg.get("provider", "github"),
            "repo": cfg["repo"], "branch": cfg["branch"],
            "auto_on_start": cfg["auto_on_start"],
            "sync_on_close": cfg["sync_on_close"],
            "has_token": bool(cfg["token_dpapi"])}


_SYNC_PROVIDERS = ("github", "gitee")


@router.put("/sync/config")
def sync_put_config(body: dict, conn=Depends(get_db)):
    repo = body.get("repo", "")
    branch = body.get("branch", "main") or "main"
    provider = str(body.get("provider") or "github").strip().lower()
    if provider not in _SYNC_PROVIDERS:
        raise HTTPException(400, "同步方式只能是 github 或 gitee")
    # 只放行 owner/repo 形态：repo 决定数据被推到哪，而本进程持有可写令牌的
    # 操作能力。若放任任意字符串，攻击者（或误粘贴的 URL/带路径的仓库名）能把
    # 用户数据写进非预期仓库。GitHub 的 owner 与 repo 名本身不允许这些字符。
    if not _REPO_RE.match(repo or ""):
        raise HTTPException(400, "仓库格式应为 owner/repo（Gitee 仓库名请用英文、数字或 -_.）")
    if not _branch_ok(branch):
        raise HTTPException(400, "分支名含非法字符")
    sync_engine.save_sync_config(
        conn, repo, branch,
        body.get("token"), bool(body.get("auto_on_start", True)),
        bool(body.get("sync_on_close", True)), provider)
    return {"ok": True}


@router.post("/sync/test")
def sync_test(conn=Depends(get_db)):
    try:
        return sync_engine.test_connection(conn)
    except sync_engine.SyncError as e:
        return {"ok": False, "detail": str(e)}


@router.post("/sync/now")
def sync_now(conn=Depends(get_db)):
    try:
        return sync_engine.sync_now(conn, on_imported=_recompute_day_busy)
    except sync_engine.NeedsDecision as e:
        raise HTTPException(409, detail={"needs_decision": True,
                                         "remote_rows": e.remote_pulled})
    except (sync_engine.SyncError, OSError) as e:
        raise HTTPException(400, detail=str(e))
    except Exception:  # noqa: BLE001
        # 未预期异常若穿透出去，500 由最外层中间件生成、不带 CORS 头，
        # 前端只能看到 "Failed to fetch"。必须就地转成 HTTPException。
        # 细节只进 backend.log：repr 可能带文件路径、SQL 片段，将来若引入
        # 第三方 SDK 还可能带 token，回给前端等于泄露给任何能读响应的人。
        log.exception("同步内部错误")
        raise HTTPException(500, detail="同步内部错误，细节见 data/backend.log")


@router.post("/sync/resolve")
def sync_resolve(body: dict, conn=Depends(get_db)):
    try:
        return sync_engine.resolve_first_bind(
            conn, body.get("mode", ""), on_imported=_recompute_day_busy)
    except (sync_engine.SyncError, OSError) as e:
        raise HTTPException(400, detail=str(e))
    except Exception:  # noqa: BLE001
        # 细节只进 backend.log：repr 可能带文件路径、SQL 片段，将来若引入
        # 第三方 SDK 还可能带 token，回给前端等于泄露给任何能读响应的人。
        log.exception("同步内部错误")
        raise HTTPException(500, detail="同步内部错误，细节见 data/backend.log")


# ---------------------------------------------------------------------------
# 统计
# ---------------------------------------------------------------------------


@router.get("/stats/summary")
def stats_summary(conn=Depends(get_db)):
    """统计面板聚合：四象限散点（未完成待办）+ 逐日完成 + 分布。"""

    todos = db.fetch_todos(conn, status_filter="all", sort="due_importance")
    today = date_t.today()
    incomplete = []
    for t in todos:
        if t.status == "completed":
            continue
        d = t.due_date
        incomplete.append({
            "id": t.id,
            "title": t.title,
            "list_id": t.list_id,
            "importance": t.importance,
            "due_date": d.isoformat() if d else None,
            "days_to_due": (d - today).days if d else None,
        })

    lists = {l.id: l.display_name for l in db.fetch_todo_lists(conn)}
    return {
        "quadrant": incomplete,
        "daily_done": db.daily_completed(conn, 90),
        "stats": db.count_todos(conn),
        "list_names": lists,
    }


# ---------------------------------------------------------------------------
# 按区间导入某个源的事件（通用）
# ---------------------------------------------------------------------------


class ImportBody(BaseModel):
    start: str
    end: str
    qtypes: Optional[list[str]] = None


@router.post("/import/{source_id}")
async def import_source(source_id: str, body: ImportBody, conn=Depends(get_db)):
    """按 [start, end] 区间导入某个源的事件，只写入已启用的图层。

    body.qtypes 用于一次只拉指定分组；源的 fetch 未声明该参数则忽略。
    """
    source = None
    try:
        source = get_source(source_id)
        if source is None:
            return {"inserted": 0, "error": f"{source_id} source unavailable"}
        start = parse_date(body.start)
        end = parse_date(body.end)
        kwargs: dict = {}
        if body.qtypes and "qtypes" in inspect.signature(source.fetch).parameters:
            kwargs["qtypes"] = body.qtypes
        events, result = await source.fetch(start, end, **kwargs)
        enabled_ids = {l.layer_id for l in db.fetch_layer_configs(conn) if l.enabled}
        inserted = 0
        for ev in events:
            if ev.layer_id not in enabled_ids:
                continue
            db.upsert_event(conn, ev)
            inserted += 1
        conn.commit()
        await source.close()
        return {"inserted": inserted, "error": result.error}
    except Exception as e:
        if source:
            await source.close()
        raise HTTPException(500, str(e))


# ---------------------------------------------------------------------------
# 订阅（外部日历数据源；适配规范见 docs/SUBSCRIPTION_SPEC.md）
# ---------------------------------------------------------------------------


async def _fetch_source_range(
    conn, source, start: date_t, end: date_t
) -> tuple[int, str | None]:
    """通用抓取核心：source.fetch → 启用图层过滤 → upsert + 幽灵清理。

    所有订阅源共用（jisilu / investing / 社区插件），源负责自己的凭据与网络细节。

    GC 窗口与 fetch 窗口相同：清理的是"本次抓取覆盖范围内、API 已不再返回的
    旧事件"。扩到 fetch 窗口外会误删增量窗口之前的历史数据（API 还没被问过就
    被视为"不再返回"了）。
    """
    try:
        events, result = await source.fetch(start, end)
        enabled_ids = {l.layer_id for l in db.fetch_layer_configs(conn) if l.enabled}
        inserted = 0
        for ev in events:
            if ev.layer_id not in enabled_ids:
                continue
            db.upsert_event(conn, ev)
            inserted += 1
        # 幽灵清理：抓取完整且无错时，fetch 窗口内 API 已不再返回的旧事件删除。
        if (
            not result.error
            and result.complete
            and events
            and all(ev.source_ref for ev in events)
        ):
            refs = {ev.source_ref for ev in events}
            removed = db.delete_events_missing_refs(
                conn, source.source_id, start, end, refs)
            if removed:
                result.skipped = removed
        conn.commit()
        return inserted, result.error
    finally:
        await source.close()


def _refresh_one_subscription(conn, sub) -> dict:
    """按注册表刷新订阅。未知 source_key = 待适配（需 agent 适配插件）。"""
    source = get_source(sub.source_key)
    if source is None:
        # 插件没加载成功时只回 pending_adaptation，用户会以为「需要重新适配」，
        # 实际往往只是插件文件报错（例如打包版缺了它依赖的核心模块）。
        # 有加载失败明细就一起带上，前端会拼在错误后面。
        detail = "；".join(f"{name} 加载失败：{err}"
                          for name, err in load_errors().items())
        out = {"id": sub.id, "ok": False, "error": "pending_adaptation"}
        if detail:
            out["detail"] = detail
        return out

    # 刷新窗口由源声明（refresh_past_days / refresh_future_days）；
    # 上次成功同步之后的不重复拉（增量）。last_synced 为空则全量回填。
    today = date_t.today()
    start = today - timedelta(days=source.refresh_past_days)
    if sub.last_synced_at:
        try:
            start = max(start, datetime.fromisoformat(sub.last_synced_at).date())
        except Exception:
            # 退回窗口起点意味着整段区间被重抓一遍；不记日志的话，用户只会看到
            # 「数据没变」或重复抓取，而原因无从追溯。
            log.warning("订阅 %s 的 last_synced_at 无法解析（%s），退回窗口起点 %s",
                        sub.id, sub.last_synced_at, start)
    end = today + timedelta(days=source.refresh_future_days)
    try:
        inserted, err = asyncio_run(_fetch_source_range(conn, source, start, end))
    except Exception as e:
        db.touch_subscription_synced(conn, sub.id, "error", str(e))
        conn.commit()
        return {"id": sub.id, "ok": False, "error": str(e)}
    if err:
        db.touch_subscription_synced(conn, sub.id, "error", err)
        conn.commit()
        return {"id": sub.id, "ok": False, "error": err, "inserted": inserted}
    db.touch_subscription_synced(conn, sub.id, "active")
    conn.commit()
    return {"id": sub.id, "ok": True, "inserted": inserted}


def asyncio_run(coro):
    import asyncio as _asyncio
    try:
        # 仅为触发 RuntimeError 判断是否已在事件循环中，赋值不使用
        _asyncio.get_running_loop()
    except RuntimeError:
        return _asyncio.run(coro)
    import concurrent.futures as _cf
    with _cf.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(_asyncio.run, coro).result()


@router.get("/sources")
def list_sources_api():
    """全部可用数据源（内置 + plugins）+ 事件字段 UI 规格。

    前端按事件 source 查 field_specs 决定 how 渲染 extra；没有 specs 的源只显示
    标题/描述。这也是社区插件在 UI 里"自描述"的入口。
    """
    from tt_calendar.sources import list_sources

    return [
        {
            "source_id": cls.source_id,
            "display_name": cls.display_name,
            "needs_internet": cls.needs_internet,
            "needs_credentials": cls.needs_credentials,
            "field_specs": cls().field_specs(),
        }
        for cls in list_sources()
    ]


class SubscriptionIn(BaseModel):
    display_name: str
    url: str = ""
    rules_text: str = ""
    auto_update: bool = True


class SubscriptionPatch(BaseModel):
    display_name: Optional[str] = None
    enabled: Optional[bool] = None
    auto_update: Optional[bool] = None


@router.get("/subscriptions")
def list_subscriptions(conn=Depends(get_db)):
    out = []
    for s in db.fetch_subscriptions(conn):
        d = s.model_dump(mode="json")
        cfg = {}
        if s.config_json:
            try:
                cfg = json.loads(s.config_json)
            except Exception as e:
                # 解析失败时 last_error 会静默变成 None：订阅看起来「一切正常」，
                # 而上次失败的原因被彻底抹掉，正是最难排查的一类症状。
                log.warning("订阅 %s 的 config_json 无法解析，last_error 将显示为空：%s",
                            s.id, e)
                cfg = {}
        d["last_error"] = cfg.get("last_error")
        out.append(d)
    return out


@router.post("/subscriptions")
def create_subscription(body: SubscriptionIn, conn=Depends(get_db)):
    from tt_calendar.models import Subscription

    name = body.display_name.strip()
    if not name:
        raise HTTPException(400, "标题不能为空")
    sub = Subscription(
        id=str(uuid.uuid4()),
        display_name=name,
        source_key=f"custom:{uuid.uuid4().hex[:8]}",
        url=body.url.strip() or None,
        rules_text=body.rules_text.strip() or None,
        auto_update=body.auto_update,
        status="pending",
    )
    db.upsert_subscription(conn, sub)
    conn.commit()
    return sub.model_dump(mode="json")


@router.patch("/subscriptions/{sub_id}")
def patch_subscription(sub_id: str, body: SubscriptionPatch, conn=Depends(get_db)):
    sub = db.get_subscription(conn, sub_id)
    if not sub:
        raise HTTPException(404, "订阅不存在")
    if body.display_name is not None:
        sub.display_name = body.display_name.strip() or sub.display_name
    if body.enabled is not None:
        sub.enabled = body.enabled
    if body.auto_update is not None:
        sub.auto_update = body.auto_update
    db.upsert_subscription(conn, sub)
    conn.commit()
    return sub.model_dump(mode="json")


@router.delete("/subscriptions/{sub_id}")
def delete_subscription(sub_id: str, conn=Depends(get_db)):
    if not db.get_subscription(conn, sub_id):
        raise HTTPException(404, "订阅不存在")
    db.delete_subscription(conn, sub_id)
    conn.commit()
    return {"ok": True}


@router.post("/subscriptions/{sub_id}/refresh")
def refresh_subscription(sub_id: str, conn=Depends(get_db)):
    sub = db.get_subscription(conn, sub_id)
    if not sub:
        raise HTTPException(404, "订阅不存在")
    if sub.status == "pending":
        raise HTTPException(400, "该订阅待 agent 适配，暂不能拉取（见 docs/SUBSCRIPTION_SPEC.md）")
    return _refresh_one_subscription(conn, sub)


@router.post("/subscriptions/refresh-due")
def refresh_due_subscriptions(conn=Depends(get_db)):
    """启动时批量刷新：enabled + auto_update + 今日未刷新过的订阅。"""
    from datetime import datetime as _dt

    today = _dt.now().strftime("%Y-%m-%d")
    results = []
    for sub in db.fetch_subscriptions(conn):
        if not (sub.enabled and sub.auto_update and sub.status == "active"):
            continue
        if sub.last_synced_at and sub.last_synced_at[:10] >= today:
            continue
        results.append(_refresh_one_subscription(conn, sub))
    return {"refreshed": results}


# ---------------------------------------------------------------------------
# Todo 列表
# ---------------------------------------------------------------------------


@router.get("/todo/lists")
def list_todo_lists(conn=Depends(get_db)):
    return [t.model_dump(mode="json") for t in db.fetch_todo_lists(conn)]


class TodoListIn(BaseModel):
    display_name: str
    sort_order: int = 0


@router.post("/todo/lists")
def create_todo_list(body: TodoListIn, conn=Depends(get_db)):
    tl = TodoList(id=str(uuid.uuid4()), display_name=body.display_name, sort_order=body.sort_order)
    db.upsert_todo_list(conn, tl)
    conn.commit()
    return tl.model_dump(mode="json")


class ReorderBody(BaseModel):
    ordered_ids: list[str]


@router.put("/todo/lists/reorder")
def reorder_todo_lists(body: ReorderBody, conn=Depends(get_db)):
    db.reorder_todo_lists(conn, body.ordered_ids)
    conn.commit()
    return {"ok": True}


@router.put("/todo/reorder")
def reorder_todos_api(body: ReorderBody, conn=Depends(get_db)):
    db.reorder_todos(conn, body.ordered_ids)
    conn.commit()
    return {"ok": True}


@router.put("/todo/lists/{list_id}")
def update_todo_list(list_id: str, body: TodoListIn, conn=Depends(get_db)):
    tl = TodoList(id=list_id, display_name=body.display_name, sort_order=body.sort_order)
    db.upsert_todo_list(conn, tl)
    conn.commit()
    return tl.model_dump(mode="json")


@router.delete("/todo/lists/{list_id}")
def delete_todo_list(list_id: str, conn=Depends(get_db)):
    db.delete_todo_list(conn, list_id)
    conn.commit()
    return {"ok": True}

# ---------------------------------------------------------------------------
# Todo 任务
# ---------------------------------------------------------------------------


@router.get("/todo")
def list_todos(
    list_id: Optional[str] = Query(None),
    status: str = Query("notStarted"),
    sort: str = Query("due_importance"),
    limit: Optional[int] = Query(None),
    completed_on: Optional[str] = Query(None),
    conn=Depends(get_db),
):
    if completed_on:
        d = parse_date(completed_on)
        return [t.model_dump(mode="json") for t in db.fetch_todos_completed_on(conn, d)]
    return [t.model_dump(mode="json") for t in db.fetch_todos(conn, list_id, status, sort, limit)]


@router.get("/todo/stats")
def todo_stats(list_id: Optional[str] = Query(None), conn=Depends(get_db)):
    return db.count_todos(conn, list_id)


class TodoIn(BaseModel):
    id: Optional[str] = None
    list_id: str
    title: str
    body: Optional[str] = None
    status: str = "notStarted"
    importance: str = "normal"
    due_date: Optional[str] = None
    planned_date: Optional[str] = None
    start_date: Optional[str] = None
    repeat: Optional[str] = None
    complexity: str = "medium"
    tags: Optional[list[str]] = None
    sort_order: int = 0


def _todo_from_in(body: TodoIn) -> Todo:
    tid = body.id or str(uuid.uuid4())
    completed_at = None
    if body.status == "completed":
        completed_at = datetime.now().isoformat()
    return Todo(
        id=tid,
        list_id=body.list_id,
        title=body.title,
        body=body.body,
        status=body.status,
        importance=body.importance,
        due_date=parse_date(body.due_date) if body.due_date else None,
        planned_date=parse_date(body.planned_date) if body.planned_date else None,
        start_date=parse_date(body.start_date) if body.start_date else None,
        repeat=body.repeat,
        complexity=body.complexity or "medium",
        tags=body.tags or None,
        completed_at=completed_at,
        sort_order=body.sort_order,
    )


_REPEAT_MODES = ("daily", "weekdays", "weekly")


def _is_workday(d: date_t) -> bool:
    """工作日判定：中文日历（法定节假日 + 调休补班）；数据缺该年份时回退周一~周五。"""
    try:
        import chinese_calendar as cc

        return bool(cc.is_workday(d))
    except Exception:
        return d.weekday() < 5


def _next_repeat_date(mode: str, planned: date_t, completed_day: date_t) -> date_t:
    """重复待办的下一期计划日。

    从旧 planned_date 按节奏推进，跳过错过的天数（拖延补卡不产生过期待办）：
    daily 逐天、weekly 保持星期几；weekdays 落在完成日之后的第一个工作日
    （中文日历口径）。planned 必须早于等于 completed_day 由调用方保证。
    """
    if mode == "weekly":
        d = planned + timedelta(days=7)
        while d <= completed_day:
            d += timedelta(days=7)
        return d
    d = planned + timedelta(days=1)
    if mode == "weekdays":
        while d <= completed_day or not _is_workday(d):
            d += timedelta(days=1)
        return d
    while d <= completed_day:
        d += timedelta(days=1)
    return d


def _spawn_next_repeat(conn, done: Todo) -> Todo | None:
    """完成转化时生成下一期克隆（新 id、notStarted、planned=下一期）；不满足条件返回 None。"""
    if done.repeat not in _REPEAT_MODES or not done.planned_date:
        return None
    completed_day = _completed_date(done) or date_t.today()
    next_d = _next_repeat_date(done.repeat, done.planned_date, completed_day)
    delta = next_d - done.planned_date
    clone = Todo(
        id=str(uuid.uuid4()),
        list_id=done.list_id,
        title=done.title,
        body=done.body,
        status="notStarted",
        importance=done.importance,
        due_date=done.due_date + delta if done.due_date else None,
        planned_date=next_d,
        start_date=done.start_date + delta if done.start_date else None,
        repeat=done.repeat,
        complexity=done.complexity,
        tags=done.tags,
        sort_order=done.sort_order,
    )
    db.upsert_todo(conn, clone)
    return clone


def _completed_date(t: Todo | None) -> date_t | None:
    """提取 todo.completed_at 的 date 部分；为空或格式异常返回 None。
    db._row_to_todo 会把 completed_at 解析成 datetime 对象，_todo_from_in 则保留字符串，
    所以这里两种都要兼容。
    """
    if t is None or not t.completed_at:
        return None
    if isinstance(t.completed_at, datetime):
        return t.completed_at.date()
    try:
        return datetime.fromisoformat(t.completed_at).date()
    except Exception:
        return None


def _recompute_day_busy_for_todo(
    conn,
    todo_id: str,
    old: Todo | None,
    new: Todo | None,
) -> None:
    """todo CRUD 后增量刷新 day_busy 快照。

    受影响日期 = old 的 (due, planned, completed_date) ∪ new 的 (due, planned, completed_date)
    每个受影响日期都重算 predict_level + done_level 写回（不写就删除）。
    """
    cfg = db.get_todo_busy_config(conn)
    dates: set[date_t] = set()
    for t in (old, new):
        if t is None:
            continue
        if t.due_date: dates.add(t.due_date)
        if t.planned_date: dates.add(t.planned_date)
        cd = _completed_date(t)
        if cd: dates.add(cd)
    if not dates:
        return

    for d in dates:
        start = end = d
        predict_todos = [t for t in db.fetch_todos_between(conn, start, end).get(d, [])
                         if t.status != "completed"]
        done_todos = db.fetch_todos_completed_on(conn, d)
        predict_level = aggregator.compute_todo_busy_level(d, predict_todos, cfg, mode="predict")
        done_level = aggregator.compute_todo_busy_level(d, done_todos, cfg, mode="done")
        db.upsert_day_busy(conn, d, predict_level, done_level)


@router.post("/todo")
def create_todo(body: TodoIn, conn=Depends(get_db)):
    t = _todo_from_in(body)
    db.upsert_todo(conn, t)
    _recompute_day_busy_for_todo(conn, todo_id=t.id, old=None, new=t)
    conn.commit()
    return t.model_dump(mode="json")


@router.put("/todo/{todo_id}")
def update_todo(todo_id: str, body: TodoIn, conn=Depends(get_db)):
    existing = conn.execute("SELECT completed_at FROM todo WHERE id = ?", (todo_id,)).fetchone()
    old_todo = db.get_todo(conn, todo_id)
    t = _todo_from_in(body)
    t.id = todo_id
    # 保留已完成的 completed_at（避免每次 PUT 重置时间）
    if body.status == "completed" and existing and existing["completed_at"]:
        t.completed_at = datetime.fromisoformat(existing["completed_at"])
    db.upsert_todo(conn, t)
    _recompute_day_busy_for_todo(conn, todo_id=todo_id, old=old_todo, new=t)
    # 重复待办完成转化（未完成 → 完成）→ 生成下一期；已完成的重复 PUT 不再触发
    was_completed = bool(old_todo and old_todo.status == "completed")
    spawned = None
    if t.status == "completed" and not was_completed:
        spawned = _spawn_next_repeat(conn, t)
        if spawned is not None:
            _recompute_day_busy_for_todo(conn, todo_id=spawned.id, old=None, new=spawned)
    conn.commit()
    if spawned is not None:
        return {**t.model_dump(mode="json"), "spawned": spawned.model_dump(mode="json")}
    return t.model_dump(mode="json")


@router.delete("/todo/{todo_id}")
def delete_todo(todo_id: str, conn=Depends(get_db)):
    old_todo = db.get_todo(conn, todo_id)
    db.delete_todo(conn, todo_id)
    if old_todo is not None:
        _recompute_day_busy_for_todo(conn, todo_id=todo_id, old=old_todo, new=None)
    conn.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Todo CSV 导入
# ---------------------------------------------------------------------------


@router.post("/todo/import/csv")
def import_todos_csv(file: UploadFile = File(...), conn=Depends(get_db)):
    raw = file.file.read()
    text = None
    for enc in ("utf-8-sig", "utf-8", "gbk", "gb2312"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise HTTPException(400, "无法解码 CSV（试过 utf-8/gbk）")

    reader = csv.DictReader(io.StringIO(text))
    expected = {"title", "due_date", "importance", "status", "list_name", "body"}
    if reader.fieldnames is None or not expected.issubset(set(reader.fieldnames)):
        raise HTTPException(400, f"CSV 表头需含: {','.join(sorted(expected))}")
    # list_name → list_id 映射，按需自动创建
    list_cache: dict[str, str] = {}
    for tl in db.fetch_todo_lists(conn):
        list_cache[tl.display_name] = tl.id

    inserted = 0
    lists_created = 0
    errors: list[str] = []
    for i, row in enumerate(reader, start=2):  # 行号从 2 开始（1 是表头）
        title = (row.get("title") or "").strip()
        if not title:
            errors.append(f"第 {i} 行: title 为空，跳过")
            continue

        list_name = (row.get("list_name") or "已导入").strip() or "已导入"
        if list_name not in list_cache:
            tl = TodoList(id=str(uuid.uuid4()), display_name=list_name, sort_order=100 + lists_created)
            db.upsert_todo_list(conn, tl)
            list_cache[list_name] = tl.id
            lists_created += 1

        imp_raw = (row.get("importance") or "normal").strip().lower()
        importance = imp_raw if imp_raw in ("low", "normal", "high") else "normal"
        status_raw = (row.get("status") or "notStarted").strip().lower()
        status = status_raw if status_raw in ("notStarted", "inProgress", "completed", "waitingOnOthers", "deferred") else "notStarted"

        due_raw = (row.get("due_date") or "").strip()
        due_date = None
        if due_raw:
            try:
                due_date = parse_date(due_raw)
            except Exception:
                errors.append(f"第 {i} 行: due_date 格式错误 '{due_raw}'，按无到期日处理")

        completed_at = datetime.now().isoformat() if status == "completed" else None
        start_raw = (row.get("start_date") or "").strip()
        start_date = None
        if start_raw:
            try:
                start_date = parse_date(start_raw)
            except Exception:
                errors.append(f"第 {i} 行: start_date 格式错误 '{start_raw}'，按无开始日处理")

        complexity_raw = (row.get("complexity") or "medium").strip().lower()
        complexity = complexity_raw if complexity_raw in ("simple", "medium", "hard") else "medium"
        tags_raw = (row.get("tags") or "").strip()
        tags = [t.strip() for t in tags_raw.split(",") if t.strip()] or None

        t = Todo(
            id=str(uuid.uuid4()),
            list_id=list_cache[list_name],
            title=title,
            body=(row.get("body") or "").strip() or None,
            status=status,
            importance=importance,
            due_date=due_date,
            start_date=start_date,
            complexity=complexity,
            tags=tags,
            completed_at=completed_at,
        )
        db.upsert_todo(conn, t)
        inserted += 1

    conn.commit()
    return {"inserted": inserted, "lists_created": lists_created, "errors": errors}


@router.get("/backups")
def get_backups():
    return backup.list_backups(app_config.BACKUP_DIR)


@router.post("/backups/now")
def create_backup(conn=Depends(get_db)):
    dest = backup.backup_now(conn, app_config.BACKUP_DIR)
    return {
        "name": dest.name,
        "size": dest.stat().st_size,
        "path": str(dest),
    }


@router.get("/onboarding/status")
def onboarding_status(conn=Depends(get_db)):
    return onboarding.status(conn)


@router.post("/onboarding/complete")
def onboarding_complete():
    onboarding.mark_initialized()
    return {"ok": True}


@router.post("/onboarding/import")
async def onboarding_import(file: UploadFile = File(...)):
    data = await file.read(onboarding.MAX_IMPORT_BYTES + 1)
    if len(data) > onboarding.MAX_IMPORT_BYTES:
        raise HTTPException(status_code=413, detail="数据库超过 200 MB，已拒绝导入")
    try:
        onboarding.save_import(data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"ok": True}


@router.post("/diagnostics/export")
def export_diagnostics(conn=Depends(get_db)):
    return diagnostics.export(conn)


class PluginInstallIn(BaseModel):
    source_id: str = Field(min_length=1)


@router.get("/plugins")
def get_plugins(force: bool = Query(False)):
    """插件市场列表；force=true 时忽略 6 小时缓存强制重新拉 registry。"""
    return plugins_api.list_plugins(force=force)


@router.post("/plugins/install")
def install_plugin(payload: PluginInstallIn):
    try:
        return plugins_api.install(payload.source_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.delete("/plugins/{source_id}")
def uninstall_plugin(source_id: str):
    try:
        return plugins_api.uninstall(source_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/plugins/install-file")
async def install_plugin_file(file: UploadFile = File(...)):
    """从本地 .py 安装插件：网络到不了 GitHub 时的兜底通道。"""
    data = await file.read(plugins_api.MAX_PLUGIN_BYTES + 1)
    try:
        return plugins_api.install_from_upload(file.filename or "", data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/plugins/reload")
def reload_plugins_endpoint():
    return plugins_api.reload_all()


@router.get("/plugins/guide")
def get_plugin_guide():
    """下载插件开发手册（随应用打包，离线可用）。"""
    try:
        text = plugins_api.guide_text()
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return PlainTextResponse(
        text,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="tt-calendar-plugin-guide.md"'},
    )
