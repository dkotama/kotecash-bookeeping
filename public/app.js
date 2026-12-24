/* =================================================================
   kotecash — frontend app
   Ported from the v3 mockup; mock data replaced by live API calls.
   ================================================================= */

var API_BASE = "";

// ── M (live data, shaped like the mockup) ────────────────────────
var M = {
  income: 0, expense: 0, net: 0, savingsRate: 0, dti: 0,
  wallets: [], creditCards: [], deposits: [], portfolios: [],
  cicilan: [], txns: [], networth: [], goals: [], earmarks: [],
  budgets: [], expenseCats: [], incomeCats: [],
  recurring: [], recurringWarnings: [], stats: null, statsPeriod: "", ledgerKindFilter: "",
  tags: [], tagStats: [], ledgerTagFilter: "",
  pairs: [], pairInbox: [], pairResult: null, debts: [], persons: [],
  categories: [], dashScope: "personal", statsScope: "personal", writeOffs: null,
};

var KIND_META = {
  income: { label: "Pemasukan", icon: "arrow-down-left" },
  expense: { label: "Pengeluaran", icon: "shopping-cart" },
  transfer: { label: "Transfer", icon: "arrow-left-right" },
  adjustment: { label: "Penyesuaian saldo", icon: "scale" },
  interest: { label: "Bunga bank", icon: "percent" },
  pair: { label: "Reimburse atau Langganan", icon: "repeat-2" },
  passthrough: { label: "Titipan", icon: "hand-coins" },
  debt: { label: "Utang atau Piutang", icon: "handshake" },
  card_payment: { label: "Bayar kartu kredit", icon: "credit-card" },
  cicilan_payment: { label: "Bayar cicilan", icon: "landmark" },
  investment: { label: "Investasi", icon: "piggy-bank" },
  uncategorized: { label: "? Belum jelas", icon: "circle-help" },
};

function kindMeta(kind) {
  return KIND_META[kind] || KIND_META.uncategorized;
}

// name/id resolution maps
var WMAP = {}, DMAP = {}, PMAP = {}, GMAP = {}, CATMAP = {};
var charts = {};
var currentPage = "dashboard";
var dashPeriod = "this_month";
var statsRange = "6";
var statsMonth = "this_month";

// ── fetch wrapper (cookie auth) ──────────────────────────────────
async function api(path, opts) {
  var res = await fetch(API_BASE + path, {
    method: (opts && opts.method) || "GET",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(opts && opts.headers || {}) },
    body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) { window.location.href = "/login"; throw new Error("unauth"); }
  var text = await res.text();
  var data = null;
  try { data = text ? JSON.parse(text) : null; } catch (parseErr) { data = null; }
  if (!res.ok) {
    var err = new Error((data && data.error) || ("Terjadi kesalahan (HTTP " + res.status + ")"));
    if (data && data.code) err.code = data.code;
    if (data && data.field) err.field = data.field;
    throw err;
  }
  return data;
}

// ── utilities ────────────────────────────────────────────────────
function fmt(n) { return Number(n || 0).toLocaleString("id-ID"); }
function pct(n) { return (Number(n || 0) * 100).toFixed(1) + "%"; }
function ordinal(n) {
  n = parseInt(n, 10) || 0;
  if (n % 100 >= 11 && n % 100 <= 13) return n + "th";
  return n + (["th", "st", "nd", "rd"][n % 10] || "th");
}
function humanizeDate(dateStr) {
  if (!dateStr) return "—";
  var d = new Date(dateStr + "T00:00:00");
  if (isNaN(d)) return dateStr;
  var now = new Date();
  var days = Math.round((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  var months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  var dayOrd = ordinal(d.getDate());
  var label = dayOrd + " " + months[d.getMonth()];
  if (days < 0) return days === -1 ? "yesterday (" + label + ")" : Math.abs(days) + " days ago (" + label + ")";
  if (days === 0) return "today (" + label + ")";
  if (days === 1) return "tomorrow (" + label + ")";
  if (days <= 7) return "in " + days + " days (" + label + ")";
  if (days <= 14) return "next week (" + label + ")";
  return "in " + Math.round(days / 7) + " weeks (" + label + ")";
}

function healthBadge(rate) {
  if (rate >= 0.3) return ["Outstanding", "bg-c-success text-white", "award"];
  if (rate >= 0.2) return ["Excellent", "bg-c-focus text-white", "star"];
  if (rate >= 0.1) return ["Good", "bg-c-warning text-white", "thumbs-up"];
  return ["Needs Improvement", "bg-c-danger text-white", "alert-triangle"];
}
function budgetBadge(actual, budget) {
  var ratio = budget > 0 ? actual / budget : 0;
  if (ratio > 1) return ["OVER", "badge-over", "alert-triangle"];
  if (ratio > 0.9) return ["ON TRACK", "badge-track", "check-circle"];
  return ["UNDER", "badge-under", "check-circle-2"];
}

// derived (use API-computed values + flat earmark list)
function walletBalance(name) {
  var w = M.wallets.find(function (x) { return x.name === name; });
  return w ? w.balance : 0;
}
function walletEarmarked(name) {
  return M.earmarks
    .filter(function (e) { return e.source === name && isWalletSource(name); })
    .reduce(function (s, e) { return s + e.amount; }, 0);
}
function isWalletSource(name) { return !!WMAP[name]; }
function walletFree(name) { return walletBalance(name) - walletEarmarked(name); }
function goalProgress(name) {
  return M.earmarks.filter(function (e) { return e.goal === name; })
    .reduce(function (s, e) { return s + e.amount; }, 0);
}

// ── hydrate M from API (all endpoints in parallel) ──────────────
async function loadAll() {
  WMAP = {}; DMAP = {}; PMAP = {}; GMAP = {}; CATMAP = {};
  if (!M.statsPeriod) M.statsPeriod = curMonth();
  try { await api("/api/recurring/sweep", { method: "POST" }); } catch (e) {}
  var statsUrl = M.statsPeriod === "all" ? "/api/stats?period=all" : "/api/stats?month=" + encodeURIComponent(M.statsPeriod);
  statsUrl += (statsUrl.indexOf("?") >= 0 ? "&" : "?") + "scope=" + encodeURIComponent(M.statsScope || "personal");
  var dashUrl = "/api/dashboard?period=" + dashPeriod + "&scope=" + encodeURIComponent(M.dashScope || "personal");
  var data = await Promise.all([
    api("/api/categories"), api("/api/wallets"), api("/api/credit-cards"),
    api("/api/deposits"), api("/api/portfolios"), api("/api/cicilan"),
    api("/api/goals"), api("/api/budgets"), api("/api/movements"),
    api(dashUrl), api("/api/net-worth"), api("/api/recurring"),
    api(statsUrl), api("/api/tags"), api("/api/stats/tags?period=all"),
    api("/api/recurring/warnings"), api("/api/pairs"), api("/api/pairs/inbox"),
    api("/api/debts"), api("/api/persons"),
  ]);
  var cats = data[0], wallets = data[1], ccs = data[2], deps = data[3],
    ports = data[4], cics = data[5], goals = data[6], buds = data[7],
    txns = data[8], dash = data[9], nw = data[10], recur = data[11],
    stats = data[12], tags = data[13], tagStats = data[14], warnings = data[15];
  var pairs = data[16], inbox = data[17], debts = data[18], persons = data[19];

  M.categories = cats;
  cats.forEach(function (c) { CATMAP[c.name] = c.id; });
  M.expenseCats = cats.filter(function (c) { return c.type === "expense"; }).map(function (c) { return c.name; });
  M.incomeCats = cats.filter(function (c) { return c.type === "income"; }).map(function (c) { return c.name; });

  M.wallets = wallets.map(function (w) {
    WMAP[w.name] = w.id;
    return { id: w.id, name: w.name, type: w.type, balance: w.balance, number: w.account_number, initial_balance: w.initial_balance, audit: w.audit || [], reconciliation: w.reconciliation, activity: w.activity };
  });

  M.creditCards = ccs.map(function (c) {
    return {
      id: c.id, name: c.name, limit: c.limit_amount, balance: c.balance,
      statementDay: c.statement_day, dueDay: c.due_day,
      minPayment: 0, minPaymentPct: c.min_payment_pct,
      interestRate: c.interest_rate, annualFee: c.annual_fee,
    };
  });

  M.deposits = deps.map(function (d) {
    DMAP[d.bank] = d.id;
    return { id: d.id, bank: d.bank, amount: d.amount, rate: d.rate, tenor: d.tenor_months, start: d.start_date, maturity: d.maturity_date, status: d.status };
  });

  M.portfolios = ports.map(function (p) {
    PMAP[p.name] = p.id;
    return { id: p.id, name: p.name, value: p.value };
  });

  M.cicilan = cics.map(function (c) {
    return { id: c.id, name: c.name, total: c.total_utang, sisa: c.sisa, monthly: c.monthly_payment, bunga: c.bunga_persen, start: c.start_date, due: c.due_date, status: c.status };
  });

  M.goals = goals.map(function (g) {
    GMAP[g.name] = g.id;
    return { id: g.id, name: g.name, target: g.target_amount, icon: g.icon };
  });

  // flat earmarks, resolving source names
  M.earmarks = [];
  goals.forEach(function (g) {
    (g.earmarks || []).forEach(function (e) {
      var src = resolveSourceName(e.source_type, e.source_id);
      M.earmarks.push({ id: e.id, goal: g.name, source: src, amount: e.amount, source_type: e.source_type, source_id: e.source_id });
    });
  });

  M.budgets = buds.map(function (b) {
    return { id: b.id, cat: b.category_name, budget: b.budget_amount, actual: b.actual };
  });

  M.txns = txns.map(function (t) {
    var k = t.kind || "uncategorized";
    var lbl = t.label || (t.category_id ? nameById(CATMAP, t.category_id) : kindMeta(k).label);
    return {
      id: t.id, date: t.date, cat: lbl, desc: t.description, amount: t.amount,
      method: t.payment_method, type: k, kind: k, label: lbl, status: t.status || "posted",
      category_id: t.category_id, src_kind: t.src_kind, src_id: t.src_id,
      dst_kind: t.dst_kind, dst_id: t.dst_id, recurring_id: t.recurring_id, tags: t.tags || [],
      pair_id: t.pair_id, debt_id: t.debt_id, scope: t.scope || null,
      effective_scope: t.effective_scope || ((t.scope === "sidejob") ? "sidejob" : "personal"),
    };
  });

  M.tags = (tags || []).map(function (t) {
    return { id: t.id, name: t.name, slug: t.slug, needs_review: t.needs_review, movement_count: t.movement_count || 0 };
  });
  M.tagStats = (tagStats && tagStats.tags) || [];
  M.recurringWarnings = (warnings && warnings.warnings) || [];

  M.pairs = pairs || [];
  M.pairInbox = (inbox && inbox.items) || [];
  M.debts = debts || [];
  M.persons = persons || [];

  M.stats = stats;
  M.income = dash.income; M.expense = dash.expense; M.net = dash.sisa;
  M.pairResult = dash.pairResult || { count: 0, total: 0, cuan: 0, boncos: 0, pairs: [] };
  M.writeOffs = dash.writeOffs || { count: 0, total: 0, items: [] };
  M.dashScope = dash.scope || "personal";
  M.statsScope = stats.scope || "personal";
  M.savingsRate = dash.savingsRate; M.dti = dash.dti;
  M._dashPeriodLabel = dash.periodLabel || dash.period;

  M.networth = (nw.snapshots || []).map(function (s) {
    return { month: s.month, assets: s.assets, liabilities: s.liabilities };
  });

  M.recurring = (recur || []).map(function (r) {
    return {
      id: r.id, frequency: r.frequency, amount: r.amount, description: r.description,
      category_id: r.category_id, day_of_month: r.day_of_month, month_of_year: r.month_of_year,
      weekday: r.weekday, next_run: (r.next_run || "").slice(0, 10), active: r.active,
      src_kind: r.src_kind, src_id: r.src_id, dst_kind: r.dst_kind, dst_id: r.dst_id,
      auto_post: r.auto_post || 0, kind: r.kind || null,
    };
  });
}

function nameById(map, id) {
  for (var k in map) if (String(map[k]) === String(id)) return k;
  return "?";
}
function resolveSourceName(type, id) {
  if (type === "wallet") { var w = M.wallets.find(function (x) { return x.id === id; }); return w ? w.name : "wallet"; }
  if (type === "deposit") { var d = M.deposits.find(function (x) { return x.id === id; }); return d ? d.bank : "deposit"; }
  if (type === "portfolio") { var p = M.portfolios.find(function (x) { return x.id === id; }); return p ? p.name : "portfolio"; }
  return "source";
}
function sourceTypeAndId(name) {
  if (WMAP[name]) return { source_type: "wallet", source_id: WMAP[name] };
  if (DMAP[name]) return { source_type: "deposit", source_id: DMAP[name] };
  if (PMAP[name]) return { source_type: "portfolio", source_id: PMAP[name] };
  return null;
}
function catId(name) { return CATMAP[name]; }

// ── router ───────────────────────────────────────────────────────
function pageFromUrl() {
  return new URLSearchParams(window.location.search).get("page") || "dashboard";
}

function navigate(id, push) {
  currentPage = id;
  if (push !== false) {
    var u = new URL(window.location.href);
    u.searchParams.set("page", id);
    window.history.pushState({ page: id }, "", u);
  }
  var c = document.getElementById("pageContent");
  if (!c) return;
  // destroy old charts
  Object.keys(charts).forEach(function (k) { try { charts[k].destroy(); } catch (e) {} delete charts[k]; });
  var html = renderPage(id);
  c.innerHTML = html;
  if (window.lucide) lucide.createIcons();
  if (id === "stats") initStatsCharts();
  if (id === "networth") initNetWorthChart();
  if (id === "scenarios") { initScenarioChart(); updateScenario(); }
  if (id === "account") loadAccountInfo();
  if (id === "api") loadTokens();
  // update sidebar/mobile active
  document.querySelectorAll("[data-page]").forEach(function (el) {
    el.classList.toggle("active", el.getAttribute("data-page") === id);
  });
  var moreBtn = document.getElementById("mobile-more-btn");
  if (moreBtn) moreBtn.classList.toggle("active", ["dashboard", "ledger", "stats", "cicilan"].indexOf(id) === -1);
  // close mobile "more" overlay if open
  var ov = document.getElementById("mobile-more-overlay");
  if (ov) ov.classList.add("hidden");
  window.scrollTo(0, 0);
}

// Intercept sidebar / mobile-nav links for in-place SPA navigation
document.addEventListener("click", function (e) {
  var a = e.target.closest("a[data-page]");
  if (!a) return;
  var id = a.getAttribute("data-page");
  if (!id || !renderPage(id)) return;
  e.preventDefault();
  navigate(id, true);
});
window.addEventListener("popstate", function (e) {
  var id = (e.state && e.state.page) || pageFromUrl();
  navigate(id, false);
});

function renderPage(id) {
  switch (id) {
    case "dashboard": return renderDashboard();
    case "ledger": return renderLedger();
    case "stats": return renderStats();
    case "categories": return renderCategories();
    case "tags": return renderTags();
    case "pairs": return renderPairs();
    case "debts": return renderDebts();
    case "budgets": return renderBudgets();
    case "cicilan": return renderCicilan();
    case "recurring": return renderRecurring();
    case "networth": return renderNetWorth();
    case "scenarios": return renderScenarios();
    case "creditcard": return renderCreditCard();
    case "assets": return renderAssets();
    case "wallets": return renderWallets();
    case "goals": return renderGoals();
    case "account": return renderAccount();
    case "api": return renderAPI();
    default: return "<p>Page not found.</p>";
  }
}

// ── modal ────────────────────────────────────────────────────────
function openModal(title, bodyHTML) {
  closeModal();
  var mask = document.createElement("div");
  mask.className = "modal-mask";
  mask.innerHTML =
    '<div class="modal-content">' +
      '<div class="flex items-center justify-between mb-4">' +
        '<h2 class="text-lg font-bold" style="color: var(--c-primary);">' + title + "</h2>" +
        '<button onclick="closeModal()" aria-label="Close" style="background:none;border:none;cursor:pointer;color:var(--c-sub);font-size:22px;line-height:1;">&times;</button>' +
      "</div>" + bodyHTML +
    "</div>";
  mask.addEventListener("click", function (e) { if (e.target === mask) closeModal(); });
  document.body.appendChild(mask);
}
function closeModal() {
  document.querySelectorAll(".modal-mask").forEach(function (m) { m.remove(); });
}
document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeModal(); });

// reload helper after a mutation
async function reload(toPage) {
  try { await loadAll(); } catch (e) { return; }
  navigate(toPage || currentPage);
}

async function switchDashPeriod(period) {
  dashPeriod = period;
  var c = document.getElementById("pageContent");
  if (!c) return;
  c.innerHTML = '<p style="color:var(--c-sub);padding:20px;">Loading…</p>';
  try {
    var dash = await api("/api/dashboard?period=" + period + "&scope=" + encodeURIComponent(M.dashScope || "personal"));
    M.income = dash.income; M.expense = dash.expense; M.net = dash.sisa;
    M.savingsRate = dash.savingsRate; M.dti = dash.dti;
    M.pairResult = dash.pairResult || { count: 0, total: 0, cuan: 0, boncos: 0, pairs: [] };
    M.writeOffs = dash.writeOffs || { count: 0, total: 0, items: [] };
    M._dashPeriodLabel = dash.periodLabel || period;
  } catch (e) { return; }
  navigate("dashboard", false);
}

async function setDashScope(scope) {
  M.dashScope = scope;
  await reload("dashboard");
}

async function setStatsScope(scope) {
  M.statsScope = scope;
  await reload("stats");
}

function changeStatsRange(range) {
  statsRange = range;
  navigate("stats", false);
}

function changeStatsMonth(month) {
  statsMonth = month;
  navigate("stats", false);
}

async function toast(msg, isErr) {
  var d = document.createElement("div");
  d.textContent = msg;
  d.style.cssText = "position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:" +
    (isErr ? "#C44B4B" : "#355872") + ";color:#fff;padding:10px 18px;border-radius:8px;font-size:13px;z-index:200;box-shadow:0 2px 8px rgba(53,88,114,0.10);";
  document.body.appendChild(d);
  setTimeout(function () { d.remove(); }, 2600);
}

/* =================================================================
   PAGE RENDERERS (ported from mockup)
   ================================================================= */

