"use strict";
/* Aurora Glass · 极光玻璃 —— 原生 JS，零依赖。
   数据接口（极简探针 Monitor hub，同源）：
     GET /api/me                          站点名 / 登录状态 / 历史保留天数
     GET /api/nodes                       节点列表与实时指标
     GET /api/nodes/{id}/metrics          历史指标与延迟记录
     GET /api/ws[?gzip]                   每 2 秒推送节点快照
     GET /api/themes/aurora-glass/config  站长在面板保存的主题设置
   所有服务端字符串一律用 textContent 渲染，不拼 innerHTML。 */
const SHORT = "aurora-glass";
const DEFAULTS = { color_mode: "auto", accent: "aurora", notice: "", show_summary: true, show_price: true, show_latency: true, footer: "" };
const params = new URLSearchParams(location.search);
const DEMO = params.get("demo") === "1";

const state = {
  config: { ...DEFAULTS }, me: null, nodes: null, error: null,
  search: "", status: "all", sort: localStorage.getItem(SHORT + ":sort") || "default",
  group: null, latency: new Map(), latencyAt: 0, latencyBusy: false,
  detailId: null, detailHours: 6, connected: false,
};
const $ = (id) => document.getElementById(id);
const els = {};
["siteName","siteSub","connBadge","connText","modeBtn","demoBanner","notice","errorBar","errorText","retryBtn",
 "summary","search","sort","groups","resultMeta","grid","empty","emptyTitle","emptyText","footerText",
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
const avgLatency = (id) => {
  const rows = (state.latency.get(String(id)) || []).filter((r) => num(r.latest) != null);
  return rows.length ? rows.reduce((s, r) => s + r.latest, 0) / rows.length : null;
};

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
  if (DEMO) { state.me = { site_name: "极光演示站", authed: false, public_page: true, history_days: 30 }; return; }
  try { state.me = await api("/api/me"); } catch { state.me = null; }
}

