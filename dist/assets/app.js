"use strict";
/* My World · 液体玻璃我的地球 —— 原生 JS，零依赖。
   数据接口（极简探针 Monitor hub，同源）：
     GET /api/me                          站点名 / 登录状态 / 历史保留天数
     GET /api/nodes                       节点列表与实时指标
     GET /api/nodes/{id}/metrics          历史指标与延迟记录
     GET /api/ws[?gzip]                   每 2 秒推送节点快照
     GET /api/themes/aurora-glass/config  站长在面板保存的主题设置
   所有服务端字符串一律用 textContent 渲染，不拼 innerHTML。 */
const SHORT = "aurora-glass";
const DEFAULTS = { color_mode: "auto", accent: "aurora", notice: "", show_globe: true, globe_view: "globe", show_summary: true, show_price: true, footer: "" };
const params = new URLSearchParams(location.search);
const DEMO = params.get("demo") === "1";

const state = {
  config: { ...DEFAULTS }, me: null, nodes: null, error: null,
  search: "", status: "all", sort: localStorage.getItem(SHORT + ":sort") || "default",
  group: null, continent: null,
  detailId: null, detailHours: 6, connected: false,
};
const $ = (id) => document.getElementById(id);
const els = {};
["siteName","siteSub","connBadge","connText","demoBanner","notice","errorBar","errorText","retryBtn",
 "hero","globePanel","globeStage","globeGl","globeFlat","globeOverlay","globeFallback","globeTip","globeStats","globeHint","viewGlobeBtn","viewFlatBtn",
 "summary","modeBtn","search","sort","filterRow","groups","continents","resultMeta","grid","empty","emptyTitle","emptyText","footerText",
 "detail","detailTitle","detailSub","detailBody","detailClose"].forEach((id) => { els[id] = $(id); });

/* ---------- 小工具 ---------- */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === "string" ? v : "");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function bytes(n, base) {
  base = base === 1000 ? 1000 : 1024;
  if (!num(n) || n < 1) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(base)), units.length - 1);
  const v = n / base ** i;
  return v.toFixed(i === 0 ? 0 : v >= 100 ? 0 : v >= 10 ? 1 : 2) + " " + units[i];
}
const rate = (n) => bytes(n) + "/s";
const pct = (used, total) => (num(used) != null && num(total) > 0 ? (used / total) * 100 : null);
const fmtPct = (p) => (p == null ? "—" : (p >= 100 ? Math.round(p) : p.toFixed(1)) + "%");
function duration(sec) {
  if (!num(sec) || sec < 0) return "—";
  sec = Math.floor(sec);
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  if (d > 0) return d + " 天 " + h + " 小时";
  if (h > 0) return h + " 小时 " + m + " 分";
  if (m > 0) return m + " 分钟";
  return sec + " 秒";
}
function money(amount, currency) {
  if (!num(amount) || amount <= 0) return "";
  try { return new Intl.NumberFormat("zh-CN", { style: "currency", currency: currency || "CNY", maximumFractionDigits: 2 }).format(amount); }
  catch { return ((currency || "") + " " + amount.toFixed(2)).trim(); }
}
function cycleLabel(c) {
  const named = { monthly: "月付", quarterly: "季付", semiannual: "半年付", yearly: "年付", biennial: "2 年付", triennial: "3 年付", once: "一次性" };
  if (named[c]) return named[c];
  const m = /^(\d+)m$/.exec(str(c));
  return m ? m[1] + " 个月付" : str(c);
}
const regionNames = (() => { try { return new Intl.DisplayNames(["zh-CN"], { type: "region" }); } catch { return null; } })();
function countryLabel(code) {
  code = str(code).toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  let name = "";
  try { name = regionNames ? regionNames.of(code) : ""; } catch { name = ""; }
  return name && name !== code ? name + " · " + code : code;
}
/* 大洲筛选：固定五大洲顺序；映射覆盖地球仪坐标表全部 132 个国家/地区代码。
   跨洲归属按常用地理口径取一：RU→欧洲，TR/GE/AM/AZ/CY→亚洲，
   EG→非洲，ID→亚洲，GL→美洲。未知代码不归任何大洲。 */
const CONTINENTS = ["欧洲", "亚洲", "美洲", "非洲", "大洋洲"];
const CONTINENT_OF = (() => {
  const byContinent = {
    "欧洲": "GB IE FR DE NL BE LU CH AT IT ES PT SE NO FI DK IS PL CZ SK HU RO BG GR HR RS BA SI EE LV LT UA BY MD RU MT AL MK ME",
    "亚洲": "CN HK TW JP KR KP MN SG MY TH VN PH ID MM KH LA BN IN PK BD LK NP AF KZ UZ IR IQ TR SA AE QA KW OM IL JO LB SY YE GE AM AZ CY",
    "美洲": "US CA MX BR AR CL CO PE VE EC BO PY UY GT CR PA CU DO PR JM TT BS GL",
    "非洲": "ZA EG NG KE ET GH MA DZ TN AO TZ UG MZ ZM SN CI CM MU MG RW BW NA LY SD",
    "大洋洲": "AU NZ FJ PG",
  };
  const map = new Map();
  for (const continent of CONTINENTS) {
    for (const code of byContinent[continent].split(" ")) map.set(code, continent);
  }
  return map;
})();
function continentOf(node) {
  return CONTINENT_OF.get(str(node?.country).toUpperCase()) || null;
}
function expiryLabel(node) {
  let days = node.expires_in !== undefined ? node.expires_in : null;
  if (days === undefined || (days === null && node.expires_at && node.expires_in === undefined)) days = null;
  if (node.expires_in === undefined && node.expires_at) {
    const t = new Date(String(node.expires_at).slice(0, 10) + "T00:00:00").getTime();
    days = Number.isNaN(t) ? null : Math.ceil((t - Date.now()) / 86400000);
  }
  if (!num(days)) return null;
  if (days < 0) return { text: "已过期 " + (-days) + " 天", cls: "bad-text" };
  if (days === 0) return { text: "今天到期", cls: "bad-text" };
  return { text: days + " 天后到期", cls: days <= 7 ? "warn-text" : "" };
}
function offlineLabel(node) {
  let ago = node.last_seen_ago !== undefined ? node.last_seen_ago : null;
  if (node.last_seen_ago === undefined && num(node.last_seen) > 0) ago = Math.max(0, Date.now() / 1000 - node.last_seen);
  return num(ago) ? "离线 " + duration(ago) : "从未上报";
}

/* 坏数据只让该节点指标不可用，不拖垮整页 */
function safeMetrics(m) {
  if (!m || typeof m !== "object") return null;
  const fields = ["uptime","cpu","mem_total","mem_used","swap_total","swap_used","disk_total","disk_used",
    "net_rx","net_tx","total_rx","total_tx","month_rx","month_tx","tcp","udp","procs"];
  const ok = fields.every((k) => num(m[k]) != null && m[k] >= 0)
    && Array.isArray(m.load) && m.load.length === 3 && m.load.every((v) => num(v) != null && v >= 0);
  return ok ? m : null;
}
function normalizeNodes(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((n) => n && typeof n === "object" && n.id != null).map((n) => ({ ...n, metrics: safeMetrics(n.metrics) }));
}
const trafficBase = (n) => (n.traffic_base === 1000 ? 1000 : 1024);
const monthUsed = (n) => num(n.month_used) ?? ((num(n.month_rx) || 0) + (num(n.month_tx) || 0));
const totalTraffic = (n) => (num(n.total_rx) ?? num(n.metrics?.total_rx) ?? 0) + (num(n.total_tx) ?? num(n.metrics?.total_tx) ?? 0);
const dayTraffic = (n) => (num(n.day_rx) || 0) + (num(n.day_tx) || 0);

/* ---------- 接口 ---------- */
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function api(path) {
  let res;
  try {
    res = await fetch(path, { signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined, headers: { accept: "application/json" } });
  } catch { throw new ApiError(0, "网络连接失败，稍后再试"); }
  if (!res.ok) {
    const plain = (res.headers.get("content-type") || "").startsWith("text/plain");
    const text = plain ? (await res.text().catch(() => "")).trim() : "";
    throw new ApiError(res.status, text || (res.status >= 500 ? "服务暂时无法访问（HTTP " + res.status + "），稍后再试" : "请求被拦截（HTTP " + res.status + "），稍后再试"));
  }
  try { return await res.json(); }
  catch { throw new ApiError(res.status, "收到的不是状态数据，稍后再试"); }
}
async function loadConfig() {
  if (DEMO) return;
  try {
    const saved = await api("/api/themes/" + SHORT + "/config");
    if (saved && typeof saved === "object") {
      for (const k of Object.keys(DEFAULTS)) {
        if (typeof saved[k] === typeof DEFAULTS[k]) state.config[k] = saved[k];
      }
    }
  } catch { /* 配置读不到就用默认值，不打扰访客 */ }
}
async function loadMe() {
  if (DEMO) { state.me = { site_name: "My World 演示站", authed: false, public_page: true, history_days: 30 }; return; }
  try { state.me = await api("/api/me"); } catch { state.me = null; }
}

/* ---------- 亮暗模式 ----------
   夜间：深空夜色 + 深色液体玻璃 + 地球夜面灯光。
   白天：全套明亮玻璃——天空蓝背景，面板/卡片/地球仪框内颜色
   相应变亮与背景融为一体，地球昼面明亮渲染。
   优先级：URL ?mode= > 手动切换记忆 > 站点设置 color_mode > 跟随系统。 */
const systemLight = matchMedia("(prefers-color-scheme: light)");
let modeChangeHook = null; /* 地球仪初始化后赋值：模式切换时刷新强调色与画面 */
let modeOverride = ["light", "dark"].includes(params.get("mode")) ? params.get("mode") : null;
function applyMode() {
  const stored = localStorage.getItem(SHORT + ":mode");
  const pref = modeOverride || (["light", "dark"].includes(stored) ? stored : null)
    || (["light", "dark"].includes(state.config.color_mode) ? state.config.color_mode : "auto");
  const light = pref === "light" || (pref === "auto" && systemLight.matches);
  document.documentElement.dataset.mode = light ? "light" : "dark";
  const label = light ? "切换到夜间配色" : "切换到白天明亮主题";
  els.modeBtn.setAttribute("aria-label", label);
  els.modeBtn.title = label;
  els.modeBtn.setAttribute("aria-pressed", String(light));
  if (modeChangeHook) modeChangeHook();
}
els.modeBtn.addEventListener("click", () => {
  modeOverride = document.documentElement.dataset.mode === "light" ? "dark" : "light";
  localStorage.setItem(SHORT + ":mode", modeOverride);
  applyMode();
});
systemLight.addEventListener?.("change", applyMode);