function renderDashboard() {
  if (M.income === 0 && M.expense === 0 && dashPeriod === "this_month") {
    setTimeout(function () { switchDashPeriod("last_month"); }, 10);
    return '<p style="color:var(--c-sub);padding:20px;">Loading snapshot…</p>';
  }

  var health = healthBadge(M.savingsRate);
  var dtiTier = M.dti < 0.3
    ? ["Healthy", "text-c-success"]
    : M.dti < 0.5 ? ["High", "text-c-warning"] : ["Critical", "text-c-danger"];

  var totalLiquid = M.wallets.reduce(function (s, w) { return s + walletBalance(w.name); }, 0);
  var totalCC = M.creditCards.reduce(function (s, c) { return s + c.balance; }, 0);
  var totalDep = M.deposits.reduce(function (s, d) { return s + d.amount; }, 0);
  var totalPorto = M.portfolios.reduce(function (s, p) { return s + p.value; }, 0);
  var totalAssets = totalDep + totalPorto;
  var totalCicilanSisa = M.cicilan.reduce(function (s, c) { return s + c.sisa; }, 0);
  var netWorth = totalLiquid + totalAssets - totalCC - totalCicilanSisa;
  var totalEarmarked = M.earmarks.reduce(function (s, e) { return s + e.amount; }, 0);
  var walletEarmarked = M.earmarks.filter(function (e) { return isWalletSource(e.source); })
    .reduce(function (s, e) { return s + e.amount; }, 0);
  var totalFree = totalLiquid - walletEarmarked;

  // Capped Budgets (max 3)
  var budgetsCapped = M.budgets.slice(0, 3);
  var budgetRows = budgetsCapped.map(function (b) {
    var pctUsed = b.budget > 0 ? b.actual / b.budget : 0;
    var st = budgetBadge(b.actual, b.budget);
    return (
      '<div class="card-row">' +
        '<span class="text-xs font-medium flex-shrink-0" style="color:var(--c-ink);width:64px;">' + b.cat + "</span>" +
        '<div class="flex-1 rounded-full h-1.5 min-w-[60px]" style="background:var(--c-bg);">' +
          '<div class="h-1.5 rounded-full" style="width:' + Math.min(pctUsed * 100, 100) + "%;background:" + (pctUsed > 1 ? "var(--c-danger)" : "var(--c-focus)") + ';"></div></div>' +
        '<span class="mono text-[11px] text-right flex-shrink-0" style="width:84px;">Rp' + fmt(b.actual) + "</span>" +
        '<span class="' + st[1] + ' flex items-center gap-1 flex-shrink-0" style="font-size:10px;"><i data-lucide="' + st[2] + '" class="w-3 h-3"></i> ' + st[0] + "</span>" +
      "</div>"
    );
  }).join("");

  var empty = '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">No data yet</span></div>';

  // Capped Recurring + Cicilan + CC (max 3 total)
  var combinedUpcoming = [];
  M.recurring.filter(function (r) { return r.active; }).forEach(function (r) {
    var freqLabel = { monthly: "Monthly", yearly: "Yearly", weekly: "Weekly", daily: "Daily" }[r.frequency] || r.frequency;
    combinedUpcoming.push({
      date: r.next_run || "9999-12-31",
      html: '<div class="card-row"><i data-lucide="repeat" class="w-3.5 h-3.5 flex-shrink-0" style="color:var(--c-sub);"></i><span class="text-xs font-medium flex-1" style="color:var(--c-ink);">' + esc(r.description || "(no description)") + ' <span style="color:var(--c-sub);font-weight:400;">' + freqLabel.toLowerCase() + ' · ' + humanizeDate(r.next_run) + '</span></span><span class="mono text-xs flex-shrink-0">Rp' + fmt(r.amount) + "</span></div>"
    });
  });
  M.cicilan.filter(function (c) { return c.status === "active"; }).forEach(function (c) {
    combinedUpcoming.push({
      date: c.due || "9999-12-31",
      html: '<div class="card-row"><i data-lucide="landmark" class="w-3.5 h-3.5 flex-shrink-0" style="color:var(--c-sub);"></i><span class="text-xs font-medium flex-1" style="color:var(--c-ink);">' + c.name + ' <span style="color:var(--c-sub);font-weight:400;">due ' + humanizeDate(c.due) + '</span></span><span class="mono text-xs flex-shrink-0">Rp' + fmt(c.monthly) + "/mo</span></div>"
    });
  });
  M.creditCards.forEach(function (c) {
    var dueDayStr = String(c.dueDay).padStart(2, "0");
    var now = new Date();
    var nextDueDate = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + dueDayStr;
    combinedUpcoming.push({
      date: nextDueDate,
      html: '<div class="card-row"><i data-lucide="credit-card" class="w-3.5 h-3.5 flex-shrink-0" style="color:var(--c-sub);"></i><span class="text-xs font-medium flex-1" style="color:var(--c-ink);">' + c.name + ' <span style="color:var(--c-sub);font-weight:400;">due day ' + c.dueDay + '</span></span><span class="mono text-xs flex-shrink-0 ' + (c.balance > 0 ? "text-c-danger" : "") + '">Rp' + fmt(c.balance) + "</span></div>"
    });
  });

  // sort soonest first
  combinedUpcoming.sort(function (a, b) { return a.date.localeCompare(b.date); });
  var upcomingRows = combinedUpcoming.slice(0, 3).map(function (x) { return x.html; }).join("") || empty;

  // Capped Goals (max 3, sorted by progress % desc)
  var goalsMapped = M.goals.map(function (g) {
    var prog = goalProgress(g.name);
    var pctD = g.target > 0 ? Math.min((prog / g.target * 100), 100) : 0;
    return { g: g, prog: prog, pctD: pctD };
  }).sort(function (a, b) { return b.pctD - a.pctD; });

  var goalCards = (goalsMapped.length ? goalsMapped.slice(0, 3).map(function (x) {
    var g = x.g, prog = x.prog, pctD = x.pctD;
    return '<div class="card p-3"><div class="flex items-center justify-between mb-1.5"><div class="flex items-center gap-1.5"><i data-lucide="' + (g.icon || "target") + '" class="w-3.5 h-3.5" style="color:var(--c-focus);"></i><span class="text-xs font-medium">' + g.name + '</span></div><span class="mono text-xs font-bold ' + (pctD >= 100 ? "text-c-success" : "text-c-primary") + '">' + pctD.toFixed(0) + "%</span></div>" +
      '<div style="height:4px;border-radius:2px;margin-bottom:1px;background:var(--c-bg);"><div style="height:4px;border-radius:2px;width:' + pctD + "%;background:" + (pctD >= 100 ? "var(--c-success)" : "var(--c-focus)") + ';"></div></div>' +
      '<div class="text-[9px]" style="color:var(--c-sub);">Rp' + fmt(prog) + " / Rp" + fmt(g.target) + "</div></div>";
  }).join("") : '<div class="text-xs" style="color:var(--c-sub);">No goals yet</div>');

  // period filter pills
  var periods = [
    { id: "this_month", label: "This Month" },
    { id: "last_month", label: "Last Month" },
    { id: "this_year", label: "This Year" },
    { id: "last_year", label: "Last Year" },
    { id: "all_time", label: "All Time" }
  ];
  var pillsHTML = '<div class="flex flex-wrap gap-1.5 my-3">' +
    periods.map(function (p) {
      var active = dashPeriod === p.id;
      return '<button onclick="switchDashPeriod(\'' + p.id + '\')" class="px-3 py-1 text-xs font-semibold rounded-custom transition-all duration-150 ' +
        (active ? 'bg-c-primary text-white' : 'text-c-sub bg-[rgba(53,88,114,0.04)] hover:bg-[rgba(53,88,114,0.08)]') + '">' + p.label + '</button>';
    }).join("") +
    "</div>";

  var scopeTabs = '<div class="flex gap-1.5 mb-3">' + ["personal", "sidejob"].map(function (sc) {
    var active = (M.dashScope || "personal") === sc;
    var lbl = sc === "sidejob" ? "Sidejob" : "Personal";
    return '<button onclick="setDashScope(\'' + sc + '\')" class="px-3 min-h-[44px] text-xs font-semibold rounded-custom ' +
      (active ? 'bg-c-primary text-white' : 'text-c-sub bg-[rgba(53,88,114,0.04)]') + '">' + lbl + '</button>';
  }).join("") + '</div>';
  var pr = M.pairResult || { count: 0, total: 0, cuan: 0, boncos: 0 };
  var prLabel = pr.total > 0 ? "Cuan Rp" + fmt(pr.total) : pr.total < 0 ? "Boncos Rp" + fmt(Math.abs(pr.total)) : "Rp0";
  var prColor = pr.total > 0 ? "text-c-success" : pr.total < 0 ? "text-c-danger" : "";
  var pairResultLine = '<div class="card p-3 mb-4 flex items-center justify-between gap-2 flex-wrap">' +
    '<div><div class="text-xs font-semibold" style="color:var(--c-ink);">Hasil pasangan</div>' +
    '<div class="text-[10px]" style="color:var(--c-sub);">' + pr.count + ' pasangan ditutup, bruto tidak dihitung</div></div>' +
    '<div class="mono text-sm font-bold ' + prColor + '">' + prLabel + '</div></div>';

  var showBudgets = dashPeriod === "this_month" || dashPeriod === "last_month";
  var periodInfoText = M._dashPeriodLabel ? "Showing " + M._dashPeriodLabel : "Your financial snapshot";
  if (dashPeriod === "last_month" && M.income === 0 && M.expense === 0) {
    // nothing in last month either, don't fallback further but don't show warning
  } else if (dashPeriod === "last_month" && new Date().getMonth() !== new Date(M.recurring[0]?.next_run || new Date()).getMonth()) {
    periodInfoText = "Showing Last Month — current month has no transactions yet";
  }

  return (
    '<div class="flex items-center justify-between flex-wrap gap-2"><h1 class="text-2xl font-bold" style="color:var(--c-primary);">Dashboard</h1></div>' +
    scopeTabs +
    pillsHTML +
    '<div class="mb-4"><p class="page-subtitle" style="margin-bottom:0;font-style:italic;">' + periodInfoText + '</p></div>' +
    '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">' +
      '<div onclick="navigate(\'ledger\', true)" style="cursor:pointer;" class="card p-4 min-w-0 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between"><span class="text-[10px] uppercase tracking-wide mb-1" style="color:var(--c-sub);">Income</span><i data-lucide="chevron-right" class="w-3.5 h-3.5" style="color:var(--c-sub);"></i></div><div class="text-base sm:text-lg font-bold mono break-words" style="color:var(--c-success);">Rp' + fmt(M.income) + '</div><div class="text-[11px] mt-0.5" style="color:var(--c-sub);">click to view ledger</div></div>' +
      '<div onclick="navigate(\'ledger\', true)" style="cursor:pointer;" class="card p-4 min-w-0 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between"><span class="text-[10px] uppercase tracking-wide mb-1" style="color:var(--c-sub);">Expense</span><i data-lucide="chevron-right" class="w-3.5 h-3.5" style="color:var(--c-sub);"></i></div><div class="text-base sm:text-lg font-bold mono break-words" style="color:var(--c-danger);">Rp' + fmt(M.expense) + '</div><div class="text-[11px] mt-0.5" style="color:var(--c-sub);">' + (M.income > 0 ? pct(M.expense / M.income) : "0%") + ' of income</div></div>' +
      '<div class="card p-4 min-w-0"><div class="text-[10px] uppercase tracking-wide mb-1" style="color:var(--c-sub);">Sisa</div><div class="text-base sm:text-lg font-bold mono break-words ' + (M.net >= 0 ? "text-c-success" : "text-c-danger") + '">' + (M.net < 0 ? "−" : "") + "Rp" + fmt(Math.abs(M.net)) + '</div><div class="text-[11px] mt-0.5" style="color:var(--c-sub);">income − expense</div></div>' +
    "</div>" +
    pairResultLine +
    '<div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">' +
      '<div onclick="navigate(\'wallets\', true)" style="cursor:pointer;" class="card p-4 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between gap-1.5 mb-2"><div class="flex items-center gap-1.5"><i data-lucide="wallet" class="w-3.5 h-3.5" style="color:var(--c-focus);"></i><span class="text-[10px] uppercase tracking-wide" style="color:var(--c-sub);">Liquid</span></div><i data-lucide="chevron-right" class="w-3 h-3" style="color:var(--c-sub);"></i></div><div class="text-lg font-bold mono ' + (totalLiquid >= 0 ? "text-c-success" : "text-c-danger") + '">Rp' + fmt(totalLiquid) + '</div><div class="text-[9px] mt-0.5" style="color:var(--c-sub);">' + M.wallets.length + ' wallets</div><div class="flex gap-2 mt-2 pt-2 text-[9px]" style="border-top:1px solid var(--c-border);"><div><span style="color:var(--c-sub);">Free </span><span class="mono font-medium ' + (totalFree >= 0 ? "text-c-success" : "text-c-danger") + '">Rp' + fmt(totalFree) + '</span></div><div><span style="color:var(--c-sub);">Earmarked </span><span class="mono font-medium" style="color:var(--c-focus);">Rp' + fmt(totalEarmarked) + "</span></div></div></div>" +
      '<div onclick="navigate(\'creditcard\', true)" style="cursor:pointer;" class="card p-4 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between gap-1.5 mb-2"><div class="flex items-center gap-1.5"><i data-lucide="credit-card" class="w-3.5 h-3.5" style="color:var(--c-danger);"></i><span class="text-[10px] uppercase tracking-wide" style="color:var(--c-sub);">CC Debt</span></div><i data-lucide="chevron-right" class="w-3 h-3" style="color:var(--c-sub);"></i></div><div class="text-lg font-bold mono" style="color:var(--c-danger);">Rp' + fmt(totalCC) + '</div><div class="text-[9px] mt-0.5" style="color:var(--c-sub);">' + M.creditCards.length + " cards</div></div>" +
      '<div onclick="navigate(\'assets\', true)" style="cursor:pointer;" class="card p-4 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between gap-1.5 mb-2"><div class="flex items-center gap-1.5"><i data-lucide="briefcase" class="w-3.5 h-3.5" style="color:var(--c-focus);"></i><span class="text-[10px] uppercase tracking-wide" style="color:var(--c-sub);">Assets</span></div><i data-lucide="chevron-right" class="w-3 h-3" style="color:var(--c-sub);"></i></div><div class="text-lg font-bold mono" style="color:var(--c-ink);">Rp' + fmt(totalAssets) + '</div><div class="text-[9px] mt-0.5" style="color:var(--c-sub);">deposits + portfolios</div></div>' +
      '<div onclick="navigate(\'networth\', true)" style="cursor:pointer;" class="card p-4 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between gap-1.5 mb-2"><div class="flex items-center gap-1.5"><i data-lucide="line-chart" class="w-3.5 h-3.5" style="color:var(--c-primary);"></i><span class="text-[10px] uppercase tracking-wide" style="color:var(--c-sub);">Net Worth</span></div><i data-lucide="chevron-right" class="w-3 h-3" style="color:var(--c-sub);"></i></div><div class="text-lg font-bold mono ' + (netWorth >= 0 ? "text-c-success" : "text-c-danger") + '">' + (netWorth < 0 ? "−" : "") + "Rp" + fmt(Math.abs(netWorth)) + '</div><div class="text-[9px] mt-0.5" style="color:var(--c-sub);">' + (netWorth >= 0 ? "positive" : "negative") + "</div></div>" +
    "</div>" +
    '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">' +
      '<div onclick="navigate(\'stats\', true)" style="cursor:pointer;" class="card p-4 min-w-0 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between gap-2 mb-2"><span class="text-[10px] uppercase tracking-wide" style="color:var(--c-sub);">Monthly Flow</span><span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold flex-shrink-0 ' + health[1] + '"><i data-lucide="' + health[2] + '" class="w-3 h-3"></i> ' + health[0] + '</span></div><div class="text-xl font-bold mono" style="color:var(--c-ink);">' + pct(M.savingsRate) + '</div><div class="text-[11px] mt-1" style="color:var(--c-sub);">' + (M.income > 0 ? pct(M.expense / M.income) : "0%") + " spent · Rp" + fmt(M.net) + " sisa</div></div>" +
      '<div onclick="navigate(\'cicilan\', true)" style="cursor:pointer;" class="card p-4 min-w-0 transition-all duration-150 hover:shadow-md hover:border-[rgba(53,88,114,0.2)]"><div class="flex items-center justify-between gap-2 mb-2"><span class="text-[10px] uppercase tracking-wide" style="color:var(--c-sub);">Debt-to-Income</span><span class="text-[10px] font-semibold flex-shrink-0 ' + dtiTier[1] + '">' + dtiTier[0] + '</span></div><div class="text-xl font-bold mono ' + dtiTier[1] + '">' + pct(M.dti) + '</div><div class="text-[11px] mt-1" style="color:var(--c-sub);">Rp' + fmt(M.cicilan.reduce(function (s, c) { return s + c.monthly; }, 0)) + "/mo debt payments</div></div>" +
    "</div>" +
    '<div class="flex items-center justify-between mb-2"><div class="section-title" style="margin:0;">Goals</div><a href="#" onclick="navigate(\'goals\', true); return false;" class="text-[11px] text-c-focus hover:underline font-semibold flex items-center gap-0.5">View all (' + M.goals.length + ') <i data-lucide="chevron-right" class="w-3 h-3"></i></a></div>' +
    '<div class="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">' + goalCards + "</div>" +
    (showBudgets ?
      '<div class="flex items-center justify-between mb-2"><div class="section-title" style="margin:0;">Budgets</div><a href="#" onclick="navigate(\'budgets\', true); return false;" class="text-[11px] text-c-focus hover:underline font-semibold flex items-center gap-0.5">View all (' + M.budgets.length + ') <i data-lucide="chevron-right" class="w-3 h-3"></i></a></div>' + budgetRows : ''
    ) +
    '<div class="flex items-center justify-between mb-2 mt-6"><div class="section-title" style="margin:0;">Recurring & Debt</div><a href="#" onclick="navigate(\'recurring\', true); return false;" class="text-[11px] text-c-focus hover:underline font-semibold flex items-center gap-0.5">View all <i data-lucide="chevron-right" class="w-3 h-3"></i></a></div>' + upcomingRows
  );
}

function openLedgerWithKind(kind) {
  M.ledgerKindFilter = kind || "";
  navigate("ledger");
}

function tagChipsHTML(tags, max) {
  if (!tags || !tags.length) return "";
  var list = max ? tags.slice(0, max) : tags;
  var html = list.map(function (tg) {
    return '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-medium max-w-[120px]" style="background:rgba(122,170,206,0.12);color:var(--c-primary);"><span class="truncate">' + esc(tg.name) + "</span></span>";
  }).join("");
  if (tags.length > list.length) {
    html += '<span class="text-[9px]" style="color:var(--c-sub);">+' + (tags.length - list.length) + "</span>";
  }
  return html;
}

function ledgerRowHTML(t) {
  var k = t.kind || "uncategorized";
  var km = kindMeta(k);
  var isIncome = k === "income" || k === "interest";
  var isExpense = k === "expense";
  var amt = (isIncome ? "+" : isExpense ? "−" : "") + " Rp" + fmt(t.amount);
  var amtColor = isIncome ? "text-[#4A8C6F]" : isExpense ? "text-[#C44B4B]" : "text-[#355872]";
  var lbl = t.label || km.label;
  var accountHint = t.src_kind === "credit_card" ? "Kartu Kredit" : (t.method || "");
  // Desktop: flat single-line row
  var desktop =
    '<div class="card-row ledger-row ledger-desktop">' +
      '<span class="mono text-[11px] flex-shrink-0" style="color:var(--c-sub);width:74px;">' + (t.date || "") + "</span>" +
      '<span class="inline-flex items-center gap-1.5 text-[11px] font-medium flex-shrink-0" style="width:140px;color:' + (k === "uncategorized" ? "var(--c-warning)" : "var(--c-ink)") + ';"><i data-lucide="' + km.icon + '" class="w-3.5 h-3.5 flex-shrink-0"></i><span class="truncate">' + esc(lbl) + "</span></span>" +
      '<span class="flex-1 min-w-0 flex items-center gap-1.5 overflow-hidden">' +
        '<span class="text-[11px] truncate" style="color:var(--c-sub);min-width:0;">' + esc(t.desc || "") + "</span>" +
        (t.tags && t.tags.length ? '<span class="flex items-center gap-1 flex-shrink-0">' + tagChipsHTML(t.tags, 2) + "</span>" : "") +
      "</span>" +
      '<span class="text-[10px] flex-shrink-0 hidden sm:inline" style="color:var(--c-sub);width:72px;">' + esc(accountHint) + "</span>" +
      '<span class="mono text-[11px] text-right flex-shrink-0 font-medium ' + amtColor + '" style="width:110px;">' + amt + "</span>" +
      '<span class="flex gap-1 flex-shrink-0">' +
        '<button class="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg" style="color:var(--c-sub);" onclick="editTransaction(' + t.id + ')" aria-label="Ubah"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>' +
        '<button class="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg" style="color:var(--c-sub);" onclick="deleteTransaction(' + t.id + ')" aria-label="Hapus"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>' +
      "</span>" +
    "</div>";
  // Mobile: 2-line stacked row
  var mobile =
    '<div class="card-row ledger-row ledger-mobile flex-col items-stretch gap-1">' +
      '<div class="flex items-start justify-between gap-2 min-w-0">' +
        '<span class="text-sm font-medium min-w-0 truncate" style="color:var(--c-ink);">' + esc(t.desc || lbl) + "</span>" +
        '<span class="mono text-sm font-semibold flex-shrink-0 ' + amtColor + '">' + amt + "</span>" +
      "</div>" +
      (t.tags && t.tags.length ? '<div class="flex flex-wrap gap-1 min-w-0">' + tagChipsHTML(t.tags, 4) + "</div>" : "") +
      '<div class="flex items-center gap-1.5 text-[11px] min-w-0" style="color:var(--c-sub);">' +
        '<i data-lucide="' + km.icon + '" class="w-3 h-3 flex-shrink-0"></i>' +
        '<span class="truncate">' + esc(lbl) + "</span>" +
        (accountHint ? '<span class="flex-shrink-0">·</span><span class="truncate">' + esc(accountHint) + "</span>" : "") +
        '<span class="flex-shrink-0">·</span><span class="mono flex-shrink-0">' + (t.date || "") + "</span>" +
        '<button class="ml-auto min-w-[44px] min-h-[44px] flex items-center justify-center flex-shrink-0" style="color:var(--c-sub);" onclick="toggleLedgerDropdown(this)" aria-label="Menu"><i data-lucide="ellipsis-vertical" class="w-4 h-4"></i></button>' +
      "</div>" +
      '<div class="ledger-dropdown" style="display:none;position:absolute;right:4px;top:38px;background:var(--c-card);border:1px solid var(--c-border);border-radius:var(--radius);box-shadow:0 4px 12px rgba(53,88,114,0.10);z-index:30;padding:4px;min-width:130px;">' +
        '<button class="flex items-center gap-2 w-full px-3 min-h-[44px] rounded text-xs hover:bg-[rgba(53,88,114,0.05)]" style="color:var(--c-ink);" onclick="editTransaction(' + t.id + ')"><i data-lucide="pencil" class="w-3.5 h-3.5"></i> Ubah</button>' +
        '<button class="flex items-center gap-2 w-full px-3 min-h-[44px] rounded text-xs hover:bg-[rgba(196,75,75,0.05)]" style="color:var(--c-danger);" onclick="deleteTransaction(' + t.id + ')"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Hapus</button>' +
      "</div>" +
    "</div>";
  return desktop + mobile;
}

function getFilteredLedgerTxns() {
  var qEl = document.getElementById("ledSearch");
  var catEl = document.getElementById("ledCat");
  var kindEl = document.getElementById("ledKind");
  var tagEl = document.getElementById("ledTag");
  var q = (qEl ? qEl.value : "").toLowerCase();
  var cat = catEl ? catEl.value : "";
  var kind = kindEl ? kindEl.value : (M.ledgerKindFilter || "");
  var tag = tagEl ? tagEl.value : (M.ledgerTagFilter || "");
  return M.txns.filter(function (t) {
    var tags = t.tags || [];
    var tagNames = tags.map(function (x) { return (x.name || "").toLowerCase(); }).join(" ");
    if (q && (t.desc || "").toLowerCase().indexOf(q) < 0 && (t.label || "").toLowerCase().indexOf(q) < 0 && tagNames.indexOf(q) < 0) return false;
    if (cat && t.label !== cat) return false;
    if (kind && t.kind !== kind) return false;
    if (tag && !tags.some(function (x) { return x.slug === tag || x.name === tag; })) return false;
    return true;
  });
}

function renderLedger() {
  var activeKind = M.ledgerKindFilter || "";
  var activeTag = M.ledgerTagFilter || "";
  var initialRows = M.txns.filter(function (t) {
    if (activeKind && t.kind !== activeKind) return false;
    if (activeTag && !(t.tags || []).some(function (x) { return x.slug === activeTag; })) return false;
    return true;
  }).map(ledgerRowHTML).join("");
  var cats = M.expenseCats.concat(M.incomeCats);
  var catOpts = cats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");
  var kindOpts = Object.keys(KIND_META).map(function (k) {
    return '<option value="' + k + '" ' + (activeKind === k ? "selected" : "") + ">" + esc(KIND_META[k].label) + "</option>";
  }).join("");
  var tagOpts = M.tags.map(function (tg) {
    return '<option value="' + esc(tg.slug) + '" ' + (activeTag === tg.slug ? "selected" : "") + ">" + esc(tg.name) + "</option>";
  }).join("");

  return (
    '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Buku Besar</h1>' +
    '<p class="page-subtitle">Lihat dan kelola semua gerakan uang</p>' +
    '<div class="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-4">' +
      '<div class="flex flex-col md:flex-row md:items-center gap-2 flex-1 min-w-0">' +
        '<input id="ledSearch" placeholder="Cari catatan atau tag..." class="input input-sm min-h-[44px] bg-white text-sm w-full min-w-0 md:flex-1 md:min-w-[150px] md:max-w-xs" style="border-color: var(--c-focus);" oninput="filterLedger()">' +
        '<div class="grid grid-cols-1 md:flex md:items-center gap-2 min-w-0 w-full md:w-auto">' +
          '<select id="ledCat" class="select select-sm min-h-[44px] bg-white text-sm w-full min-w-0 md:w-auto md:min-w-[145px]" style="border-color: var(--c-focus);" onchange="filterLedger()"><option value="">Semua Kategori</option>' + catOpts + "</select>" +
          '<select id="ledKind" class="select select-sm min-h-[44px] bg-white text-sm w-full min-w-0 md:w-auto md:min-w-[145px]" style="border-color: var(--c-focus);" onchange="M.ledgerKindFilter=this.value;filterLedger()"><option value="">Semua Jenis</option>' + kindOpts + "</select>" +
          '<select id="ledTag" class="select select-sm min-h-[44px] bg-white text-sm w-full min-w-0 md:w-auto md:min-w-[145px]" style="border-color: var(--c-focus);" onchange="M.ledgerTagFilter=this.value;filterLedger()"><option value="">Semua Tag</option>' + tagOpts + "</select>" +
        "</div>" +
      "</div>" +
      '<button class="btn-primary px-4 min-h-[44px] rounded-lg text-sm flex items-center justify-center gap-1.5 flex-shrink-0 w-full md:w-auto" onclick="showAddTransaction()"><i data-lucide="plus" class="w-4 h-4"></i> Tambah</button>' +
    "</div>" +
    '<div id="ledgerRows">' + (initialRows || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada gerakan</span></div>') + "</div>"
  );
}

function filterLedger() {
  var rows = getFilteredLedgerTxns();
  var html = rows.map(ledgerRowHTML).join("");
  document.getElementById("ledgerRows").innerHTML = html || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada gerakan</span></div>';
  if (window.lucide) lucide.createIcons();
}

function toggleLedgerDropdown(btn) {
  document.querySelectorAll(".ledger-dropdown").forEach(function (d) { if (d !== btn.parentElement.querySelector(".ledger-dropdown")) d.style.display = "none"; });
  var dd = btn.parentElement.querySelector(".ledger-dropdown");
  dd.style.display = dd.style.display === "none" ? "block" : "none";
}

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }

/* ── STATISTICS ── */
function availableMonthsForStats() {
  var set = {};
  set[curMonth()] = true;
  M.txns.forEach(function (t) {
    if (t.date && t.date.length >= 7) set[t.date.slice(0, 7)] = true;
  });
  return Object.keys(set).sort().reverse();
}

async function changeStatsPeriod(val) {
  M.statsPeriod = val;
  var url = val === "all" ? "/api/stats?period=all" : "/api/stats?month=" + encodeURIComponent(val);
  url += "&scope=" + encodeURIComponent(M.statsScope || "personal");
  try {
    M.stats = await api(url);
    navigate("stats", false);
  } catch (e) { toast(e.message, true); }
}