/* ---------- 亮暗模式 ---------- */
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyMode() {
  const pref = state.modeOverride || params.get("mode") || localStorage.getItem(SHORT + ":mode") || state.config.color_mode || "auto";
  const dark = pref === "dark" || (pref !== "light" && systemDark.matches);
  document.documentElement.dataset.mode = dark ? "dark" : "light";
  els.modeBtn.setAttribute("aria-label", dark ? "切换到浅色模式" : "切换到深色模式");
}
els.modeBtn.addEventListener("click", () => {
  const next = document.documentElement.dataset.mode === "dark" ? "light" : "dark";
  state.modeOverride = next;
  localStorage.setItem(SHORT + ":mode", next);
  applyMode();
});
systemDark.addEventListener?.("change", applyMode);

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
function groupNodes(nodes) {
  if (state.group === null) return nodes;
  return nodes.filter((n) => str(n.group) === state.group);
}
function renderSummary() {
  const show = state.config.show_summary && state.nodes;
  els.summary.hidden = !show;
  if (!show) return;
  const nodes = groupNodes(state.nodes);
  const online = nodes.filter((n) => n.online && n.metrics);
  const rx = online.reduce((s, n) => s + n.metrics.net_rx, 0);
  const tx = online.reduce((s, n) => s + n.metrics.net_tx, 0);
  const month = nodes.reduce((s, n) => s + monthUsed(n), 0);
  const day = nodes.reduce((s, n) => s + dayTraffic(n), 0);
  const total = nodes.reduce((s, n) => s + totalTraffic(n), 0);
  const busiest = online.slice().sort((a, b) => b.metrics.cpu - a.metrics.cpu)[0];
  const cards = [
    ["节点", nodes.filter((n) => n.online).length + " / " + nodes.length, "在线 / 全部" + (nodes.some((n) => !n.online) ? " · 离线 " + nodes.filter((n) => !n.online).length : "")],
    ["实时速率", "↓ " + rate(rx), "↑ " + rate(tx) + (busiest ? " · 最忙 " + str(busiest.name) + " CPU " + fmtPct(busiest.metrics.cpu) : "")],
    ["本月流量", bytes(month), "今日 " + bytes(day)],
    ["累计流量", bytes(total), "全部节点合计（1024 进制）"],
  ];
  els.summary.replaceChildren(...cards.map(([k, v, s]) => {
    const c = el("div", "stat glass");
    c.append(el("div", "k", k), el("div", "v", v), el("div", "s", s));
    return c;
  }));
}
function renderGroups() {
  const nodes = state.nodes || [];
  const groups = [...new Set(nodes.map((n) => str(n.group)).filter(Boolean))];
  const hasUngrouped = nodes.some((n) => !str(n.group));
  els.groups.hidden = groups.length === 0;
  if (!groups.length) { state.group = null; return; }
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
function visibleNodes() {
  let nodes = groupNodes(state.nodes || []);
  if (state.status === "online") nodes = nodes.filter((n) => n.online);
  if (state.status === "offline") nodes = nodes.filter((n) => !n.online);
  const q = state.search.trim().toLowerCase();
  if (q) nodes = nodes.filter((n) => [n.name, n.group, n.country, countryLabel(n.country), n.os, n.arch, n.virt, n.public_remark]
    .map(str).join(" ").toLowerCase().includes(q));
  const m = (n) => n.metrics;
  const by = {
    name: (a, b) => str(a.name).localeCompare(str(b.name), "zh-CN"),
    cpu: (a, b) => (m(b)?.cpu ?? -1) - (m(a)?.cpu ?? -1),
    mem: (a, b) => (pct(m(b)?.mem_used, m(b)?.mem_total) ?? -1) - (pct(m(a)?.mem_used, m(a)?.mem_total) ?? -1),
    disk: (a, b) => (pct(m(b)?.disk_used, m(b)?.disk_total) ?? -1) - (pct(m(a)?.disk_used, m(a)?.disk_total) ?? -1),
    traffic: (a, b) => monthUsed(b) - monthUsed(a),
    rate: (a, b) => ((m(b)?.net_rx || 0) + (m(b)?.net_tx || 0)) - ((m(a)?.net_rx || 0) + (m(a)?.net_tx || 0)),
    latency: (a, b) => (avgLatency(a.id) ?? Infinity) - (avgLatency(b.id) ?? Infinity),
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

  const lat = state.latency.get(String(n.id)) || [];
  if (state.config.show_latency && lat.length) {
    const row = el("div", "lat-row");
    for (const r of lat.slice(0, 3)) {
      const chip = el("span", "lat");
      chip.append(document.createTextNode(r.name + " "));
      chip.append(el("b", "", num(r.latest) != null ? Math.round(r.latest) + " ms" : "超时"));
      if (num(r.loss) > 0) chip.append(el("span", "loss", " 丢包 " + r.loss.toFixed(1) + "%"));
      row.append(chip);
    }
    card.append(row);
  }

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

  renderGroups();
  renderSummary();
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
    + (state.group === null ? "" : " · 分组「" + (state.group || "未分组") + "」");
  els.empty.hidden = nodes.length > 0;
  if (!nodes.length) {
    if (!state.nodes.length) { els.emptyTitle.textContent = "暂无节点"; els.emptyText.textContent = "Hub 还没有可公开显示的节点。登录后台添加节点后，这里会自动出现。"; }
    else { els.emptyTitle.textContent = "没有符合条件的节点"; els.emptyText.textContent = "换个关键词，或清除状态 / 分组筛选再试。"; }
  }
}

/* ---------- 延迟（卡片）：读最近 1 小时 ping 记录 ---------- */
function summarizePing(history) {
  const ping = Array.isArray(history?.ping) ? history.ping : [];
  const probes = history?.probes && typeof history.probes === "object" ? history.probes : {};
  const loss = history?.loss && typeof history.loss === "object" ? history.loss : {};
  const ids = [...new Set(ping.map((p) => String(p.task_id)))];
  return ids.map((id) => {
    const rows = ping.filter((p) => String(p.task_id) === id);
    const last = rows[rows.length - 1];
    const lossPct = num(loss[id]) != null ? loss[id] * 100
      : rows.length ? rows.filter((r) => num(r.latency) == null).length / rows.length * 100 : 0;
    return { id, name: str(probes[id]) || "探测 " + id, latest: num(last?.latency), loss: lossPct };
  });
}
async function refreshLatency() {
  if (!state.config.show_latency || !state.nodes || state.latencyBusy) return;
  if (Date.now() - state.latencyAt < 55000) return;
  state.latencyBusy = true;
  state.latencyAt = Date.now();
  try {
    const targets = state.nodes.filter((n) => n.online).slice(0, 30);
    let i = 0;
    const worker = async () => {
      while (i < targets.length) {
        const n = targets[i++];
        try {
          const h = DEMO ? demoHistory(n, 1) : await api("/api/nodes/" + encodeURIComponent(n.id) + "/metrics?hours=1&points=60&series=ping");
          state.latency.set(String(n.id), summarizePing(h));
        } catch { /* 单个节点延迟读不到不影响列表 */ }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    render();
  } finally { state.latencyBusy = false; }
}

/* ---------- 详情与 Canvas 曲线 ---------- */
const PALETTE = ["#22d3ee", "#e879f9", "#34d399", "#fbbf24", "#818cf8", "#fb7185"];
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
        { name: "CPU", color: PALETTE[0], points: rows.map((r) => ({ x: r.ts * 1000, y: num(r.cpu) })) },
        { name: "内存", color: PALETTE[1], points: rows.map((r) => ({ x: r.ts * 1000, y: pct(r.mem_used, memTotal) })) },
        { name: "磁盘", color: PALETTE[2], points: rows.map((r) => ({ x: r.ts * 1000, y: pct(r.disk_used, diskTotal) })) },
      ], (v) => Math.round(v) + "%", 100),
      chartBox("网络速率", [
        { name: "下行", color: PALETTE[0], points: rows.map((r) => ({ x: r.ts * 1000, y: num(r.net_rx) })) },
        { name: "上行", color: PALETTE[3], points: rows.map((r) => ({ x: r.ts * 1000, y: num(r.net_tx) })) },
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
          name: str(probes[id]) || "探测 " + id, color: PALETTE[i % PALETTE.length],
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
    demoNode(1, "东京 · 极光一号", "JP", "亚洲", "Debian 12", 4, 8, 120, 1, { price: 68, public_remark: "主力节点 · 演示" }),
    demoNode(2, "新加坡 · 海峡", "SG", "亚洲", "Ubuntu 24.04", 2, 4, 80, 2, { price: 45, traffic_limit: 1024 * GiB }),
    demoNode(3, "法兰克福 · 莱茵", "DE", "欧洲", "Debian 12", 8, 16, 240, 3, { price: 12, currency: "EUR", billing_cycle: "yearly" }),
    demoNode(4, "洛杉矶 · 太平洋", "US", "美洲", "Rocky Linux 9", 4, 8, 160, 4, { price: 9.9, currency: "USD", expires_in: 5 }),
    demoNode(5, "香港 · 维港", "HK", "亚洲", "Alpine Linux", 1, 2, 40, 5, { price: 88 }),
    demoNode(6, "伦敦 · 泰晤士（离线示例）", "GB", "欧洲", "Ubuntu 22.04", 2, 4, 60, 6,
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
  refreshLatency();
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
  applyMode();
  render();
  await Promise.all([loadConfig(), loadMe()]);
  applyMode();
  render();
  if (DEMO) {
    state.nodes = demoFleet();
    setConn("ok", "演示数据");
    render();
    refreshLatency();
    setInterval(() => { if (!document.hidden) demoTick(); }, 2000);
    setInterval(() => { state.latencyAt = 0; refreshLatency(); }, 60000);
    const openId = params.get("node");
    if (openId) openDetail(openId);
    return;
  }
  resume();
  setInterval(() => { if (!document.hidden) refreshLatency(); }, 60000);
})();