/* ---------- 渲染：总览 / 分组 / 卡片 ---------- */
function setConn(kind, text) {
  state.connected = kind === "ok";
  els.connText.textContent = text;
  els.connBadge.querySelector(".dot").className = "dot " + (kind === "ok" ? "dot-ok" : kind === "bad" ? "dot-bad" : "dot-wait");
}
function showError(message) {
  state.error = message || null;
  els.errorBar.hidden = !message;
  if (message) els.errorText.textContent = message;
}
/* 分组与大洲筛选的共同作用域：卡片、总览 6 框、地球仪光点都以此为准 */
function scopedNodes(nodes) {
  let out = nodes;
  if (state.group !== null) out = out.filter((n) => str(n.group) === state.group);
  if (state.continent !== null) out = out.filter((n) => continentOf(n) === state.continent);
  return out;
}
function renderSummary() {
  const show = state.config.show_summary && state.nodes;
  els.summary.hidden = !show;
  if (!show) return;
  const nodes = scopedNodes(state.nodes);
  const online = nodes.filter((n) => n.online && n.metrics);
  const rx = online.reduce((s, n) => s + n.metrics.net_rx, 0);
  const tx = online.reduce((s, n) => s + n.metrics.net_tx, 0);
  const month = nodes.reduce((s, n) => s + monthUsed(n), 0);
  const day = nodes.reduce((s, n) => s + dayTraffic(n), 0);
  const total = nodes.reduce((s, n) => s + totalTraffic(n), 0);
  const busiest = online.slice().sort((a, b) => b.metrics.cpu - a.metrics.cpu)[0];
  const avgCpu = online.length ? online.reduce((s, n) => s + n.metrics.cpu, 0) / online.length : null;
  const diskNodes = online.filter((n) => n.metrics.disk_total > 0);
  const diskUsed = diskNodes.reduce((s, n) => s + n.metrics.disk_used, 0);
  const diskTotal = diskNodes.reduce((s, n) => s + n.metrics.disk_total, 0);
  const diskPct = pct(diskUsed, diskTotal);
  const cards = [
    { k: "节点", v: nodes.filter((n) => n.online).length + " / " + nodes.length,
      s: "在线 / 全部" + (nodes.some((n) => !n.online) ? " · 离线 " + nodes.filter((n) => !n.online).length : "") },
    { k: "硬盘", v: diskTotal > 0 ? bytes(diskUsed) : "—", bar: diskPct,
      s: diskTotal > 0 ? "已用 / 共 " + bytes(diskTotal) + " · " + fmtPct(diskPct) : "暂无在线节点硬盘数据" },
    { k: "平均 CPU", v: fmtPct(avgCpu), bar: avgCpu,
      s: online.length ? "在线 " + online.length + " 台平均" + (busiest ? " · 最高 " + str(busiest.name) + " " + fmtPct(busiest.metrics.cpu) : "") : "暂无在线节点数据" },
    { k: "实时速率", rateVals: [rx, tx],
      s: busiest ? "最忙 " + str(busiest.name) + " CPU " + fmtPct(busiest.metrics.cpu) : "暂无在线节点数据" },
    { k: "本月流量", v: bytes(month), s: "今日 " + bytes(day) },
    { k: "累计流量", v: bytes(total), s: "全部节点合计（1024 进制）" },
  ];
  els.summary.replaceChildren(...cards.map(({ k, v, s, bar, rateVals }) => {
    const c = el("div", "stat glass");
    const val = el("div", "v");
    if (rateVals) {
      /* 上下行同等字号、上下两行，都比标签/副信息大一截 */
      val.classList.add("rate-v");
      const dirs = [["↓", "rate-down", rateVals[0], "下行"], ["↑", "rate-up", rateVals[1], "上行"]];
      for (const [arrow, cls, bytesPerSec, label] of dirs) {
        const line = el("span", "rate-dir " + cls);
        line.setAttribute("aria-label", label + " " + rate(bytesPerSec));
        const m = /^(.*?)\s((?:KB|MB|GB|TB|PB|B)\/s)$/.exec(rate(bytesPerSec));
        line.append(el("span", "rate-arrow", arrow));
        if (m) line.append(document.createTextNode(m[1] + " "), el("span", "unit", m[2]));
        else line.append(document.createTextNode(rate(bytesPerSec)));
        val.append(line);
      }
    } else {
      const m = /^(.*?)\s((?:KB|MB|GB|TB|PB|B)(?:\/s)?)$/.exec(v);
      if (m) val.append(document.createTextNode(m[1] + " "), el("span", "unit", m[2]));
      else val.textContent = v;
    }
    c.append(el("div", "k", k), val, el("div", "s", s));
    if (bar !== undefined) {
      const track = el("div", "bar stat-bar");
      track.setAttribute("role", "progressbar");
      track.setAttribute("aria-label", k + "占用");
      if (bar != null) {
        track.setAttribute("aria-valuenow", String(Math.round(clamp(bar, 0, 100))));
        track.setAttribute("aria-valuemin", "0");
        track.setAttribute("aria-valuemax", "100");
      }
      const fill = el("i", bar != null && bar >= 90 ? "hot" : "");
      fill.style.width = (bar == null ? 0 : clamp(bar, 0, 100)) + "%";
      track.append(fill);
      c.append(track);
    }
    return c;
  }));
}
function renderFilters() {
  const nodes = state.nodes || [];
  /* 左：用户在 Monitor 后台自设的分组，只读节点 group 字段，与右侧大洲无关 */
  const groups = [...new Set(nodes.map((n) => str(n.group)).filter(Boolean))];
  const hasUngrouped = nodes.some((n) => !str(n.group));
  els.groups.hidden = groups.length === 0;
  if (!groups.length) state.group = null;
  else {
    const items = [{ value: null, label: "全部" }, ...groups.map((g) => ({ value: g, label: g }))];
    if (hasUngrouped) items.push({ value: "", label: "未分组" });
    if (!items.some((i) => i.value === state.group)) state.group = null;
    els.groups.replaceChildren(...items.map((i) => {
      const b = el("button", "chip" + (state.group === i.value ? " is-on" : ""), i.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.group === i.value));
      b.addEventListener("click", () => { state.group = i.value; render(); });
      return b;
    }));
  }
  /* 右：大洲（靠右对齐）。显示与台数基于全部节点，不随当前筛选增减；
     某大洲下没有机器就不显示该大洲。 */
  const counts = new Map(CONTINENTS.map((c) => [c, 0]));
  for (const n of nodes) {
    const c = continentOf(n);
    if (c) counts.set(c, counts.get(c) + 1);
  }
  const present = CONTINENTS.filter((c) => counts.get(c) > 0);
  els.continents.hidden = present.length === 0;
  if (!present.length || (state.continent !== null && !present.includes(state.continent))) state.continent = null;
  if (present.length) {
    const items = [{ value: null, label: "全部地区", count: nodes.length },
      ...present.map((c) => ({ value: c, label: c, count: counts.get(c) }))];
    els.continents.replaceChildren(...items.map((i) => {
      const on = state.continent === i.value;
      const b = el("button", "chip continent-chip" + (on ? " is-on" : ""));
      b.type = "button";
      b.dataset.continent = i.value || "all";
      b.setAttribute("aria-pressed", String(on));
      b.setAttribute("aria-label", i.value ? "筛选" + i.label + "节点，共 " + i.count + " 台" : "显示全部地区节点，共 " + i.count + " 台");
      const mark = el("span", "geo-mark");
      mark.setAttribute("aria-hidden", "true");
      b.append(mark, el("span", "", i.label), el("span", "chip-count", i.count));
      /* 再次点已选大洲取消筛选；「全部地区」同样取消 */
      b.addEventListener("click", () => { state.continent = on && i.value !== null ? null : i.value; render(); });
      return b;
    }));
  }
  els.filterRow.hidden = els.groups.hidden && els.continents.hidden;
}
function visibleNodes() {
  let nodes = scopedNodes(state.nodes || []);
  if (state.status === "online") nodes = nodes.filter((n) => n.online);
  if (state.status === "offline") nodes = nodes.filter((n) => !n.online);
  const q = state.search.trim().toLowerCase();
  if (q) nodes = nodes.filter((n) => [n.name, n.group, n.country, countryLabel(n.country), continentOf(n), n.os, n.arch, n.virt, n.public_remark]
    .map(str).join(" ").toLowerCase().includes(q));
  const m = (n) => n.metrics;
  const by = {
    name: (a, b) => str(a.name).localeCompare(str(b.name), "zh-CN"),
    cpu: (a, b) => (m(b)?.cpu ?? -1) - (m(a)?.cpu ?? -1),
    mem: (a, b) => (pct(m(b)?.mem_used, m(b)?.mem_total) ?? -1) - (pct(m(a)?.mem_used, m(a)?.mem_total) ?? -1),
    disk: (a, b) => (pct(m(b)?.disk_used, m(b)?.disk_total) ?? -1) - (pct(m(a)?.disk_used, m(a)?.disk_total) ?? -1),
    traffic: (a, b) => monthUsed(b) - monthUsed(a),
    rate: (a, b) => ((m(b)?.net_rx || 0) + (m(b)?.net_tx || 0)) - ((m(a)?.net_rx || 0) + (m(a)?.net_tx || 0)),
    expiry: (a, b) => (num(a.expires_in) ?? Infinity) - (num(b.expires_in) ?? Infinity),
  };
  if (by[state.sort]) nodes = nodes.slice().sort(by[state.sort]);
  return nodes;
}
function meter(label, percent, valueText) {
  const row = el("div", "meter");
  const bar = el("div", "bar");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", label + "占用");
  if (percent != null) { bar.setAttribute("aria-valuenow", String(Math.round(clamp(percent, 0, 100)))); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); }
  const fill = el("i", percent != null && percent >= 90 ? "hot" : "");
  fill.style.width = (percent == null ? 0 : clamp(percent, 0, 100)) + "%";
  bar.append(fill);
  row.append(el("span", "mk", label), bar, el("span", "mv", valueText));
  return row;
}
function kv(k, v) {
  const d = el("div", "kv");
  d.append(el("span", "k", k), el("span", "v", v));
  return d;
}
function nodeCard(n) {
  const card = el("button", "card glass" + (n.online ? "" : " is-offline"));
  card.type = "button";
  card.dataset.nodeId = String(n.id);
  card.setAttribute("aria-label", "查看节点 " + str(n.name) + " 详情");
  const m = n.metrics;
  const top = el("div", "card-top");
  top.append(el("span", "status-dot " + (n.online ? "on" : "off")));
  const titleBox = el("div");
  titleBox.append(el("div", "card-name", str(n.name) || "未命名节点"));
  const sub = [countryLabel(n.country), str(n.group), [str(n.os), str(n.arch)].filter(Boolean).join(" · ")].filter(Boolean).join("  ·  ");
  if (sub) titleBox.append(el("div", "card-sub", sub));
  top.append(titleBox, el("span", "badge " + (n.online ? "badge-on" : "badge-off"), n.online ? (m ? "在线" : "连接中") : "离线"));
  card.append(top);
  if (str(n.public_remark)) card.append(el("div", "remark", n.public_remark));

  const meters = el("div", "meters");
  if (m) {
    meters.append(
      meter("CPU", m.cpu, fmtPct(m.cpu)),
      meter("内存", pct(m.mem_used, m.mem_total), fmtPct(pct(m.mem_used, m.mem_total)) + " · " + bytes(m.mem_used) + "/" + bytes(m.mem_total)),
      meter("磁盘", pct(m.disk_used, m.disk_total), fmtPct(pct(m.disk_used, m.disk_total)) + " · " + bytes(m.disk_used) + "/" + bytes(m.disk_total)),
    );
    if (num(n.traffic_limit) > 0) {
      const p = pct(monthUsed(n), n.traffic_limit);
      meters.append(meter("流量", p, fmtPct(p) + " · " + bytes(monthUsed(n), trafficBase(n)) + "/" + bytes(n.traffic_limit, trafficBase(n))));
    }
  } else {
    meters.append(meter("CPU", null, "—"), meter("内存", null, "—"), meter("磁盘", null, "—"));
  }
  card.append(meters);

  const grid = el("div", "kv-grid");
  if (m) {
    grid.append(
      kv("下行", "↓ " + rate(m.net_rx)), kv("上行", "↑ " + rate(m.net_tx)),
      kv("负载", m.load.map((v) => v.toFixed(2)).join(" / ")), kv("运行", duration(m.uptime)),
      kv("本月", bytes(monthUsed(n), trafficBase(n))), kv("今日", bytes(dayTraffic(n), trafficBase(n))),
    );
  } else {
    grid.append(kv("状态", n.online ? "等待首次上报" : offlineLabel(n)), kv("本月", bytes(monthUsed(n), trafficBase(n))));
  }
  card.append(grid);

  const foot = el("div", "card-foot");
  const cpuInfo = [str(n.cpu_name).replace(/\((R|TM)\)/gi, "").trim(), num(n.cpu_cores) ? n.cpu_cores + " 核" : ""].filter(Boolean).join(" · ");
  if (cpuInfo) foot.append(el("span", "", cpuInfo));
  if (state.config.show_price) {
    const price = money(n.price, n.currency);
    if (price) foot.append(el("span", "", price + (cycleLabel(n.billing_cycle) ? " / " + cycleLabel(n.billing_cycle) : "")));
    const exp = expiryLabel(n);
    if (exp) foot.append(el("span", exp.cls, exp.text));
  }
  if (!n.online) foot.append(el("span", "bad-text", offlineLabel(n)));
  if (foot.childNodes.length) card.append(foot);
  card.addEventListener("click", () => openDetail(n.id));
  return card;
}
function render() {
  applyMode();
  document.documentElement.dataset.accent = ["aurora","emerald","violet","amber","rose"].includes(state.config.accent) ? state.config.accent : "aurora";
  const site = str(state.me?.site_name) || "Monitor";
  els.siteName.textContent = site;
  document.title = site;
  els.siteSub.textContent = DEMO ? "演示模式" : "服务器状态";
  els.demoBanner.hidden = !DEMO;
  els.notice.hidden = !str(state.config.notice).trim();
  if (!els.notice.hidden) els.notice.textContent = state.config.notice;
  els.footerText.textContent = str(state.config.footer);
  els.footerText.hidden = !str(state.config.footer);

  renderFilters();
  renderSummary();
  renderGlobePanel();
  if (!state.nodes) {
    els.resultMeta.textContent = state.error ? "" : "正在加载节点…";
    els.empty.hidden = true;
    return;
  }
  const nodes = visibleNodes();
  const focusedId = document.activeElement?.dataset?.nodeId;
  els.grid.replaceChildren(...nodes.map(nodeCard));
  if (focusedId) els.grid.querySelector('[data-node-id="' + CSS.escape(focusedId) + '"]')?.focus({ preventScroll: true });
  els.resultMeta.textContent = "共 " + state.nodes.length + " 台 · 当前显示 " + nodes.length + " 台"
    + (state.group === null ? "" : " · 分组「" + (state.group || "未分组") + "」")
    + (state.continent === null ? "" : " · 地区「" + state.continent + "」");
  els.empty.hidden = nodes.length > 0;
  if (!nodes.length) {
    if (!state.nodes.length) { els.emptyTitle.textContent = "暂无节点"; els.emptyText.textContent = "Hub 还没有可公开显示的节点。登录后台添加节点后，这里会自动出现。"; }
    else { els.emptyTitle.textContent = "没有符合条件的节点"; els.emptyText.textContent = "换个关键词，或清除状态 / 分组 / 大洲筛选再试。"; }
  }
}