function renderStats() {
  var st = M.stats || { period: M.statsPeriod || curMonth(), byKind: [], income: M.income, expense: M.expense, uncategorized: { count: 0, total: 0 }, expenseByCategory: [], proof: null };
  var months = availableMonthsForStats();
  var periodOpts = months.map(function (m) {
    return '<option value="' + m + '" ' + (st.period === m ? "selected" : "") + ">" + m + "</option>";
  }).join("") + '<option value="all" ' + (st.period === "all" ? "selected" : "") + ">Semua Waktu</option>";

  var scopeTabs = '<div class="flex gap-1.5 mb-3">' + ["personal", "sidejob"].map(function (sc) {
    var active = (M.statsScope || st.scope || "personal") === sc;
    var lbl = sc === "sidejob" ? "Sidejob" : "Personal";
    return '<button onclick="setStatsScope(\'' + sc + '\')" class="px-3 min-h-[44px] text-xs font-semibold rounded-custom ' +
      (active ? 'bg-c-primary text-white' : 'text-c-sub bg-[rgba(53,88,114,0.04)]') + '">' + lbl + '</button>';
  }).join("") + '</div>';
  var pr = st.pairResult || { count: 0, total: 0, cuan: 0, boncos: 0, pairs: [] };
  var prLabel = pr.total > 0 ? "Cuan Rp" + fmt(pr.total) : pr.total < 0 ? "Boncos Rp" + fmt(Math.abs(pr.total)) : "Rp0";
  var prColor = pr.total > 0 ? "text-c-success" : pr.total < 0 ? "text-c-danger" : "";
  var pairCard = '<div class="card p-4 mb-4 flex items-center justify-between gap-2 flex-wrap">' +
    '<div><div class="text-sm font-semibold" style="color:var(--c-ink);">Hasil pasangan</div>' +
    '<div class="text-xs" style="color:var(--c-sub);">' + pr.count + ' pasangan ditutup · Cuan Rp' + fmt(pr.cuan) + ' · Boncos Rp' + fmt(pr.boncos) + '</div></div>' +
    '<div class="mono text-base font-bold ' + prColor + '">' + prLabel + '</div></div>';
  var wo = st.writeOffs || { count: 0, total: 0, items: [] };
  var statsSummary = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">' +
    '<div class="card p-4 min-w-0"><div class="text-[10px] uppercase tracking-wide mb-1" style="color:var(--c-sub);">Pemasukan</div><div class="mono text-base font-bold break-words" style="color:var(--c-success);">Rp' + fmt(st.income) + '</div></div>' +
    '<div class="card p-4 min-w-0"><div class="text-[10px] uppercase tracking-wide mb-1" style="color:var(--c-sub);">Pengeluaran</div><div class="mono text-base font-bold break-words" style="color:var(--c-danger);">Rp' + fmt(st.expense) + '</div></div>' +
    '</div>';
  var writeOffCard = wo.items && wo.items.length ? '<div class="card p-4 mb-4">' +
    '<div class="text-sm font-semibold mb-2" style="color:var(--c-ink);">Hapus buku</div>' +
    wo.items.map(function (w) {
      return '<div class="flex items-center justify-between gap-2 text-xs py-1.5 flex-wrap" style="border-bottom:1px solid var(--c-border);">' +
        '<span style="color:var(--c-ink);">' + esc(w.person_name) + ' · ' + esc(w.category_name) + '</span>' +
        '<span class="mono font-medium" style="color:var(--c-danger);">Rp' + fmt(w.amount) + '</span>' +
        '<span class="w-full text-[11px]" style="color:var(--c-sub);">' + esc(w.reason) + '</span></div>';
    }).join("") + '</div>' : '';

  var uncat = st.uncategorized || { count: 0, total: 0 };
  var uncatBox =
    '<button type="button" onclick="openLedgerWithKind(\'uncategorized\')" class="card p-4 mb-5 w-full text-left flex items-center justify-between gap-3 min-h-[44px] hover:opacity-90" style="border-left:4px solid ' + (uncat.count > 0 ? "var(--c-warning)" : "var(--c-success)") + ';">' +
      '<div class="flex items-center gap-3">' +
        '<i data-lucide="circle-help" class="w-5 h-5 flex-shrink-0" style="color:' + (uncat.count > 0 ? "var(--c-warning)" : "var(--c-success)") + ';"></i>' +
        '<div><div class="text-sm font-semibold" style="color:var(--c-ink);">Belum Dikategorikan</div>' +
        '<div class="text-xs" style="color:var(--c-sub);">' + uncat.count + ' gerakan perlu dicek (klik untuk lihat)</div></div>' +
      "</div>" +
      '<div class="mono text-base font-bold" style="color:' + (uncat.count > 0 ? "var(--c-warning)" : "var(--c-success)") + ';">Rp' + fmt(uncat.total) + "</div>" +
    "</button>";

  var kindCards = (st.byKind || []).length ? st.byKind.map(function (k) {
    return '<button type="button" onclick="openLedgerWithKind(\'' + k.kind + '\')" class="card-row w-full text-left min-h-[44px] hover:bg-[#F7F8F0]">' +
      '<i data-lucide="' + k.icon + '" class="w-4 h-4 flex-shrink-0" style="color:var(--c-focus);"></i>' +
      '<span class="text-sm font-medium flex-1 min-w-0 truncate" style="color:var(--c-ink);">' + esc(k.label) + "</span>" +
      '<span class="text-xs flex-shrink-0" style="color:var(--c-sub);">' + k.count + " gerakan</span>" +
      '<span class="mono text-sm font-bold flex-shrink-0 ml-2" style="color:var(--c-primary);">Rp' + fmt(k.total) + "</span>" +
    "</button>";
  }).join("") : '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada gerakan pada periode ini</span></div>';

  var proof = st.proof;
  var proofCard = "";
  if (proof) {
    var proofLines = (proof.terms || []).map(function (tm) {
      var sign = tm.net >= 0 ? "+" : "−";
      var color = tm.net >= 0 ? "text-[#4A8C6F]" : "text-[#C44B4B]";
      return '<div class="flex items-center justify-between text-xs py-1" style="border-bottom:1px solid var(--c-border);">' +
        '<span style="color:var(--c-sub);">' + esc(tm.label) + "</span>" +
        '<span class="mono font-medium ' + color + '">' + sign + "Rp" + fmt(Math.abs(tm.net)) + "</span>" +
      "</div>";
    }).join("");
    var statusBadge = proof.balanced
      ? '<span class="px-2.5 py-1 rounded-full text-xs font-semibold text-white" style="background:var(--c-success);">Seimbang</span>'
      : '<span class="px-2.5 py-1 rounded-full text-xs font-semibold text-white" style="background:var(--c-danger);">Selisih Rp' + fmt(Math.abs(proof.difference)) + "</span>";
    proofCard =
      '<div class="card p-5 mt-5">' +
        '<div class="flex items-center justify-between gap-2 mb-3"><div class="section-title" style="margin-bottom:0;">Bukti Arus Kas Dompet</div>' + statusBadge + "</div>" +
        '<div class="flex items-center justify-between text-xs py-1.5 font-medium"><span>Saldo awal</span><span class="mono">Rp' + fmt(proof.startBalance) + "</span></div>" +
        proofLines +
        '<div class="flex items-center justify-between text-xs py-1.5 font-semibold mt-1"><span>Saldo akhir</span><span class="mono">Rp' + fmt(proof.endBalance) + "</span></div>" +
      "</div>";
  }

  var rangeOpts = [
    { value: "6", label: "Last 6 Months" },
    { value: "12", label: "Last 12 Months" },
    { value: "this_year", label: "This Year" },
    { value: "last_year", label: "Last Year" },
    { value: "all_time", label: "All Time" }
  ].map(function (o) { return '<option value="' + o.value + '"' + (statsRange === o.value ? " selected" : "") + ">" + o.label + "</option>"; }).join("");

  var monthOpts = [
    { value: "this_month", label: "This Month" },
    { value: "last_month", label: "Last Month" },
    { value: "all_time", label: "All Time" }
  ].map(function (o) { return '<option value="' + o.value + '"' + (statsMonth === o.value ? " selected" : "") + ">" + o.label + "</option>"; }).join("");

  return '<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">' +
    '<div><h1 class="text-2xl font-bold" style="color: var(--c-primary);">Statistik</h1>' +
    '<p class="page-subtitle" style="margin-bottom:0;">Pemasukan, pengeluaran, dan arus kas per jenis</p></div>' +
    '<select id="statsPeriod" class="select select-sm min-h-[44px] bg-white text-sm" style="border-color: var(--c-focus);" onchange="changeStatsPeriod(this.value)">' + periodOpts + "</select>" +
  "</div>" +
  scopeTabs +
  statsSummary +
  pairCard + writeOffCard +
  uncatBox +
  '<div class="grid grid-cols-1 md:grid-cols-2 gap-5 mb-5">' +
    '<div class="card p-5 min-w-0"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><div class="section-title" style="margin:0;">Income vs Expense</div><select class="select select-xs bg-white border-c-focus max-w-full" onchange="changeStatsRange(this.value)">' + rangeOpts + '</select></div><div style="height:260px"><canvas id="chartIncomeExpense"></canvas></div></div>' +
    '<div class="card p-5 min-w-0"><div class="flex flex-wrap items-center justify-between gap-2 mb-2"><div class="section-title" style="margin:0;">Spending by Category</div><select class="select select-xs bg-white border-c-focus max-w-full" onchange="changeStatsMonth(this.value)">' + monthOpts + '</select></div><div style="height:260px"><canvas id="chartPie"></canvas></div></div>' +
  "</div>" +
  '<div class="card p-5 mb-5 min-w-0"><div class="section-title">Monthly Net Flow</div><div style="height:220px"><canvas id="chartNetFlow"></canvas></div></div>' +
  '<div class="section-title">Rincian per Jenis</div>' + kindCards + proofCard;
}

function initStatsCharts() {
  var monthNames = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  var now = new Date();
  var months = [];
  var limit = 6;
  if (statsRange === "12") limit = 12;
  else if (statsRange === "this_year") limit = now.getMonth() + 1;
  else if (statsRange === "last_year") limit = 12;
  else if (statsRange === "all_time") {
    var uniqueMonths = {};
    M.txns.forEach(function (t) { if (t.date) uniqueMonths[t.date.slice(0, 7)] = true; });
    var sortedKeys = Object.keys(uniqueMonths).sort();
    if (sortedKeys.length === 0) sortedKeys.push(now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0"));
    limit = sortedKeys.length;
  }

  for (var i = limit - 1; i >= 0; i--) {
    var d;
    if (statsRange === "last_year") {
      d = new Date(now.getFullYear() - 1, i, 1);
    } else if (statsRange === "all_time") {
      var k = sortedKeys[sortedKeys.length - 1 - i] || now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
      var p = k.split("-");
      d = new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, 1);
    } else {
      d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    }
    months.push({ key: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"), label: monthNames[d.getMonth()] + (statsRange === "all_time" || statsRange === "12" ? " " + String(d.getFullYear()).slice(2) : "") });
  }
  if (statsRange === "all_time") {
    months.reverse();
  }

  var incData = months.map(function (m) {
    return M.txns.filter(function (t) { return (t.kind === "income" || t.kind === "interest") && t.status !== "pending" && (t.date || "").startsWith(m.key); })
      .reduce(function (s, t) { return s + t.amount; }, 0);
  });
  var expData = months.map(function (m) {
    return M.txns.filter(function (t) { return t.kind === "expense" && t.status !== "pending" && (t.date || "").startsWith(m.key); })
      .reduce(function (s, t) { return s + t.amount; }, 0);
  });
  var netData = incData.map(function (v, i) { return v - expData[i]; });

  function setChartEmpty(canvas, isEmpty) {
    if (!canvas || !canvas.parentElement) return;
    var parent = canvas.parentElement;
    var placeholder = parent.querySelector(".chart-placeholder");
    if (isEmpty) {
      canvas.style.display = "none";
      if (!placeholder) {
        placeholder = document.createElement("div");
        placeholder.className = "chart-placeholder flex items-center justify-center h-full text-xs text-center px-2";
        placeholder.style.color = "var(--c-sub)";
        parent.appendChild(placeholder);
      }
      placeholder.textContent = "Belum ada data untuk periode ini.";
    } else {
      canvas.style.display = "block";
      if (placeholder) placeholder.remove();
    }
  }
  var hasFlowData = incData.some(function (v) { return v !== 0; }) || expData.some(function (v) { return v !== 0; });

  var ctx1 = document.getElementById("chartIncomeExpense");
  if (ctx1 && window.Chart) {
    setChartEmpty(ctx1, !hasFlowData);
    if (hasFlowData) charts.bar = new Chart(ctx1.getContext("2d"), {
      type: "bar",
      data: { labels: months.map(function (m) { return m.label; }), datasets: [
        { label: "Income", data: incData, backgroundColor: "#4A8C6F", borderRadius: 4 },
        { label: "Expense", data: expData, backgroundColor: "#C44B4B", borderRadius: 4 },
      ] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { labels: { color: "#6B7D8E", font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: "#6B7D8E", font: { size: 10 } }, grid: { display: false } },
          y: { ticks: { color: "#6B7D8E", font: { size: 10 }, callback: function (v) { return (v / 1e6).toFixed(1) + "M"; } }, grid: { color: "rgba(53,88,114,0.06)" } },
        },
      },
    });
  }

  var byCat = {};
  var filterMonth = "";
  if (statsMonth === "this_month") {
    filterMonth = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  } else if (statsMonth === "last_month") {
    var lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    filterMonth = lm.getFullYear() + "-" + String(lm.getMonth() + 1).padStart(2, "0");
  }

  M.txns.filter(function (t) {
    if (t.type !== "expense") return false;
    if (filterMonth && !(t.date || "").startsWith(filterMonth)) return false;
    return true;
  }).forEach(function (t) {
    byCat[t.cat || "Other"] = (byCat[t.cat || "Other"] || 0) + t.amount;
  });
  var entries = Object.keys(byCat).map(function (k) { return { cat: k, amt: byCat[k] }; }).sort(function (a, b) { return b.amt - a.amt; });
  var ctx2 = document.getElementById("chartPie");
  if (ctx2 && window.Chart) {
    setChartEmpty(ctx2, entries.length === 0);
    if (entries.length > 0) {
      charts.pie = new Chart(ctx2.getContext("2d"), {
        type: "doughnut",
        data: { labels: entries.map(function (d) { return d.cat; }), datasets: [{ data: entries.map(function (d) { return d.amt; }), backgroundColor: ["#7AAACE", "#355872", "#4A8C6F", "#9CD5FF", "#D4A24E", "#6B7D8E", "#C44B4B"] }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "right", labels: { color: "#6B7D8E", font: { size: 10 }, padding: 12 } } } },
      });
    }
  }

  var ctx3 = document.getElementById("chartNetFlow");
  if (ctx3 && window.Chart) {
    setChartEmpty(ctx3, !hasFlowData);
    if (hasFlowData) charts.netflow = new Chart(ctx3.getContext("2d"), {
      type: "line",
      data: { labels: months.map(function (m) { return m.label; }), datasets: [
        { label: "Net Flow", data: netData, borderColor: "#7AAACE", backgroundColor: "rgba(122,170,206,0.08)", fill: true, tension: 0, pointRadius: 4, pointBackgroundColor: "#355872" }
      ] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { labels: { color: "#6B7D8E", font: { size: 11 } } } },
        scales: {
          x: { ticks: { color: "#6B7D8E", font: { size: 10 } }, grid: { display: false } },
          y: { ticks: { color: "#6B7D8E", font: { size: 10 }, callback: function (v) { return (v / 1e6).toFixed(1) + "M"; } }, grid: { color: "rgba(53,88,114,0.06)" } },
        },
      },
    });
  }
}

/* ── CATEGORIES ── */
function renderCategories() {
  function row(name, id) {
    var cat = (M.categories || []).find(function (c) { return c.id === id; }) || {};
    var sc = cat.default_scope === "sidejob" ? "sidejob" : "personal";
    return '<div class="flex items-center justify-between gap-2 py-2.5 px-2 rounded-lg hover:bg-c-bg text-sm flex-wrap"><span class="min-w-0 truncate">' + esc(name) + '</span>' +
      '<div class="flex items-center gap-1 flex-shrink-0">' +
      '<select class="select select-xs bg-white text-[11px]" style="border-color:var(--c-focus);" onchange="updateCategoryScope(' + id + ', this.value)" aria-label="Scope kategori">' +
        '<option value="personal"' + (sc === "personal" ? " selected" : "") + '>Personal</option>' +
        '<option value="sidejob"' + (sc === "sidejob" ? " selected" : "") + '>Sidejob</option>' +
      '</select>' +
      '<button class="p-2" style="color:var(--c-sub);" onclick="deleteCategory(' + id + ')" aria-label="Delete category"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button></div></div>';
  }
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Categories</h1>' +
    '<p class="page-subtitle">Manage your income and expense categories</p>' +
    '<div class="flex justify-end mb-4"><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center gap-1.5" onclick="showAddCategory()"><i data-lucide="plus" class="w-4 h-4"></i> Add Category</button></div>' +
    '<div class="grid grid-cols-1 md:grid-cols-2 gap-5">' +
      '<div class="card p-5"><div class="section-title">Expense Categories</div>' + (M.expenseCats.length ? M.expenseCats.map(function (n, i) { return row(n, catIdByName(n)); }).join("") : '<div class="text-xs" style="color:var(--c-sub);">None</div>') + "</div>" +
      '<div class="card p-5"><div class="section-title">Income Categories</div>' + (M.incomeCats.length ? M.incomeCats.map(function (n) { return row(n, catIdByName(n)); }).join("") : '<div class="text-xs" style="color:var(--c-sub);">None</div>') + "</div>" +
    "</div>";
}
function catIdByName(name) { return CATMAP[name]; }
async function updateCategoryScope(id, scope) {
  var cat = (M.categories || []).find(function (c) { return c.id === id; });
  if (!cat) return;
  try {
    await api("/api/categories/" + id, { method: "PUT", body: { name: cat.name, type: cat.type, is_debt_service: !!cat.is_debt_service, default_scope: scope } });
    await reload("categories");
    toast("Scope kategori tersimpan");
  } catch (e) { toast(e.message, true); }
}

/* ── BUDGETS ── */
function renderBudgets() {
  var rows = M.budgets.map(function (b) {
    var rem = b.budget - b.actual;
    var st = budgetBadge(b.actual, b.budget);
    var pctUsed = b.budget > 0 ? Math.min(b.actual / b.budget * 100, 100) : 0;
    var barColor = pctUsed > 100 ? "var(--c-danger)" : pctUsed > 90 ? "var(--c-warning)" : "var(--c-focus)";
    return '<div class="card p-4 mb-2">' +
      '<div class="flex items-center justify-between gap-2 mb-2">' +
        '<span class="text-sm font-medium min-w-0 truncate">' + esc(b.cat) + "</span>" +
        '<span class="' + st[1] + ' flex items-center gap-1 flex-shrink-0"><i data-lucide="' + st[2] + '" class="w-3 h-3"></i> ' + st[0] + "</span>" +
      "</div>" +
      '<div style="height:6px;border-radius:3px;margin-bottom:8px;background:var(--c-bg);"><div style="height:6px;border-radius:3px;width:' + pctUsed + "%;background:" + barColor + ';"></div></div>' +
      '<div class="flex items-center justify-between gap-2 text-[11px] flex-wrap">' +
        '<span class="mono" style="color:var(--c-sub);">Rp' + fmt(b.actual) + " / Rp" + fmt(b.budget) + "</span>" +
        '<span class="mono font-medium ' + (rem < 0 ? "text-c-danger" : "text-c-success") + '">' + (rem < 0 ? "−Rp" + fmt(Math.abs(rem)) + " over" : "Rp" + fmt(rem) + " left") + "</span>" +
      "</div>" +
      '<div class="flex justify-end mt-2"><button class="p-2" style="color:var(--c-sub);background:none;border:none;cursor:pointer;" onclick="deleteBudget(' + b.id + ')" aria-label="Delete budget"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button></div>' +
    "</div>";
  }).join("");
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Budgets</h1><p class="page-subtitle">Set and track monthly spending limits per category</p>' +
    '<div class="flex items-center justify-between gap-2 mb-4"><span class="text-sm" style="color: var(--c-sub);">' + curMonthLabel() + '</span><button class="btn-primary px-3 py-1.5 rounded-lg text-xs" onclick="showSetBudget()">Set Budget</button></div>' +
    (rows || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">No budgets set</span></div>');
}
function curMonthLabel() {
  var d = new Date(); var m = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]; return m[d.getMonth()] + " " + d.getFullYear();
}

