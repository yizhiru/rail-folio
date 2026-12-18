import { lazy, Suspense, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { isTauri } from "./data/repository";
import { demoArchive } from "./data/seed";
import { localMinute, statusOf } from "./domain/status";
import type { TripInput } from "./domain/types";
import { useArchive } from "./ui/useArchive";
import { useIngest } from "./ui/ingest/useIngest";
import { IngestPage, METHODS, type Method } from "./ui/ingest/IngestPage";
import { IconOverview, IconAnalyze, IconTrips, IconAdd, IconSettings } from "./ui/navIcons";
import { PageHelp } from "./ui/PageHelp";
import StationDatalist from "./ui/StationDatalist";
import { TripForm, formValuesToTripInput } from "./ui/trips/TripForm";
import type { TripScope } from "./ui/trips/TripsPage";
import "./ui/theme.css";

const Overview = lazy(() => import("./ui/overview/OverviewPage").then((m) => ({ default: m.OverviewPage })));
const Analyze = lazy(() => import("./ui/analyze/AnalyzePage").then((m) => ({ default: m.AnalyzePage })));
const Trips = lazy(() => import("./ui/trips/TripsPage").then((m) => ({ default: m.TripsPage })));
const ArchivePanel = lazy(() => import("./ui/ArchivePanel"));

const pages = {
  overview: {
    label: "总览",
    icon: IconOverview,
    help: "只统计已出行记录。筛选会同步更新统计和分享图。放大地图可查看更多地名，点击地点或线路查看详情，按 Esc 退出全屏。弧线仅示意起终点。时长只计有完整时刻的行程，花费只计已填票价。",
  },
  trips: {
    label: "行程",
    icon: IconTrips,
    help: "可用拼音、车次、车站、备注搜索。点开行程可修改状态。自动模式按本机开车时间判断，当天缺少时刻的记录次日计入。+N 表示 N 天后到达。删除的行程可在设置中恢复。",
  },
  analyze: {
    label: "年度回顾",
    icon: IconAnalyze,
    help: "按出发年份回顾已出行记录。新增足迹按整份档案的首次到访计算，跨年到达计入到达年份。可筛选当年行程，点击地点或线路查看详情。切换年份会清除筛选。",
  },
  add: {
    label: "添加行程",
    icon: IconAdd,
    help: "选择来源后核对导入。日期、车次和起讫站相同的行程只补空字段。草稿在本次使用期间保留，关闭窗口前请确认导入。",
  },
  settings: {
    label: "设置",
    icon: IconSettings,
    help: "完整备份包含回收站和自定义车站。更换电脑时用 JSON 恢复，日常整理可用 CSV。历史备份也在本机，请另存一份到其他设备。",
  },
};
type Page = keyof typeof pages;
function App() {
  const state = useArchive();
  const { archive, stations, ready, readOnly, upsertTrips, addCustomStation } = state;
  const [page, show] = useState<Page>("overview");
  const [method, setMethod] = useState<Method>(isTauri() ? "sync" : "text");
  const [demo, setDemo] = useState(false);
  const [scope, setScope] = useState<TripScope>();
  const [clock, setClock] = useState(() => localMinute());
  const [message, setMessage] = useState("");
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tick = () => {
      const next = localMinute();
      setClock((previous) =>
        previous === next ||
        (previous.slice(0, 10) === next.slice(0, 10) &&
          !archive.trips.some(
            (t) => t.date === next.slice(0, 10) && statusOf(t, next) !== statusOf(t, previous),
          ))
          ? previous
          : next,
      );
    };
    tick();
    const id = setInterval(tick, 15000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, [archive.trips]);
  useEffect(() => {
    shell.current?.scrollTo(0, 0);
  }, [page, method, demo]);
  const sample = useMemo(() => (demo ? demoArchive(stations) : null), [demo, stations]);
  const data = sample ?? archive;
  const realTrips = useMemo(() => archive.trips.filter((t) => t.source !== "demo"), [archive.trips]);
  const personal = sample?.trips ?? realTrips;
  const legacy = data.trips.length - personal.length;
  const { completed, planned } = useMemo(() => {
    const completed: typeof personal = [];
    let planned = 0;
    for (const t of personal) {
      const status = statusOf(t, clock);
      if (status === "completed") completed.push(t);
      if (status === "planned") planned++;
    }
    return { completed, planned };
  }, [personal, clock]);
  const go = useCallback((next: Page) => {
    if (next === "add" || next === "settings") setDemo(false);
    setScope(undefined);
    setMessage("");
    show(next);
  }, []);
  const add = useCallback(
    (next: Method) => {
      setMethod(next);
      go("add");
    },
    [go],
  );
  const dropped = useCallback(() => add("image"), [add]);
  const saved = useCallback(() => {
    if (!realTrips.length) go("overview");
  }, [realTrips.length, go]);
  const commit = useCallback(
    async (rows: TripInput[]) => {
      const result = await upsertTrips(rows);
      if (result.persisted) {
        if (rows.length === 1 && result.duplicates[0]) setMessage("相同行程已存在，未修改原记录");
        saved();
      }
      return result.persisted;
    },
    [upsertTrips, saved],
  );
  const ingest = useIngest({
    trips: realTrips,
    stations,
    onEnsureStation: addCustomStation,
    onCommit: commit,
    onDropStarted: dropped,
  });
  const browse = (next: TripScope) => {
    setScope(next);
    show("trips");
  };
  const preview = (active: boolean) => {
    setDemo(active);
    go("overview");
  };
  const current = readOnly ? "settings" : page;
  const nav = (p: Page) => {
    const { icon: Icon, label } = pages[p];
    return (
      <button
        type="button"
        key={p}
        aria-label={label}
        aria-description={p === "add" && ingest.drafts.length ? ingest.drafts.length + " 条待核对" : undefined}
        aria-current={current === p ? "page" : undefined}
        className={current === p ? "active" : ""}
        disabled={readOnly && p !== "settings"}
        onClick={() => go(p)}
      >
        <Icon />
        {label}
        {p === "add" && ingest.drafts.length > 0 && <span className="badge">{ingest.drafts.length}</span>}
      </button>
    );
  };
  const overviewProps = { trips: completed, stations, browse };
  return (
    <div className="app">
      <header className="topbar">
        <h1>{pages[current].label}</h1>
        {demo && (
          <>
            <span className="muted">示例预览 · 未写入档案</span>
            <button className="btn secondary" onClick={() => preview(false)}>
              退出示例
            </button>
          </>
        )}
        {current === "overview" && !demo && planned > 0 && (
          <button className="link" onClick={() => browse({ label: "待出行", status: "planned" })}>
            待出行 {planned} 程
          </button>
        )}
        {state.error && (
          <span role="alert" className="notice">
            {state.error}
          </span>
        )}
        <PageHelp text={pages[current].help} />
      </header>
      <aside className="sidebar">
        <nav className="nav" aria-label="主导航">
          <div className="nav-section">
            {nav("overview")}
            {nav("trips")}
            {nav("analyze")}
          </div>
          <div className="nav-section add">{nav("add")}</div>
          <div className="nav-section settings">{nav("settings")}</div>
        </nav>
        <div className="sidebar-foot">
          {demo ? "示例" : readOnly ? "只读" : archive.trips.length + " 条行程 · 只在本机"}
        </div>
      </aside>
      <main className="shell" ref={shell}>
        {legacy > 0 && current === "overview" && (
          <div className="notice banner">
            旧版示例 {legacy} 条未计入足迹。
            <button className="link" onClick={() => go("settings")}>
              管理示例
            </button>
          </div>
        )}
        {state.notice && (
          <div role="status" className="notice banner">
            {state.notice}
            <button className="link" onClick={state.dismissNotice}>
              知道了
            </button>
          </div>
        )}
        {message && (
          <div role="status" className="notice banner">
            {message}
            <button className="link" onClick={() => setMessage("")}>
              知道了
            </button>
          </div>
        )}
        {state.undo.length > 0 && !demo && (
          <div role="status" className="notice banner">
            已移入回收站 {state.undo.length} 条
            <button className="link" onClick={() => void state.restoreRows(state.undo)}>
              撤销删除
            </button>
            <button className="link" onClick={() => state.setUndo([])}>
              关闭
            </button>
          </div>
        )}
        {(current === "add" || current === "trips") && <StationDatalist stations={stations} />}
        <Suspense fallback={<p className="page muted">正在加载…</p>}>
          {!ready ? (
            <p className="page muted">正在读取本地档案…</p>
          ) : current === "settings" ? (
            <section className="page">
              {readOnly && (
                <div className="notice">
                  只读模式。原文件已保留，请预览并另存可用备份，检查档案后重新打开应用。
                  <button className="link" onClick={() => window.location.reload()}>
                    重新读取
                  </button>
                </div>
              )}
              <ArchivePanel settings state={state} done={() => go("overview")} />
              {!readOnly && (
                <>
                  <IngestPage ingest={ingest} method="settings" />
                  <div>
                    <button className="link" onClick={() => preview(true)}>
                      查看示例档案
                    </button>
                  </div>
                </>
              )}
            </section>
          ) : current === "add" ? (
            <section className="page">
              <div className="toolbar methods">
                {(Object.keys(METHODS) as Method[]).map((m) => (
                  <button className="link" key={m} aria-pressed={method === m} onClick={() => setMethod(m)}>
                    {METHODS[m]}
                  </button>
                ))}
              </div>
              {method === "manual" && (
                <TripForm
                  mode="create"
                  onSubmit={(values) =>
                    commit([formValuesToTripInput(values, addCustomStation, { source: "manual" })])
                  }
                />
              )}
              {method === "file" && <ArchivePanel state={state} done={saved} />}
              <IngestPage method={method} ingest={ingest} />
            </section>
          ) : current === "trips" ? (
            <Trips
              state={state}
              data={data}
              demo={demo}
              clock={clock}
              scope={scope}
              clearScope={() => setScope(undefined)}
              add={() => add("manual")}
            />
          ) : !completed.length ? (
            <section className="welcome">
              <img src={new URL("./assets/app-icon.svg", import.meta.url).href} alt="" width={80} height={80} />
              <h2>{personal.length ? "还没有已出行的记录" : "开始记录你的铁路足迹"}</h2>
              <p className="muted">
                {personal.length
                  ? "出行后，地图会按开车时间更新。"
                  : "添加第一程，在地图上看见走过的路。所有行程仅保存在本机。"}
              </p>
              <div className="toolbar">
                {personal.length > 0 ? (
                  <button className="btn" onClick={() => go("trips")}>
                    查看行程
                  </button>
                ) : isTauri() ? (
                  <button className="btn" onClick={() => add("sync")}>
                    从 12306 同步
                  </button>
                ) : (
                  <button className="btn" onClick={() => add("text")}>
                    粘贴行程文本
                  </button>
                )}
                {isTauri() ? (
                  <button className="btn secondary" onClick={() => add("image")}>
                    导入车票图片
                  </button>
                ) : (
                  <button className="btn secondary" onClick={() => add("file")}>
                    导入文件
                  </button>
                )}
                <button className="btn secondary" onClick={() => add("manual")}>
                  手动添加
                </button>
              </div>
              <button className="link" onClick={() => preview(true)}>
                查看示例
              </button>
            </section>
          ) : current === "overview" ? (
            <Overview {...overviewProps} />
          ) : (
            <Analyze {...overviewProps} />
          )}
        </Suspense>
      </main>
    </div>
  );
}
export default App;