/* ---------- 3D 地球仪（WebGL 自写渲染，贴图随包分发） ----------
   昼面 NASA Blue Marble / 夜面 NASA Earth at Night（公共领域影像，见 README）。
   球面在 fragment shader 里做正射投影采样：光照、昼夜分界、海洋高光、
   程序云层与菲涅尔大气辉光；节点光点与弧线画在 2D 叠加层。
   WebGL 不可用时降级为贴图静态球，落点与交互保持可用。 */
const COUNTRY_POS = (() => {
  const table = "CN:35,105 HK:22.3,114.2 TW:23.7,121 JP:36.2,138.3 KR:36.5,127.9 KP:40.3,127 MN:46.9,103.8 " +
    "SG:1.35,103.8 MY:4.2,102 TH:15.9,101 VN:14.1,108.3 PH:12.9,121.8 ID:-2.5,118 MM:21.9,96 KH:12.7,105 " +
    "LA:19.9,102.5 BN:4.7,115 IN:21.1,78.4 PK:30,69.3 BD:23.7,90.4 LK:7.9,80.7 NP:28.4,84.1 AF:33.9,67.7 " +
    "KZ:48,67 UZ:41.4,64.6 IR:32.4,53.7 IQ:33.2,43.7 TR:39,35.2 SA:24.6,45 AE:24.2,54.3 QA:25.3,51.2 " +
    "KW:29.3,47.5 OM:21.5,57 IL:31,34.9 JO:31.2,36.6 LB:33.9,35.9 SY:35,38 YE:15.6,47.6 GE:42.3,43.7 " +
    "AM:40.1,44.9 AZ:40.1,47.6 GB:54,-2.5 IE:53.2,-8.2 FR:46.6,2.5 DE:51.1,10.4 NL:52.2,5.3 BE:50.6,4.6 " +
    "LU:49.8,6.1 CH:46.8,8.2 AT:47.6,14.1 IT:42.8,12.8 ES:40.2,-3.6 PT:39.6,-8 SE:62,15 NO:64.5,11.5 " +
    "FI:63.9,25.7 DK:56.2,9.5 IS:65,-18.7 PL:51.9,19.4 CZ:49.8,15.5 SK:48.7,19.5 HU:47.2,19.5 RO:45.9,25 " +
    "BG:42.7,25.5 GR:39.1,22 HR:45.3,16.4 RS:44,20.8 BA:43.9,17.7 SI:46.1,15 EE:58.7,25 LV:56.9,24.6 " +
    "LT:55.9,23.9 UA:48.4,31.8 BY:53.7,28 MD:47.4,28.4 RU:56,70 MT:35.9,14.4 CY:35.1,33.4 AL:41.1,20.1 " +
    "MK:41.6,21.7 ME:42.7,19.4 US:39.8,-98.6 CA:56.1,-106.3 MX:23.9,-102.6 BR:-10.8,-52.9 AR:-38.4,-63.6 " +
    "CL:-33.4,-70.7 CO:3.4,-73.1 PE:-9.2,-75 VE:7.1,-66.2 EC:-1.8,-78.2 BO:-16.3,-63.6 PY:-23.4,-58.4 " +
    "UY:-32.5,-55.8 GT:15.5,-90.3 CR:9.7,-84 PA:8.5,-80.8 CU:21.5,-78.7 DO:18.7,-70.2 PR:18.2,-66.5 " +
    "JM:18.1,-77.3 TT:10.4,-61.3 BS:25,-77.4 GL:72,-40 AU:-25.3,133.8 NZ:-41.8,172.8 FJ:-17.7,178 " +
    "PG:-6.3,147 ZA:-29,25 EG:26.8,30.8 NG:9.6,8 KE:0.5,37.9 ET:9.1,40.5 GH:7.9,-1.2 MA:31.8,-6 " +
    "DZ:28,1.7 TN:33.9,9.6 AO:-12.5,17.9 TZ:-6.4,35 UG:1.4,32.4 MZ:-17.3,35.5 ZM:-14.6,27.9 " +
    "SN:14.4,-14.5 CI:7.6,-5.6 CM:5.7,12.3 MU:-20.2,57.5 MG:-19,47 RW:-2,30 BW:-22.2,24.7 " +
    "NA:-22.1,17.1 LY:26.3,17.2 SD:15.6,30.2";
  const map = new Map();
  for (const item of table.split(" ")) {
    const [code, pos] = item.split(":");
    const [lat, lon] = pos.split(",").map(Number);
    map.set(code, [lat, lon]);
  }
  return map;
})();