/* ── CICILAN ── */
function cicilanSchedule(c) {
  var rows = [];
  if (!c.monthly || c.monthly <= 0) return rows;
  var monthsLeft = Math.max(1, Math.ceil(c.sisa / c.monthly));
  var remaining = c.sisa;
  var monthlyRate = (c.bunga || 0) / 100 / 12;
  var monthNames = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  var start = c.start ? new Date(c.start) : new Date();
  for (var m = 1; m <= monthsLeft; m++) {
    var interest = Math.round(remaining * monthlyRate);
    var principal = c.monthly - interest;
    if (m === monthsLeft) { principal = remaining; interest = Math.max(0, c.monthly - principal); }
    remaining -= principal;
    if (remaining < 0) remaining = 0;
    var d = new Date(start); d.setMonth(d.getMonth() + m);
    rows.push({ label: monthNames[d.getMonth()] + " " + d.getFullYear(), payment: c.monthly, principal: principal, interest: interest, remaining: remaining });
    if (remaining <= 0) break;
  }
  return rows;
}
function renderCicilan() {
  var cards = M.cicilan.map(function (c, idx) {
    var monthsLeft = c.monthly > 0 ? Math.ceil(c.sisa / c.monthly) : 0;
    var pctPaid = c.total > 0 ? ((c.total - c.sisa) / c.total * 100).toFixed(0) : 0;
    var sched = cicilanSchedule(c);
    var amortRows = sched.map(function (r) {
      return '<tr style="font-size:11px;"><td class="p-1">' + r.label + '</td><td class="p-1 text-right mono">Rp' + fmt(r.payment) + '</td><td class="p-1 text-right mono">Rp' + fmt(r.principal) + '</td><td class="p-1 text-right mono">Rp' + fmt(r.interest) + '</td><td class="p-1 text-right mono">Rp' + fmt(r.remaining) + "</td></tr>";
    }).join("");
    return '<div class="card p-5 mb-3" onclick="toggleCicilan(this)" style="cursor:pointer;">' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:12px;min-height:40px;"><div><h3 class="font-semibold">' + esc(c.name) + ' <button onclick="event.stopPropagation();showEditCicilan(' + idx + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);font-size:11px;margin-left:4px;"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button> <span style="font-size:10px;color:var(--c-sub);">click for schedule</span></h3><p class="text-xs" style="color: var(--c-sub);">Active · ' + monthsLeft + " months remaining</p></div>" +
      '<span class="mono text-lg font-bold flex-shrink-0" style="color: var(--c-primary);">Rp' + fmt(c.sisa) + "</span></div>" +
      '<div style="height:6px;border-radius:3px;margin-bottom:16px;background:var(--c-bg);"><div style="height:6px;border-radius:3px;width:' + pctPaid + "%;background:var(--c-focus);\"></div></div>" +
      '<div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs"><div><span style="color: var(--c-sub);">Monthly</span><br><span class="mono">Rp' + fmt(c.monthly) + '</span></div><div><span style="color: var(--c-sub);">Interest</span><br><span class="mono">' + c.bunga + '%</span></div><div><span style="color: var(--c-sub);">Due Date</span><br><span class="mono">' + (c.due || "").slice(0, 10) + '</span></div><div><span style="color: var(--c-sub);">Total</span><br><span class="mono">Rp' + fmt(c.total) + "</span></div></div>" +
      '<div class="cicilan-expand" style="display:none;margin-top:16px;padding-top:12px;border-top:1px solid var(--c-border);"><div class="text-xs font-semibold mb-2" style="color: var(--c-sub);">Payment Schedule</div><div style="overflow-x:auto;"><table class="w-full" style="font-size:11px;"><thead><tr style="color:var(--c-sub);text-transform:uppercase;font-size:10px;letter-spacing:0.03em;"><th class="p-1 text-left">Month</th><th class="p-1 text-right">Payment</th><th class="p-1 text-right">Principal</th><th class="p-1 text-right">Interest</th><th class="p-1 text-right">Remaining</th></tr></thead><tbody>' + amortRows + '</tbody></table></div>' + (sched.length ? '<div class="text-xs mt-2" style="color:var(--c-success);">Debt-free in ' + sched.length + ' months</div>' : "") + "</div>" +
      "</div>";
  }).join("");
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Cicilan</h1><p class="page-subtitle">Track your active installments and debt payments</p>' +
    '<div class="flex justify-end mb-4"><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center gap-1.5" onclick="showAddCicilan()"><i data-lucide="plus" class="w-4 h-4"></i> Add Cicilan</button></div>' +
    (cards || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">No active cicilan</span></div>');
}
function toggleCicilan(card) {
  var e = card.querySelector(".cicilan-expand");
  if (e) e.style.display = e.style.display === "none" ? "block" : "none";
}

/* ── RECURRING ── */
function accountLabel(kind, id) {
  if (!kind) return "Outside";
  if (kind === "wallet") { var w = M.wallets.find(function (x) { return x.id === id; }); return w ? w.name : "wallet"; }
  if (kind === "deposit") { var d = M.deposits.find(function (x) { return x.id === id; }); return d ? d.bank : "deposit"; }
  if (kind === "portfolio") { var p = M.portfolios.find(function (x) { return x.id === id; }); return p ? p.name : "portfolio"; }
  if (kind === "credit_card") { var cc = M.creditCards.find(function (x) { return x.id === id; }); return cc ? cc.name : "card"; }
  if (kind === "cicilan") { var ci = M.cicilan.find(function (x) { return x.id === id; }); return ci ? ci.name : "cicilan"; }
  return kind;
}
function accountOptions(sel) {
  var o = '<option value="outside"' + (!sel || sel === "outside" ? " selected" : "") + ">Outside (income / expense)</option>";
  M.wallets.forEach(function (w) { o += opt("wallet:" + w.id, "Wallet · " + w.name, sel); });
  M.deposits.forEach(function (d) { o += opt("deposit:" + d.id, "Deposit · " + d.bank, sel); });
  M.portfolios.forEach(function (p) { o += opt("portfolio:" + p.id, "Portfolio · " + p.name, sel); });
  M.creditCards.forEach(function (c) { o += opt("credit_card:" + c.id, "Card · " + c.name, sel); });
  M.cicilan.forEach(function (c) { o += opt("cicilan:" + c.id, "Cicilan · " + c.name, sel); });
  return o;
}
function opt(val, label, sel) { return '<option value="' + val + '"' + (sel === val ? " selected" : "") + ">" + esc(label) + "</option>"; }
function decodeAccount(v) {
  if (!v || v === "outside") return { kind: null, id: null };
  var p = v.split(":");
  return { kind: p[0], id: Number(p[1]) };
}
function renderRecurring() {
  var warningsHtml = (M.recurringWarnings || []).map(function (w) {
    if (w.type === "phantom_pending") {
      return '<div class="card p-3 mb-3" style="border-color:rgba(196,75,75,0.25);background:rgba(196,75,75,0.04);">' +
        '<div class="text-xs font-semibold" style="color:var(--c-danger);">Peringatan gerakan hantu</div>' +
        '<div class="text-xs mt-1" style="color:var(--c-sub);">' + esc(w.message) + ' ' + esc(w.description || "") + ' · Rp' + fmt(w.amount) + ' · ' + esc(w.date || "") + '</div>' +
        '<div class="flex flex-wrap gap-2 mt-2">' +
          '<button class="btn-primary px-3 py-1.5 rounded-lg text-xs min-h-[36px]" onclick="confirmMovement(' + w.movement_id + ')">Konfirmasi</button>' +
          '<button class="px-3 py-1.5 rounded-lg text-xs min-h-[36px]" style="background:rgba(196,75,75,0.08);color:var(--c-danger);border:none;" onclick="deleteTransaction(' + w.movement_id + ')">Hapus</button>' +
          (w.template_id ? '<button class="px-3 py-1.5 rounded-lg text-xs min-h-[36px]" style="background:rgba(53,88,114,0.08);color:var(--c-primary);border:none;" onclick="skipRecurring(' + w.template_id + ')">Lewati bulan ini</button>' : '') +
        '</div></div>';
    }
    return '<div class="card p-3 mb-3" style="border-color:rgba(212,162,78,0.35);background:rgba(212,162,78,0.06);"><div class="text-xs font-semibold" style="color:var(--c-warning);">Peringatan berulang</div><div class="text-xs mt-1" style="color:var(--c-sub);">' + esc(w.message) + ' ' + esc(w.description || "") + '</div></div>';
  }).join("");

  var pendingHtml = M.txns.filter(function (t) { return t.status === "pending"; }).map(function (t) {
    return '<div class="card-row" style="flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">' +
      '<div style="flex:1;min-width:0;">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><span class="font-semibold text-sm">' + esc(t.desc || "Potongan bank") + '</span>' +
          '<span class="text-[10px] px-2 py-0.5 rounded-full" style="background:rgba(212,162,78,0.12);color:var(--c-warning);">Menunggu konfirmasi</span></div>' +
        '<div class="text-xs mt-0.5" style="color:var(--c-sub);">' + esc(t.date || "") + ' · ' + esc(t.label || kindMeta(t.kind).label) + '</div>' +
      '</div>' +
      '<div class="mono text-sm font-semibold flex-shrink-0">Rp' + fmt(t.amount) + '</div>' +
      '<div class="flex gap-2 flex-shrink-0">' +
        '<button class="btn-primary px-3 py-1.5 rounded-lg text-xs min-h-[36px]" onclick="confirmMovement(' + t.id + ')">Konfirmasi</button>' +
        '<button class="px-3 py-1.5 rounded-lg text-xs min-h-[36px]" style="background:rgba(196,75,75,0.08);color:var(--c-danger);border:none;" onclick="deleteTransaction(' + t.id + ')">Hapus</button>' +
      '</div></div>';
  }).join("");

  var rows = M.recurring.map(function (r) {
    var freqLabel = { monthly: "Bulanan", yearly: "Tahunan", weekly: "Mingguan", daily: "Harian" }[r.frequency] || r.frequency;
    var when = r.frequency === "yearly" ? "Hari " + (r.day_of_month || "?") + " bulan " + (r.month_of_year || "?")
      : r.frequency === "monthly" ? "Hari " + (r.day_of_month || "?") + " tiap bulan"
      : r.frequency === "weekly" ? "Tiap minggu" : "Tiap hari";
    var catName = r.category_id ? nameById(CATMAP, r.category_id) : "—";
    return '<div class="card-row" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">' +
      '<div style="flex:1;min-width:0;">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><span class="font-semibold text-sm">' + esc(r.description || "(tanpa deskripsi)") + '</span>' +
          '<span class="text-[10px] px-2 py-0.5 rounded-full" style="background:rgba(53,88,114,0.08);color:var(--c-primary);">' + freqLabel + '</span>' +
          (r.auto_post ? '' : '<span class="text-[10px] px-2 py-0.5 rounded-full" style="background:rgba(212,162,78,0.12);color:var(--c-warning);">Tunggu konfirmasi</span>') +
          (r.active ? "" : '<span class="text-[10px] px-2 py-0.5 rounded-full" style="background:rgba(196,75,75,0.08);color:var(--c-danger);">Dijeda</span>') + '</div>' +
        '<div class="text-xs mt-0.5 truncate" style="color:var(--c-sub);">' + when + ' · ' + esc(accountLabel(r.src_kind, r.src_id)) + ' → ' + esc(accountLabel(r.dst_kind, r.dst_id)) + ' · ' + esc(catName) + '</div>' +
      '</div>' +
      '<div class="text-right flex-shrink-0"><div class="mono text-sm font-semibold">Rp' + fmt(r.amount) + '</div>' +
        '<div class="text-[10px]" style="color:var(--c-sub);">berikutnya ' + esc(r.next_run || "—") + '</div></div>' +
      '<div class="flex gap-1 flex-shrink-0">' +
        '<button onclick="skipRecurring(' + r.id + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);" title="Lewati bulan ini" aria-label="Lewati bulan ini"><i data-lucide="skip-forward" class="w-4 h-4"></i></button>' +
        '<button onclick="toggleRecurring(' + r.id + "," + (r.active ? 0 : 1) + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);" title="' + (r.active ? "Jeda" : "Lanjut") + '" aria-label="' + (r.active ? "Jeda" : "Lanjut") + ' berulang"><i data-lucide="' + (r.active ? "pause" : "play") + '" class="w-4 h-4"></i></button>' +
        '<button onclick="deleteRecurring(' + r.id + ')" style="background:none;border:none;cursor:pointer;color:var(--c-danger);" title="Hapus" aria-label="Hapus berulang"><i data-lucide="trash-2" class="w-4 h-4"></i></button>' +
      '</div>' +
    '</div>';
  }).join("");
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Recurring</h1>' +
    '<p class="page-subtitle">Gerakan berulang untuk tagihan, transfer tabungan, dan cicilan. Sapuan berjalan saat halaman dibuka. Potongan bank menunggu konfirmasi.</p>' +
    '<div class="flex justify-end mb-4"><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center gap-1.5 min-h-[44px]" onclick="showAddRecurring()"><i data-lucide="plus" class="w-4 h-4"></i> Tambah Berulang</button></div>' +
    warningsHtml +
    (pendingHtml ? '<div class="section-title">Menunggu Konfirmasi</div>' + pendingHtml : '') +
    '<div class="section-title">Template Berulang</div>' +
    (rows || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada template berulang</span></div>');
}
function showAddRecurring() {
  var freqOpts = opt("monthly", "Bulanan", "monthly") + opt("yearly", "Tahunan") + opt("weekly", "Mingguan") + opt("daily", "Harian");
  var catOpts = '<option value="">— kosong —</option>' +
    M.expenseCats.map(function (n) { return opt(catId(n), "Pengeluaran · " + n); }).join("") +
    M.incomeCats.map(function (n) { return opt(catId(n), "Pemasukan · " + n); }).join("");
  var autoOpts = opt("1", "Langsung catat (posted)", "1") + opt("0", "Tunggu konfirmasi (pending)", "0");
  openModal("Tambah Berulang", '<div style="display:flex;flex-direction:column;gap:12px;">' +
    fld("rcDesc", "Deskripsi", inp("text")) +
    '<div class="grid grid-cols-2 gap-3">' + fld("rcAmount", "Jumlah (IDR)", inp("number")) + fld("rcFreq", "Frekuensi", sel(freqOpts)) + '</div>' +
    '<div class="grid grid-cols-2 gap-3">' + fld("rcDay", "Tanggal (1–31)", inp("number")) + fld("rcMonth", "Bulan (1–12, tahunan)", inp("number")) + '</div>' +
    fld("rcCat", "Kategori", sel(catOpts)) +
    fld("rcSrc", "Dari (sumber)", sel(accountOptions("outside"))) +
    fld("rcDst", "Ke (tujuan)", sel(accountOptions("outside"))) +
    fld("rcAuto", "Status awal", sel(autoOpts)) +
    fld("rcNext", "Tanggal jalan pertama", inp("date").replace('value=""', ""), today()) +
    saveBtn("Simpan Berulang", "saveRecurring()") + "</div>");
}
async function saveRecurring() {
  var src = decodeAccount(document.getElementById("rcSrc").value);
  var dst = decodeAccount(document.getElementById("rcDst").value);
  var freq = document.getElementById("rcFreq").value;
  var body = {
    description: document.getElementById("rcDesc").value,
    amount: parseInt(document.getElementById("rcAmount").value) || 0,
    frequency: freq,
    day_of_month: (freq === "monthly" || freq === "yearly") ? (parseInt(document.getElementById("rcDay").value) || null) : null,
    month_of_year: freq === "yearly" ? (parseInt(document.getElementById("rcMonth").value) || null) : null,
    category_id: document.getElementById("rcCat").value ? Number(document.getElementById("rcCat").value) : null,
    src_kind: src.kind, src_id: src.id, dst_kind: dst.kind, dst_id: dst.id,
    auto_post: document.getElementById("rcAuto").value === "1" ? 1 : 0,
    next_run: document.getElementById("rcNext").value || today(),
  };
  if (!body.amount || body.amount <= 0) return toast("Jumlah wajib diisi", true);
  if (!body.src_kind && !body.dst_kind) return toast("Pilih minimal satu akun nyata", true);
  if (freq === "yearly" && !body.month_of_year) return toast("Tahunan perlu bulan", true);
  try { await api("/api/recurring", { method: "POST", body: body }); closeModal(); await reload("recurring"); toast("Tersimpan"); } catch (e) { toast(e.message, true); }
}
async function toggleRecurring(id, active) {
  try { await api("/api/recurring/" + id, { method: "PUT", body: { active: active } }); await reload("recurring"); toast(active ? "Dilanjutkan" : "Dijeda"); } catch (e) { toast(e.message, true); }
}
async function skipRecurring(id) {
  var r = M.recurring.find(function (x) { return x.id === id; });
  if (!r) return;
  var d = (r.next_run || today()).slice(0, 10);
  var period = r.frequency === "monthly" ? d.slice(0, 7) : r.frequency === "yearly" ? d.slice(0, 4) : d;
  try { await api("/api/recurring/" + id + "/skip", { method: "POST", body: { period: period } }); await reload("recurring"); toast("Bulan ini dilewati"); } catch (e) { toast(e.message, true); }
}
async function confirmMovement(id) {
  try { await api("/api/movements/" + id + "/confirm", { method: "POST" }); await reload("recurring"); toast("Gerakan dikonfirmasi"); } catch (e) { toast(e.message, true); }
}
async function deleteRecurring(id) {
  if (!confirm("Hapus template berulang ini? Gerakan yang sudah dibuat tetap ada.")) return;
  try { await api("/api/recurring/" + id, { method: "DELETE" }); await reload("recurring"); toast("Terhapus"); } catch (e) { toast(e.message, true); }
}

/* ── NET WORTH ── */
function renderNetWorth() {
  var last = M.networth[M.networth.length - 1] || { assets: 0, liabilities: 0 };
  var prev = M.networth[M.networth.length - 2] || last;
  var nw = last.assets - last.liabilities;
  var delta = nw - (prev.assets - prev.liabilities);
  var netColor = nw >= 0 ? "text-c-success" : "text-c-danger";
  var deltaColor = delta >= 0 ? "text-c-success" : "text-c-danger";
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Net Worth</h1><p class="page-subtitle">Track your assets, liabilities, and wealth over time</p>' +
    '<div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">' +
      '<div class="card p-5"><div class="text-xs uppercase mb-1" style="color: var(--c-sub);">Assets</div><div class="text-xl font-bold mono" style="color: var(--c-success);">Rp' + fmt(last.assets) + "</div></div>" +
      '<div class="card p-5"><div class="text-xs uppercase mb-1" style="color: var(--c-sub);">Liabilities</div><div class="text-xl font-bold mono" style="color: var(--c-danger);">Rp' + fmt(last.liabilities) + "</div></div>" +
      '<div class="card p-5"><div class="text-xs uppercase mb-1" style="color: var(--c-sub);">Net Worth</div><div class="text-xl font-bold mono ' + netColor + '">' + (nw < 0 ? "−" : "") + "Rp" + fmt(Math.abs(nw)) + ' <span class="text-sm ' + deltaColor + '">' + (delta >= 0 ? "+" : "") + fmt(delta) + "</span></div></div>" +
    "</div>" +
    '<div class="card p-5"><div class="section-title">Trend</div><div style="height:280px"><canvas id="chartNetWorth"></canvas></div></div>';
}
function initNetWorthChart() {
  var ctx = document.getElementById("chartNetWorth");
  if (!ctx || !window.Chart) return;
  var data = M.networth.map(function (n) { return { month: n.month.slice(5), assets: n.assets, liabilities: n.liabilities, net: n.assets - n.liabilities }; });
  charts.nw = new Chart(ctx.getContext("2d"), {
    type: "line",
    data: { labels: data.map(function (d) { return d.month; }), datasets: [
      { label: "Assets", data: data.map(function (d) { return d.assets; }), borderColor: "#4A8C6F", backgroundColor: "rgba(74,140,111,0.05)", fill: true, tension: 0.3, pointRadius: 4 },
      { label: "Liabilities", data: data.map(function (d) { return d.liabilities; }), borderColor: "#C44B4B", backgroundColor: "rgba(196,75,75,0.05)", fill: true, tension: 0.3, pointRadius: 4 },
      { label: "Net Worth", data: data.map(function (d) { return d.net; }), borderColor: "#7AAACE", borderWidth: 2, tension: 0.3, pointRadius: 4, pointBackgroundColor: "#355872" },
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: "#6B7D8E", font: { size: 11 } } } }, scales: { x: { ticks: { color: "#6B7D8E", font: { size: 10 } }, grid: { display: false } }, y: { ticks: { color: "#6B7D8E", font: { size: 10 }, callback: function (v) { return (v / 1e6).toFixed(0) + "M"; } }, grid: { color: "rgba(53,88,114,0.06)" } } } },
  });
}

/* ── WHAT-IF ── */
function renderScenarios() {
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">What-If Simulator</h1><p class="page-subtitle">Model income and expense changes to see impact on your financial health</p>' +
    '<div class="card p-5 mb-6"><div class="section-title">Adjust Parameters</div><div class="grid grid-cols-1 md:grid-cols-2 gap-6">' +
      '<div><label class="flex items-center justify-between text-xs mb-2" style="color: var(--c-sub);"><span>Income Change (%)</span><span class="mono text-sm font-semibold" id="incomeVal" style="color:var(--c-ink);">0%</span></label><input type="range" id="incomeSlider" min="-50" max="100" value="0" step="5" class="w-full" oninput="updateScenario()"></div>' +
      '<div><label class="flex items-center justify-between text-xs mb-2" style="color: var(--c-sub);"><span>Expense Change (%)</span><span class="mono text-sm font-semibold" id="expenseVal" style="color:var(--c-ink);">0%</span></label><input type="range" id="expenseSlider" min="-50" max="100" value="0" step="5" class="w-full" oninput="updateScenario()"></div>' +
    "</div></div>" +
    '<div class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6"><div id="scenarioCards" class="grid grid-cols-2 gap-3"></div><div class="card p-5 min-w-0"><div class="section-title">Savings Rate Comparison</div><div style="height:220px"><canvas id="chartScenario"></canvas></div></div></div>' +
    '<div class="card p-5 mb-6"><div class="section-title">Detailed Breakdown</div><div id="scenarioDetail" class="text-sm"></div></div>';
}
function updateScenario() {
  var incPct = parseInt(document.getElementById("incomeSlider").value);
  var expPct = parseInt(document.getElementById("expenseSlider").value);
  document.getElementById("incomeVal").textContent = (incPct >= 0 ? "+" : "") + incPct + "%";
  document.getElementById("expenseVal").textContent = (expPct >= 0 ? "+" : "") + expPct + "%";
  var newInc = M.income * (1 + incPct / 100);
  var newExp = M.expense * (1 + expPct / 100);
  var newNet = newInc - newExp;
  var newSR = newInc > 0 ? newNet / newInc : 0;
  var totalCicilan = M.cicilan.reduce(function (s, c) { return s + c.monthly; }, 0);
  var newDTI = newInc > 0 ? totalCicilan / newInc : 0;
  var incColor = incPct >= 0 ? "text-c-success" : "text-c-danger";
  var expColor = expPct <= 0 ? "text-c-success" : "text-c-danger";
  var srColor = newSR >= M.savingsRate ? "text-c-success" : "text-c-danger";
  var dtiColor = newDTI < 0.3 ? "text-c-success" : (newDTI < 0.5 ? "text-c-warning" : "text-c-danger");
  var netColor = newNet >= 0 ? "text-c-success" : "text-c-danger";
  document.getElementById("scenarioCards").innerHTML =
    '<div class="scenario-card p-4 text-center min-w-0"><div class="text-[10px] uppercase mb-1" style="color: var(--c-sub);">New Income</div><div class="mono font-bold break-words ' + incColor + '">Rp' + fmt(Math.round(newInc)) + '</div></div>' +
    '<div class="scenario-card p-4 text-center min-w-0"><div class="text-[10px] uppercase mb-1" style="color: var(--c-sub);">New Expense</div><div class="mono font-bold break-words ' + expColor + '">Rp' + fmt(Math.round(newExp)) + '</div></div>' +
    '<div class="scenario-card p-4 text-center min-w-0"><div class="text-[10px] uppercase mb-1" style="color: var(--c-sub);">New Savings Rate</div><div class="mono text-lg font-bold ' + srColor + '">' + pct(newSR) + '</div></div>' +
    '<div class="scenario-card p-4 text-center min-w-0"><div class="text-[10px] uppercase mb-1" style="color: var(--c-sub);">New DTI</div><div class="mono text-lg font-bold ' + dtiColor + '">' + pct(newDTI) + "</div></div>";
  var netDelta = Math.round(newNet - M.net);
  var srDelta = Math.abs(newSR - M.savingsRate);
  var dtiDelta = Math.abs(newDTI - M.dti);
  document.getElementById("scenarioDetail").innerHTML =
    '<div style="overflow-x:auto"><table class="w-full" style="min-width:380px"><thead><tr class="border-b" style="border-color: rgba(53,88,114,0.08); font-size: 10px; color: var(--c-sub); text-transform: uppercase; letter-spacing: 0.05em;"><th class="p-2 text-left">Metric</th><th class="p-2 text-right">Current</th><th class="p-2 text-right">Scenario</th><th class="p-2 text-right">Δ</th></tr></thead><tbody>' +
    '<tr class="border-b" style="border-color: rgba(53,88,114,0.04);"><td class="p-2">Income</td><td class="p-2 text-right mono">Rp' + fmt(M.income) + '</td><td class="p-2 text-right mono ' + incColor + '">Rp' + fmt(Math.round(newInc)) + '</td><td class="p-2 text-right mono">' + (incPct >= 0 ? "+" : "") + incPct + "%</td></tr>" +
    '<tr class="border-b" style="border-color: rgba(53,88,114,0.04);"><td class="p-2">Expense</td><td class="p-2 text-right mono">Rp' + fmt(M.expense) + '</td><td class="p-2 text-right mono ' + expColor + '">Rp' + fmt(Math.round(newExp)) + '</td><td class="p-2 text-right mono">' + (expPct >= 0 ? "+" : "") + expPct + "%</td></tr>" +
    '<tr class="border-b" style="border-color: rgba(53,88,114,0.04);"><td class="p-2">Net Balance</td><td class="p-2 text-right mono">Rp' + fmt(M.net) + '</td><td class="p-2 text-right mono ' + netColor + '">Rp' + fmt(Math.abs(Math.round(newNet))) + '</td><td class="p-2 text-right mono ' + (netDelta >= 0 ? "text-c-success" : "text-c-danger") + '">' + (netDelta >= 0 ? "+" : "") + fmt(netDelta) + "</td></tr>" +
    '<tr class="border-b" style="border-color: rgba(53,88,114,0.04);"><td class="p-2">Savings Rate</td><td class="p-2 text-right mono">' + pct(M.savingsRate) + '</td><td class="p-2 text-right mono font-bold ' + srColor + '">' + pct(newSR) + '</td><td class="p-2 text-right mono ' + srColor + '">' + (newSR >= M.savingsRate ? "+" : "") + pct(srDelta) + "</td></tr>" +
    '<tr><td class="p-2">DTI Ratio</td><td class="p-2 text-right mono">' + pct(M.dti) + '</td><td class="p-2 text-right mono">' + pct(newDTI) + '</td><td class="p-2 text-right mono ' + (newDTI <= M.dti ? "text-c-success" : "text-c-danger") + '">' + (newDTI <= M.dti ? "↓" : "↑") + " " + pct(dtiDelta) + "</td></tr>" +
    "</tbody></table></div>";
  if (charts.sc) { charts.sc.data.datasets[0].data = [M.savingsRate * 100, newSR * 100]; charts.sc.update(); }
}
function initScenarioChart() {
  var ctx = document.getElementById("chartScenario");
  if (!ctx || !window.Chart) return;
  charts.sc = new Chart(ctx.getContext("2d"), { type: "bar", data: { labels: ["Current", "Scenario"], datasets: [{ data: [M.savingsRate * 100, M.savingsRate * 100], backgroundColor: ["#7AAACE", "#355872"], borderRadius: 6 }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 60, ticks: { color: "#6B7D8E", callback: function (v) { return v + "%"; } }, grid: { color: "rgba(53,88,114,0.06)" } }, x: { ticks: { color: "#6B7D8E" }, grid: { display: false } } } } });
}