const GLOBE_VERT = "attribute vec2 aPos;void main(){gl_Position=vec4(aPos,0.,1.);}";
const GLOBE_FRAG = `
precision highp float;
uniform vec2 uCenter;uniform float uRadius;
uniform float uLon;uniform float uTilt;uniform float uTime;uniform float uTex;uniform float uLight;
uniform sampler2D uDay;uniform sampler2D uNight;
uniform vec3 uAccent;uniform vec3 uAccent2;
vec3 rotX(vec3 v,float a){float c=cos(a),s=sin(a);return vec3(v.x,c*v.y-s*v.z,s*v.y+c*v.z);}
vec3 rotY(vec3 v,float a){float c=cos(a),s=sin(a);return vec3(c*v.x+s*v.z,v.y,-s*v.x+c*v.z);}
float hash(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
float noise(vec3 p){
  vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){
  float v=0.,a=.55;
  for(int i=0;i<3;i++){v+=a*noise(p);p=p*2.15+vec3(11.3);a*=.5;}
  return v;
}
vec3 saturateColor(vec3 c,float amt){
  float l=dot(c,vec3(0.2126,0.7152,0.0722));
  return mix(vec3(l),c,amt);
}
void main(){
  vec2 d=(gl_FragCoord.xy-uCenter)/uRadius;
  float r=length(d);
  if(r>1.26)discard;
  vec3 sun=normalize(vec3(-0.62,0.42,0.66));
  /* 白天大气辉光偏天蓝、更浓，在明亮面板上也立得住 */
  vec3 atmo=mix(mix(uAccent,vec3(0.30,0.62,1.0),0.5),vec3(0.16,0.55,1.0),uLight*0.75);
  if(r>1.0){
    float t=(r-1.0)/0.26;
    float a=pow(1.0-t,2.6)*0.60;
    float sunSide=0.55+0.45*dot(normalize(d),normalize(sun.xy));
    float alpha=a*sunSide*mix(1.30,1.65,uLight);
    gl_FragColor=vec4(atmo*alpha,alpha);
    return;
  }
  float z=sqrt(max(0.0,1.0-r*r));
  vec3 n=vec3(d,z);
  vec3 g=rotY(rotX(n,-uTilt),uLon);
  float lon=atan(g.x,g.z);
  float lat=asin(clamp(g.y,-1.0,1.0));
  vec2 tuv=vec2((lon+3.14159265)/6.2831853,0.5+lat/3.14159265);
  /* v1.6.0 再提亮：昼面贴图曝光 + gamma + 饱和度，夜间约达旧白天亮度、白天再亮一档 */
  vec3 day=saturateColor(pow(texture2D(uDay,tuv).rgb,vec3(0.84))*1.24,1.14);
  vec3 night=texture2D(uNight,tuv).rgb;
  float diff=dot(n,sun);
  float dayAmt=smoothstep(-0.06,0.42,diff);
  float lit=clamp(diff,0.0,1.0);
  float ocean=smoothstep(0.02,0.16,day.b-day.r)*smoothstep(0.55,0.22,day.r);
  vec3 hv=normalize(sun+vec3(0.0,0.0,1.0));
  float spec=pow(max(dot(n,hv),0.0),48.0)*ocean;
  float cloud=smoothstep(0.54,0.80,fbm(g*3.6+vec3(uTime*0.008,0.0,uTime*0.003)))*0.22;
  float warm=clamp(night.r*1.25-night.b,0.0,1.0);
  vec3 lights=warm*warm*vec3(3.25,2.48,1.45)+night*vec3(0.40,0.50,0.66);
  /* 夜间昼面约提升到旧白天水平（近中性色，不再压蓝），夜面灯光同步加强不被冲淡 */
  vec3 darkDay=day*vec3(0.86,0.92,1.02)*(0.34+0.72*lit)+spec*vec3(0.55,0.75,1.0);
  vec3 darkNight=day*vec3(0.11,0.16,0.27)+lights;
  vec3 darkCol=mix(darkNight,darkDay,dayAmt*0.97);
  darkCol=mix(darkCol,vec3(0.88,0.93,1.0),cloud*0.20*dayAmt);
  /* 白天：昼面更明亮通透、背光面柔和蓝灰（不发黑），云层洁白；
     高光软压缩避免冰盖过曝糊成一片 */
  vec3 lightDay=day*(0.88+0.48*lit)+spec*vec3(0.72,0.90,1.0);
  vec3 lightNight=day*vec3(0.58,0.68,0.84)+lights*0.30;
  vec3 lightCol=mix(lightNight,lightDay,dayAmt);
  lightCol=mix(lightCol,vec3(1.0,1.0,1.0),cloud*(0.40+0.60*dayAmt));
  float lightLum=dot(lightCol,vec3(0.2126,0.7152,0.0722));
  lightCol=mix(lightCol,lightCol*0.90+vec3(0.05,0.07,0.09),smoothstep(0.88,1.28,lightLum));
  vec3 col=mix(darkCol,lightCol,uLight);
  if(uTex<0.5){
    vec3 fb=mix(vec3(0.12,0.30,0.60),vec3(0.34,0.66,0.96),0.35+0.65*lit);
    col=mix(mix(fb,vec3(0.22,0.42,0.74),0.6),
            mix(vec3(0.72,0.87,1.0),vec3(0.46,0.76,0.98),0.35+0.65*lit),uLight);
  }
  float fres=pow(1.0-z,2.7);
  col+=atmo*fres*(0.50+0.50*dayAmt)*mix(1.30,0.85,uLight);
  col=mix(col,atmo*0.85,fres*0.34*uLight);
  col+=mix(uAccent2,vec3(1.0,0.55,0.30),0.55)*smoothstep(0.30,0.0,abs(diff+0.02))*mix(0.10,0.04,uLight);
  gl_FragColor=vec4(col,1.0);
}`;

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return [0.13, 0.83, 0.93];
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

let storedGlobeView = ["globe", "flat"].includes(params.get("view")) ? params.get("view")
  : ["globe", "flat"].includes(localStorage.getItem(SHORT + ":view")) ? localStorage.getItem(SHORT + ":view") : null;
const globe = {
  view: storedGlobeView || "globe", flatMask: null, flatImg: null, flatBaseKey: "", flatRect: null,
  lon: (params.has("globe_lon") ? (num(Number(params.get("globe_lon"))) ?? 78) : 78) * Math.PI / 180,
  tilt: 0.32, vel: 0,
  markers: [], screen: [], statsSig: "", raf: 0, lastT: 0, visible: false, inView: true,
  hover: false, dragging: false, gl: null, prog: null, texReady: 0, fallback: false,
  w: 0, h: 0, dpr: 1, accent: [0.13, 0.83, 0.93], accent2: [0.51, 0.55, 0.97],
  reduced: matchMedia("(prefers-reduced-motion: reduce)"),
};
const globeProject = (latDeg, lonDeg) => {
  const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180;
  const gx = Math.cos(la) * Math.sin(lo), gy = Math.sin(la), gz = Math.cos(la) * Math.cos(lo);
  const cl = Math.cos(globe.lon), sl = Math.sin(globe.lon);
  const x1 = gx * cl - gz * sl, z1 = gx * sl + gz * cl;
  const ct = Math.cos(globe.tilt), st = Math.sin(globe.tilt);
  const y2 = gy * ct - z1 * st, z2 = gy * st + z1 * ct;
  const R = Math.min(globe.w, globe.h) * 0.425;
  return { x: globe.w / 2 + x1 * R, y: globe.h / 2 - y2 * R, z: z2, R };
};

/* ---------- 平面展示：平面展开世界地图（原创 Canvas 实现） ----------
   陆地轮廓由已打包的 NASA 昼面贴图采样分类生成掩膜（海洋深蓝 vs 陆地），
   再以液体玻璃昼夜配色填充 + 海岸辉光 + 稀疏经纬线绘制；节点落点、弧线、
   tooltip 与点击详情和立体展示共用同一套 markers / 筛选口径。 */
function flatMapRect() {
  return { x: 2, y: 5, w: Math.max(10, globe.w - 4), h: Math.max(10, globe.h - 10) };
}
function flatProject(latDeg, lonDeg) {
  const r = globe.flatRect || flatMapRect();
  const lon = ((lonDeg + 540) % 360) - 180;
  return {
    x: r.x + (lon + 180) / 360 * r.w,
    y: r.y + (84 - clamp(latDeg, -84, 84)) / 168 * r.h,
    z: 1, R: Math.min(globe.w, globe.h) * 0.425,
  };
}
function loadFlatMask() {
  const img = new Image();
  img.onload = () => {
    try {
      const W = 720, H = 360;
      const src = document.createElement("canvas"); src.width = W; src.height = H;
      const sctx = src.getContext("2d", { willReadFrequently: true });
      sctx.drawImage(img, 0, 0, W, H);
      const data = sctx.getImageData(0, 0, W, H);
      const mask = document.createElement("canvas"); mask.width = W; mask.height = H;
      const mctx = mask.getContext("2d");
      const out = mctx.createImageData(W, H);
      for (let i = 0; i < data.data.length; i += 4) {
        const r = data.data[i], g = data.data[i + 1], b = data.data[i + 2];
        const land = r > b * 0.62 || g > b * 0.82 || (r + g + b) > 330;
        out.data[i] = out.data[i + 1] = out.data[i + 2] = 255;
        out.data[i + 3] = land ? 255 : 0;
      }
      mctx.putImageData(out, 0, 0);
      globe.flatMask = mask;
      globe.flatImg = img;
      globe.flatBaseKey = "";
      if (globe.visible && globe.view === "flat") globeDraw(performance.now());
    } catch { /* 掩膜生成失败时平面图只画海洋与经纬线，不拖垮页面 */ }
  };
  img.src = "/assets/earth-day.jpg?v=1.6.0";
}
function flatLandLayer(wPx, hPx, painter) {
  /* 把陆地掩膜（纬度 84°..-84° 裁切）着色成一张与地图同尺寸的图层 */
  const c = document.createElement("canvas"); c.width = wPx; c.height = hPx;
  const ctx = c.getContext("2d");
  painter(ctx, wPx, hPx);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(globe.flatMask, 0, 12, 720, 336, 0, 0, wPx, hPx);
  return c;
}
function drawFlatBase() {
  const canvas = els.globeFlat;
  const light = document.documentElement.dataset.mode === "light";
  const key = [globe.w, globe.h, globe.dpr, light ? "l" : "d", globe.flatMask ? "m" : "-",
    getComputedStyle(document.documentElement).getPropertyValue("--accent")].join("|");
  if (key === globe.flatBaseKey) return;
  globe.flatBaseKey = key;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(globe.dpr, 0, 0, globe.dpr, 0, 0);
  ctx.clearRect(0, 0, globe.w, globe.h);
  const r = flatMapRect();
  globe.flatRect = r;
  const radius = 16;
  const roundRectPath = () => {
    ctx.beginPath();
    ctx.moveTo(r.x + radius, r.y);
    ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, radius);
    ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, radius);
    ctx.arcTo(r.x, r.y + r.h, r.x, r.y, radius);
    ctx.arcTo(r.x, r.y, r.x + r.w, r.y, radius);
    ctx.closePath();
  };
  ctx.save();
  roundRectPath();
  ctx.clip();
  const ocean = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  if (light) { ocean.addColorStop(0, "#cdeeff"); ocean.addColorStop(0.55, "#93d4f7"); ocean.addColorStop(1, "#6fbdf2"); }
  else { ocean.addColorStop(0, "#0a2a4d"); ocean.addColorStop(0.55, "#071e3a"); ocean.addColorStop(1, "#041426"); }
  ctx.fillStyle = ocean;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  /* 稀疏经纬线 */
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 5]);
  for (let lon = -150; lon <= 150; lon += 30) {
    const x = flatProject(0, lon).x;
    ctx.strokeStyle = light ? "rgba(20,90,150,.20)" : "rgba(140,200,240,.14)";
    ctx.beginPath(); ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = flatProject(lat, 0).y;
    ctx.strokeStyle = lat === 0
      ? (light ? "rgba(20,90,150,.34)" : "rgba(160,220,255,.26)")
      : (light ? "rgba(20,90,150,.20)" : "rgba(140,200,240,.14)");
    ctx.beginPath(); ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); ctx.stroke();
  }
  ctx.setLineDash([]);
  if (globe.flatMask) {
    const wPx = Math.max(2, Math.round(r.w * globe.dpr));
    const hPx = Math.max(2, Math.round(r.h * globe.dpr));
    const land = flatLandLayer(wPx, hPx, (c2, w2, h2) => {
      const g = c2.createLinearGradient(0, 0, 0, h2);
      if (light) { g.addColorStop(0, "#c9ecd2"); g.addColorStop(0.55, "#9fdcc4"); g.addColorStop(1, "#7cc7d8"); }
      else { g.addColorStop(0, "#2b84b0"); g.addColorStop(0.55, "#1d6391"); g.addColorStop(1, "#144a73"); }
      c2.fillStyle = g;
      c2.fillRect(0, 0, w2, h2);
    });
    /* 海岸辉光：先以阴影描一遍陆地剪影，再盖实心陆地 */
    ctx.save();
    ctx.shadowColor = light ? "rgba(2,132,199,.55)" : "rgba(56,189,248,.85)";
    ctx.shadowBlur = light ? 5 : 8;
    ctx.drawImage(land, r.x, r.y, r.w, r.h);
    ctx.restore();
    ctx.drawImage(land, r.x, r.y, r.w, r.h);
    /* 地形细节：昼面贴图只保留陆地部分，低透明度叠加 */
    const terrain = flatLandLayer(wPx, hPx, (c2, w2, h2) => {
      c2.drawImage(globe.flatImg, 0, globe.flatImg.height * (6 / 180),
        globe.flatImg.width, globe.flatImg.height * (168 / 180), 0, 0, w2, h2);
    });
    ctx.save();
    ctx.globalAlpha = light ? 0.30 : 0.22;
    ctx.drawImage(terrain, r.x, r.y, r.w, r.h);
    ctx.restore();
  } else {
    ctx.fillStyle = light ? "rgba(14,80,130,.65)" : "rgba(190,225,255,.75)";
    ctx.font = "13px " + getComputedStyle(document.body).fontFamily;
    ctx.textAlign = "center";
    ctx.fillText("地图加载中…", r.x + r.w / 2, r.y + r.h / 2);
  }
  /* 经纬刻度小字 */
  ctx.font = "9px ui-monospace,Menlo,Consolas,monospace";
  ctx.fillStyle = light ? "rgba(14,80,130,.55)" : "rgba(160,205,240,.5)";
  ctx.textAlign = "left";
  for (const [lat, label] of [[60, "60°N"], [30, "30°N"], [0, "0°"], [-30, "30°S"]]) {
    ctx.fillText(label, r.x + 6, flatProject(lat, 0).y - 3);
  }
  ctx.textAlign = "center";
  for (const [lon, label] of [[-120, "120°W"], [-60, "60°W"], [0, "0°"], [60, "60°E"], [120, "120°E"]]) {
    ctx.fillText(label, flatProject(0, lon).x, r.y + r.h - 6);
  }
  /* 玻璃高光与暗角 */
  const sheen = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
  sheen.addColorStop(0, light ? "rgba(255,255,255,.34)" : "rgba(255,255,255,.10)");
  sheen.addColorStop(0.4, "rgba(255,255,255,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();
  roundRectPath();
  ctx.strokeStyle = light ? "rgba(255,255,255,.85)" : "rgba(160,220,255,.35)";
  ctx.lineWidth = 1;
  ctx.stroke();
}
function setGlobeView(view, persist) {
  globe.view = view === "flat" ? "flat" : "globe";
  if (persist) { storedGlobeView = globe.view; localStorage.setItem(SHORT + ":view", globe.view); }
  els.globePanel.dataset.view = globe.view;
  for (const [btn, v] of [[els.viewGlobeBtn, "globe"], [els.viewFlatBtn, "flat"]]) {
    btn.classList.toggle("is-on", globe.view === v);
    btn.setAttribute("aria-pressed", String(globe.view === v));
  }
  els.globeHint.textContent = globe.view === "flat" ? "平面世界地图 · 点击光点查看详情" : "拖拽旋转 · 点击光点查看详情";
  els.globeTip.hidden = true;
  globe.screen = [];
  globe.statsSig = "";
  if (globe.visible) {
    globeUpdateData();
    globeResize();
    globeDraw(performance.now());
    globeStart();
  }
}

function globeInitGl() {
  const canvas = els.globeGl;
  let gl = null;
  try { gl = canvas.getContext("webgl", { alpha: true, antialias: true }) || canvas.getContext("experimental-webgl"); } catch { gl = null; }
  if (!gl) { globe.fallback = true; return; }
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
  };
  const vs = compile(gl.VERTEX_SHADER, GLOBE_VERT);
  const fs = compile(gl.FRAGMENT_SHADER, GLOBE_FRAG);
  if (!vs || !fs) { globe.fallback = true; return; }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { globe.fallback = true; return; }
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  globe.gl = gl; globe.prog = prog;
  globe.uni = {};
  for (const name of ["uCenter","uRadius","uLon","uTilt","uTime","uTex","uLight","uDay","uNight","uAccent","uAccent2"]) {
    globe.uni[name] = gl.getUniformLocation(prog, name);
  }
  const loadTex = (url, unit) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([10, 30, 70, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const img = new Image();
    img.onload = () => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      const pot = (v) => (v & (v - 1)) === 0;
      if (pot(img.width) && pot(img.height)) gl.generateMipmap(gl.TEXTURE_2D);
      else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      const maxAniso = gl.getExtension("EXT_texture_filter_anisotropic");
      if (maxAniso) gl.texParameterf(gl.TEXTURE_2D, maxAniso.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(8, gl.getParameter(maxAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      globe.texReady = Math.min(2, globe.texReady + 1);
      globeDraw(performance.now());
    };
    img.onerror = () => { if (unit === 0) { globe.fallback = true; globeSyncFallback(); } };
    img.src = url;
  };
  loadTex("/assets/earth-day.jpg?v=1.6.0", 0);
  loadTex("/assets/earth-night.jpg?v=1.6.0", 1);
  gl.uniform1i(globe.uni.uDay, 0);
  gl.uniform1i(globe.uni.uNight, 1);
}

function globeSyncFallback() {
  const flat = globe.view === "flat";
  els.globeFlat.hidden = !flat;
  els.globeGl.hidden = flat || globe.fallback;
  els.globeFallback.hidden = flat || !globe.fallback;
  if (!flat && globe.fallback) globeSizeFallback();
}
function globeSizeFallback() {
  const R = Math.min(globe.w, globe.h) * 0.425;
  const s = Math.max(0, R * 2);
  els.globeFallback.style.width = s + "px";
  els.globeFallback.style.height = s + "px";
  const lonDeg = globe.lon * 180 / Math.PI;
  const xPct = (((lonDeg + 90) % 360) + 360) % 360 / 1.8;
  const yPx = s * (globe.tilt * 180 / Math.PI) / 180;
  els.globeFallback.style.backgroundPosition = "0 0,0 0," + xPct + "% " + yPx + "px";
}

function globeResize() {
  const rect = els.globeStage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  globe.w = rect.width; globe.h = rect.height;
  globe.dpr = Math.min(devicePixelRatio || 1, 2);
  for (const canvas of [els.globeGl, els.globeFlat, els.globeOverlay]) {
    canvas.width = Math.round(rect.width * globe.dpr);
    canvas.height = Math.round(rect.height * globe.dpr);
  }
  if (globe.gl) globe.gl.viewport(0, 0, els.globeGl.width, els.globeGl.height);
  globe.flatRect = flatMapRect();
  globe.flatBaseKey = "";
  if (globe.fallback) globeSizeFallback();
}

function globeAccentColors() {
  const cs = getComputedStyle(document.documentElement);
  globe.accent = hexRgb(cs.getPropertyValue("--accent"));
  globe.accent2 = hexRgb(cs.getPropertyValue("--accent2"));
  const toCss = (c, a) => "rgba(" + c.map((v) => Math.round(v * 255)).join(",") + "," + a + ")";
  globe.accentCss = (a) => toCss(globe.accent, a);
  globe.accent2Css = (a) => toCss(globe.accent2, a);
}

function globeDrawGl(now) {
  const gl = globe.gl;
  if (!gl) return;
  const R = Math.min(globe.w, globe.h) * 0.425 * globe.dpr;
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniform2f(globe.uni.uCenter, globe.w / 2 * globe.dpr, globe.h / 2 * globe.dpr);
  gl.uniform1f(globe.uni.uRadius, R);
  gl.uniform1f(globe.uni.uLon, globe.lon);
  gl.uniform1f(globe.uni.uTilt, globe.tilt);
  gl.uniform1f(globe.uni.uTime, globe.reduced.matches ? 0 : now / 1000);
  gl.uniform1f(globe.uni.uTex, globe.texReady >= 1 ? 1 : 0);
  gl.uniform1f(globe.uni.uLight, document.documentElement.dataset.mode === "light" ? 1 : 0);
  gl.uniform3fv(globe.uni.uAccent, globe.accent);
  gl.uniform3fv(globe.uni.uAccent2, globe.accent2);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function globeDrawOverlay(now) {
  const canvas = els.globeOverlay;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(globe.dpr, 0, 0, globe.dpr, 0, 0);
  ctx.clearRect(0, 0, globe.w, globe.h);
  const flat = globe.view === "flat";
  const light = document.documentElement.dataset.mode === "light";
  const pts = globe.markers.map((m) => ({ m, ...(flat ? flatProject(m.lat, m.lon) : globeProject(m.lat, m.lon)) }));
  globe.screen = flat ? pts : pts.filter((p) => p.z > 0.06);
  const cx = globe.w / 2, cy = globe.h / 2;
  if (flat && !globe.reduced.matches) {
    /* 平面图缓慢横移的扫描光带（氛围层，不遮挡大陆） */
    const r = globe.flatRect || flatMapRect();
    const sx = r.x + ((now / 14000) % 1) * (r.w + 90) - 45;
    const scan = ctx.createLinearGradient(sx - 45, 0, sx + 45, 0);
    scan.addColorStop(0, "rgba(255,255,255,0)");
    scan.addColorStop(0.5, light ? "rgba(255,255,255,.20)" : "rgba(160,225,255,.13)");
    scan.addColorStop(1, "rgba(255,255,255,0)");
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.fillStyle = scan;
    ctx.fillRect(sx - 45, r.y, 90, r.h);
    ctx.restore();
  }
  /* 节点间白色弧线光轨（立体实线 / 平面点状大圆弧，克制只连一小部分） */
  const online = globe.screen.filter((p) => p.m.online);
  const arcCap = flat ? 18 : 14;
  let arcs = 0;
  for (let i = 0; i < online.length && arcs < arcCap; i++) {
    for (const step of [1, 2]) {
      const a = online[i], b = online[i + step];
      if (!b || arcs >= arcCap) continue;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist < (flat ? 18 : 26)) continue;
      if (flat && dist > globe.w * 0.78) continue; /* 跨图幅长线跳过，避免横穿整图 */
      let qx, qy;
      if (flat) { qx = mx; qy = my - dist * 0.20 - 10; }
      else {
        const lift = 0.30 + dist / Math.max(1, a.R) * 0.16;
        qx = mx + (mx - cx) * lift; qy = my + (my - cy) * lift - dist * 0.10;
      }
      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      grad.addColorStop(0, "rgba(255,255,255,0.06)");
      grad.addColorStop(0.5, flat ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.52)");
      grad.addColorStop(1, "rgba(255,255,255,0.06)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = flat ? 2 : 1.4;
      ctx.lineCap = "round";
      ctx.setLineDash(flat ? [0.1, 6] : []);
      if (light) { ctx.shadowColor = "rgba(20,90,150,.55)"; ctx.shadowBlur = 3; }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(qx, qy, b.x, b.y);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.setLineDash([]);
      if (!globe.reduced.matches) {
        const t = (now / 5200 + (i * 0.37 + step * 0.19)) % 1;
        const px = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * qx + t * t * b.x;
        const py = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * qy + t * t * b.y;
        ctx.fillStyle = "rgba(255,255,255," + (0.95 * Math.sin(t * Math.PI)) + ")";
        if (light) { ctx.shadowColor = "rgba(20,90,150,.6)"; ctx.shadowBlur = 3; }
        ctx.beginPath(); ctx.arc(px, py, 1.9, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
      }
      arcs++;
    }
  }
  /* 节点光点 */
  for (const p of globe.screen) {
    const fade = clamp((p.z - 0.06) / 0.35, 0.25, 1);
    if (p.m.online) {
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 17);
      glow.addColorStop(0, globe.accentCss(0.55 * fade));
      glow.addColorStop(1, globe.accentCss(0));
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.x, p.y, 17, 0, Math.PI * 2); ctx.fill();
      if (!globe.reduced.matches) {
        const phase = (now / 2400 + p.m.phase) % 1;
        ctx.strokeStyle = globe.accentCss(0.5 * (1 - phase) * fade);
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(p.x, p.y, 6 + phase * 11, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = globe.accentCss(fade);
      ctx.beginPath(); ctx.arc(p.x, p.y, 4.4, 0, Math.PI * 2); ctx.fill();
      if (light) {
        /* 白天底色亮：光点加白圈描边保证清晰 */
        ctx.strokeStyle = "rgba(255,255,255," + (0.95 * fade) + ")";
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(p.x, p.y, 4.4, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,255,255," + (0.95 * fade) + ")";
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.1, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = "rgba(120,132,155," + (0.95 * fade) + ")";
      ctx.beginPath(); ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255," + (0.75 * fade) + ")";
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(p.x, p.y, 5.4, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

function globeDraw(now) {
  if (!globe.w) globeResize();
  if (!globe.w) return;
  globeSyncFallback();
  if (globe.view === "flat") drawFlatBase();
  else if (globe.fallback) globeSizeFallback();
  else globeDrawGl(now);
  globeDrawOverlay(now);
}

function globeLoop(now) {
  globe.raf = 0;
  if (!globe.visible || document.hidden || !globe.inView) return;
  const dt = Math.min(50, now - (globe.lastT || now)) / 1000;
  globe.lastT = now;
  if (globe.view !== "flat" && !globe.dragging) {
    if (Math.abs(globe.vel) > 0.0004) {
      globe.lon += globe.vel * dt;
      globe.vel *= Math.pow(0.12, dt);
    } else if (!globe.hover && !globe.reduced.matches) {
      globe.lon -= 0.042 * dt;
    }
  }
  globeDraw(now);
  globe.raf = requestAnimationFrame(globeLoop);
}
function globeStart() {
  if (!globe.raf && globe.visible && !document.hidden && globe.inView) {
    globe.lastT = 0;
    globe.raf = requestAnimationFrame(globeLoop);
  }
}
function globeStop() {
  if (globe.raf) cancelAnimationFrame(globe.raf);
  globe.raf = 0;
}

function globeUpdateData() {
  const nodes = scopedNodes(state.nodes || []);
  const perCountry = new Map();
  const markers = [];
  let unplaced = 0;
  for (const n of nodes) {
    const code = str(n.country).toUpperCase();
    const pos = COUNTRY_POS.get(code);
    if (!pos) { unplaced++; continue; }
    const idx = perCountry.get(code) || 0;
    perCountry.set(code, idx + 1);
    const ang = idx * 2.39996;
    const dist = Math.min(2.4, 0.95 * Math.sqrt(idx));
    const lat = clamp(pos[0] + dist * Math.cos(ang) * 0.72, -82, 84);
    const lon = pos[1] + dist * Math.sin(ang) / Math.max(0.4, Math.cos(pos[0] * Math.PI / 180));
    const hash = [...String(n.id)].reduce((s, c) => s + c.charCodeAt(0), 0);
    markers.push({ id: n.id, name: str(n.name) || "未命名节点", code, online: !!n.online, lat, lon, phase: (hash % 100) / 100 });
  }
  globe.markers = markers;
  const online = nodes.filter((n) => n.online).length;
  const countries = perCountry.size;
  const sig = [nodes.length, online, countries, unplaced, state.group, state.continent, globe.view].join("|");
  if (sig !== globe.statsSig) {
    globe.statsSig = sig;
    const parts = [];
    const lg = (cls, text) => {
      const s = el("span", "lg " + cls);
      s.append(el("i"), document.createTextNode(text));
      return s;
    };
    parts.push(lg("lg-on", "在线 " + online), lg("lg-off", "离线 " + (nodes.length - online)));
    parts.push(el("span", "", "覆盖 " + countries + " 个国家/地区" + (unplaced ? " · " + unplaced + " 台未标注地区" : "")));
    els.globeStats.replaceChildren(...parts);
    els.globeOverlay.setAttribute("aria-label", globe.view === "flat"
      ? "平面世界地图：共 " + nodes.length + " 个节点，在线 " + online + " 个，覆盖 " + countries +
        " 个国家/地区。点击光点查看节点详情。"
      : "3D 地球仪：共 " + nodes.length + " 个节点，在线 " + online + " 个，覆盖 " + countries +
        " 个国家/地区。可拖拽旋转，点击光点查看节点详情。");
  }
}

function renderGlobePanel() {
  const showGlobe = !!(state.config.show_globe && state.nodes);
  els.globePanel.hidden = !showGlobe;
  const showSummary = !els.summary.hidden;
  els.hero.hidden = !(showGlobe || showSummary);
  els.hero.dataset.layout = showGlobe && showSummary ? "both" : showGlobe ? "globe" : "summary";
  globe.visible = showGlobe;
  if (showGlobe) {
    if (!storedGlobeView && ["globe", "flat"].includes(state.config.globe_view)
        && globe.view !== state.config.globe_view) setGlobeView(state.config.globe_view, false);
    globeAccentColors();
    globeUpdateData();
    globeResize();
    globeStart();
    if (!globe.raf) globeDraw(performance.now());
  } else {
    globeStop();
    els.globeTip.hidden = true;
  }
}

/* 地球仪交互：拖拽旋转（带惯性）、悬停提示、点击开详情 */
function globeHit(x, y, radius) {
  let best = null, bestD = radius;
  for (const p of globe.screen) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}
function globeShowTip(p) {
  const tip = els.globeTip;
  tip.replaceChildren(
    el("b", "", p.m.name),
    el("span", "tip-sub", countryLabel(p.m.code) + " · " + (p.m.online ? "在线" : "离线")),
  );
  tip.hidden = false;
  tip.style.left = clamp(p.x, 70, Math.max(70, globe.w - 70)) + "px";
  tip.style.top = Math.max(46, p.y) + "px";
}
(function globeBind() {
  const stage = els.globeStage;
  const overlay = els.globeOverlay;
  let drag = null;
  const pos = (e) => {
    const rect = stage.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  overlay.addEventListener("pointerdown", (e) => {
    const p = pos(e);
    drag = { x: p.x, y: p.y, lon: globe.lon, tilt: globe.tilt, moved: 0, t: performance.now(), lastX: p.x, lastT: performance.now() };
    globe.dragging = true;
    globe.vel = 0;
    overlay.setPointerCapture?.(e.pointerId);
    els.globeTip.hidden = true;
  });
  overlay.addEventListener("pointermove", (e) => {
    const p = pos(e);
    if (drag && globe.view === "flat") {
      drag.moved = Math.max(drag.moved, Math.hypot(p.x - drag.x, p.y - drag.y));
      return;
    }
    if (drag) {
      const R = Math.max(60, Math.min(globe.w, globe.h) * 0.425);
      const dx = p.x - drag.x, dy = p.y - drag.y;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      globe.lon = drag.lon - dx / R;
      globe.tilt = clamp(drag.tilt + dy / R * 0.75, -1.05, 1.05);
      const now = performance.now();
      if (now > drag.lastT) globe.vel = -(p.x - drag.lastX) / R / ((now - drag.lastT) / 1000);
      drag.lastX = p.x; drag.lastT = now;
      if (!globe.raf) globeDraw(now);
      return;
    }
    if (e.pointerType === "touch") return;
    const hit = globeHit(p.x, p.y, 16);
    overlay.classList.toggle("is-point", !!hit);
    if (hit) globeShowTip(hit); else els.globeTip.hidden = true;
  });
  const endDrag = (e) => {
    if (!drag) return;
    const wasDrag = drag.moved > 6;
    drag = null;
    globe.dragging = false;
    if (globe.reduced.matches) globe.vel = 0;
    globe.vel = clamp(globe.vel, -2.2, 2.2);
    if (!wasDrag) {
      const p = pos(e);
      const hit = globeHit(p.x, p.y, e.pointerType === "touch" ? 24 : 16);
      if (hit) { els.globeTip.hidden = true; openDetail(hit.m.id); }
    }
    globeStart();
  };
  overlay.addEventListener("pointerup", endDrag);
  overlay.addEventListener("pointercancel", () => { drag = null; globe.dragging = false; globe.vel = 0; });
  stage.addEventListener("pointerenter", () => { globe.hover = true; });
  stage.addEventListener("pointerleave", () => {
    globe.hover = false;
    els.globeTip.hidden = true;
    overlay.classList.remove("is-point");
  });
  overlay.addEventListener("focus", () => { globe.hover = true; });
  overlay.addEventListener("blur", () => { globe.hover = false; });
  overlay.addEventListener("keydown", (e) => {
    if (globe.view === "flat") return;
    const step = 0.11;
    if (e.key === "ArrowLeft") globe.lon += step;
    else if (e.key === "ArrowRight") globe.lon -= step;
    else if (e.key === "ArrowUp") globe.tilt = clamp(globe.tilt + step * 0.7, -1.05, 1.05);
    else if (e.key === "ArrowDown") globe.tilt = clamp(globe.tilt - step * 0.7, -1.05, 1.05);
    else return;
    e.preventDefault();
    globeDraw(performance.now());
  });
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => { if (globe.visible) { globeResize(); globeDraw(performance.now()); } }).observe(stage);
  }
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      globe.inView = entries[0].isIntersecting;
      if (globe.inView) globeStart(); else globeStop();
    }, { threshold: 0.04 }).observe(els.globePanel);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) globeStop(); else globeStart();
  });
  els.viewGlobeBtn.addEventListener("click", () => setGlobeView("globe", true));
  els.viewFlatBtn.addEventListener("click", () => setGlobeView("flat", true));
  globeAccentColors();
  globeInitGl();
  loadFlatMask();
  setGlobeView(globe.view, false);
  globeSyncFallback();
  modeChangeHook = () => {
    globeAccentColors();
    globe.flatBaseKey = "";
    if (globe.visible) globeDraw(performance.now());
  };
})();

/* ---------- 详情与 Canvas 曲线 ---------- */
/* 白天浅底上曲线色加深，保证对比度 */
const palette = () => document.documentElement.dataset.mode === "light"
  ? ["#0284c7", "#c026d3", "#059669", "#d97706", "#6366f1", "#e11d48"]
  : ["#22d3ee", "#e879f9", "#34d399", "#fbbf24", "#818cf8", "#fb7185"];
function historyWindows() {
  const days = clamp(Math.floor(num(state.me?.history_days) ?? 7), 1, 365);
  const whole = days * 24;
  const wins = [1, 6, 24, 168, 720, 2160].filter((h) => h * 1.25 <= whole);
  wins.push(whole);
  return [...new Set(wins)].map((hours) => ({ hours, label: hours < 24 ? hours + " 小时" : hours === 8760 ? "1 年" : (hours / 24) + " 天" }));
}
function drawChart(canvas, series, yFmt, fixedMax) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim() || "#888";
  const padL = 58, padR = 10, padT = 10, padB = 24;
  const iw = w - padL - padR, ih = h - padT - padB;
  const all = series.flatMap((s) => s.points);
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y).filter((v) => num(v) != null);
  ctx.font = "11px " + getComputedStyle(document.body).fontFamily;
  if (!xs.length || !ys.length) {
    ctx.fillStyle = muted; ctx.textAlign = "center";
    ctx.fillText("这段时间没有数据", w / 2, h / 2);
    return;
  }
  const x0 = Math.min(...xs), x1 = Math.max(...xs) === x0 ? x0 + 1 : Math.max(...xs);
  let yMax = fixedMax || Math.max(...ys) * 1.15 || 1;
  if (!fixedMax && yMax <= 0) yMax = 1;
  ctx.strokeStyle = "rgba(140,150,190,.28)"; ctx.fillStyle = muted; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padT + ih - ih * i / 4;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.textAlign = "right"; ctx.fillText(yFmt(yMax * i / 4), padL - 7, y + 4);
  }
  ctx.textAlign = "center";
  const fmtT = (t) => {
    const d = new Date(t);
    return x1 - x0 > 36 * 3600e3
      ? (d.getMonth() + 1) + "/" + d.getDate()
      : String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  };
  for (let i = 0; i <= 3; i++) {
    const t = x0 + (x1 - x0) * i / 3;
    ctx.fillText(fmtT(t), padL + iw * i / 3, h - 7);
  }
  for (const s of series) {
    ctx.strokeStyle = s.color; ctx.lineWidth = 1.8; ctx.lineJoin = "round";
    ctx.beginPath();
    let pen = false;
    for (const p of s.points) {
      if (num(p.y) == null) { pen = false; continue; }
      const x = padL + (p.x - x0) / (x1 - x0) * iw;
      const y = padT + ih - clamp(p.y / yMax, 0, 1) * ih;
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
    /* 面积填充（仅第一条，避免糊成一团） */
    if (s === series[0] && series.length <= 2) {
      ctx.lineTo(padL + iw, padT + ih); ctx.lineTo(padL, padT + ih); ctx.closePath();
      ctx.fillStyle = s.color + "22"; ctx.fill();
    }
  }
}
function chartBox(title, series, yFmt, fixedMax, note) {
  const box = el("div", "chart-box");
  box.append(el("h3", "", title));
  const legend = el("div", "chart-legend");
  for (const s of series) {
    const item = el("span");
    const sw = el("span", "sw"); sw.style.background = s.color;
    item.append(sw, document.createTextNode(s.name + (s.suffix ? " · " + s.suffix : "")));
    legend.append(item);
  }
  box.append(legend);
  const canvas = el("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", title + "历史曲线：" + series.map((s) => s.name).join("、"));
  box.append(canvas);
  if (note) box.append(el("p", "chart-note", note));
  requestAnimationFrame(() => drawChart(canvas, series, yFmt, fixedMax));
  return box;
}
function detailCells(n) {
  const m = n.metrics;
  const cells = [];
  const add = (k, v) => { if (v !== "" && v != null) cells.push([k, v]); };
  add("状态", n.online ? (m ? "在线" : "已连接，等待上报") : offlineLabel(n));
  add("地区", countryLabel(n.country));
  add("分组", str(n.group));
  add("系统", [str(n.os), str(n.arch), str(n.virt)].filter(Boolean).join(" · "));
  add("内核", str(n.kernel));
  add("CPU", [str(n.cpu_name), num(n.cpu_cores) ? n.cpu_cores + " 核" : ""].filter(Boolean).join(" · "));
  if (m) {
    add("CPU 占用", fmtPct(m.cpu));
    add("负载 1/5/15 分", m.load.map((v) => v.toFixed(2)).join(" / "));
    add("内存", bytes(m.mem_used) + " / " + bytes(m.mem_total) + "（" + fmtPct(pct(m.mem_used, m.mem_total)) + "）");
    if (m.swap_total > 0) add("Swap", bytes(m.swap_used) + " / " + bytes(m.swap_total));
    add("磁盘", bytes(m.disk_used) + " / " + bytes(m.disk_total) + "（" + fmtPct(pct(m.disk_used, m.disk_total)) + "）");
    add("实时速率", "↓ " + rate(m.net_rx) + "  ↑ " + rate(m.net_tx));
    add("连接 / 进程", "TCP " + m.tcp + " · UDP " + m.udp + " · 进程 " + m.procs);
    add("运行时间", duration(m.uptime));
  }
  add("今日流量", bytes(dayTraffic(n), trafficBase(n)));
  add("本月流量", bytes(monthUsed(n), trafficBase(n)) + (num(n.traffic_limit) > 0 ? " / " + bytes(n.traffic_limit, trafficBase(n)) : ""));
  add("累计流量", bytes(totalTraffic(n), trafficBase(n)));
  if (num(n.traffic_reset_day) > 0) add("流量重置日", "每月 " + n.traffic_reset_day + " 日");
  if (state.config.show_price) {
    add("价格", [money(n.price, n.currency), cycleLabel(n.billing_cycle)].filter(Boolean).join(" / "));
    add("到期", expiryLabel(n)?.text || "");
  }
  add("Agent 版本", str(n.agent_version));
  add("公开备注", str(n.public_remark));
  /* 以下字段匿名接口不返回，只有站长登录时才有 */
  add("主机名（管理员可见）", str(n.hostname));
  add("地址（管理员可见）", str(n.ip));
  add("私有备注（管理员可见）", str(n.remark));
  const grid = el("div", "detail-grid");
  for (const [k, v] of cells) {
    const c = el("div", "dcell");
    c.append(el("div", "k", k), el("div", "v", v));
    grid.append(c);
  }
  return grid;
}
async function loadDetailHistory(n) {
  const body = els.detailBody;
  const old = body.querySelector(".history");
  if (old) old.remove();
  const wrap = el("div", "history");
  wrap.append(el("p", "chart-note", "正在加载历史曲线…"));
  body.append(wrap);
  try {
    const hours = state.detailHours;
    const h = DEMO ? demoHistory(n, hours)
      : await api("/api/nodes/" + encodeURIComponent(n.id) + "/metrics?hours=" + hours + "&points=360");
    if (state.detailId !== n.id || !els.detail.open) return;
    wrap.replaceChildren();
    const rows = Array.isArray(h.metrics) ? h.metrics : [];
    const memTotal = num(n.mem_total) || num(n.metrics?.mem_total) || 0;
    const diskTotal = num(n.disk_total) || num(n.metrics?.disk_total) || 0;
    wrap.append(
      chartBox("CPU 与内存", [
        { name: "CPU", color: palette()[0], points: rows.map((r) => ({ x: r.ts * 1000, y: num(r.cpu) })) },
        { name: "内存", color: palette()[1], points: rows.map((r) => ({ x: r.ts * 1000, y: pct(r.mem_used, memTotal) })) },
        { name: "磁盘", color: palette()[2], points: rows.map((r) => ({ x: r.ts * 1000, y: pct(r.disk_used, diskTotal) })) },
      ], (v) => Math.round(v) + "%", 100),
      chartBox("网络速率", [
        { name: "下行", color: palette()[0], points: rows.map((r) => ({ x: r.ts * 1000, y: num(r.net_rx) })) },
        { name: "上行", color: palette()[3], points: rows.map((r) => ({ x: r.ts * 1000, y: num(r.net_tx) })) },
      ], (v) => bytes(v) + "/s"),
    );
    const ping = Array.isArray(h.ping) ? h.ping : [];
    const probes = h.probes && typeof h.probes === "object" ? h.probes : {};
    const loss = h.loss && typeof h.loss === "object" ? h.loss : {};
    const ids = [...new Set(ping.map((p) => String(p.task_id)))];
    if (ids.length) {
      wrap.append(chartBox("延迟", ids.map((id, i) => {
        const mine = ping.filter((p) => String(p.task_id) === id);
        const last = mine[mine.length - 1];
        const lossPct = num(loss[id]) != null ? loss[id] * 100 : null;
        return {
          name: str(probes[id]) || "探测 " + id, color: palette()[i % palette().length],
          suffix: (num(last?.latency) != null ? Math.round(last.latency) + " ms" : "超时") + (lossPct > 0 ? "，丢包 " + lossPct.toFixed(1) + "%" : ""),
          points: mine.map((p) => ({ x: p.ts * 1000, y: num(p.latency) })),
        };
      }), (v) => Math.round(v) + " ms", null, "曲线断开处为探测超时。"));
    } else {
      wrap.append(el("p", "chart-note", "暂无延迟记录：在 Hub 后台「延迟」里添加监控后，这里会显示各探测点的延迟与丢包。"));
    }
    if (DEMO) wrap.append(el("p", "chart-note", "演示数据：以上曲线由本地模拟生成。"));
  } catch (e) {
    if (state.detailId !== n.id) return;
    wrap.replaceChildren(el("p", "chart-note", "历史曲线加载失败：" + (e.message || e)));
  }
}
function openDetail(id) {
  const n = (state.nodes || []).find((x) => String(x.id) === String(id));
  if (!n) return;
  state.detailId = n.id;
  els.detailTitle.textContent = str(n.name) || "节点详情";
  els.detailSub.textContent = [countryLabel(n.country), str(n.group), n.online ? "在线" : offlineLabel(n)].filter(Boolean).join("  ·  ");
  els.detailBody.replaceChildren(detailCells(n));
  const range = el("div", "range-row");
  range.append(el("span", "lbl", "历史范围"));
  for (const w of historyWindows()) {
    const b = el("button", "chip" + (state.detailHours === w.hours ? " is-on" : ""), w.label);
    b.type = "button";
    b.addEventListener("click", () => { state.detailHours = w.hours; openDetail(id); });
    range.append(b);
  }
  els.detailBody.append(range);
  if (!els.detail.open) els.detail.showModal();
  loadDetailHistory(n);
}
els.detailClose.addEventListener("click", () => els.detail.close());
els.detail.addEventListener("click", (e) => { if (e.target === els.detail) els.detail.close(); });
els.detail.addEventListener("close", () => { state.detailId = null; });