/* ── CREDIT CARD ── */
function renderCreditCard() {
  var cards = M.creditCards.map(function (c, idx) {
    var utilization = c.limit > 0 ? (c.balance / c.limit * 100).toFixed(0) : 0;
    var utilColor = utilization > 50 ? "var(--c-danger)" : utilization > 30 ? "var(--c-warning)" : "var(--c-success)";
    var minPay = Math.max(c.minPayment, Math.round(c.balance * c.minPaymentPct / 100));
    return '<div class="card p-5 mb-3"><div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:16px;min-height:40px;"><div><h3 class="font-semibold">' + esc(c.name) + ' <button onclick="showEditCreditCard(' + idx + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);font-size:11px;margin-left:4px;"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button></h3><p class="text-xs" style="color: var(--c-sub);">Limit: Rp' + fmt(c.limit) + " · Statement: " + ordinal(c.statementDay) + " · Due: " + ordinal(c.dueDay) + '</p></div><div class="text-right flex-shrink-0"><div class="mono text-lg font-bold" style="color: var(--c-ink);">Rp' + fmt(c.balance) + '</div><div class="text-xs" style="color:' + utilColor + ';">' + utilization + "% utilized</div></div></div>" +
      '<div style="height:6px;border-radius:3px;margin-bottom:16px;background:var(--c-bg);"><div style="height:6px;border-radius:3px;width:' + utilization + "%;background:" + utilColor + ';"></div></div>' +
      '<div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs"><div><span style="color:var(--c-sub);">Min Payment</span><br><span class="mono">Rp' + fmt(minPay) + '</span></div><div><span style="color:var(--c-sub);">Interest</span><br><span class="mono">' + c.interestRate + '%/mo</span></div><div><span style="color:var(--c-sub);">Annual Fee</span><br><span class="mono">Rp' + fmt(c.annualFee) + '</span></div><div><span style="color:var(--c-sub);">Available</span><br><span class="mono text-c-success">Rp' + fmt(c.limit - c.balance) + "</span></div></div></div>";
  }).join("");
  var totalBalance = M.creditCards.reduce(function (s, c) { return s + c.balance; }, 0);
  var totalLimit = M.creditCards.reduce(function (s, c) { return s + c.limit; }, 0);
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Credit Card</h1><p class="page-subtitle">Track credit card balances, utilization, and billing cycles</p>' +
    '<div class="flex mb-4"><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center justify-center gap-1.5 w-full sm:w-auto" onclick="showAddCreditCard()"><i data-lucide="plus" class="w-4 h-4"></i> Add Card</button></div>' +
    '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4"><div class="card p-3 text-center min-w-0"><div class="text-[10px] text-c-sub uppercase">Total Balance</div><div class="mono font-bold text-c-danger break-words">Rp' + fmt(totalBalance) + '</div></div><div class="card p-3 text-center min-w-0"><div class="text-[10px] text-c-sub uppercase">Total Limit</div><div class="mono font-bold break-words">Rp' + fmt(totalLimit) + '</div></div><div class="card p-3 text-center min-w-0"><div class="text-[10px] text-c-sub uppercase">Utilization</div><div class="mono font-bold">' + (totalLimit > 0 ? (totalBalance / totalLimit * 100).toFixed(0) : 0) + "%</div></div></div>" +
    (cards || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">No credit cards</span></div>');
}

/* ── ASSETS ── */
function renderAssets() {
  var depRows = M.deposits.map(function (d, idx) {
    var interest = d.amount * (d.rate / 100) * (d.tenor / 12);
    var matVal = d.amount + interest;
    var isActive = d.status === "active";
    return '<div class="card p-4 mb-2"><div style="display:flex;align-items:center;justify-content:space-between;"><div><span class="text-sm font-medium">' + esc(d.bank) + ' <button onclick="showEditDeposit(' + idx + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);font-size:11px;margin-left:4px;"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button></span><span class="text-xs ml-2" style="color: var(--c-sub);">' + d.rate + "% p.a. · " + d.tenor + 'mo</span></div><div class="text-right"><span class="mono text-sm font-bold">Rp' + fmt(d.amount) + '</span><span class="ml-2 text-xs px-1.5 py-0.5 rounded ' + (isActive ? "text-c-success bg-[rgba(74,140,111,0.08)]" : "text-c-sub bg-[rgba(107,125,142,0.08)]") + '">' + (isActive ? "Active" : "Matured") + '</span></div></div><div class="grid grid-cols-3 gap-2 mt-2 text-xs"><div><span style="color:var(--c-sub);">Interest</span><br><span class="mono text-c-success">Rp' + fmt(Math.round(interest)) + '</span></div><div><span style="color:var(--c-sub);">Maturity Value</span><br><span class="mono">Rp' + fmt(Math.round(matVal)) + '</span></div><div><span style="color:var(--c-sub);">' + (isActive ? "Matures" : "Matured") + "</span><br><span class=\"mono\">" + (d.maturity || "").slice(0, 10) + "</span></div></div></div>";
  }).join("");
  var totalDep = M.deposits.reduce(function (s, d) { return s + d.amount; }, 0);
  var totalPorto = M.portfolios.reduce(function (s, p) { return s + p.value; }, 0);
  var portoCards = M.portfolios.map(function (p, idx) {
    return '<div class="card-row"><span class="text-sm font-medium flex-1">' + esc(p.name) + '</span><span class="mono text-sm font-bold">Rp' + fmt(p.value) + '</span><button onclick="showEditPortfolio(' + idx + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);font-size:13px;"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button></div>';
  }).join("");
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Assets</h1><p class="page-subtitle">Track deposits and total asset value — update monthly</p>' +
    '<div class="card p-5 mb-4"><div class="flex items-center justify-between mb-3"><div class="section-title" style="margin-bottom:0;">Deposits</div><button class="btn-primary px-3 py-1.5 rounded-lg text-xs flex items-center gap-1" onclick="showAddDeposit()"><i data-lucide="plus" class="w-3.5 h-3.5"></i> Add</button></div>' + (depRows || '<div class="text-xs" style="color:var(--c-sub);">No deposits</div>') + '<div class="text-right text-xs mt-2 mono" style="color: var(--c-sub);">Total Deposits: Rp' + fmt(totalDep) + "</div></div>" +
    '<div class="card p-5"><div class="flex items-center justify-between mb-3"><div class="section-title" style="margin-bottom:0;">Investment Accounts</div><button class="btn-primary px-3 py-1.5 rounded-lg text-xs flex items-center gap-1" onclick="showAddPortfolio()"><i data-lucide="plus" class="w-3.5 h-3.5"></i> Add</button></div>' + (portoCards || '<div class="text-xs" style="color:var(--c-sub);">No portfolios</div>') + '<div class="text-right text-xs mt-2 mono" style="color: var(--c-sub);">Total Portfolio: Rp' + fmt(totalPorto) + "</div></div>";
}

/* ── ACCOUNT ── */
function renderAccount() {
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">Account</h1><p class="page-subtitle">Manage your account credentials</p>' +
    '<div class="card p-5 mb-4 max-w-md"><div class="section-title">Change Password</div><div class="space-y-3"><div><label class="block text-xs mb-1" style="color: var(--c-sub);">New Password</label><input id="acctPwd" type="password" class="w-full px-3 py-2 rounded-lg border text-sm" style="border-color: var(--c-focus); background: #fff; color: var(--c-ink);"></div><button class="btn-primary px-4 py-2 rounded-lg text-sm" onclick="changePassword()">Update Password</button></div></div>' +
    '<div class="card p-5 max-w-md"><div class="section-title">Account Info</div><div id="acctInfo" class="text-sm space-y-2"><span style="color: var(--c-sub);">Loading…</span></div></div>';
}

/* ── WALLETS ── */
function renderWallets() {
  var totalLiquid = M.wallets.reduce(function (s, w) { return s + w.balance; }, 0);
  var walletCards = M.wallets.map(function (w, idx) {
    var bal = w.balance;
    var isNeg = bal < 0;
    var walletIcon = w.type === "bank" ? "building-2" : w.type === "e-wallet" ? "smartphone" : "banknote";
    var iconBg = w.type === "bank" ? "rgba(122,170,206,0.08)" : w.type === "e-wallet" ? "rgba(74,140,111,0.08)" : "rgba(212,162,78,0.08)";
    var iconColor = w.type === "bank" ? "var(--c-focus)" : w.type === "e-wallet" ? "var(--c-success)" : "var(--c-warning)";
    var bd = w.reconciliation || { income: 0, transfersIn: 0, expenses: 0, transfersOut: 0 };
    var txnRows = (w.activity || []).slice(0, 8).map(function (t) {
      var k = t.kind || "uncategorized";
      var km = kindMeta(k);
      var isIn = t.direction === "in";
      var icon = km.icon;
      var lbl = t.label || km.label;
      return '<div class="flex items-center gap-2 py-1.5 text-[11px] min-w-0" style="border-bottom:1px solid rgba(53,88,114,0.04);"><span class="mono flex-shrink-0" style="color:var(--c-sub);width:44px;">' + (t.date || "").slice(5) + '</span><i data-lucide="' + icon + '" class="w-3 h-3 flex-shrink-0" style="color:' + (isIn ? "var(--c-success)" : "var(--c-danger)") + ';"></i><span class="flex-1 min-w-0 truncate" style="color:var(--c-sub);">' + esc(t.description || lbl) + '</span><span class="text-[10px] flex-shrink-0 hidden sm:inline" style="color:var(--c-sub);">' + esc(lbl) + '</span><span class="mono font-medium flex-shrink-0 ' + (isIn ? "text-[#4A8C6F]" : "text-[#C44B4B]") + '">' + (isIn ? "+" : "−") + "Rp" + fmt(t.amount) + "</span></div>";
    }).join("");
    var auditRows = (w.audit || []).map(function (a) {
      return '<div class="py-1.5 text-[11px]" style="border-bottom:1px solid rgba(53,88,114,0.04);overflow-wrap:anywhere;">' +
        '<div class="flex flex-wrap items-center justify-between gap-2"><span class="mono" style="color:var(--c-sub);">' + esc((a.created_at || "").slice(0, 10)) + '</span><span class="mono font-medium">Rp' + fmt(a.old_value) + ' → Rp' + fmt(a.new_value) + '</span></div>' +
        '<div style="color:var(--c-sub);">' + esc(a.reason) + ' · ' + esc(a.actor || "web") + '</div></div>';
    }).join("");
    return '<div class="card p-4 mb-3" onclick="toggleWalletDetail(this)" style="cursor:pointer;">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;"><div style="display:flex;align-items:center;gap:10px;"><div style="width:36px;height:36px;border-radius:8px;display:flex;align-items:center;justify-content:center;background:' + iconBg + ';"><i data-lucide="' + walletIcon + '" class="w-4 h-4" style="color:' + iconColor + ';"></i></div><div><div class="text-sm font-semibold">' + esc(w.name) + '</div><div class="text-[10px]" style="color:var(--c-sub);">' + esc(w.number || w.type) + "</div></div></div>" +
      '<div class="text-right"><div class="mono text-base font-bold ' + (isNeg ? "text-c-danger" : "text-c-success") + '">Rp' + fmt(Math.abs(bal)) + '</div><div class="text-[10px]" style="color:var(--c-sub);">' + (isNeg ? "deficit" : "available") + '</div></div><button class="flex-shrink-0 p-2" style="color:var(--c-sub);background:none;border:none;cursor:pointer;" onclick="event.stopPropagation();showWalletActions(' + idx + ')" aria-label="Wallet actions"><i data-lucide="ellipsis-vertical" class="w-4 h-4"></i></button></div>' +
      '<div class="wallet-detail" style="display:none;margin-top:16px;padding-top:12px;border-top:1px solid var(--c-border);"><div class="text-[10px] font-semibold uppercase mb-2" style="color:var(--c-sub);letter-spacing:0.05em;">Reconciliation</div><div class="grid grid-cols-2 gap-2 mb-3"><div class="flex justify-between text-[11px] px-2 py-1 rounded" style="background:rgba(74,140,111,0.04);"><span style="color:var(--c-sub);">Income</span><span class="mono text-c-success">+Rp' + fmt(bd.income || 0) + '</span></div><div class="flex justify-between text-[11px] px-2 py-1 rounded" style="background:rgba(74,140,111,0.04);"><span style="color:var(--c-sub);">Transfers In</span><span class="mono text-c-success">+Rp' + fmt(bd.transfersIn || 0) + '</span></div><div class="flex justify-between text-[11px] px-2 py-1 rounded" style="background:rgba(196,75,75,0.04);"><span style="color:var(--c-sub);">Expenses</span><span class="mono text-c-danger">−Rp' + fmt(bd.expenses || 0) + '</span></div><div class="flex justify-between text-[11px] px-2 py-1 rounded" style="background:rgba(196,75,75,0.04);"><span style="color:var(--c-sub);">Transfers Out</span><span class="mono text-c-danger">−Rp' + fmt(bd.transfersOut || 0) + '</span></div></div><div class="flex justify-between text-xs font-semibold px-2 py-2 rounded mb-3" style="background:rgba(53,88,114,0.04);"><span>Net Balance</span><span class="mono ' + (bal >= 0 ? "text-c-success" : "text-c-danger") + '">Rp' + fmt(Math.abs(bal)) + '</span></div><div class="text-[10px] font-semibold uppercase mb-2" style="color:var(--c-sub);letter-spacing:0.05em;">Activity</div>' + (txnRows || '<div class="text-xs" style="color:var(--c-sub);">No transactions yet</div>') + '<div class="text-[10px] font-semibold uppercase mt-3 mb-2" style="color:var(--c-sub);letter-spacing:0.05em;">Riwayat Saldo Awal</div>' + (auditRows || '<div class="text-xs" style="color:var(--c-sub);">Belum ada perubahan saldo awal</div>') + "</div></div>";
  }).join("");
  return '<h1 class="text-2xl font-bold" style="color:var(--c-primary);">Wallets</h1><p class="page-subtitle">Track balances — income, expenses, and transfers — all reconcilable</p>' +
    '<div class="card p-4 mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"><div><div class="text-[10px] uppercase" style="color:var(--c-sub);">Total Liquid</div><div class="mono text-lg font-bold ' + (totalLiquid >= 0 ? "text-c-success" : "text-c-danger") + '">Rp' + fmt(Math.abs(totalLiquid)) + '</div></div><div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto"><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center justify-center gap-1.5" onclick="showAddWallet()"><i data-lucide="plus" class="w-4 h-4"></i> Add Wallet</button><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center justify-center gap-1.5" onclick="showTransfer()"><i data-lucide="arrow-left-right" class="w-4 h-4"></i> Transfer</button></div></div>' +
    (walletCards || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">No wallets</span></div>');
}
function toggleWalletDetail(card) { var d = card.querySelector(".wallet-detail"); if (d) d.style.display = d.style.display === "block" ? "none" : "block"; }

/* ── GOALS ── */
function renderGoals() {
  var totalEarmarked = M.earmarks.reduce(function (s, e) { return s + e.amount; }, 0);
  var goalCards = M.goals.map(function (g, idx) {
    var prog = goalProgress(g.name);
    var pctD = g.target > 0 ? (prog / g.target * 100) : 0;
    var rem = g.target - prog;
    var earmarkRows = M.earmarks.filter(function (e) { return e.goal === g.name; }).map(function (e) {
      return '<div class="flex items-center justify-between text-[11px] py-1 px-2 rounded" style="background:rgba(53,88,114,0.02);"><span style="color:var(--c-sub);">' + esc(e.source) + ' <button onclick="event.stopPropagation();deleteEarmark(' + e.id + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);">×</button></span><span class="mono font-medium" style="color:var(--c-ink);">Rp' + fmt(e.amount) + "</span></div>";
    }).join("");
    return '<div class="card p-5 mb-3"><div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:12px;"><div class="flex items-center gap-3"><div style="width:40px;height:40px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:rgba(122,170,206,0.10);"><i data-lucide="' + (g.icon || "target") + '" class="w-5 h-5" style="color:var(--c-focus);"></i></div><div><h3 class="font-semibold">' + esc(g.name) + ' <button onclick="showEditGoal(' + idx + ')" style="background:none;border:none;cursor:pointer;color:var(--c-sub);font-size:11px;margin-left:4px;"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button></h3><p class="text-xs" style="color:var(--c-sub);">Target: Rp' + fmt(g.target) + '</p></div></div><div class="text-right"><div class="mono text-lg font-bold ' + (prog >= g.target ? "text-c-success" : "text-c-primary") + '">Rp' + fmt(prog) + '</div><div class="text-[10px]" style="color:var(--c-sub);">' + pctD.toFixed(0) + "%</div></div></div>" +
      '<div style="height:8px;border-radius:4px;margin-bottom:16px;background:var(--c-bg);"><div style="height:8px;border-radius:4px;width:' + Math.min(pctD, 100) + "%;background:" + (pctD >= 100 ? "var(--c-success)" : "var(--c-focus)") + ';"></div></div><div class="text-[10px] font-semibold uppercase mb-2" style="color:var(--c-sub);letter-spacing:0.05em;">Earmarked From</div>' + (earmarkRows || '<div class="text-xs" style="color:var(--c-sub);">No allocations yet</div>') + '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;"><span class="text-xs" style="color:var(--c-sub);">' + (rem > 0 ? "Rp" + fmt(rem) + " remaining" : "Goal reached!") + '</span><button class="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium" style="background:rgba(122,170,206,0.10);color:var(--c-focus);" onclick="event.stopPropagation();showAddEarmark(' + idx + ')"><i data-lucide="plus" class="w-3 h-3"></i> Allocate</button></div></div>';
  }).join("");
  return '<h1 class="text-2xl font-bold" style="color:var(--c-primary);">Goals</h1><p class="page-subtitle">Earmark money from wallets and assets toward your savings targets</p>' +
    '<div class="card p-4 mb-4" style="display:flex;align-items:center;justify-content:space-between;"><div><div class="text-[10px] uppercase" style="color:var(--c-sub);">Total Earmarked</div><div class="mono text-lg font-bold text-c-primary">Rp' + fmt(totalEarmarked) + '</div><div class="text-[9px] mt-0.5" style="color:var(--c-sub);">across ' + M.goals.length + ' goals</div></div><button class="btn-primary px-4 py-2 rounded-lg text-sm flex items-center gap-1.5" onclick="showAddGoal()"><i data-lucide="plus" class="w-4 h-4"></i> New Goal</button></div>' +
    (goalCards || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">No goals yet</span></div>');
}

/* ── API & AI ── */
function renderAPI() {
  var endpoints = [
    ["GET", "/api/dashboard", "Current month totals, health, budgets, cicilan"],
    ["POST", "/api/movements", "Log a new movement"],
    ["GET", "/api/movements", "List movements (filterable by kind, wallet, month)"],
    ["GET", "/api/stats", "Stats by kind and cash-flow proof"],
    ["GET", "/api/cicilan", "List all active installments"],
    ["GET", "/api/budgets", "Current month budgets with progress"],
    ["GET", "/api/net-worth", "Net worth time-series"],
  ];
  var apiCards = endpoints.map(function (e) {
    return '<div class="flex flex-col gap-1 py-2.5" style="border-bottom:1px solid rgba(53,88,114,0.04);"><div class="flex items-center gap-2 flex-wrap"><span class="px-1.5 py-0.5 rounded text-white font-mono" style="font-size: 10px; background: var(--c-primary);">' + e[0] + '</span><span class="mono text-xs break-all">' + e[1] + '</span></div><div class="text-xs" style="color: var(--c-sub);">' + e[2] + "</div></div>";
  }).join("");
  var tokenRows = (M._tokens || []).map(function (t) { return '<tr><td class="p-2">' + esc(t.label) + '</td><td class="p-2 mono text-xs">' + esc(t.prefix) + '</td><td class="p-2 text-xs" style="color:var(--c-sub);">' + (t.created_at || "").slice(0, 10) + '</td><td class="p-2"><button class="text-xs hover:underline" style="color:var(--c-danger);" onclick="revokeToken(' + t.id + ')">Revoke</button></td></tr>'; }).join("");
  return '<h1 class="text-2xl font-bold" style="color: var(--c-primary);">API Keys</h1><p class="page-subtitle">Manage API tokens for AI agents and integrations</p>' +
    '<div class="card p-5 mb-4"><div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3"><div class="section-title" style="margin-bottom:0;">Active Tokens</div><button class="btn-primary px-3 py-1.5 rounded-lg text-xs flex items-center justify-center gap-1 w-full sm:w-auto" onclick="generateToken()"><i data-lucide="plus" class="w-3.5 h-3.5"></i> Generate</button></div>' +
    '<div id="newTokenWrap"></div><div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b" style="font-size:10px;color:var(--c-sub);text-transform:uppercase;letter-spacing:0.05em;border-color:rgba(53,88,114,0.08);"><th class="p-2 text-left">Label</th><th class="p-2 text-left">Prefix</th><th class="p-2 text-left">Created</th><th class="p-2"></th></tr></thead><tbody id="tokenTableBody">' + (tokenRows || '<tr><td colspan="4" class="p-2 text-xs" style="color:var(--c-sub);">No tokens</td></tr>') + "</tbody></table></div></div>" +
    '<div class="card p-5"><div class="flex items-center justify-between mb-2"><div class="section-title" style="margin-bottom:0;">Quick Start</div><button class="text-xs flex items-center gap-1 px-2 py-1 rounded" style="color:var(--c-sub);background:rgba(53,88,114,0.04);" onclick="copyCode(\'apiQuickStart\')"><i data-lucide="copy" class="w-3 h-3"></i> Copy</button></div><pre id="apiQuickStart" class="code-block p-4 rounded-lg text-xs mb-4" style="background:var(--c-primary);color:#e2e8f0;">export KOTECASH_TOKEN="kote_..."\nexport KOTECASH_BASE="' + API_BASE + '"\n\ncurl -H "Authorization: Bearer $KOTECASH_TOKEN" \\\n     "$KOTECASH_BASE/api/dashboard"</pre><div class="section-title">Endpoints</div>' + apiCards + "</div>";
}
function copyCode(id) {
  var el = document.getElementById(id);
  if (!el) return;
  var txt = el.textContent;
  if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { toast("Copied"); }, function () { toast("Copy failed", true); });
  else toast("Copy not supported", true);
}

/* =================================================================
   MODAL FORMS (wired to API)
   ================================================================= */
function fld(id, label, extra, val) {
  return '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">' + label + "</label>" + extra.replace('id="__"', 'id="' + id + '"').replace('value="__"', 'value="' + (val != null ? val : "") + '"') + "</div>";
}
function inp(t) { return '<input type="' + t + '" class="w-full px-3 py-2 rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);" id="__" value="__">'; }
function sel(opts) { return '<select class="w-full px-3 py-2 rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);" id="__">' + opts + "</select>"; }
function saveBtn(label, onclick) { return '<button class="btn-primary w-full py-2 rounded-lg text-sm" onclick="' + onclick + '">' + label + "</button>"; }
function today() { return new Date().toISOString().slice(0, 10); }
function curMonth() { return new Date().toISOString().slice(0, 7); }

/* Movements (Ledger add/edit/delete) */
function setFieldError(id, msg) {
  var el = document.getElementById(id);
  var errEl = document.getElementById(id + "Err");
  if (el) {
    if (msg) {
      el.setAttribute("aria-invalid", "true");
      el.setAttribute("aria-describedby", id + "Err");
      el.style.borderColor = "var(--c-danger)";
    } else {
      el.removeAttribute("aria-invalid");
      el.removeAttribute("aria-describedby");
      el.style.borderColor = "var(--c-focus)";
    }
  }
  if (errEl) {
    errEl.textContent = msg || "";
    errEl.style.display = msg ? "block" : "none";
  }
}

function updateMovementFormFields() {
  var typeEl = document.getElementById("mfType");
  if (!typeEl) return;
  var t = typeEl.value;
  var srcWrap = document.getElementById("mfSrcWrap");
  var dstWrap = document.getElementById("mfDstWrap");
  var catWrap = document.getElementById("mfCatWrap");
  var catEl = document.getElementById("mfCat");
  var adjWrap = document.getElementById("mfAdjWrap");
  var adjEl = document.getElementById("mfAdjDir");
  var pairDirWrap = document.getElementById("mfPairDirWrap");
  var pairDirEl = document.getElementById("mfPairDir");
  var pairWrap = document.getElementById("mfPairWrap");
  var debtWrap = document.getElementById("mfDebtWrap");
  var isAdj = t === "adjustment";
  var isInterest = t === "interest";
  var isPair = t === "pair" || t === "passthrough";
  var isDebt = t === "debt";
  var dir = isPair || isDebt ? (pairDirEl ? pairDirEl.value : "out") : (adjEl ? adjEl.value : "in");
  var isDirMode = isAdj || isPair || isDebt;
  if (adjWrap) adjWrap.style.display = isAdj ? "block" : "none";
  if (pairDirWrap) pairDirWrap.style.display = (isPair || isDebt) ? "block" : "none";
  if (pairWrap) pairWrap.style.display = isPair ? "block" : "none";
  if (debtWrap) debtWrap.style.display = isDebt ? "block" : "none";
  if (srcWrap) srcWrap.style.display = (t === "expense" || t === "transfer" || (isDirMode && dir === "out")) ? "block" : "none";
  if (dstWrap) dstWrap.style.display = (t === "income" || t === "transfer" || isInterest || (isDirMode && dir === "in")) ? "block" : "none";
  if (catWrap) catWrap.style.display = (t === "income" || t === "expense" || isInterest) ? "block" : "none";
  if (catEl && (t === "income" || t === "expense" || isInterest)) {
    var list = t === "expense" ? M.expenseCats : M.incomeCats;
    var cur = catEl.value;
    var opts = isInterest ? '<option value="">— kosong —</option>' : "";
    opts += list.map(function (c) {
      return '<option value="' + esc(c) + '" ' + (cur === c ? "selected" : "") + ">" + esc(c) + "</option>";
    }).join("");
    catEl.innerHTML = opts;
    if (cur) catEl.value = cur;
  }
}