/* ---------- 演示模式（仅 ?demo=1，界面有明确标注） ---------- */
const GiB = 1024 ** 3;
function demoNode(id, name, country, group, os, cores, memGiB, diskGiB, seed, extra) {
  const m = {
    uptime: 86400 * (3 + seed * 7) + 3600 * seed, cpu: 12 + seed * 6,
    load: [0.4 + seed * 0.2, 0.35 + seed * 0.15, 0.3 + seed * 0.1],
    mem_total: memGiB * GiB, mem_used: memGiB * GiB * (0.35 + seed * 0.07),
    swap_total: GiB, swap_used: GiB * 0.08,
    disk_total: diskGiB * GiB, disk_used: diskGiB * GiB * (0.3 + seed * 0.06),
    net_rx: (2 + seed * 3.5) * 1024 ** 2, net_tx: (1 + seed * 1.8) * 1024 ** 2,
    total_rx: (180 + seed * 240) * GiB, total_tx: (140 + seed * 190) * GiB,
    month_rx: (40 + seed * 55) * GiB, month_tx: (32 + seed * 44) * GiB,
    tcp: 40 + seed * 23, udp: 6 + seed * 3, procs: 90 + seed * 31,
  };
  return {
    id, name, country, group, os, arch: "x86_64", virt: "kvm", kernel: "6.8.0-demo",
    cpu_name: "Demo CPU " + cores + "-Core", cpu_cores: cores,
    mem_total: m.mem_total, disk_total: m.disk_total, agent_version: "demo",
    online: true, public: true, public_remark: "", last_seen_ago: 2,
    price: 0, currency: "CNY", billing_cycle: "monthly", expires_in: 40 + seed * 23,
    traffic_limit: 0, traffic_base: 1024, traffic_reset_day: 1,
    total_rx: m.total_rx, total_tx: m.total_tx, month_rx: m.month_rx, month_tx: m.month_tx,
    month_used: m.month_rx + m.month_tx, day_rx: 2.4 * GiB, day_tx: 1.9 * GiB,
    metrics: m, _seed: seed, ...extra,
  };
}
function demoFleet() {
  const list = [
    demoNode(1, "东京 · 极光一号", "JP", "主力节点", "Debian 12", 4, 8, 120, 1, { price: 68, public_remark: "演示备注 · 重要业务" }),
    demoNode(2, "新加坡 · 海峡", "SG", "备用线路", "Ubuntu 24.04", 2, 4, 80, 2, { price: 45, traffic_limit: 1024 * GiB }),
    demoNode(3, "法兰克福 · 莱茵", "DE", "主力节点", "Debian 12", 8, 16, 240, 3, { price: 12, currency: "EUR", billing_cycle: "yearly" }),
    demoNode(4, "洛杉矶 · 太平洋", "US", "主力节点", "Rocky Linux 9", 4, 8, 160, 4, { price: 9.9, currency: "USD", expires_in: 5 }),
    demoNode(5, "香港 · 维港", "HK", "备用线路", "Alpine Linux", 1, 2, 40, 5, { price: 88 }),
    demoNode(6, "伦敦 · 泰晤士（离线示例）", "GB", "演示分组", "Ubuntu 22.04", 2, 4, 60, 6,
      { online: false, metrics: null, last_seen_ago: 5400, price: 6, currency: "GBP" }),
  ];
  return list;
}
function demoTick() {
  const t = Date.now() / 1000;
  for (const n of state.nodes || []) {
    if (!n.metrics) continue;
    const s = n._seed || 1;
    n.metrics.cpu = clamp(26 + 20 * Math.sin(t / 17 + s * 1.7) + 8 * Math.sin(t / 5 + s), 2, 96);
    n.metrics.net_rx = Math.max(0.2, 6 + 5 * Math.sin(t / 11 + s * 2.3)) * 1024 ** 2 * (0.6 + s * 0.25);
    n.metrics.net_tx = Math.max(0.1, 3.5 + 3 * Math.sin(t / 13 + s)) * 1024 ** 2 * (0.6 + s * 0.2);
    n.metrics.mem_used = n.metrics.mem_total * clamp(0.48 + 0.12 * Math.sin(t / 47 + s), 0.1, 0.95);
    n.metrics.uptime += 2;
    n.metrics.load = n.metrics.load.map((v, i) => Math.max(0.02, v + Math.sin(t / 19 + s + i) * 0.03));
  }
  render();
}
function demoHistory(n, hours) {
  const points = Math.min(360, Math.max(180, hours * 6));
  const now = Math.floor(Date.now() / 1000);
  const span = hours * 3600;
  const s = n._seed || 1;
  const metrics = [], ping = [];
  const probes = { 1: "上海电信", 2: "广东移动", 3: "北京联通" };
  for (let i = 0; i < points; i++) {
    const ts = now - span + Math.floor(span * i / (points - 1));
    const ph = i / points * Math.PI * 6 + s;
    metrics.push({
      ts, cpu: clamp(30 + 22 * Math.sin(ph) + 6 * Math.sin(ph * 3.1), 1, 98),
      mem_used: (n.mem_total || 4 * GiB) * clamp(0.5 + 0.13 * Math.sin(ph * 0.6), 0.1, 0.95),
      disk_used: (n.disk_total || 80 * GiB) * 0.45,
      net_rx: Math.max(0.1, 7 + 6 * Math.sin(ph * 1.3)) * 1024 ** 2,
      net_tx: Math.max(0.1, 4 + 3.4 * Math.cos(ph * 1.1)) * 1024 ** 2,
    });
    for (let k = 1; k <= 3; k++) {
      const timeout = (i + k * 37) % 89 === 0;
      ping.push({ task_id: k, ts, latency: timeout ? null : Math.round(28 + s * 14 + k * 17 + 9 * Math.sin(ph * 1.7 + k)) });
    }
  }
  return { metrics, ping, probes, loss: { 1: 0.004, 2: 0.011, 3: 0 } };
}

/* ---------- 实时连接：WebSocket 优先，轮询兜底 ---------- */
let socket = null, pollTimer = null, retryTimer = null, silentTimer = null, retryDelay = 3000, epoch = 0;
function receive(list) {
  state.nodes = normalizeNodes(list);
  showError(null);
  setConn("ok", DEMO ? "演示数据" : "实时连接");
  render();
}
async function fetchNodes() {
  const started = epoch;
  try {
    const data = await api("/api/nodes");
    if (started !== epoch) return;
    receive(data.nodes);
  } catch (e) {
    if (started !== epoch) return;
    if (e.status === 0 && socket?.readyState === WebSocket.OPEN) return;
    setConn("bad", "连接中断");
    showError(e.message + (state.nodes ? "（下方为上次成功获取的数据）" : ""));
    if (!state.nodes) {
      els.empty.hidden = false;
      els.emptyTitle.textContent = e.status === 401 ? "需要登录后查看" : "暂时拿不到数据";
      els.emptyText.textContent = e.message;
      els.resultMeta.textContent = "";
    }
  }
}
function startPoll() { if (!pollTimer) pollTimer = setInterval(fetchNodes, 5000); }
function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
function connectWs() {
  const gzip = typeof DecompressionStream === "function" ? "?gzip" : "";
  const url = (location.protocol === "https:" ? "wss" : "ws") + "://" + location.host + "/api/ws" + gzip;
  let ws;
  try { ws = new WebSocket(url); } catch { startPoll(); return; }
  socket = ws;
  const watch = () => {
    clearTimeout(silentTimer);
    silentTimer = setTimeout(() => { setConn("wait", "重新连接中"); resume(); }, 12000);
  };
  watch();
  let decoded = Promise.resolve();
  ws.onmessage = (event) => {
    decoded = decoded.then(async () => {
      const text = typeof event.data === "string" ? event.data
        : await new Response(event.data.stream().pipeThrough(new DecompressionStream("gzip"))).text();
      if (ws.readyState !== WebSocket.OPEN) return;
      const data = JSON.parse(text);
      retryDelay = 3000;
      watch();
      stopPoll();
      receive(data.nodes);
    }).catch(() => { /* 解不开的帧丢弃，静默计时会触发重连 */ });
  };
  ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
  ws.onclose = () => {
    clearTimeout(silentTimer);
    if (socket === ws) socket = null;
    if (document.hidden) return;
    setConn("wait", "轮询更新中");
    startPoll();
    retryTimer = setTimeout(connectWs, retryDelay);
    retryDelay = Math.min(retryDelay * 1.6, 30000);
  };
}
function pauseLive() {
  epoch++;
  if (socket) { socket.onclose = null; try { socket.close(); } catch { /* ignore */ } socket = null; }
  stopPoll();
  clearTimeout(retryTimer); clearTimeout(silentTimer);
}
function resume() {
  if (DEMO) return;
  pauseLive();
  fetchNodes();
  connectWs();
}
document.addEventListener("visibilitychange", () => {
  if (DEMO) return;
  if (document.hidden) pauseLive(); else resume();
});
els.retryBtn.addEventListener("click", resume);