function showAddTransaction(editId) {
  var t = editId ? M.txns.find(function (x) { return x.id === editId; }) : null;
  var initType = "expense";
  var knownTypes = ["expense", "income", "transfer", "adjustment", "interest", "pair", "passthrough", "debt"];
  if (t) {
    if (knownTypes.indexOf(t.kind) !== -1) initType = t.kind;
    else if (t.dst_kind && !t.src_kind) initType = "income";
    else initType = "expense";
  }
  var cats = initType === "expense" ? M.expenseCats : M.incomeCats;
  var catOpts = (initType === "interest" ? '<option value="">— kosong —</option>' : "") + cats.map(function (c) {
    var selCat = t && ((t.category_id && nameById(CATMAP, t.category_id) === c) || (!t.category_id && initType === "income" && t.label === c));
    return '<option value="' + esc(c) + '" ' + (selCat ? "selected" : "") + ">" + esc(c) + "</option>";
  }).join("");
  var adjDir = t && t.kind === "adjustment" ? (t.src_kind === "wallet" ? "out" : "in") : "in";
  var srcWalletOpts = M.wallets.map(function (w) {
    var selAttr = t && t.src_kind === "wallet" && t.src_id === w.id ? "selected" : "";
    return '<option value="wallet:' + w.id + '" ' + selAttr + ">" + esc(w.name) + "</option>";
  }).join("") + M.creditCards.map(function (cc) {
    var selAttr = t && t.src_kind === "credit_card" && t.src_id === cc.id ? "selected" : "";
    return '<option value="credit_card:' + cc.id + '" ' + selAttr + ">Kartu: " + esc(cc.name) + "</option>";
  }).join("");
  var dstWalletOpts = M.wallets.map(function (w) {
    var selAttr = t && t.dst_kind === "wallet" && t.dst_id === w.id ? "selected" : "";
    return '<option value="wallet:' + w.id + '" ' + selAttr + ">" + esc(w.name) + "</option>";
  }).join("");
  var pairOpts = M.pairs.filter(function (p) { return p.status === "open"; }).map(function (p) {
    var selAttr = t && t.pair_id === p.id ? " selected" : "";
    return '<option value="' + p.id + '"' + selAttr + ">" + esc(p.code + (p.title ? " · " + p.title : "")) + "</option>";
  }).join("");
  var debtOpts = M.debts.filter(function (d) { return d.status === "open"; }).map(function (d) {
    var selAttr = t && t.debt_id === d.id ? " selected" : "";
    var lbl = (d.direction === "receivable" ? "Piutang " : "Utang ") + (d.person_name || "");
    return '<option value="' + d.id + '"' + selAttr + ">" + esc(lbl) + "</option>";
  }).join("");
  var dirInit = t && t.dst_kind === "wallet" && t.src_kind !== "wallet" ? "in" : "out";
  var scopeInit = t && t.scope ? t.scope : "";

  openModal(t ? "Ubah Gerakan" : "Tambah Gerakan",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Jumlah (IDR)</label>' +
        '<input type="text" inputmode="numeric" id="mfAmount" value="' + (t ? t.amount : "") + '" oninput="setFieldError(\'mfAmount\', \'\')" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);" placeholder="Contoh: 45000">' +
        '<p id="mfAmountErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p>' +
      "</div>" +
      '<div class="grid grid-cols-2 gap-3">' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Jenis</label><select id="mfType" onchange="updateMovementFormFields()" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' +
          '<option value="expense" ' + (initType === "expense" ? "selected" : "") + '>Pengeluaran</option>' +
          '<option value="income" ' + (initType === "income" ? "selected" : "") + '>Pemasukan</option>' +
          '<option value="transfer" ' + (initType === "transfer" ? "selected" : "") + '>Transfer</option>' +
          '<option value="adjustment" ' + (initType === "adjustment" ? "selected" : "") + '>Penyesuaian saldo</option>' +
          '<option value="interest" ' + (initType === "interest" ? "selected" : "") + '>Bunga bank</option>' +
          '<option value="pair" ' + (initType === "pair" ? "selected" : "") + '>Reimburse atau Langganan</option>' +
          '<option value="passthrough" ' + (initType === "passthrough" ? "selected" : "") + '>Titipan</option>' +
          '<option value="debt" ' + (initType === "debt" ? "selected" : "") + '>Utang atau Piutang</option>' +
        "</select></div>" +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Tanggal</label><input type="date" id="mfDate" value="' + (t ? t.date : today()) + '" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);"></div>' +
      "</div>" +
      '<div id="mfAdjWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Arah Penyesuaian</label><select id="mfAdjDir" onchange="updateMovementFormFields()" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);"><option value="in" ' + (adjDir === "in" ? "selected" : "") + '>Tambah saldo (dari luar ke dompet)</option><option value="out" ' + (adjDir === "out" ? "selected" : "") + '>Kurangi saldo (dari dompet ke luar)</option></select></div>' +
      '<div id="mfSrcWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Dompet Sumber</label><select id="mfSrcWallet" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' + srcWalletOpts + '</select><p id="mfSrcWalletErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
      '<div id="mfDstWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Dompet Tujuan</label><select id="mfDstWallet" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' + dstWalletOpts + '</select><p id="mfDstWalletErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
      '<div id="mfPairDirWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Arah</label><select id="mfPairDir" onchange="updateMovementFormFields()" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);"><option value="out" ' + (dirInit === "out" ? "selected" : "") + '>Uang keluar dari dompet</option><option value="in" ' + (dirInit === "in" ? "selected" : "") + '>Uang masuk ke dompet</option></select></div>' +
      '<div id="mfPairWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Pasangan</label><select id="mfPairId" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' + (pairOpts || '<option value="">Belum ada pasangan terbuka</option>') + '</select></div>' +
      '<div id="mfDebtWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Utang atau Piutang</label><select id="mfDebtId" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' + (debtOpts || '<option value="">Belum ada utang terbuka</option>') + '</select></div>' +
      '<div id="mfScopeWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Scope</label><select id="mfScope" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);"><option value="" ' + (scopeInit === "" ? "selected" : "") + '>Ikut default kategori</option><option value="personal" ' + (scopeInit === "personal" ? "selected" : "") + '>Personal</option><option value="sidejob" ' + (scopeInit === "sidejob" ? "selected" : "") + '>Sidejob</option></select></div>' +
      '<div id="mfCatWrap"><label class="block text-xs mb-1" style="color:var(--c-sub);">Kategori</label><select id="mfCat" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' + catOpts + "</select></div>" +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Tag</label><input type="text" list="mfTagList" id="mfTags" value="' + esc(t && t.tags ? t.tags.map(function (x) { return x.name; }).join(", ") : "") + '" oninput="setFieldError(\'mfTags\', \'\')" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);" placeholder="Contoh: LUPA, Project Contoh 2026"><datalist id="mfTagList">' + M.tags.map(function (tg) { return '<option value="' + esc(tg.name) + '"></option>'; }).join("") + '</datalist><p id="mfTagsErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Catatan</label><input type="text" id="mfNotes" value="' + esc(t ? (t.desc || "") : "") + '" oninput="setFieldError(\'mfNotes\', \'\')" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);"><p id="mfNotesErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
      '<button id="mfSubmitBtn" class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="saveTransaction(' + (editId || "0") + ')">' + (t ? "Simpan" : "Tambah Gerakan") + "</button>" +
    "</div>"
  );
  updateMovementFormFields();
}

function parseAccountRef(val) {
  if (!val) return { kind: null, id: null };
  var parts = val.split(":");
  return { kind: parts[0], id: Number(parts[1]) };
}

async function saveTransaction(id) {
  var rawAmt = (document.getElementById("mfAmount").value || "").trim().replace(/\./g, "");
  if (!rawAmt) {
    setFieldError("mfAmount", "Jumlah wajib diisi.");
    document.getElementById("mfAmount").focus();
    return;
  }
  if (!/^\d+$/.test(rawAmt)) {
    setFieldError("mfAmount", "Jumlah harus angka bulat rupiah tanpa desimal.");
    document.getElementById("mfAmount").focus();
    return;
  }
  var amount = Number(rawAmt);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    setFieldError("mfAmount", "Jumlah harus lebih besar dari 0.");
    document.getElementById("mfAmount").focus();
    return;
  }

  var mode = document.getElementById("mfType").value;
  var src = { kind: null, id: null };
  var dst = { kind: null, id: null };
  var categoryId = null;

  if (mode === "expense") {
    src = parseAccountRef(document.getElementById("mfSrcWallet").value);
    if (!src.kind || !src.id) {
      setFieldError("mfSrcWallet", "Pilih dompet atau kartu sumber.");
      return;
    }
    categoryId = catId(document.getElementById("mfCat").value) || null;
  } else if (mode === "income") {
    dst = parseAccountRef(document.getElementById("mfDstWallet").value);
    if (!dst.kind || !dst.id) {
      setFieldError("mfDstWallet", "Pilih dompet tujuan.");
      return;
    }
    categoryId = catId(document.getElementById("mfCat").value) || null;
  } else if (mode === "transfer") {
    src = parseAccountRef(document.getElementById("mfSrcWallet").value);
    dst = parseAccountRef(document.getElementById("mfDstWallet").value);
    if (!src.id || !dst.id || (src.kind === dst.kind && src.id === dst.id)) {
      setFieldError("mfDstWallet", "Dompet tujuan harus berbeda dari dompet sumber.");
      return;
    }
  } else if (mode === "adjustment") {
    var adjDir = document.getElementById("mfAdjDir").value;
    if (adjDir === "out") {
      src = parseAccountRef(document.getElementById("mfSrcWallet").value);
      if (!src.kind || !src.id) {
        setFieldError("mfSrcWallet", "Pilih dompet sumber.");
        return;
      }
    } else {
      dst = parseAccountRef(document.getElementById("mfDstWallet").value);
      if (!dst.kind || !dst.id) {
        setFieldError("mfDstWallet", "Pilih dompet tujuan.");
        return;
      }
    }
    if (!(document.getElementById("mfNotes").value || "").trim()) {
      setFieldError("mfNotes", "Alasan penyesuaian wajib diisi.");
      return;
    }
    categoryId = null;
  } else if (mode === "interest") {
    dst = parseAccountRef(document.getElementById("mfDstWallet").value);
    if (!dst.kind || !dst.id) {
      setFieldError("mfDstWallet", "Pilih dompet tujuan.");
      return;
    }
    var catVal = document.getElementById("mfCat").value;
    categoryId = catVal ? (catId(catVal) || null) : null;
  } else if (mode === "pair" || mode === "passthrough") {
    var pairIdVal = Number(document.getElementById("mfPairId").value);
    if (!pairIdVal) { toast("Pilih pasangan dulu.", true); return; }
    var pairDir = document.getElementById("mfPairDir").value;
    if (pairDir === "out") {
      src = parseAccountRef(document.getElementById("mfSrcWallet").value);
      if (!src.id) { setFieldError("mfSrcWallet", "Pilih dompet sumber."); return; }
    } else {
      dst = parseAccountRef(document.getElementById("mfDstWallet").value);
      if (!dst.id) { setFieldError("mfDstWallet", "Pilih dompet tujuan."); return; }
    }
    categoryId = null;
  } else if (mode === "debt") {
    var debtIdVal = Number(document.getElementById("mfDebtId").value);
    var debtObj = M.debts.find(function (d) { return d.id === debtIdVal; });
    if (!debtObj) { toast("Pilih utang atau piutang dulu.", true); return; }
    var debtDir = document.getElementById("mfPairDir").value;
    var dWallet = parseAccountRef(document.getElementById(debtDir === "out" ? "mfSrcWallet" : "mfDstWallet").value);
    if (!dWallet.id) { toast("Pilih dompet dulu.", true); return; }
    var acctKind = debtObj.direction === "payable" ? "payable" : "receivable";
    if (debtDir === "out") { src = dWallet; dst = { kind: acctKind, id: debtIdVal }; }
    else { src = { kind: acctKind, id: debtIdVal }; dst = dWallet; }
    categoryId = null;
  }
  var bodyPairId = (mode === "pair" || mode === "passthrough") ? Number(document.getElementById("mfPairId").value) : null;
  var bodyDebtId = mode === "debt" ? Number(document.getElementById("mfDebtId").value) : null;
  var scopeVal = (document.getElementById("mfScope")?.value || "") || null;

  var tagsRaw = (document.getElementById("mfTags")?.value || "");
  var tags = tagsRaw.split(",").map(function (s) { return s.trim(); }).filter(Boolean);

  var body = {
    amount: amount,
    date: document.getElementById("mfDate").value,
    category_id: categoryId,
    description: document.getElementById("mfNotes").value,
    src_kind: src.kind,
    src_id: src.id,
    dst_kind: dst.kind,
    dst_id: dst.id,
    tags: tags,
    create_missing_tags: true,
    pair_id: bodyPairId,
    debt_id: bodyDebtId,
    scope: scopeVal,
  };
  body.kind = mode;

  var btn = document.getElementById("mfSubmitBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Menyimpan..."; }
  try {
    if (id) await api("/api/movements/" + id, { method: "PUT", body: body });
    else await api("/api/movements", { method: "POST", body: body });
    closeModal(); await reload("ledger"); toast("Tersimpan");
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = id ? "Simpan" : "Tambah Gerakan"; }
    if (e.field === "amount") {
      setFieldError("mfAmount", e.message);
      document.getElementById("mfAmount").focus();
    } else if (e.field === "tags") {
      setFieldError("mfTags", e.message);
      document.getElementById("mfTags").focus();
    } else if (e.field === "description") {
      setFieldError("mfNotes", e.message);
      document.getElementById("mfNotes").focus();
    } else if (e.field === "category_id") {
      toast(e.message, true);
    } else {
      toast(e.message, true);
    }
  }
}
async function editTransaction(id) { showAddTransaction(id); }
async function deleteTransaction(id) {
  if (!confirm("Hapus gerakan ini?")) return;
  try { await api("/api/movements/" + id, { method: "DELETE" }); await reload("ledger"); toast("Terhapus"); } catch (e) { toast(e.message, true); }
}

/* ── PASANGAN ── */
function pairBadge(p) {
  if (p.status !== "closed") return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-focus);">Terbuka</span>';
  if (p.result_type === "cuan") return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-success);">Cuan Rp' + fmt(p.result_amount) + '</span>';
  if (p.result_type === "boncos") return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-danger);">Boncos Rp' + fmt(Math.abs(p.result_amount)) + '</span>';
  return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-sub);">Impas</span>';
}
function pairTypeLabel(t) {
  if (t === "subscription") return "Langganan";
  if (t === "passthrough") return "Titipan";
  return "Reimburse";
}
function renderPairs() {
  var inbox = M.pairInbox || [];
  var inboxHTML = inbox.length ? inbox.map(function (m) {
    var wname = m.src_wallet_name || m.dst_wallet_name || "";
    var dir = m.dst_kind === "wallet" && m.src_kind !== "wallet" ? "masuk" : "keluar";
    return '<div class="card-row flex-wrap gap-2">' +
      '<div class="flex-1 min-w-0"><div class="text-sm font-medium truncate" style="color:var(--c-ink);">' + esc(m.description || "(tanpa catatan)") + '</div>' +
      '<div class="text-[11px]" style="color:var(--c-sub);">' + esc(m.date || "") + ' · ' + esc(wname) + ' · ' + dir + '</div></div>' +
      '<span class="mono text-sm font-semibold flex-shrink-0">Rp' + fmt(m.amount) + '</span>' +
      '<button class="btn-primary px-3 min-h-[44px] rounded-lg text-xs flex-shrink-0" onclick="showLinkPairModal(' + m.id + ')">Tempel</button>' +
    '</div>';
  }).join("") : '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Kotak kosong. Semua uang pasangan sudah terpasang.</span></div>';

  function pairCard(p) {
    var expected = "Keluar Rp" + fmt(p.expected_out || 0) + " · Masuk Rp" + fmt(p.expected_in || 0);
    var actual = "Keluar Rp" + fmt(p.actual_out || 0) + " · Masuk Rp" + fmt(p.actual_in || 0);
    return '<div class="card p-4 mb-3 min-w-0">' +
      '<div class="flex items-start justify-between gap-2 flex-wrap mb-2">' +
        '<div class="min-w-0"><div class="text-sm font-semibold flex items-center gap-1.5 flex-wrap" style="color:var(--c-ink);">' +
          '<span class="mono">' + esc(p.code) + '</span><span>' + esc(p.title || pairTypeLabel(p.pair_type)) + '</span></div>' +
          '<div class="text-[11px]" style="color:var(--c-sub);">Partner: ' + esc(p.partner_name || "-") + ' · ' + pairTypeLabel(p.pair_type) + ' · ' + (p.certainty === "unsure" ? "Belum pasti" : "Pasti") + '</div></div>' +
        pairBadge(p) +
      '</div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] mb-3" style="color:var(--c-sub);">' +
        '<div>Perkiraan: <span class="mono">' + expected + '</span></div>' +
        '<div>Aktual: <span class="mono">' + actual + '</span></div>' +
      '</div>' +
      '<div class="flex gap-2 flex-wrap">' +
        '<button class="px-3 min-h-[44px] rounded-lg text-xs font-semibold" style="background:rgba(53,88,114,0.06);color:var(--c-ink);" onclick="openPairDetail(' + p.id + ')">Detail</button>' +
        (p.status === "open"
          ? '<button class="px-3 min-h-[44px] rounded-lg text-xs font-semibold text-white" style="background:var(--c-success);" onclick="closePair(' + p.id + ')">Tutup pasangan</button>'
          : '<button class="px-3 min-h-[44px] rounded-lg text-xs font-semibold" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="showReopenPair(' + p.id + ')">Buka lagi</button>') +
      '</div></div>';
  }
  var openPairs = M.pairs.filter(function (p) { return p.status === "open"; });
  var closedPairs = M.pairs.filter(function (p) { return p.status !== "open"; });

  return '<div class="flex items-center justify-between gap-2 flex-wrap mb-2"><div><h1 class="text-2xl font-bold" style="color:var(--c-primary);">Pasangan</h1>' +
    '<p class="page-subtitle" style="margin-bottom:0;">Reimburse, langganan, dan titipan</p></div>' +
    '<button class="btn-primary px-4 min-h-[44px] rounded-lg text-sm flex items-center gap-1.5" onclick="showAddPair()"><i data-lucide="plus" class="w-4 h-4"></i> Tambah Pasangan</button></div>' +
    '<div class="section-title mt-4">Kotak Belum Berpasangan (' + inbox.length + ')</div>' + inboxHTML +
    '<div class="section-title mt-6">Pasangan Terbuka (' + openPairs.length + ')</div>' +
    (openPairs.length ? openPairs.map(pairCard).join("") : '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada pasangan terbuka</span></div>') +
    '<div class="section-title mt-6">Pasangan Tertutup (' + closedPairs.length + ')</div>' +
    (closedPairs.length ? closedPairs.map(pairCard).join("") : '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada pasangan tertutup</span></div>');
}
function showAddPair() {
  openModal("Tambah Pasangan",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Kode</label><input id="pfCode" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="P-001"></div>' +
      '<div class="grid grid-cols-2 gap-3">' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Tipe</label><select id="pfType" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"><option value="reimburse">Reimburse</option><option value="subscription">Langganan</option><option value="passthrough">Titipan</option></select></div>' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Kepastian</label><select id="pfCertainty" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"><option value="sure">Pasti</option><option value="unsure">Belum pasti</option></select></div>' +
      '</div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Judul</label><input id="pfTitle" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Nama partner</label><input id="pfPartner" list="pfPersonList" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="Contoh: Budi"><datalist id="pfPersonList">' + (M.persons || []).map(function (p) { return '<option value="' + esc(p.name) + '"></option>'; }).join("") + '</datalist></div>' +
      '<div class="grid grid-cols-2 gap-3">' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Perkiraan masuk</label><input id="pfExpectedIn" type="text" inputmode="numeric" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="0"></div>' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Perkiraan keluar</label><input id="pfExpectedOut" type="text" inputmode="numeric" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="0"></div>' +
      '</div>' +
      '<button class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="savePair()">Simpan Pasangan</button>' +
    '</div>');
}
function numInputVal(id) {
  var raw = (document.getElementById(id).value || "").trim().replace(/\./g, "");
  if (!raw) return 0;
  return Number(raw);
}
async function savePair() {
  var body = {
    code: (document.getElementById("pfCode").value || "").trim(),
    pair_type: document.getElementById("pfType").value,
    certainty: document.getElementById("pfCertainty").value,
    title: document.getElementById("pfTitle").value || null,
    partner_name: (document.getElementById("pfPartner").value || "").trim() || undefined,
    expected_in: numInputVal("pfExpectedIn"),
    expected_out: numInputVal("pfExpectedOut"),
  };
  try { await api("/api/pairs", { method: "POST", body: body }); closeModal(); await reload("pairs"); toast("Pasangan tersimpan"); }
  catch (e) { toast(e.message, true); }
}
async function openPairDetail(id) {
  try {
    var p = await api("/api/pairs/" + id);
    var movs = (p.movements || []).map(function (m) {
      var dir = m.dst_kind === "wallet" && m.src_kind !== "wallet" ? "masuk" : "keluar";
      return '<div class="flex items-center justify-between gap-2 py-2 flex-wrap" style="border-bottom:1px solid var(--c-border);">' +
        '<div class="min-w-0"><div class="text-xs font-medium truncate" style="color:var(--c-ink);">' + esc(m.description || "(tanpa catatan)") + '</div>' +
        '<div class="text-[10px]" style="color:var(--c-sub);">' + esc(m.date || "") + ' · ' + dir + '</div></div>' +
        '<div class="flex items-center gap-2 flex-shrink-0"><span class="mono text-xs">Rp' + fmt(m.amount) + '</span>' +
        (p.status === "open" ? '<button class="text-[11px] px-2 min-h-[44px]" style="color:var(--c-danger);" onclick="unlinkPairMovement(' + p.id + ', ' + m.id + ')">Lepas</button>' : '') +
        '</div></div>';
    }).join("") || '<div class="text-xs" style="color:var(--c-sub);">Belum ada gerakan terpasang</div>';
    var resultText = p.status === "closed"
      ? (p.result_type === "cuan" ? "Cuan Rp" + fmt(p.result_amount) : p.result_type === "boncos" ? "Boncos Rp" + fmt(Math.abs(p.result_amount)) : "Impas")
      : "Masih terbuka";
    openModal("Detail Pasangan " + p.code,
      '<div style="display:flex;flex-direction:column;gap:10px;">' +
        '<div class="flex items-center justify-between gap-2 flex-wrap"><div class="text-sm font-semibold">' + esc(p.title || pairTypeLabel(p.pair_type)) + '</div>' + pairBadge(p) + '</div>' +
        '<div class="text-xs" style="color:var(--c-sub);">Partner: ' + esc(p.partner_name || "-") + ' · ' + pairTypeLabel(p.pair_type) + ' · ' + (p.certainty === "unsure" ? "Belum pasti" : "Pasti") + '</div>' +
        '<div class="grid grid-cols-2 gap-2 text-xs">' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Masuk aktual</div><div class="mono font-semibold">Rp' + fmt(p.actual_in) + '</div></div>' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Keluar aktual</div><div class="mono font-semibold">Rp' + fmt(p.actual_out) + '</div></div>' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Perkiraan masuk</div><div class="mono font-semibold">Rp' + fmt(p.expected_in) + '</div></div>' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Perkiraan keluar</div><div class="mono font-semibold">Rp' + fmt(p.expected_out) + '</div></div>' +
        '</div>' +
        '<div class="text-sm font-semibold" style="color:var(--c-ink);">Hasil: ' + resultText + '</div>' +
        '<div class="text-xs font-semibold" style="color:var(--c-sub);">Gerakan terpasang</div>' + movs +
        '<div class="flex gap-2 flex-wrap">' +
          (p.status === "open"
            ? '<button class="btn-primary px-4 min-h-[44px] rounded-lg text-sm" onclick="closePair(' + p.id + ')">Tutup pasangan</button>'
            : '<button class="px-4 min-h-[44px] rounded-lg text-sm font-semibold" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="showReopenPair(' + p.id + ')">Buka lagi</button>') +
        '</div>' +
      '</div>');
  } catch (e) { toast(e.message, true); }
}
async function closePair(id) {
  try { await api("/api/pairs/" + id + "/close", { method: "POST", body: {} }); closeModal(); await reload("pairs"); toast("Pasangan ditutup"); }
  catch (e) { toast(e.message, true); }
}
function showReopenPair(id) {
  openModal("Buka Lagi Pasangan",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Alasan buka lagi</label><input id="pfReopenReason" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"></div>' +
      '<button class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="saveReopenPair(' + id + ')">Buka lagi</button>' +
    '</div>');
}
async function saveReopenPair(id) {
  var reason = (document.getElementById("pfReopenReason").value || "").trim();
  try { await api("/api/pairs/" + id + "/reopen", { method: "POST", body: { reason: reason } }); closeModal(); await reload("pairs"); toast("Pasangan dibuka lagi"); }
  catch (e) { toast(e.message, true); }
}
async function unlinkPairMovement(pairId, movId) {
  try { await api("/api/pairs/" + pairId + "/movements/" + movId, { method: "DELETE" }); closeModal(); await reload("pairs"); toast("Gerakan dilepas"); }
  catch (e) { toast(e.message, true); }
}
function showLinkPairModal(movId) {
  var openPairs = M.pairs.filter(function (p) { return p.status === "open"; });
  if (!openPairs.length) { toast("Belum ada pasangan terbuka. Tambah pasangan dulu.", true); return; }
  openModal("Tempel ke Pasangan",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Pilih pasangan</label><select id="lpPair" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;">' +
        openPairs.map(function (p) { return '<option value="' + p.id + '">' + esc(p.code + (p.title ? " · " + p.title : "")) + '</option>'; }).join("") +
      '</select></div>' +
      '<button class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="saveLinkPair(' + movId + ')">Tempel</button>' +
    '</div>');
}
async function saveLinkPair(movId) {
  var pairId = Number(document.getElementById("lpPair").value);
  try { await api("/api/pairs/" + pairId + "/movements", { method: "POST", body: { movement_ids: [movId] } }); closeModal(); await reload("pairs"); toast("Gerakan terpasang"); }
  catch (e) { toast(e.message, true); }
}