/* ---------- 工具栏事件 ---------- */
els.search.addEventListener("input", () => { state.search = els.search.value; render(); });
document.querySelectorAll("[data-status]").forEach((b) => {
  b.addEventListener("click", () => {
    state.status = b.dataset.status;
    document.querySelectorAll("[data-status]").forEach((x) => {
      x.classList.toggle("is-on", x === b);
      x.setAttribute("aria-pressed", String(x === b));
    });
    render();
  });
});
if (state.sort === "latency") state.sort = "default"; /* v1.2.0 起卡片不再显示延迟，旧排序记忆回落默认 */
if ([...els.sort.options].some((o) => o.value === state.sort)) els.sort.value = state.sort;
els.sort.addEventListener("change", () => {
  state.sort = els.sort.value;
  localStorage.setItem(SHORT + ":sort", state.sort);
  render();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || "") && !els.detail.open) {
    e.preventDefault();
    els.search.focus();
  }
});

/* ---------- 启动 ---------- */
(async function init() {
  render();
  await Promise.all([loadConfig(), loadMe()]);
  render();
  if (DEMO) {
    state.nodes = demoFleet();
    setConn("ok", "演示数据");
    render();
    setInterval(() => { if (!document.hidden) demoTick(); }, 2000);
    const openId = params.get("node");
    if (openId) openDetail(openId);
    return;
  }
  resume();
})();