/* ── UTANG DAN PIUTANG ── */
function debtStatusBadge(d) {
  if (d.status === "settled") return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-success);">Lunas</span>';
  if (d.status === "written_off") return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-danger);">Dihapus buku</span>';
  return '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white" style="background:var(--c-focus);">Terbuka</span>';
}
function renderDebts() {
  var cards = (M.debts || []).map(function (d) {
    var isRecv = d.direction === "receivable";
    return '<div class="card p-4 mb-3 min-w-0">' +
      '<div class="flex items-start justify-between gap-2 flex-wrap mb-2">' +
        '<div class="min-w-0"><div class="text-sm font-semibold truncate" style="color:var(--c-ink);">' + esc(d.person_name || "-") + '</div>' +
        '<div class="text-[11px]" style="color:var(--c-sub);">' + (isRecv ? "Piutang (orang berutang ke kita)" : "Utang (kita berutang)") + (d.due_date ? " · Jatuh tempo " + esc(d.due_date) : "") + '</div></div>' +
        debtStatusBadge(d) +
      '</div>' +
      '<div class="grid grid-cols-2 gap-2 text-xs mb-3">' +
        '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Pokok</div><div class="mono font-semibold">Rp' + fmt(d.principal) + '</div></div>' +
        '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Sisa</div><div class="mono font-semibold">Rp' + fmt(d.remaining) + '</div></div>' +
      '</div>' +
      '<button class="px-3 min-h-[44px] rounded-lg text-xs font-semibold" style="background:rgba(53,88,114,0.06);color:var(--c-ink);" onclick="openDebtDetail(' + d.id + ')">Detail</button>' +
    '</div>';
  }).join("");
  return '<div class="flex items-center justify-between gap-2 flex-wrap mb-2"><div><h1 class="text-2xl font-bold" style="color:var(--c-primary);">Utang dan Piutang</h1>' +
    '<p class="page-subtitle" style="margin-bottom:0;">Catatan utang orang, terpisah dari cicilan dan kartu kredit</p></div>' +
    '<button class="btn-primary px-4 min-h-[44px] rounded-lg text-sm flex items-center gap-1.5" onclick="showAddDebt()"><i data-lucide="plus" class="w-4 h-4"></i> Tambah</button></div>' +
    (cards || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada utang atau piutang orang</span></div>');
}
function showAddDebt() {
  var walletOpts = M.wallets.map(function (w) { return '<option value="' + w.id + '">' + esc(w.name) + '</option>'; }).join("");
  openModal("Tambah Utang atau Piutang",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Nama orang</label><input id="dfPerson" list="dfPersonList" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="Contoh: Budi"><datalist id="dfPersonList">' + (M.persons || []).map(function (p) { return '<option value="' + esc(p.name) + '"></option>'; }).join("") + '</datalist></div>' +
      '<div class="grid grid-cols-2 gap-3">' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Arah</label><select id="dfDirection" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"><option value="receivable">Piutang (kita meminjamkan)</option><option value="payable">Utang (kita meminjam)</option></select></div>' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Pokok (IDR)</label><input id="dfPrincipal" type="text" inputmode="numeric" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="Contoh: 500000"></div>' +
      '</div>' +
      '<div class="grid grid-cols-2 gap-3">' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Tanggal buka</label><input id="dfOpened" type="date" value="' + today() + '" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"></div>' +
        '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Jatuh tempo</label><input id="dfDue" type="date" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"></div>' +
      '</div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Dompet</label><select id="dfWallet" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;">' + walletOpts + '</select></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Catatan</label><input id="dfNote" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"></div>' +
      '<button class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="saveDebt()">Simpan</button>' +
    '</div>');
}
async function saveDebt() {
  var body = {
    person_name: (document.getElementById("dfPerson").value || "").trim(),
    direction: document.getElementById("dfDirection").value,
    principal: numInputVal("dfPrincipal"),
    opened_at: document.getElementById("dfOpened").value,
    due_date: document.getElementById("dfDue").value || null,
    wallet_id: Number(document.getElementById("dfWallet").value),
    note: (document.getElementById("dfNote").value || "").trim() || null,
  };
  try { await api("/api/debts", { method: "POST", body: body }); closeModal(); await reload("debts"); toast("Utang atau piutang tersimpan"); }
  catch (e) { toast(e.message, true); }
}
async function openDebtDetail(id) {
  try {
    var d = await api("/api/debts/" + id);
    var isRecv = d.direction === "receivable";
    var movs = (d.movements || []).map(function (m) {
      return '<div class="flex items-center justify-between gap-2 py-2 flex-wrap" style="border-bottom:1px solid var(--c-border);">' +
        '<div class="min-w-0"><div class="text-xs font-medium truncate" style="color:var(--c-ink);">' + esc(m.description || "") + '</div>' +
        '<div class="text-[10px]" style="color:var(--c-sub);">' + esc(m.date || "") + '</div></div>' +
        '<span class="mono text-xs flex-shrink-0">Rp' + fmt(m.amount) + '</span></div>';
    }).join("") || '<div class="text-xs" style="color:var(--c-sub);">Belum ada pembayaran</div>';
    var writeOffInfo = d.status === "written_off"
      ? '<div class="p-3 rounded text-xs" style="background:rgba(196,75,75,0.06);"><div class="font-semibold" style="color:var(--c-danger);">Dihapus buku</div>' +
        '<div style="color:var(--c-ink);">Kategori: ' + esc(d.write_off_category_name || "-") + '</div>' +
        '<div style="color:var(--c-sub);">Alasan: ' + esc(d.write_off_reason || "-") + '</div>' +
        '<div class="mono">Sisa dihapus: Rp' + fmt(d.write_off_amount || 0) + '</div></div>'
      : '';
    openModal((isRecv ? "Detail Piutang " : "Detail Utang ") + (d.person_name || ""),
      '<div style="display:flex;flex-direction:column;gap:10px;">' +
        '<div class="flex items-center justify-between gap-2 flex-wrap"><div class="text-sm font-semibold">' + esc(d.person_name || "-") + '</div>' + debtStatusBadge(d) + '</div>' +
        '<div class="grid grid-cols-2 gap-2 text-xs">' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Pokok</div><div class="mono font-semibold">Rp' + fmt(d.principal) + '</div></div>' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Sisa</div><div class="mono font-semibold">Rp' + fmt(d.remaining) + '</div></div>' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Sudah dibayar</div><div class="mono font-semibold">Rp' + fmt(d.paid_amount) + '</div></div>' +
          '<div class="p-2 rounded" style="background:rgba(53,88,114,0.04);"><div style="color:var(--c-sub);">Jatuh tempo</div><div class="mono font-semibold">' + esc(d.due_date || "-") + '</div></div>' +
        '</div>' + writeOffInfo +
        '<div class="text-xs font-semibold" style="color:var(--c-sub);">Pembayaran dan gerakan</div>' + movs +
        '<div class="flex gap-2 flex-wrap">' +
          (d.status === "open" ? '<button class="btn-primary px-4 min-h-[44px] rounded-lg text-sm" onclick="showPayDebt(' + d.id + ')">Bayar sebagian</button>' : '') +
          (d.status === "open" && isRecv ? '<button class="px-4 min-h-[44px] rounded-lg text-sm font-semibold" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="showWriteOffDebt(' + d.id + ')">Hapus buku</button>' : '') +
        '</div>' +
      '</div>');
  } catch (e) { toast(e.message, true); }
}
function showPayDebt(id) {
  var walletOpts = M.wallets.map(function (w) { return '<option value="' + w.id + '">' + esc(w.name) + '</option>'; }).join("");
  openModal("Bayar Sebagian",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Jumlah (IDR)</label><input id="pdAmount" type="text" inputmode="numeric" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="Contoh: 200000"></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Dompet</label><select id="pdWallet" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;">' + walletOpts + '</select></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Tanggal</label><input id="pdDate" type="date" value="' + today() + '" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;"></div>' +
      '<button class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="savePayDebt(' + id + ')">Simpan Pembayaran</button>' +
    '</div>');
}
async function savePayDebt(id) {
  var body = {
    amount: numInputVal("pdAmount"),
    wallet_id: Number(document.getElementById("pdWallet").value),
    date: document.getElementById("pdDate").value,
  };
  try { await api("/api/debts/" + id + "/pay", { method: "POST", body: body }); closeModal(); await reload("debts"); await openDebtDetail(id); toast("Pembayaran tersimpan"); }
  catch (e) { toast(e.message, true); }
}
function showWriteOffDebt(id) {
  var catOpts = (M.categories || []).filter(function (c) { return c.type === "expense"; }).map(function (c) {
    return '<option value="' + c.id + '">' + esc(c.name) + '</option>';
  }).join("");
  openModal("Hapus Buku Piutang",
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      '<p class="text-xs" style="color:var(--c-sub);">Sisa piutang dicatat sebagai pengeluaran tanpa uang keluar dari dompet.</p>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Kategori pengeluaran</label><select id="woCategory" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;">' + catOpts + '</select></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Alasan</label><input id="woReason" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;" placeholder="Contoh: Tidak akan dibayar"></div>' +
      '<button class="btn-primary w-full min-h-[44px] rounded-lg text-sm" onclick="saveWriteOffDebt(' + id + ')">Hapus Buku</button>' +
    '</div>');
}
async function saveWriteOffDebt(id) {
  var body = {
    category_id: Number(document.getElementById("woCategory").value),
    reason: (document.getElementById("woReason").value || "").trim(),
  };
  try { await api("/api/debts/" + id + "/write-off", { method: "POST", body: body }); closeModal(); await reload("debts"); await openDebtDetail(id); toast("Piutang dihapus buku"); }
  catch (e) { toast(e.message, true); }
}

/* Tags */
function openLedgerWithTag(slug) {
  M.ledgerTagFilter = slug || "";
  M.ledgerKindFilter = "";
  navigate("ledger");
}

function renderTags() {
  var statsById = {};
  M.tagStats.forEach(function (s) { statsById[s.id] = s; });
  var reviewTags = M.tags.filter(function (tg) { return tg.needs_review; });
  var reviewIds = reviewTags.map(function (tg) { return tg.id; });
  var lupaMovements = M.txns.filter(function (t) {
    return (t.tags || []).some(function (tg) { return tg.needs_review || reviewIds.indexOf(tg.id) >= 0; });
  });
  var lupaTotal = lupaMovements.reduce(function (s, t) { return s + t.amount; }, 0);

  var lupaRows = lupaMovements.map(function (t) {
    return '<div class="card-row min-w-0">' +
      '<div class="flex-1 min-w-0">' +
        '<div class="text-sm font-medium truncate" style="color:var(--c-ink);">' + esc(t.desc || t.label || "(tanpa catatan)") + '</div>' +
        '<div class="text-[11px] flex flex-wrap gap-1.5" style="color:var(--c-sub);"><span class="mono">' + esc(t.date || "") + '</span><span>·</span><span>' + esc(t.label || "") + '</span>' +
          (t.tags || []).map(function (tg) { return '<span class="px-1.5 py-0.5 rounded text-[9px]" style="background:rgba(212,162,78,0.12);color:var(--c-warning);">' + esc(tg.name) + '</span>'; }).join("") +
        '</div>' +
      '</div>' +
      '<div class="flex items-center gap-1 flex-shrink-0">' +
        '<span class="mono text-sm font-semibold" style="color:var(--c-ink);">Rp' + fmt(t.amount) + '</span>' +
        '<button class="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg" style="color:var(--c-sub);" onclick="editTransaction(' + t.id + ')" aria-label="Ubah gerakan"><i data-lucide="pencil" class="w-4 h-4"></i></button>' +
        '<button class="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[10px] font-semibold" style="color:var(--c-success);" onclick="markLupaFixed(' + t.id + ')" aria-label="Tandai sudah beres">Beres</button>' +
      '</div>' +
    '</div>';
  }).join("");

  var tagCards = M.tags.map(function (tg) {
    var st = statsById[tg.id] || { count: tg.movement_count, total: 0, byKind: [] };
    var kindLines = (st.byKind || []).map(function (k) {
      return '<span class="text-[10px] px-1.5 py-0.5 rounded" style="background:rgba(53,88,114,0.05);color:var(--c-sub);">' + esc(k.label) + ': Rp' + fmt(k.total) + '</span>';
    }).join("");
    var otherOpts = M.tags.filter(function (x) { return x.id !== tg.id; }).map(function (x) {
      return '<option value="' + x.id + '">' + esc(x.name) + '</option>';
    }).join("");
    return '<div class="card p-4 mb-2 min-w-0">' +
      '<div class="flex flex-wrap items-start justify-between gap-2 min-w-0">' +
        '<div class="min-w-0 flex-1">' +
          '<div class="flex items-center gap-1.5 flex-wrap min-w-0">' +
            '<button class="text-sm font-semibold text-left break-words" style="color:var(--c-ink);background:none;border:none;padding:0;cursor:pointer;" onclick="openLedgerWithTag(\'' + esc(tg.slug) + '\')">' + esc(tg.name) + '</button>' +
            (tg.needs_review ? '<span class="text-[9px] px-1.5 py-0.5 rounded-full font-semibold" style="background:rgba(212,162,78,0.12);color:var(--c-warning);">Perlu dicek</span>' : "") +
          '</div>' +
          '<div class="text-[11px] mt-0.5" style="color:var(--c-sub);">' + (tg.movement_count || 0) + ' gerakan · Total Rp' + fmt(st.total || 0) + '</div>' +
          (kindLines ? '<div class="flex flex-wrap gap-1 mt-1.5">' + kindLines + '</div>' : "") +
        '</div>' +
        '<div class="flex items-center gap-1 flex-shrink-0">' +
          '<button class="px-3 min-h-[44px] rounded-lg text-xs font-medium" style="background:rgba(53,88,114,0.05);color:var(--c-primary);" onclick="showRenameTag(' + tg.id + ')">Ganti nama</button>' +
          (otherOpts ? '<button class="px-3 min-h-[44px] rounded-lg text-xs font-medium" style="background:rgba(122,170,206,0.12);color:var(--c-primary);" onclick="showMergeTag(' + tg.id + ')">Gabung</button>' : "") +
        '</div>' +
      '</div>' +
    '</div>';
  }).join("");

  return '<div class="flex flex-wrap items-center justify-between gap-2">' +
      '<div><h1 class="text-2xl font-bold" style="color:var(--c-primary);">Tag</h1>' +
      '<p class="page-subtitle" style="margin-bottom:0;">Kelola tag, gabung tag, dan antrean LUPA</p></div>' +
      '<button class="btn-primary px-4 min-h-[44px] rounded-lg text-sm flex items-center justify-center gap-1.5" onclick="showAddTag()"><i data-lucide="plus" class="w-4 h-4"></i> Tambah Tag</button>' +
    '</div>' +
    '<div class="card p-4 mt-4 mb-5 min-w-0" style="border-left:4px solid ' + (lupaMovements.length ? "var(--c-warning)" : "var(--c-success)") + ';">' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
        '<div><div class="section-title" style="margin-bottom:2px;">Antrean LUPA</div>' +
        '<div class="text-xs" style="color:var(--c-sub);">' + lupaMovements.length + ' gerakan perlu dicek</div></div>' +
        '<div class="mono text-base font-bold" style="color:var(--c-warning);">Rp' + fmt(lupaTotal) + '</div>' +
      '</div>' +
      '<div class="mt-3">' + (lupaRows || '<div class="text-xs" style="color:var(--c-sub);">Tidak ada antrean LUPA</div>') + '</div>' +
    '</div>' +
    '<div class="section-title">Semua Tag</div>' +
    (tagCards || '<div class="card-row"><span class="text-xs" style="color:var(--c-sub);">Belum ada tag</span></div>');
}

function showAddTag() {
  openModal("Tambah Tag", '<div style="display:flex;flex-direction:column;gap:12px;">' +
    '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Nama tag</label><input id="ntName" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);" placeholder="Contoh: Project Contoh 2026"><p id="ntNameErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
    saveBtn("Simpan", "saveTag()") + '</div>');
}
async function saveTag() {
  var name = (document.getElementById("ntName").value || "").trim();
  if (!name) return setFieldError("ntName", "Nama tag wajib diisi.");
  try {
    await api("/api/tags", { method: "POST", body: { name: name } });
    closeModal(); await reload("tags"); toast("Tag tersimpan");
  } catch (e) {
    if (e.field === "name") setFieldError("ntName", e.message); else toast(e.message, true);
  }
}
function showRenameTag(id) {
  var tg = M.tags.find(function (x) { return x.id === id; });
  if (!tg) return;
  openModal("Ganti Nama Tag", '<div style="display:flex;flex-direction:column;gap:12px;">' +
    '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Nama tag</label><input id="rtName" value="' + esc(tg.name) + '" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);"><p id="rtNameErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
    saveBtn("Simpan", "saveRenameTag(" + tg.id + ")") + '</div>');
}
async function saveRenameTag(id) {
  var name = (document.getElementById("rtName").value || "").trim();
  if (!name) return setFieldError("rtName", "Nama tag wajib diisi.");
  try {
    await api("/api/tags/" + id, { method: "PUT", body: { name: name } });
    closeModal(); await reload("tags"); toast("Nama tag diubah");
  } catch (e) {
    if (e.field === "name") setFieldError("rtName", e.message); else toast(e.message, true);
  }
}
function showMergeTag(id) {
  var tg = M.tags.find(function (x) { return x.id === id; });
  if (!tg) return;
  var opts = M.tags.filter(function (x) { return x.id !== id; }).map(function (x) {
    return '<option value="' + x.id + '">' + esc(x.name) + '</option>';
  }).join("");
  openModal("Gabung Tag", '<div style="display:flex;flex-direction:column;gap:12px;">' +
    '<p class="text-xs" style="color:var(--c-sub);">Gabung <b>' + esc(tg.name) + '</b> ke tag lain. Semua gerakan pindah tanpa dobel.</p>' +
    fld("mgInto", "Tag tujuan", sel(opts)) +
    saveBtn("Gabung", "doMergeTag(" + tg.id + ")") + '</div>');
}
async function doMergeTag(id) {
  var intoId = Number(document.getElementById("mgInto").value);
  if (!intoId) return;
  try {
    await api("/api/tags/" + id + "/merge", { method: "POST", body: { into_id: intoId } });
    closeModal(); await reload("tags"); toast("Tag digabung");
  } catch (e) { toast(e.message, true); }
}
async function markLupaFixed(id) {
  var t = M.txns.find(function (x) { return x.id === id; });
  if (!t) return;
  var remaining = (t.tags || []).filter(function (tg) { return !tg.needs_review; }).map(function (tg) { return tg.name; });
  try {
    await api("/api/movements/" + id, { method: "PUT", body: {
      amount: t.amount, date: t.date, category_id: t.category_id, description: t.desc,
      src_kind: t.src_kind, src_id: t.src_id, dst_kind: t.dst_kind, dst_id: t.dst_id,
      tags: remaining, create_missing_tags: true,
    } });
    await reload("tags"); toast("Gerakan ditandai beres");
  } catch (e) { toast(e.message, true); }
}

/* Categories */
function showAddCategory() {
  openModal("Add Category", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("acName", "Name", inp("text")) + fld("acType", "Type", sel('<option value="expense">Expense</option><option value="income">Income</option>')) + saveBtn("Create", "saveCategory()") + "</div>");
}
async function saveCategory() {
  var name = document.getElementById("acName").value; if (!name) return;
  try { await api("/api/categories", { method: "POST", body: { name: name, type: document.getElementById("acType").value } }); closeModal(); await reload("categories"); toast("Created"); } catch (e) { toast(e.message, true); }
}
async function deleteCategory(id) {
  if (!confirm("Delete this category? Linked transactions lose their category.")) return;
  try { await api("/api/categories/" + id, { method: "DELETE" }); await reload("categories"); toast("Deleted"); } catch (e) { toast(e.message, true); }
}

/* Budgets */
function showSetBudget() {
  var catOpts = M.expenseCats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");
  openModal("Set Budget", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("sbCat", "Category", sel(catOpts)) + fld("sbAmt", "Monthly Budget (IDR)", inp("number")) + fld("sbMonth", "Month", inp("month").replace('value=""', ""), curMonth()) + saveBtn("Save", "saveBudget()") + "</div>");
}
async function saveBudget() {
  var amt = parseInt(document.getElementById("sbAmt").value) || 0; if (!amt) return;
  try { await api("/api/budgets", { method: "POST", body: { category_id: catId(document.getElementById("sbCat").value), budget_amount: amt, month: document.getElementById("sbMonth").value } }); closeModal(); await reload("budgets"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
async function deleteBudget(id) {
  if (!confirm("Delete this budget?")) return;
  try { await api("/api/budgets/" + id, { method: "DELETE" }); await reload("budgets"); toast("Deleted"); } catch (e) { toast(e.message, true); }
}

/* Cicilan */
function showAddCicilan() {
  openModal("Add Cicilan", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("ciName", "Name", inp("text")) + '<div class="grid grid-cols-2 gap-3">' + fld("ciTotal", "Total (IDR)", inp("number")) + fld("ciMonthly", "Monthly (IDR)", inp("number")) + "</div>" + '<div class="grid grid-cols-2 gap-3">' + fld("ciTenor", "Tenor (months)", inp("number")) + fld("ciInterest", "Interest (%)", inp("number")) + "</div>" + '<div class="grid grid-cols-2 gap-3">' + fld("ciStart", "Start Date", inp("date").replace('value=""', ""), today()) + fld("ciDue", "Due Date", inp("date").replace('value=""', ""), today()) + "</div>" + saveBtn("Save Cicilan", "saveCicilan()") + "</div>");
}
async function saveCicilan() {
  var body = { name: document.getElementById("ciName").value, total_utang: parseInt(document.getElementById("ciTotal").value) || 0, monthly_payment: parseInt(document.getElementById("ciMonthly").value) || 0, tenor_bulan: parseInt(document.getElementById("ciTenor").value) || 0, bunga_persen: parseFloat(document.getElementById("ciInterest").value) || 0, start_date: document.getElementById("ciStart").value, due_date: document.getElementById("ciDue").value };
  if (!body.name || !body.monthly_payment) return toast("Name and monthly required", true);
  try { await api("/api/cicilan", { method: "POST", body: body }); closeModal(); await reload("cicilan"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
function showEditCicilan(idx) {
  var c = M.cicilan[idx]; if (!c) return;
  openModal("Edit " + c.name, '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("ecTotal", "Total (IDR)", inp("number"), c.total) + fld("ecMonthly", "Monthly (IDR)", inp("number"), c.monthly) + fld("ecInterest", "Interest (%)", inp("number"), c.bunga) + saveBtn("Save", "saveEditCicilan(" + c.id + ")") + '<button class="w-full py-2 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="deleteCicilan(' + c.id + ')">Delete Cicilan</button>' + "</div>");
}
async function saveEditCicilan(id) {
  var body = { name: M.cicilan.find(function (c) { return c.id === id; }).name, total_utang: parseInt(document.getElementById("ecTotal").value) || 0, monthly_payment: parseInt(document.getElementById("ecMonthly").value) || 0, bunga_persen: parseFloat(document.getElementById("ecInterest").value) || 0, status: "active" };
  try { await api("/api/cicilan/" + id, { method: "PUT", body: body }); closeModal(); await reload("cicilan"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
async function deleteCicilan(id) {
  if (!confirm("Delete this installment? Only fully paid installments can be deleted.")) return;
  try { await api("/api/cicilan/" + id, { method: "DELETE" }); closeModal(); await reload("cicilan"); toast("Deleted"); } catch (e) { toast(e.message, true); }
}

/* Credit Cards */
function showAddCreditCard() {
  openModal("Add Credit Card", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("ccName", "Name", inp("text")) + '<div class="grid grid-cols-2 gap-3">' + fld("ccLimit", "Limit (IDR)", inp("number")) + fld("ccBalance", "Balance (IDR)", inp("number")) + "</div>" + '<div class="grid grid-cols-2 gap-3">' + fld("ccStmt", "Statement Day", inp("number")) + fld("ccDue", "Due Day", inp("number")) + "</div>" + fld("ccInterest", "Interest %/mo", inp("number")) + saveBtn("Save", "saveCreditCard()") + "</div>");
}
async function saveCreditCard() {
  var body = { name: document.getElementById("ccName").value, limit_amount: parseInt(document.getElementById("ccLimit").value) || 0, balance: parseInt(document.getElementById("ccBalance").value) || 0, statement_day: parseInt(document.getElementById("ccStmt").value) || 1, due_day: parseInt(document.getElementById("ccDue").value) || 1, interest_rate: parseFloat(document.getElementById("ccInterest").value) || 0 };
  if (!body.name) return;
  try { await api("/api/credit-cards", { method: "POST", body: body }); closeModal(); await reload("creditcard"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
function showEditCreditCard(idx) {
  var c = M.creditCards[idx]; if (!c) return;
  openModal("Edit " + c.name, '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("eccBalance", "Balance", inp("number"), c.balance) + fld("eccLimit", "Limit", inp("number"), c.limit) + '<div class="grid grid-cols-2 gap-3">' + fld("eccStmt", "Statement Day", inp("number"), c.statementDay) + fld("eccDue", "Due Day", inp("number"), c.dueDay) + "</div>" + fld("eccInterest", "Interest %/mo", inp("number"), c.interestRate) + saveBtn("Save", "saveEditCreditCard(" + c.id + ")") + '<button class="w-full py-2 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="deleteCreditCard(' + c.id + ')">Delete Card</button>' + "</div>");
}
async function saveEditCreditCard(id) {
  var body = { name: M.creditCards.find(function (c) { return c.id === id; }).name, balance: parseInt(document.getElementById("eccBalance").value) || 0, limit_amount: parseInt(document.getElementById("eccLimit").value) || 0, statement_day: parseInt(document.getElementById("eccStmt").value) || 1, due_day: parseInt(document.getElementById("eccDue").value) || 1, interest_rate: parseFloat(document.getElementById("eccInterest").value) || 0, min_payment_pct: 10, annual_fee: 0 };
  try { await api("/api/credit-cards/" + id, { method: "PUT", body: body }); closeModal(); await reload("creditcard"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
async function deleteCreditCard(id) {
  if (!confirm("Delete this credit card? Only card with 0 balance can be deleted.")) return;
  try { await api("/api/credit-cards/" + id, { method: "DELETE" }); closeModal(); await reload("creditcard"); toast("Deleted"); } catch (e) { toast(e.message, true); }
}

/* Deposits & Portfolios */
function showAddDeposit() {
  openModal("Add Deposit", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("adBank", "Bank", inp("text")) + '<div class="grid grid-cols-2 gap-3">' + fld("adAmount", "Amount (IDR)", inp("number")) + fld("adRate", "Rate % p.a.", inp("number")) + "</div>" + '<div class="grid grid-cols-2 gap-3">' + fld("adTenor", "Tenor (months)", inp("number")) + fld("adMaturity", "Maturity Date", inp("date").replace('value=""', ""), today()) + "</div>" + fld("adStart", "Start Date", inp("date").replace('value=""', ""), today()) + saveBtn("Save", "saveDeposit()") + "</div>");
}
async function saveDeposit() {
  var body = { bank: document.getElementById("adBank").value, amount: parseInt(document.getElementById("adAmount").value) || 0, rate: parseFloat(document.getElementById("adRate").value) || 0, tenor_months: parseInt(document.getElementById("adTenor").value) || 0, start_date: document.getElementById("adStart").value, maturity_date: document.getElementById("adMaturity").value };
  if (!body.bank) return;
  try { await api("/api/deposits", { method: "POST", body: body }); closeModal(); await reload("assets"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
function showAddPortfolio() { openModal("Add Portfolio", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("apName", "Account Name", inp("text")) + fld("apValue", "Current Value (IDR)", inp("number")) + saveBtn("Save", "savePortfolio()") + "</div>"); }
async function savePortfolio() {
  var body = { name: document.getElementById("apName").value, value: parseInt(document.getElementById("apValue").value) || 0 }; if (!body.name) return;
  try { await api("/api/portfolios", { method: "POST", body: body }); closeModal(); await reload("assets"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
function showEditPortfolio(idx) { var p = M.portfolios[idx]; if (!p) return; openModal("Edit " + p.name, '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("epName", "Name", inp("text"), p.name) + fld("epValue", "Value (IDR)", inp("number"), p.value) + saveBtn("Save", "saveEditPortfolio(" + p.id + ")") + '<button class="w-full py-2 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="deletePortfolio(' + p.id + ')">Delete Portfolio</button>' + "</div>"); }
async function saveEditPortfolio(id) {
  var body = { name: document.getElementById("epName").value, value: parseInt(document.getElementById("epValue").value) || 0 };
  try { await api("/api/portfolios/" + id, { method: "PUT", body: body }); closeModal(); await reload("assets"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
async function deletePortfolio(id) {
  if (!confirm("Delete this portfolio? Linked earmarks will be deleted.")) return;
  try { await api("/api/portfolios/" + id, { method: "DELETE" }); closeModal(); await reload("assets"); toast("Deleted"); } catch (e) { toast(e.message, true); }
}
function showEditDeposit(idx) {
  var d = M.deposits[idx]; if (!d) return;
  openModal("Edit Deposit at " + d.bank, '<div style="display:flex;flex-direction:column;gap:12px;">' +
    fld("edAmount", "Amount (IDR)", inp("number"), d.amount) +
    fld("edRate", "Rate % p.a.", inp("number"), d.rate) +
    fld("edTenor", "Tenor (months)", inp("number"), d.tenor) +
    saveBtn("Save", "saveEditDeposit(" + d.id + ")") +
    '<button class="w-full py-2 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="deleteDeposit(' + d.id + ')">Delete Deposit</button>' +
  '</div>');
}
async function saveEditDeposit(id) {
  var amt = parseInt(document.getElementById("edAmount").value) || 0;
  var rate = parseFloat(document.getElementById("edRate").value) || 0;
  var tenor = parseInt(document.getElementById("edTenor").value) || 0;
  if (!amt) return toast("Amount required", true);
  try {
    await api("/api/deposits/" + id, { method: "PUT", body: { amount: amt, rate: rate, tenor_months: tenor } });
    closeModal(); await reload("assets"); toast("Saved");
  } catch (e) { toast(e.message, true); }
}
async function deleteDeposit(id) {
  if (!confirm("Delete this deposit? Linked earmarks will be deleted.")) return;
  try { await api("/api/deposits/" + id, { method: "DELETE" }); closeModal(); await reload("assets"); toast("Deleted"); } catch (e) { toast(e.message, true); }
}

/* Wallets */
function showWalletActions(idx) {
  var w = M.wallets[idx]; if (!w) return;
  openModal(w.name + " actions",
    '<div style="display:flex;flex-direction:column;gap:8px;">' +
      '<button class="flex items-center gap-3 w-full px-4 py-3 rounded-lg text-sm font-medium" style="background:rgba(74,140,111,0.08);color:var(--c-success);" onclick="closeModal();showWalletIncome(' + idx + ')"><i data-lucide="plus" class="w-4 h-4"></i> Add Income</button>' +
      '<button class="flex items-center gap-3 w-full px-4 py-3 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="closeModal();showWalletExpense(' + idx + ')"><i data-lucide="minus" class="w-4 h-4"></i> Record Expense</button>' +
      '<button class="flex items-center gap-3 w-full px-4 py-3 rounded-lg text-sm font-medium" style="background:rgba(122,170,206,0.08);color:var(--c-focus);" onclick="closeModal();showTransfer()"><i data-lucide="arrow-left-right" class="w-4 h-4"></i> Transfer</button>' +
      '<button class="flex items-center gap-3 w-full px-4 py-3 rounded-lg text-sm font-medium" style="background:rgba(53,88,114,0.04);color:var(--c-ink);" onclick="closeModal();showEditWallet(' + idx + ')"><i data-lucide="pencil" class="w-4 h-4"></i> Edit Wallet</button>' +
    "</div>"
  );
}
function showTransfer() {
  var opts = M.wallets.map(function (w) { return "<option>" + esc(w.name) + "</option>"; }).join("");
  openModal("Transfer", '<div style="display:flex;flex-direction:column;gap:12px;"><div class="grid grid-cols-2 gap-3">' + fld("tfFrom", "From", sel(opts)) + fld("tfTo", "To", sel(opts)) + "</div>" + fld("tfAmount", "Amount (IDR)", inp("number")) + fld("tfNotes", "Notes", inp("text")) + saveBtn("Transfer", "doTransfer()") + "</div>");
}
async function doTransfer() {
  var from = document.getElementById("tfFrom").value, to = document.getElementById("tfTo").value, amt = parseInt(document.getElementById("tfAmount").value) || 0;
  if (!amt || from === to) return toast("Enter amount and pick different wallets", true);
  try { await api("/api/wallets/transfer", { method: "POST", body: { from_wallet_id: WMAP[from], to_wallet_id: WMAP[to], amount: amt, notes: document.getElementById("tfNotes").value } }); closeModal(); await reload("wallets"); toast("Transferred"); } catch (e) { toast(e.message, true); }
}
function showWalletIncome(idx) { var w = M.wallets[idx]; if (!w) return; var opts = M.incomeCats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join(""); openModal("Add Income to " + w.name, '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("wiAmt", "Amount", inp("number")) + '<div class="grid grid-cols-2 gap-3">' + fld("wiCat", "Category", sel(opts)) + fld("wiDate", "Date", inp("date").replace('value=""', ""), today()) + "</div>" + fld("wiDesc", "Notes", inp("text")) + saveBtn("Add Income", "doWalletIncome(" + w.id + ")") + "</div>"); }
async function doWalletIncome(id) {
  var amt = parseInt(document.getElementById("wiAmt").value) || 0; if (!amt) return;
  try { await api("/api/wallets/" + id + "/income", { method: "POST", body: { amount: amt, category_id: catId(document.getElementById("wiCat").value), date: document.getElementById("wiDate").value, description: document.getElementById("wiDesc").value } }); closeModal(); await reload("wallets"); toast("Saved"); } catch (e) { toast(e.message, true); }
}
function showWalletExpense(idx) { var w = M.wallets[idx]; if (!w) return; var opts = M.expenseCats.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join(""); openModal("Spend from " + w.name, '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("weAmt", "Amount", inp("number")) + '<div class="grid grid-cols-2 gap-3">' + fld("weCat", "Category", sel(opts)) + fld("weDate", "Date", inp("date").replace('value=""', ""), today()) + "</div>" + fld("weDesc", "Notes", inp("text")) + saveBtn("Record Expense", "doWalletExpense(" + w.id + ")") + "</div>"); }
async function doWalletExpense(id) {
  var amt = parseInt(document.getElementById("weAmt").value) || 0; if (!amt) return;
  try { var r = await api("/api/wallets/" + id + "/expense", { method: "POST", body: { amount: amt, category_id: catId(document.getElementById("weCat").value), date: document.getElementById("weDate").value, description: document.getElementById("weDesc").value } }); closeModal(); if (r.warning) { await reload("wallets"); alert("Warning: Spending Rp" + fmt(r.warning.amount) + " exceeds free balance (Rp" + fmt(r.warning.free) + "). Rp" + fmt(r.warning.into) + " will come from earmarked goals: " + (r.warning.impactedGoals.join(", ") || "none")); } else { await reload("wallets"); toast("Saved"); } } catch (e) { toast(e.message, true); }
}
function showEditWallet(idx) {
  var w = M.wallets[idx]; if (!w) return;
  var auditRows = (w.audit || []).map(function (a) {
    return '<div class="py-1.5 text-[11px]" style="border-bottom:1px solid rgba(53,88,114,0.04);overflow-wrap:anywhere;">' +
      '<div class="flex flex-wrap items-center justify-between gap-2"><span class="mono" style="color:var(--c-sub);">' + esc((a.created_at || "").slice(0, 10)) + '</span><span class="mono font-medium">Rp' + fmt(a.old_value) + ' → Rp' + fmt(a.new_value) + '</span></div>' +
      '<div style="color:var(--c-sub);">' + esc(a.reason) + ' · ' + esc(a.actor || "web") + '</div></div>';
  }).join("");
  openModal("Edit " + w.name,
    '<div style="display:flex;flex-direction:column;gap:12px;">' +
      fld("ewName", "Nama Dompet", inp("text"), w.name) +
      fld("ewNum", "Nomor Rekening", inp("text"), w.number || "") +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Saldo Awal (IDR)</label>' +
        '<input type="text" inputmode="numeric" id="ewBalance" value="' + esc(w.initial_balance != null ? w.initial_balance : "") + '" oninput="setFieldError(\'ewBalance\', \'\')" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' +
        '<p id="ewBalanceErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
      '<div><label class="block text-xs mb-1" style="color:var(--c-sub);">Alasan Perubahan Saldo Awal</label>' +
        '<input type="text" id="ewReason" placeholder="Contoh: koreksi saldo awal dari mutasi bank" oninput="setFieldError(\'ewReason\', \'\')" class="w-full px-3 min-h-[44px] rounded-lg border text-sm" style="border-color:var(--c-focus);background:#fff;color:var(--c-ink);">' +
        '<p id="ewReasonErr" class="text-xs mt-1" style="color:var(--c-danger);display:none;"></p></div>' +
      '<div><div class="text-[10px] font-semibold uppercase mb-1" style="color:var(--c-sub);letter-spacing:0.05em;">Riwayat Saldo Awal</div>' +
        '<div class="card p-2" style="max-height:160px;overflow-y:auto;">' + (auditRows || '<div class="text-xs" style="color:var(--c-sub);">Belum ada perubahan saldo awal</div>') + '</div></div>' +
      saveBtn("Simpan", "doEditWallet(" + w.id + ")") +
      '<button class="w-full py-2 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="deleteWallet(' + w.id + ')">Hapus Dompet</button>' +
    "</div>");
}
async function doEditWallet(id) {
  var w = M.wallets.find(function (x) { return x.id === id; });
  var body = { name: document.getElementById("ewName").value, account_number: document.getElementById("ewNum").value };
  var rawBal = (document.getElementById("ewBalance").value || "").trim().replace(/\./g, "");
  var reason = (document.getElementById("ewReason").value || "").trim();
  var newBal = rawBal ? Number(rawBal) : null;
  var changed = w && newBal !== null && newBal !== Number(w.initial_balance);
  if (changed || reason) {
    if (!rawBal || !/^\d+$/.test(rawBal) || !Number.isSafeInteger(newBal) || newBal <= 0) {
      setFieldError("ewBalance", "Saldo awal harus angka bulat rupiah lebih dari 0.");
      return;
    }
    if (!reason) {
      setFieldError("ewReason", "Alasan perubahan wajib diisi.");
      return;
    }
    body.initial_balance = newBal;
    body.reason = reason;
  }
  try {
    await api("/api/wallets/" + id, { method: "PUT", body: body });
    closeModal(); await reload("wallets"); toast("Tersimpan");
  } catch (e) {
    if (e.field === "reason") setFieldError("ewReason", e.message);
    else if (e.field === "initial_balance") setFieldError("ewBalance", e.message);
    else toast(e.message, true);
  }
}
async function deleteWallet(id) { if (!confirm("Delete this wallet? Linked transactions and earmarks will be deleted.")) return; try { await api("/api/wallets/" + id, { method: "DELETE" }); closeModal(); await reload("wallets"); toast("Deleted"); } catch (e) { toast(e.message, true); } }
function showAddWallet() { var typeOpts = '<option value="bank">Bank</option><option value="e-wallet">E-Wallet</option><option value="cash">Cash</option>'; openModal("Add Wallet", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("awName", "Name", inp("text")) + fld("awType", "Type", sel(typeOpts)) + fld("awNum", "Account Number", inp("text")) + fld("awBal", "Initial Balance (IDR)", inp("number")) + saveBtn("Create Wallet", "saveWallet()") + '</div>'); }
async function saveWallet() { var name = document.getElementById("awName").value, type = document.getElementById("awType").value, num = document.getElementById("awNum").value, bal = parseInt(document.getElementById("awBal").value) || 0; if (!name) return toast("Name required", true); try { await api("/api/wallets", { method: "POST", body: { name: name, type: type, account_number: num, initial_balance: bal } }); closeModal(); await reload("wallets"); toast("Created"); } catch (e) { toast(e.message, true); } }

/* Goals & Earmarks */
function showAddGoal() {
  var icons = ["graduation-cap", "map", "shield", "home", "heart", "briefcase", "car", "plane", "target"];
  openModal("New Goal", '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("ngName", "Goal Name", inp("text")) + fld("ngTarget", "Target (IDR)", inp("number")) + fld("ngIcon", "Icon", sel(icons.map(function (i) { return '<option value="' + i + '">' + i + "</option>"; }).join(""))) + saveBtn("Create Goal", "doAddGoal()") + "</div>");
}
async function doAddGoal() { var name = document.getElementById("ngName").value, target = parseInt(document.getElementById("ngTarget").value) || 0; if (!name || !target) return; try { await api("/api/goals", { method: "POST", body: { name: name, target_amount: target, icon: document.getElementById("ngIcon").value } }); closeModal(); await reload("goals"); toast("Created"); } catch (e) { toast(e.message, true); } }
function showEditGoal(idx) {
  var g = M.goals[idx]; if (!g) return;
  var icons = ["graduation-cap", "map", "shield", "home", "heart", "briefcase", "car", "plane", "target"];
  var iconOpts = icons.map(function (i) { return '<option value="' + i + '" ' + (g.icon === i ? "selected" : "") + '>' + i + '</option>'; }).join("");
  openModal("Edit Goal", '<div style="display:flex;flex-direction:column;gap:12px;">' +
    fld("egName", "Goal Name", inp("text"), g.name) +
    fld("egTarget", "Target (IDR)", inp("number"), g.target) +
    fld("egIcon", "Icon", sel(iconOpts)) +
    saveBtn("Save", "saveEditGoal(" + g.id + ")") +
    '<button class="w-full py-2 rounded-lg text-sm font-medium" style="background:rgba(196,75,75,0.08);color:var(--c-danger);" onclick="deleteGoal(' + g.id + ')">Delete Goal</button>' +
  '</div>');
}
async function saveEditGoal(id) {
  var name = document.getElementById("egName").value;
  var target = parseInt(document.getElementById("egTarget").value) || 0;
  var icon = document.getElementById("egIcon").value;
  if (!name || !target) return toast("Name and target required", true);
  try {
    await api("/api/goals/" + id, { method: "PUT", body: { name: name, target_amount: target, icon: icon } });
    closeModal(); await reload("goals"); toast("Saved");
  } catch (e) { toast(e.message, true); }
}
async function deleteGoal(id) {
  if (!confirm("Delete this goal? Earmarked funds will return to sources.")) return;
  try {
    await api("/api/goals/" + id, { method: "DELETE" });
    closeModal(); await reload("goals"); toast("Deleted");
  } catch (e) { toast(e.message, true); }
}
function showAddEarmark(goalIdx) {
  var g = M.goals[goalIdx]; if (!g) return;
  var sources = [].concat(M.wallets.map(function (w) { return w.name; }), M.deposits.map(function (d) { return d.bank; }), M.portfolios.map(function (p) { return p.name; }));
  openModal("Allocate to " + g.name, '<div style="display:flex;flex-direction:column;gap:12px;">' + fld("aeSource", "Source", sel(sources.map(function (s) { return "<option>" + esc(s) + "</option>"; }).join(""))) + fld("aeAmt", "Amount (IDR)", inp("number")) + saveBtn("Allocate", "doAddEarmark(" + g.id + ")") + "</div>");
}
async function doAddEarmark(goalId) {
  var src = document.getElementById("aeSource").value, amt = parseInt(document.getElementById("aeAmt").value) || 0; if (!amt) return;
  var s = sourceTypeAndId(src); if (!s) return toast("Unknown source", true);
  try { await api("/api/goals/" + goalId + "/allocate", { method: "POST", body: { source_type: s.source_type, source_id: s.source_id, amount: amt } }); closeModal(); await reload("goals"); toast("Allocated"); } catch (e) { toast(e.message, true); }
}
async function deleteEarmark(id) { try { await api("/api/earmarks/" + id, { method: "DELETE" }); await reload("goals"); toast("Removed"); } catch (e) { toast(e.message, true); } }

/* Account */
async function changePassword() { var p = document.getElementById("acctPwd").value; if (!p) return; try { await api("/api/account/password", { method: "PUT", body: { password: p } }); toast("Password updated"); } catch (e) { toast(e.message, true); } }
async function loadAccountInfo() { try { var me = await api("/api/auth/me"); var u = me.user; document.getElementById("acctInfo").innerHTML = '<div><span style="color: var(--c-sub);">Email:</span> ' + esc(u.email) + '</div><div><span style="color: var(--c-sub);">Created:</span> ' + (u.created_at || "").slice(0, 10) + "</div>"; } catch (e) {} }

/* Tokens */
async function generateToken() {
  var label = prompt("Token label?", "hermes-agent"); if (!label) return;
  try { var r = await api("/api/tokens", { method: "POST", body: { label: label } }); document.getElementById("newTokenWrap").innerHTML = '<div class="mb-3 p-3 rounded-lg" style="background:rgba(74,140,111,0.06);"><div class="text-[10px] uppercase mb-1" style="color:var(--c-sub);">Token (shown once)</div><code class="text-xs break-all">' + esc(r.token) + "</code></div>"; await loadTokens(); } catch (e) { toast(e.message, true); }
}
async function loadTokens() {
  try {
    M._tokens = await api("/api/tokens");
    var tbody = document.getElementById("tokenTableBody");
    if (!tbody) return;
    tbody.innerHTML = (M._tokens || []).map(function (t) {
      return '<tr><td class="p-2">' + esc(t.label) + '</td><td class="p-2 mono text-xs">' + esc(t.prefix) + '</td><td class="p-2 text-xs" style="color:var(--c-sub);">' + (t.created_at || "").slice(0, 10) + '</td><td class="p-2"><button class="text-xs hover:underline" style="color:var(--c-danger);" onclick="revokeToken(' + t.id + ')" aria-label="Revoke token ' + esc(t.label) + '">Revoke</button></td></tr>';
    }).join("") || '<tr><td colspan="4" class="p-2 text-xs" style="color:var(--c-sub);">No tokens</td></tr>';
    if (window.lucide) lucide.createIcons();
  } catch (e) {}
}
async function revokeToken(id) { if (!confirm("Revoke this token?")) return; try { await api("/api/tokens/" + id, { method: "DELETE" }); await loadTokens(); toast("Revoked"); } catch (e) { toast(e.message, true); } }

/* Logout */
async function doLogout() { try { await api("/api/auth/logout", { method: "POST" }); } catch (e) {} window.location.href = "/login"; }

/* =================================================================
   BOOTSTRAP
   ================================================================= */
async function boot() {
  document.getElementById("logout-btn")?.addEventListener("click", doLogout);
  try { await loadAll(); } catch (e) { return; }
  navigate(pageFromUrl(), false);
}
document.addEventListener("DOMContentLoaded", boot);
