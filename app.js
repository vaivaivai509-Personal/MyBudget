(function () {
  "use strict";

  const L = globalThis.LedgerCore;
  const $ = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const main = $("#view-content");
  const modal = $("#dialog");
  const modalContent = $("#dialog-content");
  const today = L.isoDate();
  const currentMonth = today.slice(0, 7);
  const storageKey = "rupee-ledger.v1:" + location.pathname.replace(/\/index\.html$/i, "/").replace(/\/?$/, "/");
  const S = globalThis.LedgerSheets;
  const CHUNK = 80;
  const COLORS = ["#4263df", "#cb418c", "#8872d3", "#4295bd", "#b1789d"];
  const ACCOUNT_LABELS = { bank: "Bank account", cash: "Cash", card: "Credit card", other: "Other account" };
  const VIEWS = {
    overview: ["Overview", "MONEY AT A GLANCE", "See what came in, what went out, and what’s still due."],
    transactions: ["Transactions", "YOUR LEDGER", "Search, filter and update every entry in one place."],
    accounts: ["Accounts", "BANKS & CARDS", "Follow balances, credit usage and transfers across your accounts."],
    people: ["People", "MONEY TO COLLECT", "Track amounts you paid for someone and record each repayment."],
    data: ["Sheets & data", "YOUR DATA", "Bring over your workbook and keep a portable copy of your ledger."]
  };
  const DEFAULT_FILTERS = { query: "", kind: "", category: "", account: "", paid: "", from:"", until:"", min:"", max:"", person:"", recurring:"", sort: "newest" };
  const KIND_ICONS = { expense: "arrow-out", income: "arrow-in", transfer: "transfer", "card-payment": "card", receivable:"wallet", collection:"arrow-in" };
  const escapeMap = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function escape(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => escapeMap[character]);
  }

  function icon(name) {
    return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function options(pairs, value) {
    return pairs.map(([key, label]) => `<option value="${escape(key)}"${key === value ? " selected" : ""}>${escape(label)}</option>`).join("");
  }

  function button(label, action, symbol, variant = "secondary", extra = "") {
    return `<button type="button" class="button ${variant}" data-action="${action}" ${extra}>${symbol ? icon(symbol) : ""}${label}</button>`;
  }

  function iconButton(label, action, symbol, extra = "", className = "") {
    return `<button type="button" class="icon-button ${className}" data-action="${action}" aria-label="${escape(label)}" title="${escape(label)}" ${extra}>${icon(symbol)}</button>`;
  }

  function countLabel(count, noun, plural = noun + "s") {
    return `${count.toLocaleString("en-IN")} ${count === 1 ? noun : plural}`;
  }

  function loadSaved() {
    const raw = localStorage.getItem(storageKey);
    if (raw == null) return null;
    const parsed = JSON.parse(raw);
    const data = L.validateBackup(parsed);
    data.revision = Number.isSafeInteger(parsed.revision) && parsed.revision >= 0 ? parsed.revision : 0;
    if (parsed.cloud) data.cloud = parsed.cloud;
    return data;
  }

  let storageIssue = "";
  let saved;
  try {
    saved = loadSaved();
  } catch {
    storageIssue = "The saved ledger could not be opened. Check that browser storage is available for this page.";
  }
  let actual = saved || L.emptyData();
  let demoMode = false;
  let dashboardFilters = {...DEFAULT_FILTERS};
  let chartMode = "bar";
  let scroller;
  let syncTimer, syncBusy = false, syncError = "", conflictList = [];
  let firstSetup = true;
  try { firstSetup = !localStorage.getItem(storageKey + ":guide"); } catch {}
  let month = currentMonth;
  let lastPrivateMonth = currentMonth;
  let filters = { ...DEFAULT_FILTERS };

  let view = "overview";
  let dialogVersion = 0;
  let toastTimer;

  function makeDemo() {
    const data = L.emptyData();
    const examples = [
      ["Monthly salary", 81250, "Salary", "Everyday bank", "income"],
      ["Freelance payment", 13500, "Other income", "Everyday bank", "income"],
      ["Rent", 18500, "Household", "Everyday bank"],
      ["Weekly groceries", 2850, "Groceries", "Everyday bank"],
      ["Fuel", 1800, "Transport", "Rewards card"],
      ["Internet bill", 1199, "Bills & utilities", "Everyday bank"],
      ["Dinner out", 1680, "Dining", "Rewards card"],
      ["Household supplies", 3540, "Household", "Rewards card"],
      ["Vehicle EMI", 11400, "EMI", "Everyday bank"],
      ["Power bill", 2320, "Bills & utilities", "Everyday bank", "expense", false],
      ["Pharmacy", 860, "Health", "Cash"],
      ["Credit card repayment", 3200, "", "Everyday bank", "card-payment", true, "Rewards card"],
      ["Move to savings", 7500, "", "Everyday bank", "transfer", true, "Savings bank"]
    ];
    const history = [
      [79500, 49600], [84200, 52500], [80900, 61900], [94150, 55800], [83000, 47700]
    ];
    for (const [index, [income, expense]] of history.entries()) {
      const period = L.addMonths(currentMonth, index - history.length);
      data.entries.push(
        L.makeEntry({ id: "demo-income-" + index, month: period, date: period + "-01", description: "Monthly income", kind: "income", amount: income, category: "Salary", account: "Everyday bank" }),
        L.makeEntry({ id: "demo-expense-" + index, month: period, date: period + "-14", description: "Monthly living expenses", amount: expense, category: "Household", account: "Everyday bank" })
      );
    }
    examples.forEach(([description, amount, category, account, kind = "expense", paid = true, toAccount], index) => {
      const day = Math.min(Number(today.slice(-2)), 1 + Math.floor(index / 2));
      data.entries.push(L.makeEntry({ id: "demo-" + index, month: currentMonth, date: currentMonth + "-" + String(day).padStart(2, "0"),
        description, amount, category, account, kind, paid, toAccount }));
    });
    data.accounts = [
      { name: "Everyday bank", type: "bank", snapshots: [{ month: currentMonth, opening: 4_235_000, limit: null }] },
      { name: "Savings bank", type: "bank", snapshots: [{ month: currentMonth, opening: 7_400_000, limit: null }] },
      { name: "Rewards card", type: "card", snapshots: [{ month: currentMonth, opening: 586_000, limit: 10_000_000 }] },
      { name: "Cash", type: "cash", snapshots: [{ month: currentMonth, opening: 430_000, limit: null }] }
    ];
    return data;
  }

  const demo = makeDemo();
  const dataInView = () => demoMode ? demo : actual;

  function errorText(error) {
    if (error?.name === "QuotaExceededError") return "Browser storage is full. Download a backup and free some space before saving.";
    if (error?.name === "SecurityError") return "This browser has blocked storage for this page. Open the app in a regular browser tab and allow site data.";
    if (error?.name === "SyntaxError") return "The saved ledger could not be read. Your existing browser data is still present.";
    return error?.message || "Something went wrong. Try again.";
  }

  function localLock(fn) {
    return navigator.locks && location.protocol !== "file:" ? navigator.locks.request(storageKey, fn) : Promise.resolve().then(fn);
  }
  function persist(data) {
    data.revision++;
    localStorage.setItem(storageKey, JSON.stringify(data));
    actual = data;
    storageIssue = "";
  }
  function writeData(mutation) {
    return localLock(() => {
      const latest = loadSaved() || L.emptyData();
      const openForm = modal.open && $("#dialog-form");
      if (openForm && openForm.dataset.ledger !== (latest.cloud?.id || "")) throw new Error("The active spreadsheet changed in another tab. Reopen this form before saving.");
      const before = latest.cloud ? structuredClone(latest) : null;
      const result = mutation(latest);
      L.validateLinks(latest);
      if (latest.cloud) latest.cloud.pending = S.track(before, latest, latest.cloud.pending);
      persist(latest);
      scheduleSync();
      return result;
    });
  }

  function notify(message, isError = false) {
    clearTimeout(toastTimer);
    const node = $("#toast");
    node.classList.toggle("error", isError);
    node.innerHTML = icon(isError ? "info" : "circle-check") + "<span>" + escape(message) + "</span>";
    node.hidden = false;
    toastTimer = setTimeout(() => { node.hidden = true; }, isError ? 6500 : 3600);
  }

  function newestMonth(data) {
    return data.entries.reduce((latest, entry) => entry.month > latest ? entry.month : latest, currentMonth);
  }

  function reportingMonth() {
    return month === "all" ? newestMonth(dataInView()) : month;
  }

  function formMonth() {
    return month === "all" ? currentMonth : month;
  }

  function leaveDemo(selectedMonth = lastPrivateMonth) {
    if (demoMode) {
      demoMode = false;
      filters = { ...DEFAULT_FILTERS };

      month = selectedMonth;
    }
  }

  function monthOptions(data, chosen) {
    const items = new Set([reportingMonth(), currentMonth]);
    if (L.validMonth(chosen)) items.add(chosen);
    for (let offset = -12; offset <= 1; offset += 1) items.add(L.addMonths(currentMonth, offset));
    for (const entry of data.entries) items.add(entry.month);
    for (const account of data.accounts) {
      for (const item of account.snapshots) items.add(item.month);
    }
    return [["all", "All months"], ...Array.from(items).sort().reverse().map((item) => [item, L.monthLabel(item)])];
  }

  function setMonth(value) {
    if (value !== "all" && !L.validMonth(value)) return;
    month = value;

    if (!demoMode) lastPrivateMonth = month;
    render();
  }

  function goTo(next) {
    if (location.hash !== "#" + next) history.pushState(null, "", "#" + next);
    if (view !== next) {
      view = next;
      window.scrollTo(0, 0);
    }
    render();
  }

  function kindEntries(data, chosenMonth = month) {
    return chosenMonth === "all" ? data.entries : data.entries.filter((entry) => entry.month === chosenMonth);
  }

  function listValues(values) {
    const names = new Map();
    for (const value of values) {
      if (value && !names.has(L.nameKey(value))) names.set(L.nameKey(value), value);
    }
    return Array.from(names.values()).sort((a, b) => a.localeCompare(b, "en-IN"));
  }

  function accountNames(data, type) {
    const names = data.accounts.filter((account) => !type ||
      (type === "funding" ? account.type !== "card" : account.type === type)).map((account) => account.name);
    if ((!type || type === "funding") && !data.accounts.length) names.push("Cash");
    return listValues(names);
  }

  function categories(data, kind = "expense") {
    const builtIn = kind === "income" ? L.INCOME_CATEGORIES : L.CATEGORIES;
    const overrides = (data.categories || []).filter(c=>c.kind === kind);
    const removed = new Set(overrides.filter(c=>!c.active).map(c=>L.nameKey(c.name)));
    return listValues([...builtIn,...data.entries.filter(e=>e.kind === kind).map(e=>e.category),...overrides.map(c=>c.name)]).filter(n=>!removed.has(L.nameKey(n)));
  }

  function sortEntries(entries, order = "newest") {
    return entries.map((entry, index) => ({ entry, index })).sort((a, b) => {
      if (order === "amount" && a.entry.amount !== b.entry.amount) return b.entry.amount - a.entry.amount;
      const compare = b.entry.month.localeCompare(a.entry.month) || b.entry.date.localeCompare(a.entry.date) || b.index - a.index;
      return order === "oldest" ? -compare : compare;
    }).map(({ entry }) => entry);
  }

  function emptyState(title, description, action = "") {
    return `<div class="empty-state"><span class="feature-icon">${icon("wallet")}</span>
      <strong>${title}</strong><p>${description}</p>${action}</div>`;
  }

  function chartLegend() {
    return `<div class="chart-legend"><span><i class="swatch" style="--swatch:${COLORS[0]}"></i>Income</span>
      <span><i class="swatch" style="--swatch:${COLORS[1]}"></i>Spending</span></div>`;
  }

  function compactMoney(paise) {
    const rupees = paise / 100;
    const abs = Math.abs(rupees);
    const divisor = abs >= 10_000_000 ? 10_000_000 : abs >= 100_000 ? 100_000 : abs >= 1000 ? 1000 : 1;
    const unit = divisor === 10_000_000 ? "Cr" : divisor === 100_000 ? "L" : divisor === 1000 ? "k" : "";
    return (rupees < 0 ? "−" : "") + "₹" + Number((abs / divisor).toFixed(1)) + unit;
  }

  function flowChart(entries, mode) {
    const grouped = new Map();
    const allMonths = month === "all";
    for (const e of entries) {
      if (!["expense","income"].includes(e.kind)) continue;
      const period = allMonths ? e.month : e.date || "Undated";
      const v = grouped.get(period) || {income:0,expense:0};
      v[e.kind] += e.amount;
      grouped.set(period,v);
    }
    if (!grouped.size) return '<div class="empty-chart">No income or spending matches these filters.</div>';
    let points = [...grouped].sort(([a],[b])=>a.localeCompare(b));
    if (allMonths && points.length > 24) {
      const years = new Map();
      for (const [key,v] of points) {
        const year = key.slice(0,4), sum = years.get(year) || {income:0,expense:0};
        sum.income += v.income; sum.expense += v.expense; years.set(year,sum);
      }
      points = [...years];
    }
    const vals = points.flatMap(([,v])=>[v.income,v.expense]);
    const low = Math.min(0,...vals), high = Math.max(1,...vals);
    const axis = n=>142-(n-low)/(high-low)*118;
    const slot = 500/points.length, x = i=>64+slot*(i+.5), w=Math.min(16,slot*.36);
    const ticks = Array.from({length:4},(_,i)=>low+(high-low)*i/3).map(v=>`<line class="grid-line" x1="63" x2="567" y1="${axis(v)}" y2="${axis(v)}"/><text x="55" y="${axis(v)+4}" text-anchor="end">${compactMoney(Math.round(v))}</text>`).join("");
    const labels = points.map(([date],i)=>i%Math.ceil(points.length/6) === 0 ? `<text x="${x(i)}" y="167" text-anchor="middle">${date.length === 10 ? L.dateLabel(date).split(" ").slice(0,2).join(" ") : date === "Undated" ? "Undated" : date}</text>` : "").join("");
    const paths = ["income","expense"].map((k,j)=>{
      const line = mode === "line" ? `<polyline fill="none" stroke="${COLORS[j]}" stroke-width="2.5" points="${points.map(([,v],i)=>x(i)+","+axis(v[k])).join(" ")}"/>` : "";
      return line + points.map(([date,v],i)=>{
        const tip = `<title>${date} · ${k} · ${L.money(v[k])}</title>`;
        return mode === "line" ? `<circle cx="${x(i)}" cy="${axis(v[k])}" r="3.4" fill="${COLORS[j]}">${tip}</circle>` :
          `<rect rx="2" x="${x(i)+(j ? 0 : -w)}" y="${Math.min(axis(0),axis(v[k]))}" width="${w}" height="${Math.abs(axis(0)-axis(v[k]))}" fill="${COLORS[j]}">${tip}</rect>`;
      }).join("");
    }).join("");
    const table = `<table class="ledger-table"><thead><tr><th>Period</th><th>Income</th><th>Spending</th></tr></thead><tbody>${points.map(([date,v])=>`<tr><td>${date}</td><td>${L.money(v.income)}</td><td>${L.money(v.expense)}</td></tr>`).join("")}</tbody></table>`;
    if (mode === "table") return '<div class="chart-table">'+table+'</div>';
    return `<div class="flow-chart"><svg viewBox="0 0 585 182" role="img" aria-label="Income and spending by period">${ticks}${paths}${labels}</svg>
      <details><summary>Exact amounts</summary><div class="chart-table">${table}</div></details></div>`;
  }
  function dashboardChart(entries) {
    const mix = ["pie","donut","ranking"].includes(chartMode);
    return `<section class="panel analytic-panel ${chartMode}"><div class="panel-head"><div><h2>${mix ? "Spending by category" : "Income &amp; spending"}</h2><p>${countLabel(entries.length,"matching transaction")} · ${L.monthLabel(month)}</p></div>
      <label class="chart-choice"><span>Chart view</span><select id="chart-mode">${options([["bar","Bar chart"],["line","Line graph"],["pie","Pie chart"],["donut","Doughnut"],["ranking","Category ranking"],["table","Data table"]],chartMode)}</select></label></div>
      ${mix ? categoryMix(entries) : chartLegend()+flowChart(entries,chartMode)}</section>`;
  }
  function categoryMix(entries) {
    const grouped = new Map();
    for (const entry of entries) {
      if (entry.kind !== "expense") continue;
      const name = entry.category || "Uncategorised";
      const key = L.nameKey(name);
      const item = grouped.get(key) || { name, amount: 0 };
      item.amount += entry.amount;
      grouped.set(key, item);
    }
    if (!grouped.size) return '<div class="empty-chart">Your spending categories will appear here.</div>';
    const ranked = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    if (chartMode === "ranking") {
      const largest = Math.max(1,...ranked.map(g=>Math.abs(g.amount)));
      return '<div class="rank-list">'+ranked.map(g=>`<div><span>${escape(g.name)}</span><strong>${L.money(g.amount)}</strong><i style="width:${Math.abs(g.amount)/largest*100}%"></i></div>`).join("")+'</div>';
    }
    const positive = ranked.filter((item) => item.amount > 0);
    const showAll = ranked.length > 4 || ranked.length !== positive.length;
    const breakdown = showAll ? `<details class="category-breakdown"><summary>All categories</summary>
      <ul>${ranked.map(({ name, amount }) => `<li><span>${escape(name)}</span><strong>${L.money(amount)}</strong></li>`).join("")}</ul></details>` : "";
    if (!positive.length) return '<div class="empty-chart">These categories contain only credits or zero net spending.</div>' + breakdown;
    const top = positive.slice(0, 4);
    const remainder = positive.slice(4).reduce((sum, item) => sum + item.amount, 0);
    if (remainder) top.push({ name: "Other categories", amount: remainder });
    const total = top.reduce((sum, item) => sum + item.amount, 0);
    let start = 0;
    const stops = top.map(({ amount }, index) => {
      const end = start + amount / total * 100;
      const segment = `${COLORS[index]} ${start.toFixed(3)}% ${end.toFixed(3)}%`;
      start = end;
      return segment;
    }).join(", ");
    const list = top.map(({ name, amount }, index) => `<li class="mix-item">
      <i class="swatch" style="--swatch:${COLORS[index]}"></i><span title="${escape(name)}">${escape(name)}</span>
      <strong>${L.money(amount)}</strong></li>`).join("");
    const footnote = ranked.some((item) => item.amount < 0)
      ? '<p class="chart-footnote">Net credits are included in spending totals.</p>' : "";
    return `<div class="mix-body"><div class="donut" style="background:conic-gradient(${stops})" aria-hidden="true">
      <div class="donut-label"><strong>${positive.length}</strong>${positive.length === 1 ? "category" : "categories"}</div></div>
      <ul class="mix-list">${list}</ul></div>${footnote}${breakdown}`;
  }

  function metric(label, symbol, tone, value, detail) {
    return `<article class="metric panel"><p class="metric-label"><span class="metric-icon ${tone}">${icon(symbol)}</span>${label}</p>
      <p class="metric-value">${L.money(value)}</p><p class="metric-foot">${detail}</p></article>`;
  }

  function heroFlow(label, amount, max) {
    return `<div class="mini-flow"><div class="mini-flow-label"><span>${label}</span><strong>${L.money(amount)}</strong></div>
      <div class="mini-track" aria-hidden="true"><span style="width:${Math.round(100 * Math.abs(amount) / max)}%"></span></div></div>`;
  }

  function renderOverview(data) {
    return filterPanel(data, dashboardFilters, true) + '<div id="dashboard-results">' + overviewResults(data) + "</div>";
  }
  function overviewResults(data) {
    const entries = filterEntries(data, dashboardFilters);
    const sum = L.totals(entries);
    const recent = sortEntries(entries).slice(0, 6);
    const maxFlow = Math.max(Math.abs(sum.income), Math.abs(sum.spending), 1);
    return `<section class="snapshot" aria-labelledby="snapshot-title">
      <div><span class="snapshot-chip">${L.monthLabel(month)}</span>
        <h2 id="snapshot-title">Net for the period</h2>
        <p class="snapshot-value${sum.net < 0 ? " negative" : ""}">${L.money(sum.net)}</p>
        <p class="snapshot-foot">Income minus recorded spending, including pending expenses.</p>
      </div>
      <div class="snapshot-flow"><h3>Income and spending</h3>${heroFlow("Income", sum.income, maxFlow)}${heroFlow("Spending", sum.spending, maxFlow)}</div>
    </section>
    <div class="metric-grid">
      ${metric("Income", "arrow-in", "", sum.income, countLabel(sum.incomeCount, "income entry", "income entries"))}
      ${metric("Recorded spending", "arrow-out", "violet", sum.spending, countLabel(sum.expenseCount, "expense"))}
      ${metric("Paid spending", "check", "blue", sum.paid, countLabel(sum.paidCount, "paid expense"))}
      ${metric("Pending spending", "clock", "amber", sum.pending, countLabel(sum.pendingCount, "pending expense"))}
    </div>
    ${dashboardChart(entries)}
    <section class="panel table-panel">
      <div class="panel-head"><div><h2>Recent transactions</h2><p>Latest entries in this reporting period</p></div>
        <a href="#transactions" class="text-button">View ledger ${icon("arrow-right")}</a></div>
      ${recent.length ? transactionTable(recent) : emptyState("This period is empty", "Add an expense or import your Excel workbook to get started.", button("Import Excel", "pick-workbook", "upload"))}
    </section>`;
  }

  function transactionTable(entries, { preview = false } = {}) {
    const actions = !demoMode && !preview;
    const rows = entries.map((entry) => {
      const detail = [L.KIND_LABELS[entry.kind], entry.category, entry.person, (entry.monthly || entry.repeatOf) && "Monthly"].filter(Boolean).join(" · ");
      const account = entry.toAccount ? [entry.account || "Unassigned", entry.toAccount].join(" → ") : entry.account || "—";
      const periodText = !entry.date || entry.date.slice(0, 7) !== entry.month || month === "all" ? L.monthLabel(entry.month) : "";
      const transactionDate = L.dateLabel(entry.date);
      const status = entry.kind === "receivable" ? "Owed" : ["income","collection"].includes(entry.kind) ? "Received" : entry.paid ? "Paid" : "Pending";
      const nextStatus = entry.paid ? "Mark pending" : "Mark paid";
      const statusClass = "status-chip" + (entry.paid ? "" : " pending");
      const statusNode = actions && !["income","collection","receivable"].includes(entry.kind)
        ? `<button type="button" class="${statusClass}" data-action="toggle-paid" data-id="${escape(entry.id)}"
          aria-label="${escape(nextStatus + " " + entry.description)}" title="${nextStatus}">${status}</button>`
        : `<span class="${statusClass}">${status}</span>`;
      return `<tr><td><div class="transaction-name"><span class="transaction-mark ${entry.kind}">${icon(KIND_ICONS[entry.kind])}</span>
        <span class="transaction-text"><strong>${escape(entry.description)}</strong><span class="transaction-detail">${escape(detail)}
        <span class="mobile-detail"> · ${escape(entry.date ? transactionDate : L.monthLabel(entry.month))}${entry.date && periodText ? " · " + periodText : ""}${entry.account || entry.toAccount ? " · " + escape(account) : ""}</span></span></span></div></td>
        <td class="date-cell date-column">${transactionDate}${periodText ? '<span class="transaction-detail">' + periodText + "</span>" : ""}</td>
        <td class="account-cell account-column">${escape(account)}</td><td>${statusNode}</td>
        <td class="numeric ${entry.kind === "income" ? "income-amount" : ""}">${entry.kind === "income" && entry.amount > 0 ? "+" : ""}${L.money(entry.amount)}</td>
        ${actions ? '<td class="row-action-cell">' + iconButton("Edit " + entry.description, "edit-entry", "edit", 'data-id="' + escape(entry.id) + '"', "row-action") + "</td>" : ""}</tr>`;
    }).join("");
    return `<div class="table-scroll"><table class="ledger-table"><thead><tr><th scope="col">Transaction</th>
      <th scope="col" class="date-column">Date</th><th scope="col" class="account-column">Account</th><th scope="col">Status</th>
      <th scope="col" class="numeric">Amount</th>${actions ? '<th scope="col"><span class="sr-only">Edit</span></th>' : ""}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function filterEntries(data, f = filters) {
    const search = L.nameKey(f.query);
    const min = f.min === "" ? null : L.toPaise(f.min);
    const max = f.max === "" ? null : L.toPaise(f.max);
    return sortEntries(kindEntries(data).filter(e => {
      if (f.kind && e.kind !== f.kind) return false;
      if (f.category && L.nameKey(e.category) !== f.category) return false;
      if (f.account && ![e.account,e.toAccount].some(a=>L.nameKey(a) === f.account)) return false;
      if (f.paid && (e.kind === "receivable" || e.paid !== (f.paid === "paid"))) return false;
      if (f.person && L.nameKey(e.person) !== f.person) return false;
      if (f.recurring && Boolean(e.monthly || e.repeatOf) !== (f.recurring === "yes")) return false;
      if (f.from && (!e.date || e.date < f.from) || f.until && (!e.date || e.date > f.until)) return false;
      if (min !== null && e.amount < min || max !== null && e.amount > max) return false;
      return !search || L.nameKey([e.description,e.account,e.toAccount,e.category,e.note,e.person,e.date,e.month].join(" ")).includes(search);
    }), f.sort);
  }

  let matchingRows = [], displayed = 0;
  function transactionResults(limit = CHUNK) {
    matchingRows = filterEntries(dataInView());
    displayed = Math.min(limit,matchingRows.length);
    const sum = L.totals(matchingRows);
    return `<div class="panel-head"><div><h2>Ledger entries</h2><p>${countLabel(matchingRows.length,"transaction")} · ${L.money(sum.spending)} recorded spending</p></div>
      ${button("Export CSV","export-csv","download","secondary",matchingRows.length ? "" : "disabled")}</div>
      ${matchingRows.length ? transactionTable(matchingRows.slice(0,displayed)) : emptyState("No matching transactions","Try a different period or change the filters.",button("Clear filters","clear-filters","close"))}`;
  }
  function observeRows() {
    scroller?.disconnect();
    const body = $("#transaction-results tbody");
    if (!body || displayed >= matchingRows.length) return;
    scroller = new IntersectionObserver(events => {
      if (!events.some(e=>e.isIntersecting) || !body.isConnected) return;
      scroller.disconnect();
      const next = matchingRows.slice(displayed,displayed + CHUNK);
      const template = document.createElement("template");
      template.innerHTML = transactionTable(next);
      body.append(...template.content.querySelectorAll("tbody > tr"));
      displayed += next.length;
      observeRows();
    },{root:body.closest(".table-scroll"), rootMargin:"350px"});
    scroller.observe(body.lastElementChild);
  }
  function filterPanel(data, f, dashboard = false) {
    const choices = arr=>listValues(arr).map(v=>[L.nameKey(v),v]);
    function select(label,key,first,list) {
      return `<label><span>${label}</span><select data-filter="${key}">${options([["",first],...list],f[key])}</select></label>`;
    }
    function input(label,key,type) {
      return `<label><span>${label}</span><input type="${type}" data-filter="${key}" value="${escape(f[key])}" ${type === "number" ? 'step="0.01"' : ""}></label>`;
    }
    const active = Object.keys(DEFAULT_FILTERS).filter(k=>k!=="sort" && f[k]).length;
    return `<details class="panel filters-box" ${dashboard && !active ? "" : "open"}><summary>Filters <span class="filter-count">${active ? active + " active" : "Search & narrow results"}</span></summary>
      <div class="filter-panel">${input("Search","query","search")}
      ${select("Type","kind","All types",L.KINDS.map(k=>[k,L.KIND_LABELS[k]]))}
      ${select("Category","category","All categories",choices(data.entries.map(e=>e.category)))}
      ${select("Account","account","All accounts",choices(data.accounts.map(a=>a.name)))}
      ${select("Status","paid","All statuses",[["paid","Paid / received"],["pending","Pending"]])}
      ${select("Person","person","Everyone",choices(data.people.map(p=>p.name)))}
      ${input("From date","from","date")}${input("Through date","until","date")}
      ${input("Minimum ₹","min","number")}${input("Maximum ₹","max","number")}
      ${select("Monthly repeat","recurring","All entries",[["yes","Repeating"],["no","One-time"]])}
      ${dashboard ? "" : `<label><span>Sort</span><select data-filter="sort">${options([["newest","Newest first"],["oldest","Oldest first"],["amount","Highest amount"]],f.sort)}</select></label>`}
      ${button("Clear filters",dashboard ? "clear-dashboard" : "clear-filters","close","plain")}</div></details>`;
  }
  function renderTransactions(data, limit) {
    return `<div class="toolbar">${button("Post monthly repeats","post-repeats","calendar")}${button("Manage categories","categories","layers")}</div>` +
      filterPanel(data,filters) + `<section id="transaction-results" data-scope="${escape(JSON.stringify([month,filters]))}" class="panel table-panel">${transactionResults(limit)}</section>`;
  }
  function accountCard(account, data, period) {
    const figures = L.accountFigures(account, data.entries, period);
    const card = account.type === "card";
    const lines = card
      ? [["Opening used", figures.opening], ["Credit limit", figures.limit], ["Available credit", figures.available]]
      : [["Opening balance", figures.opening], ["Money in", figures.incoming], ["Money out", figures.outgoing]];
    const value = figures.closing ?? figures.change;
    const label = figures.closing == null ? "Period change · opening needed" : card ? "Estimated credit used" : "Estimated closing balance";
    return `<article class="panel account-card"><div class="account-title">
      <span class="feature-icon ${card ? "violet" : ""}">${icon(card ? "card" : account.type === "cash" ? "wallet" : "bank")}</span>
      <div><h3>${escape(account.name)}</h3><p class="account-main-label">${ACCOUNT_LABELS[account.type]}</p></div>
      ${demoMode ? "" : iconButton("Edit " + account.name, "edit-account", "edit", 'data-name="' + escape(account.name) + '"')}
      </div><p class="account-main-value">${L.money(value)}</p><p class="account-main-label">${label}</p>
      <div class="account-lines">${lines.map(([name, amount]) => `<p class="account-extra"><span>${name}</span><strong>${amount == null ? "—" : L.money(amount)}</strong></p>`).join("")}</div>${card ? statementList(account,data) : ""}</article>`;
  }

  function renderAccounts(data) {
    const period = reportingMonth();
    const groups = [
      ["Bank, cash & other accounts", data.accounts.filter((account) => account.type !== "card")],
      ["Credit cards", data.accounts.filter((account) => account.type === "card")]
    ];
    return `<div class="notice">${icon("info")}<div><strong>Balances for ${L.monthLabel(period)}</strong>
      <p>Estimates use opening balances and paid transactions. Each imported month uses the opening balances recorded on its Excel tab.</p></div></div>
      <div class="section-head"><div><h2>Payment accounts</h2><p>${countLabel(data.accounts.length, "account")}</p></div>
      ${button("Add account", "add-account", "plus", "primary")}</div>
      ${data.accounts.length ? groups.map(([label, accounts]) => accounts.length ? `<div class="section-head"><h2>${label}</h2></div>
        <div class="account-grid">${accounts.map((account) => accountCard(account, data, period)).join("")}</div>` : "").join("")
        : '<section class="panel">' + emptyState("No accounts yet", "Add a bank, cash account or credit card, or import your workbook.") + "</section>"}`;
  }

  function feature(symbol, tone, title, detail, action) {
    return `<article class="panel feature-card"><span class="feature-icon ${tone}">${icon(symbol)}</span>
      <h2>${title}</h2><p>${detail}</p>${action}</article>`;
  }

  function renderData() {
    return cloudPanel() + `<div class="feature-grid">
      ${feature("file", "", "Import your Excel workbook", "Bring in all monthly tabs from your expense workbook. Review the records before saving.",
        button("Choose Excel file", "pick-workbook", "upload", "primary"))}
      ${feature("download", "violet", "Download a backup", "Save your transactions, payment accounts and opening balances in one JSON file.",
        button("Download JSON", "download-backup", "download"))}
      ${feature("upload", "blue", "Restore from backup", "Move your ledger to another browser or device by restoring a Rupee Ledger backup.",
        button("Choose backup file", "pick-backup", "upload"))}
    </div>
    <section class="panel data-details"><div class="panel-head"><div><h2>How your data is stored</h2></div></div>
      <div class="panel-body"><p>Edits save on this device first. Connected ledgers sync to Google while the app is open and signed in. Download a JSON backup before clearing browser data.</p>
        <p>Excel import reads the main ledger, income, self-transfers and account openings. It uses the workbook’s saved formula values and keeps the reporting month from the tab name.</p>
        <p>To work with CSV, open <strong>Add in bulk</strong> and select <strong>Paste or CSV</strong>. To export a period or filtered list, use <strong>Export CSV</strong> in Transactions.</p>
        ${demoMode ? "" : button("Explore demo", "show-demo", "overview", "plain")}</div></section>`;
  }

  function render() {
    const data = dataInView();
    const [title, eyebrow, subtitle] = VIEWS[view];
    $("#view-title").textContent = title;
    $("#view-eyebrow").textContent = eyebrow;
    $("#view-subtitle").textContent = subtitle;
    $("#breadcrumb-current").textContent = title;
    updateSyncBadge();
    $("#setup-front").hidden = !(firstSetup && view === "overview");
    if (!$("#setup-front").hidden) $("#setup-front").innerHTML = setupGuide(true);
    $("#period-control").hidden = ["people","data"].includes(view);
    $("#period-select").innerHTML = options(monthOptions(data, month), month);
    all(".period-arrow").forEach((arrow) => { arrow.disabled = month === "all"; });
    all("nav [data-view]").forEach((link) => {
      if (link.dataset.view === view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const banner = $("#demo-banner");
    banner.hidden = !demoMode;
    if (demoMode) banner.innerHTML = `${icon("info")}<div class="demo-banner-copy"><strong>Sample workspace</strong>
      <p>Explore with sample figures, then import your workbook or start a fresh ledger.</p></div>
      <div class="demo-actions">${button("Import Excel", "pick-workbook", "upload", "soft")}
        ${button(actual.entries.length || actual.accounts.length ? "Back to my ledger" : "Start fresh", "start-fresh", "", "secondary")}</div>`;
    const alert = $("#storage-alert");
    alert.hidden = !storageIssue;
    alert.textContent = storageIssue;
    const renderView = { overview: renderOverview, transactions: renderTransactions, accounts: renderAccounts, people: renderPeople, data: renderData }[view];
    const oldResults = $("#transaction-results");
    const sameList = view === "transactions" && oldResults?.dataset.scope === JSON.stringify([month,filters]);
    const offset = sameList ? oldResults.querySelector(".table-scroll")?.scrollTop || 0 : 0;
    scroller?.disconnect();
    main.innerHTML = renderView(data, sameList ? Math.max(CHUNK,displayed) : CHUNK);
    if (view === "transactions") {
      const scroll = $("#transaction-results .table-scroll");
      if (scroll) scroll.scrollTop = offset;
      observeRows();
    }
  }

  function showDialog(title, subtitle, body, footer, { wide = false, form = false } = {}) {
    dialogVersion += 1;
    modal.classList.toggle("wide", wide);
    modalContent.innerHTML = `<div class="dialog-head"><div><h2 id="dialog-title">${escape(title)}</h2>
      <p>${escape(subtitle)}</p></div>${iconButton("Close dialog", "close-dialog", "close")}</div>
      ${form ? '<form id="dialog-form" novalidate>' : ""}<div class="dialog-body">${body}</div>
      ${footer ? '<div class="dialog-footer">' + footer + "</div>" : ""}${form ? "</form>" : ""}`;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    const dialogForm = $("#dialog-form");
    if (dialogForm) dialogForm.dataset.ledger = actual.cloud?.id || "";
    return dialogForm;
  }

  function closeDialog() {
    if ($("#dialog-form")?.dataset.saving) return;
    modal.close();
  }

  function field(label, input, full = false, extra = "") {
    return `<label class="field${full ? " full" : ""}" ${extra}><span>${label}</span>${input}</label>`;
  }

  function dataList(id, values) {
    return `<datalist id="${id}">${options(values.map((value) => [value, value]))}</datalist>`;
  }

  function formError(message, root = modalContent) {
    const node = $(".form-error", root);
    if (!node) return;
    node.hidden = !message;
    node.textContent = message;
  }

  function submitButton(label) {
    return `<button class="button primary" type="submit">${icon("check")}${label}</button>`;
  }

  function formValues(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  function busy(form, value) {
    if (value) form.dataset.saving = "true";
    else delete form.dataset.saving;
    all('button[type="submit"]', form).forEach((node) => { node.disabled = value; });
  }

  function afterSave(selectedMonth, message, nextView = view) {
    leaveDemo(selectedMonth);
    if (month !== "all") month = selectedMonth;
    lastPrivateMonth = month;

    modal.close();
    goTo(nextView);
    notify(message);
  }

  function openEntry(previous) {
    if (previous && ["receivable","collection"].includes(previous.kind)) return editPersonEntry(previous);
    const selected = previous?.month || formMonth();
    const date = previous?.date ?? (selected === currentMonth ? today : "");
    const kind = previous?.kind || "expense";
    const form = showDialog(previous ? "Edit transaction" : "Add a transaction",
      previous ? "Update this entry and its effect on your totals." : "Add an expense, income, transfer or card repayment.",
      `<div class="fields">
        ${field("Transaction type", '<select name="kind">' + options(L.KINDS.filter(k=>!["collection","receivable"].includes(k)).map((item) => [item, L.KIND_LABELS[item]]), kind) + "</select>")}
        ${field("Reporting month", `<input type="month" name="month" min="1900-01" max="2199-12" value="${selected}" required>`)}
        ${field("Description", `<input name="description" maxlength="180" placeholder="e.g. Weekly groceries" value="${escape(previous?.description)}" required>`, true)}
        ${field("Amount (₹)", `<input name="amount" inputmode="decimal" maxlength="22" placeholder="0.00" value="${L.amountInput(previous?.amount)}" required>`)}
        ${field("Transaction date", `<input type="date" name="date" min="1900-01-01" max="2199-12-31" value="${date}">`)}
        ${field('<span id="source-account-label">Bank or card</span>', `<input name="account" list="entry-accounts" maxlength="80" placeholder="Select or type an account" value="${escape(previous?.account)}">`)}
        ${field('<span id="destination-account-label">To account</span>', `<input name="toAccount" list="entry-destinations" maxlength="80" placeholder="Select or type an account" value="${escape(previous?.toAccount)}">`, false, 'id="destination-account" hidden')}
        ${field("Category", `<input name="category" list="entry-categories" maxlength="80" placeholder="Select or type a category" value="${escape(previous?.category)}">`, false, 'id="entry-category"')}
        ${field("Status", '<select name="paid">' + options([["paid", "Paid"], ["pending", "Pending"]], previous?.paid === false ? "pending" : "paid") + "</select>", false, 'id="entry-status"')}
        ${field("Person who owes you", `<input name="person" list="person-names" maxlength="80" value="${escape(previous?.person)}" placeholder="Optional">`, false, 'id="person-field"')}
        ${field("Their share (₹)", `<input name="owed" inputmode="decimal" value="${L.amountInput(previous?.owed)}" placeholder="Defaults to full expense">`, false, 'id="owed-field"')}
        ${previous?.billId ? '<p class="form-note full">This payment is linked to a card statement.</p>' : previous?.repeatOf ? '<p class="form-note full">Monthly occurrence. Edit the original template to change future defaults.</p>' : `<label class="check-line full"><input type="checkbox" name="monthly" ${previous?.monthly ? "checked" : ""}> Repeat monthly</label>`}
        ${dataList("person-names", actual.people.map(p=>p.name))}
        ${field("Notes (optional)", `<textarea name="note" maxlength="500" rows="2" placeholder="Add a reference or reminder">${escape(previous?.note)}</textarea>`, true)}
        <p class="form-note full" id="entry-hint"></p>
      </div>
      ${dataList("entry-accounts", [])}${dataList("entry-destinations", [])}${dataList("entry-categories", [])}
      ${previous?.source ? `<p class="form-note">Imported from ${escape(previous.source.sheet)}, row ${previous.source.row}.</p>` : ""}
      <p class="form-error" role="alert" hidden></p>
      ${previous ? '<div id="delete-confirm" class="notice error-notice" hidden><p>Delete this transaction from your ledger?</p></div>' : ""}`,
      (previous ? button("Delete", "arm-delete", "trash", "danger push-left", 'id="entry-delete"') : "") +
        button("Cancel", "close-dialog", "", "plain") + submitButton(previous ? "Save changes" : "Save transaction"),
      { form: true });

    const fields = form.elements;
    let fixedMonth = Boolean(previous) || selected !== currentMonth;
    function updateKind() {
      const type = fields.kind.value;
      const transfer = L.isTransfer(type);
      const cardPayment = type === "card-payment";
      $("#destination-account").hidden = !transfer;
      $("#entry-category").hidden = transfer;
      $("#entry-status").hidden = type === "income";
      $("#person-field").hidden = $("#owed-field").hidden = type !== "expense";
      $("#source-account-label").textContent = transfer ? "From account" : type === "income" ? "Deposit account" : "Bank or card";
      $("#destination-account-label").textContent = cardPayment ? "Credit card" : "To account";
      $("#entry-accounts").innerHTML = options(accountNames(actual, cardPayment ? "funding" : undefined).map((name) => [name, name]));
      $("#entry-destinations").innerHTML = options(accountNames(actual, cardPayment ? "card" : undefined).map((name) => [name, name]));
      $("#entry-categories").innerHTML = options(categories(actual, type).map((name) => [name, name]));
      $("#entry-hint").textContent = transfer ? "Transfers and card repayments change account balances. Spending totals count the original purchases." :
        type === "expense" ? "Use Pending for an amount you still owe. Use a negative amount for a refund or adjustment." :
          "Income is added to the selected reporting month.";
    }
    updateKind();
    fields.kind.addEventListener("change", updateKind);
    fields.month.addEventListener("change", () => { fixedMonth = true; });
    fields.date.addEventListener("change", () => {
      if (!fixedMonth && fields.date.value) fields.month.value = fields.date.value.slice(0, 7);
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (form.dataset.saving) return;
      formError("");
      try {
        const values = formValues(form);
        if (L.isTransfer(values.kind)) values.category = values.kind === "card-payment" ? previous?.category || "Credit Card Bill" : "";
        if (values.kind !== "expense") { values.person = ""; values.owed = ""; }
        if (values.person && !values.owed) values.owed = values.amount;
        const entry = L.makeEntry({ ...values, monthly:!!values.monthly, repeatOf:previous?.repeatOf, billId:previous?.billId, paid: values.paid !== "pending", id: previous?.id, source: previous?.source },
          { allowUnassigned: previous?.kind === values.kind && L.isTransfer(values.kind) && (!previous.account || !previous.toAccount) });
        busy(form, true);
        await writeData((data) => {
          if (previous) checkEntry(data, previous);
          checkCategory(data,entry,previous);
          L.saveEntries(data, [entry]);
        });
        afterSave(entry.month, previous ? "Transaction updated." : "Transaction saved.");
      } catch (error) {
        formError(errorText(error));
      } finally {
        busy(form, false);
      }
    });
    if (previous) {
      $("#entry-delete").addEventListener("click", async (event) => {
        if (form.dataset.saving) return;
        const control = event.currentTarget;
        if ($("#delete-confirm").hidden) {
          $("#delete-confirm").hidden = false;
          control.textContent = "Confirm delete";
          return;
        }
        busy(form, true);
        try {
          await writeData((data) => {
            checkEntry(data, previous);
            data.entries = data.entries.filter((entry) => entry.id !== previous.id);
          });
          afterSave(previous.month, "Transaction deleted.");
        } catch (error) {
          formError(errorText(error));
        } finally {
          busy(form, false);
        }
      });
    }
    if (matchMedia("(pointer: fine)").matches) fields.description.focus();
  }

  function checkCategory(data, entry, previous) {
    if (!entry.category || (previous?.kind === entry.kind && L.nameKey(previous.category) === L.nameKey(entry.category))) return;
    const archived = data.categories.some(c=>!c.active && c.kind === entry.kind && L.nameKey(c.name) === L.nameKey(entry.category));
    if (archived) throw new Error("This category was removed. Choose another one or restore it in Manage categories.");
  }

  function checkEntry(data, previous) {
    const latest = data.entries.find((entry) => entry.id === previous.id);
    if (!latest || JSON.stringify(latest) !== JSON.stringify(previous)) throw new Error("This transaction changed in another tab. Reopen it to see the latest version.");
  }

  async function togglePaid(id) {
    const previous = actual.entries.find((entry) => entry.id === id);
    if (!previous || ["income","collection","receivable"].includes(previous.kind)) return;
    try {
      await writeData((data) => {
        checkEntry(data, previous);
        const current = data.entries.find((entry) => entry.id === id);
        current.paid = !current.paid;
      });
      render();
      all('[data-action="toggle-paid"]', main).find((control) => control.dataset.id === id)?.focus();
      notify(previous.paid ? "Marked pending." : "Marked paid.");
    } catch (error) {
      notify(errorText(error), true);
    }
  }

  function bulkRow() {
    return `<tr>
      <td class="bulk-number"></td>
      <td data-caption="Date"><input name="date" type="date" min="1900-01-01" max="2199-12-31"></td>
      <td data-caption="Description"><input name="description" maxlength="180" placeholder="e.g. Groceries">
        <details class="bulk-extras"><summary>Person or repeat</summary>
          <label>Person<input name="person" list="bulk-people" maxlength="80"></label>
          <label>Their share (₹)<input name="owed" inputmode="decimal" placeholder="Full amount"></label>
          <label class="check-line"><input type="checkbox" name="monthly"> Repeat monthly</label></details></td>
      <td data-caption="Amount (₹)"><input name="amount" inputmode="decimal" maxlength="22" placeholder="0.00"></td>
      <td data-caption="Bank or card"><input name="account" list="bulk-accounts" maxlength="80" placeholder="Account"></td>
      <td data-caption="Category"><input name="category" list="bulk-categories" maxlength="80" placeholder="Category"></td>
      <td data-caption="Status"><select name="paid"><option value="paid">Paid</option><option value="pending">Pending</option></select></td>
      <td>${iconButton("Remove row", "remove-bulk-row", "close")}</td>
    </tr>`;
  }

  function previewTable(entries) {
    const preview = entries.slice(0, 6);
    return `<section class="paste-preview panel table-panel" aria-label="Bulk preview">
      <div class="panel-head"><div><h3>Preview</h3><p>Showing ${preview.length} of ${countLabel(entries.length, "transaction")}</p></div></div>
      ${transactionTable(preview, { preview: true })}</section>`;
  }

  function openBulk() {
    const form = showDialog("Add in bulk", "Enter several expenses at once or paste rows from a spreadsheet.",
      `<div class="bulk-tools">
        ${field("Default reporting month", `<input id="bulk-month" type="month" min="1900-01" max="2199-12" value="${formMonth()}" required>`)}
      </div>
      <div class="segmented" role="group" aria-label="Bulk entry method">
        <button type="button" data-bulk-mode="grid" aria-pressed="true">${icon("layers")}Enter rows</button>
        <button type="button" data-bulk-mode="paste" aria-pressed="false">${icon("clipboard")}Paste or CSV</button>
      </div>
      <div id="bulk-grid">
        <div class="bulk-scroll"><table class="bulk-table"><thead><tr><th scope="col">#</th><th scope="col">Date</th>
          <th scope="col">Description</th><th scope="col">Amount (₹)</th><th scope="col">Bank or card</th>
          <th scope="col">Category</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Remove</span></th></tr></thead>
          <tbody id="bulk-rows"></tbody></table></div>
        <div class="bulk-tools">${button("Add row", "add-bulk-row", "plus")}</div>
        <p class="form-note">Description and amount are required. Each row uses the selected reporting month.</p>
      </div>
      <div id="bulk-paste" hidden>
        <div class="bulk-paste">
          ${field("Paste Excel rows or CSV", `<textarea id="paste-text" spellcheck="false" rows="5"
            placeholder="Date,Description,Amount,Bank or CC,Categories,Paid&#10;${today},Groceries,1290,Cash,Groceries,TRUE"></textarea>`)}
          <p class="form-note">Copy the six columns from Excel, or paste two columns for description and amount. A CSV header can also include reporting month, type, notes, person and share. Re-importing an exported transaction ID skips matching records.</p>
          <div class="bulk-tools">${button("Choose CSV file", "pick-csv", "file")}${button("Preview rows", "preview-paste", "check", "soft")}</div>
          <input type="file" id="csv-file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" hidden>
        </div><div id="paste-preview"></div>
      </div>
      ${dataList("bulk-people",actual.people.map(p=>p.name))}${dataList("bulk-accounts", accountNames(actual))}${dataList("bulk-categories", categories(actual))}
      <p class="form-error" role="alert" hidden></p>`,
      '<span id="bulk-footer-note" class="bulk-footer-note"></span>' + button("Cancel", "close-dialog", "", "plain") + submitButton("Save expenses"),
      { wide: true, form: true });

    const rows = $("#bulk-rows");
    const pasteText = $("#paste-text");
    const csvFile = $("#csv-file");
    const periodInput = $("#bulk-month");
    const submit = $('button[type="submit"]', form);
    let mode = "grid";
    let parsed = null;
    let fileVersion = 0;
    const labels = { date: "Date", description: "Description", amount: "Amount", account: "Account", category: "Category", paid: "Status", person:"Person", owed:"Their share", monthly:"Repeat monthly" };

    function labelRows() {
      all("tr", rows).forEach((row, index) => {
        $(".bulk-number", row).textContent = index + 1;
        all("input, select", row).forEach((control) => control.setAttribute("aria-label", labels[control.name] + ", row " + (index + 1)));
        $('[data-action="remove-bulk-row"]', row).setAttribute("aria-label", "Remove row " + (index + 1));
      });
    }

    function addRow(focus = false) {
      if (rows.children.length >= 1000) {
        formError("Use batches of up to 1,000 rows.");
        return;
      }
      rows.insertAdjacentHTML("beforeend", bulkRow());
      labelRows();
      if (focus) $('input[name="description"]', rows.lastElementChild).focus();
    }

    function setBulkStatus() {
      submit.innerHTML = icon("check") + (mode === "grid" ? "Save expenses" : "Import rows");
      submit.disabled = mode === "paste" && !parsed;
      $("#bulk-footer-note").textContent = mode === "paste" && parsed ? countLabel(parsed.length, "row") + " ready" : "";
    }

    function invalidatePreview() {
      parsed = null;
      $("#paste-preview").innerHTML = "";
      setBulkStatus();
    }

    function gridEntries() {
      const items = [];
      const errors = [];
      all("tr", rows).forEach((row, index) => {
        row.classList.remove("row-invalid");
        const values = Object.fromEntries(all("input, select", row).map((input) => [input.name, input.type === "checkbox" ? input.checked : input.value]));
        if (!["date", "description", "amount", "account", "category", "person", "owed"].some((key) => L.clean(values[key])) && values.paid !== "pending" && !values.monthly) return;
        if (values.person && !values.owed) values.owed = values.amount;
        try {
          items.push(L.makeEntry({ ...values, month: periodInput.value, paid: values.paid === "paid" }));
        } catch (error) {
          row.classList.add("row-invalid");
          errors.push("Row " + (index + 1) + " · " + errorText(error));
        }
      });
      if (errors.length) throw new Error(summarizeErrors(errors));
      if (!items.length) throw new Error("Add at least one expense with a description and amount.");
      return items;
    }

    function parsePaste() {
      const errors = [];
      const items = [];
      L.bulkRows(pasteText.value).forEach((fields, index) => {
        try {
          if (fields.kind === "expense" && fields.person && !fields.owed) fields.owed = fields.amount;
          const paid = L.parseStatus(fields.paid);
          if (paid === null) throw new Error("Use Paid or Pending for the status.");
          items.push(L.makeEntry({ ...fields, month: fields.month || periodInput.value, paid },
            { allowUnassigned: Boolean(fields.month) }));
        } catch (error) {
          errors.push("Row " + (index + 1) + " · " + errorText(error));
        }
      });
      if (errors.length) throw new Error(summarizeErrors(errors));
      return items;
    }

    function reviewPaste() {
      formError("");
      invalidatePreview();
      try {
        parsed = parsePaste();
        $("#paste-preview").innerHTML = previewTable(parsed);
        setBulkStatus();
      } catch (error) {
        formError(errorText(error));
      }
    }

    addRow();
    setBulkStatus();
    all("[data-bulk-mode]", form).forEach((control) => control.addEventListener("click", () => {
      if (form.dataset.saving) return;
      mode = control.dataset.bulkMode;
      all("[data-bulk-mode]", form).forEach((tab) => tab.setAttribute("aria-pressed", String(tab === control)));
      $("#bulk-grid").hidden = mode !== "grid";
      $("#bulk-paste").hidden = mode !== "paste";
      formError("");
      setBulkStatus();
    }));
    $('[data-action="add-bulk-row"]', form).addEventListener("click", () => addRow(true));
    rows.addEventListener("click", (event) => {
      const control = event.target.closest('[data-action="remove-bulk-row"]');
      if (!control || form.dataset.saving) return;
      control.closest("tr").remove();
      if (!rows.children.length) addRow(true);
      labelRows();
      formError("");
    });
    rows.addEventListener("input", (event) => { event.target.closest("tr")?.classList.remove("row-invalid"); });
    pasteText.addEventListener("input", () => {
      fileVersion += 1;
      invalidatePreview();
    });
    periodInput.addEventListener("change", invalidatePreview);
    $('[data-action="preview-paste"]', form).addEventListener("click", reviewPaste);
    $('[data-action="pick-csv"]', form).addEventListener("click", () => csvFile.click());
    csvFile.addEventListener("change", async () => {
      const file = csvFile.files[0];
      csvFile.value = "";
      if (!file) return;
      const request = ++fileVersion;
      try {
        if (file.size > 2_000_000) throw new Error("Choose a CSV file under 2 MB.");
        const contents = await file.text();
        if (request !== fileVersion || !form.isConnected || !modal.open) return;
        pasteText.value = contents;
        reviewPaste();
      } catch (error) {
        if (form.isConnected) formError(errorText(error));
      }
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (form.dataset.saving) return;
      formError("");
      try {
        const entries = mode === "grid" ? gridEntries() : parsed;
        if (!entries?.length) throw new Error("Preview your rows before importing them.");
        busy(form, true);
        const added = await writeData((data) => {
          const byId = new Map(data.entries.map(e=>[e.id,e]));
          const fresh = entries.filter(e=>{
            const existing = byId.get(e.id);
            if (!existing) { byId.set(e.id,e); return true; }
            if (!S.same("entries",{...e,source:existing.source},existing)) throw new Error("A transaction ID already has different values. Review the rows before importing.");
            return false;
          });
          if (mode === "grid") fresh.forEach(entry=>checkCategory(data,entry));
          L.saveEntries(data, fresh);
          return fresh.length;
        });
        const periods = new Set(entries.map((entry) => entry.month));
        afterSave(periods.size > 1 ? "all" : entries[0].month, countLabel(added, "transaction") + " saved.");
      } catch (error) {
        formError(errorText(error));
      } finally {
        busy(form, false);
        setBulkStatus();
      }
    });
  }

  function summarizeErrors(errors) {
    return errors.slice(0, 5).join("\n") + (errors.length > 5 ? "\n" + countLabel(errors.length - 5, "more row") + " to review." : "");
  }

  function openAccount(previous) {
    const selected = reportingMonth();
    const form = showDialog(previous ? "Edit account" : "Add payment account",
      "Set an opening balance for a reporting month and track activity from there.",
      `<div class="fields">
        ${field("Account name", `<input name="name" maxlength="80" placeholder="e.g. Savings bank" value="${escape(previous?.name)}" required>`, true)}
        ${field("Account type", '<select name="type">' + options(Object.entries(ACCOUNT_LABELS), previous?.type || "bank") + "</select>")}
        ${field("Reporting month", `<input name="month" type="month" min="1900-01" max="2199-12" value="${selected}" required>`)}
        ${field('<span id="opening-label">Opening balance (₹)</span>', '<input name="opening" maxlength="22" inputmode="decimal" placeholder="Optional">')}
        ${field("Credit limit (₹)", '<input name="limit" maxlength="22" inputmode="decimal" placeholder="Optional">', false, 'id="limit-field"')}
        <p class="form-note full">An opening balance applies before that month’s transactions. When a later month has its own opening, that value becomes the new starting point.</p>
      </div><p class="form-error" role="alert" hidden></p>`,
      button("Cancel", "close-dialog", "", "plain") + submitButton("Save account"), { form: true });
    const fields = form.elements;

    function updateAccountType() {
      const isCard = fields.type.value === "card";
      $("#opening-label").textContent = isCard ? "Opening credit used (₹)" : "Opening balance (₹)";
      $("#limit-field").hidden = !isCard;
    }

    function updateOpening() {
      const snapshot = previous?.snapshots.find((item) => item.month === fields.month.value);
      fields.opening.value = L.amountInput(snapshot?.opening);
      fields.limit.value = L.amountInput(snapshot?.limit);
    }

    fields.type.addEventListener("change", updateAccountType);
    fields.month.addEventListener("change", updateOpening);
    updateAccountType();
    updateOpening();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (form.dataset.saving) return;
      formError("");
      try {
        const values = formValues(form);
        const name = L.clean(values.name);
        const type = values.type;
        const period = values.month;
        const opening = L.clean(values.opening) ? L.toPaise(values.opening) : null;
        const limit = type === "card" && L.clean(values.limit) ? L.toPaise(values.limit) : null;
        if (!name || name.length > 80) throw new Error("Enter an account name of 1–80 characters.");
        if (!L.validMonth(period)) throw new Error("Choose a reporting month.");
        if (L.clean(values.opening) && opening === null) throw new Error("Enter a valid opening balance.");
        if (type === "card" && L.clean(values.limit) && !(limit > 0)) throw new Error("Enter a credit limit greater than zero.");
        busy(form, true);
        await writeData((data) => {
          const matched = L.accountFor(data.accounts, name);
          const account = previous ? L.accountFor(data.accounts, previous.name) : null;
          if (previous && (!account || JSON.stringify(account) !== JSON.stringify(previous))) throw new Error("This account changed in another tab. Reopen it before saving.");
          if (matched && matched !== account) throw new Error("An account with that name already exists.");
          if (account) {
            const key = L.nameKey(account.name);
            for (const entry of data.entries) {
              const from = L.nameKey(entry.account) === key;
              const to = L.nameKey(entry.toAccount) === key;
              if (entry.kind === "card-payment" && ((from && type === "card") || (to && type !== "card"))) {
                throw new Error("This account is linked to a card repayment. Update that transaction before changing the account type.");
              }
              if (from) entry.account = name;
              if (to) entry.toAccount = name;
            }
            for (const bill of data.bills.filter(b => L.nameKey(b.card) === key)) {
              if (type !== "card") throw new Error("This card has a statement. Keep its credit card account type.");
              bill.card = name;
            }
            account.name = name;
            account.type = type;
          }
          const target = account || L.ensureAccount(data.accounts, name, type);
          target.snapshots = target.snapshots.filter((item) => item.month !== period);
          if (opening != null || limit != null) target.snapshots.push({ month: period, opening, limit });
          target.snapshots.sort((a, b) => a.month.localeCompare(b.month));
        });
        afterSave(period, previous ? "Account updated." : "Account added.", "accounts");
      } catch (error) {
        formError(errorText(error));
      } finally {
        busy(form, false);
      }
    });
  }

  function importMetric(label, value) {
    return `<div class="import-metric"><strong>${value.toLocaleString("en-IN")}</strong>${label}</div>`;
  }

  function showFileError(title, error) {
    showDialog(title, "Check the file and try again.",
      `<div class="notice error-notice" role="alert">${icon("info")}<p>${escape(errorText(error))}</p></div>`,
      button("Close", "close-dialog", "", "secondary"));
  }

  function reviewWorkbook(file, bundle) {
    const entries = bundle.entries;
    const existing = new Set(actual.entries.map((entry) => entry.id));
    const duplicateCount = entries.filter((entry) => existing.has(entry.id)).length;
    const sum = L.totals(entries);
    const { issues } = bundle;
    const notes = [
      bundle.skippedTabs?.length && "Monthly tabs with a different layout were skipped: " + bundle.skippedTabs.join(", ") + ".",
      issues.incomplete && countLabel(issues.incomplete, "incomplete income or transfer row") + " skipped. Review the source and enter missing records manually.",
      issues.offMonth && countLabel(issues.offMonth, "row has", "rows have") + " a date outside the reporting month. The original date is kept.",
      issues.noAmount && countLabel(issues.noAmount, "expense row with a blank or zero amount is", "expense rows with blank or zero amounts are") + " skipped.",
      issues.missingTitle && countLabel(issues.missingTitle, "row without a description is", "rows without a description are") + " labelled Unnamed expense.",
      issues.unassigned && countLabel(issues.unassigned, "row has", "rows have") + " an unassigned payment account.",
      issues.unmatchedCard && countLabel(issues.unmatchedCard, "repayment needs", "repayments need") + " a credit card selected after import.",
      duplicateCount && countLabel(duplicateCount, "already imported row") + " will be skipped."
    ].filter(Boolean);
    const form = showDialog("Review Excel import", file.name,
      `<div class="import-metrics">
        ${importMetric("Expenses", sum.expenseCount)}
        ${importMetric("Income entries", sum.incomeCount)}
        ${importMetric("Card repayments", entries.filter((entry) => entry.kind === "card-payment").length)}
        ${importMetric("Self-transfers", entries.filter((entry) => entry.kind === "transfer").length)}
      </div>
      <p><strong>${countLabel(bundle.months.length, "monthly tab")}</strong> · ${escape(bundle.months.map((period) => L.monthLabel(period)).join(", "))}</p>
      <p class="form-note">Account openings and card limits will be saved with the ledger.</p>
      ${notes.length ? '<ul class="import-details">' + notes.map((note) => '<li>' + escape(note) + '</li>').join("") + '</ul>' : ""}
      <p class="form-error" role="alert" hidden></p>`,
      button("Cancel", "close-dialog", "", "plain") + submitButton("Import workbook"), { form: true });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (form.dataset.saving) return;
      formError("");
      busy(form, true);
      try {
        const added = await writeData((data) => L.mergeWorkbook(data, bundle));
        const latest = bundle.months.at(-1);
        month = latest;
        afterSave(latest, added ? countLabel(added, "transaction") + " imported." : "These workbook transactions are already in your ledger.", "overview");
      } catch (error) {
        formError(errorText(error));
      } finally {
        busy(form, false);
      }
    });
  }

  async function openWorkbook(file) {
    showDialog("Reading workbook", file.name, '<p role="status">Preparing a preview of your monthly tabs…</p>',
      button("Cancel", "close-dialog", "", "plain"));
    const requested = dialogVersion;
    try {
      if (file.size > 12_000_000) throw new Error("Choose an Excel workbook under 12 MB.");
      const bundle = await globalThis.WorkbookImport.parse(await file.arrayBuffer());
      if (modal.open && dialogVersion === requested) reviewWorkbook(file, bundle);
    } catch (error) {
      if (modal.open && dialogVersion === requested) showFileError("Could not open the workbook", error);
    }
  }

  function reviewBackup(file, backup) {
    const openedRevision = actual.revision;
    const form = showDialog("Restore your ledger", file.name,
      `<div class="import-metrics">${importMetric("Transactions", backup.entries.length)}${importMetric("Accounts", backup.accounts.length)}</div>
      <div class="notice">${icon("info")}<p>Restoring replaces the current ledger, including records in the connected Google Sheet after sync. Download a backup first to keep a copy.</p></div>
      <p class="form-error" role="alert" hidden></p>`,
      button("Cancel", "close-dialog", "", "plain") + submitButton("Restore backup"), { form: true });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (form.dataset.saving) return;
      formError("");
      busy(form, true);
      try {
        await writeData((data) => {
          if (data.revision !== openedRevision) throw new Error("Your ledger changed in another tab. Choose the backup again to review the restore.");
          for (const key of S.keys) data[key] = backup[key];
        });
        month = backup.entries.reduce((latest, entry) => entry.month > latest ? entry.month : latest, "") || currentMonth;
        afterSave(month, "Backup restored.", "overview");
      } catch (error) {
        formError(errorText(error));
      } finally {
        busy(form, false);
      }
    });
  }

  async function openBackup(file) {
    showDialog("Reading backup", file.name, '<p role="status">Checking your ledger file…</p>',
      button("Cancel", "close-dialog", "", "plain"));
    const requested = dialogVersion;
    try {
      if (file.size > 12_000_000) throw new Error("Choose a JSON backup under 12 MB.");
      const raw = await file.text();
      let contents;
      try {
        contents = JSON.parse(raw);
      } catch {
        throw new Error("This file does not contain valid JSON.");
      }
      const data = L.validateBackup(contents);
      if (modal.open && dialogVersion === requested) reviewBackup(file, data);
    } catch (error) {
      if (modal.open && dialogVersion === requested) showFileError("Could not open the backup", error);
    }
  }

  function download(filename, contents, type) {
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function startFresh() {
    try {
      const latest = loadSaved();
      if (latest) actual = latest;
      else await writeData(() => {});
      leaveDemo();
      render();
      notify("Your personal ledger is open.");
    } catch (error) {
      notify(errorText(error), true);
    }
  }

  function showDemo() {
    lastPrivateMonth = month;
    demoMode = true;
    month = currentMonth;
    filters = { ...DEFAULT_FILTERS };

    goTo("overview");
  }

  function refreshResults() {
    const results = $("#transaction-results");
    if (results) { results.dataset.scope = JSON.stringify([month,filters]); results.innerHTML = transactionResults(); observeRows(); }
  }

  function filterChanged(event) {
    if (event.target.id === "chart-mode") {
      if (event.type === "change") { chartMode = event.target.value; $("#dashboard-results").innerHTML = overviewResults(dataInView()); $("#chart-mode").focus(); }
      return;
    }
    const key = event.target.dataset.filter;
    if (!key || (event.type === "input" && !["query","min","max"].includes(key))) return;
    const chosen = view === "overview" ? dashboardFilters : filters;
    chosen[key] = event.target.value;
    const active = Object.keys(DEFAULT_FILTERS).filter(k=>k!=="sort" && chosen[k]).length;
    $(".filter-count").textContent = active ? active + " active" : "Search & narrow results";
    if (view === "overview") $("#dashboard-results").innerHTML = overviewResults(dataInView());
    else refreshResults();
  }

  const errBox = '<p class="form-error" role="alert" hidden></p>';
  function editForm(title, subtitle, body, saveLabel, save, wide = false) {
    const form = showDialog(title,subtitle,body + errBox,button("Cancel","close-dialog","","plain")+submitButton(saveLabel),{form:true,wide});
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if (form.dataset.saving) return;
      formError("");
      busy(form,true);
      try { await save(formValues(form),form); }
      catch(e) { formError(errorText(e)); }
      finally { busy(form,false); }
    });
    return form;
  }
  function idAttr(id) { return 'data-id="'+escape(id)+'"'; }
  function nameAttr(name) { return 'data-name="'+escape(name)+'"'; }
  function textField(label,name,value="",extra="") {
    return field(label,`<input name="${name}" value="${escape(value)}" ${extra}>`);
  }
  function dateField(label,name,value) { return textField(label,name,value,'type="date" required'); }
  function positive(value) {
    const amount = L.toPaise(value);
    if (!(amount > 0)) throw new Error("Enter an amount greater than zero, with up to two decimal places.");
    return amount;
  }
  function requiredDate(value) {
    const date = L.normaliseDate(value);
    if (!date) throw new Error("Choose a valid date.");
    return date;
  }
  function paidFor(entries,key) {
    const sums = new Map();
    for (const e of entries) if (e[key] && e.paid) sums.set(e[key],(sums.get(e[key]) || 0)+e.amount);
    return sums;
  }

  function statementList(account,data) {
    const bills = data.bills.filter(b=>L.nameKey(b.card)===L.nameKey(account.name)).sort((a,b)=>b.generated.localeCompare(a.generated));
    const paid = paidFor(data.entries,"billId");
    return `<div class="statements"><div class="mini-head"><h4>Card statements</h4>${demoMode ? "" : button("Add bill","add-bill","plus","plain",nameAttr(account.name))}</div>
      ${bills.length ? bills.map(b=>{
        const remaining = b.amount-(paid.get(b.id)||0);
        return `<div class="statement"><div class="mini-head"><strong>${L.money(b.amount)}</strong>${!demoMode ? iconButton("Edit card bill","edit-bill","edit",idAttr(b.id)) : ""}</div>
          <p>Generated ${L.dateLabel(b.generated)} · Due ${L.dateLabel(b.due)}</p>
          <div class="mini-head"><span class="bill-status ${remaining && b.due < today ? "late" : ""}">${remaining ? L.money(remaining)+(b.due<today ? " overdue" : " due") : "Paid in full"}</span>
          ${remaining && !demoMode ? button("Pay bill","pay-bill","card","soft",idAttr(b.id)) : ""}</div></div>`;
      }).join("") : '<p class="muted">No statements recorded.</p>'}</div>`;
  }

  function editBill(card,previous) {
    editForm(previous ? "Edit card bill" : "Add card bill",card,
      '<div class="fields">'+textField("Statement amount (₹)","amount",L.amountInput(previous?.amount),'inputmode="decimal"')+
      dateField("Bill generation date","generated",previous?.generated || today)+dateField("Payment due date","due",previous?.due || "")+'</div>',
      "Save statement",async v=>{
        const bill = {id:previous?.id || L.id(),card,amount:positive(v.amount),generated:requiredDate(v.generated),due:requiredDate(v.due)};
        if (bill.due < bill.generated) throw new Error("The due date must be on or after the generation date.");
        await writeData(data=>{
          if (L.accountFor(data.accounts,card)?.type !== "card") throw new Error("Reopen this card before adding a bill.");
          if (data.bills.some(b=>b.id !== bill.id && L.nameKey(b.card)===L.nameKey(card) && b.generated===bill.generated)) throw new Error("This card already has a bill for that generation date.");
          if (previous && JSON.stringify(data.bills.find(b=>b.id===previous.id)) !== JSON.stringify(previous)) throw new Error("This statement has changed. Reopen it before editing.");
          data.bills = [...data.bills.filter(b=>b.id!==bill.id),bill];
        });
        afterSave(bill.generated.slice(0,7),"Statement saved.","accounts");
      });
  }
  function payBill(bill) {
    const remaining = bill.amount-(paidFor(actual.entries,"billId").get(bill.id)||0);
    editForm("Pay card bill",bill.card+" · "+L.money(remaining)+" remaining",
      '<div class="fields">'+textField("Payment amount (₹)","amount",L.amountInput(remaining),'inputmode="decimal"')+
      dateField("Payment date","date",today)+textField("Pay from bank or cash","account","","list=\"funding\" maxlength=\"80\"")+
      dataList("funding",accountNames(actual,"funding"))+"</div>",
      "Record payment",async v=>{
        const date=requiredDate(v.date);
        const entry=L.makeEntry({kind:"card-payment",billId:bill.id,account:v.account,toAccount:bill.card,date,month:date.slice(0,7),
          description:bill.card+" bill payment",amountPaise:positive(v.amount),paid:true});
        await writeData(d=>L.saveEntries(d,[entry]));
        afterSave(entry.month,"Card payment recorded.","accounts");
      });
  }
  function renderPeople(data) {
    const collected = paidFor(data.entries,"claimId");
    const claims = data.entries.filter(e=>L.claimAmount(e)>0);
    const names = listValues([...data.people.map(p=>p.name),...claims.map(e=>e.person)]);
    const total = claims.reduce((sum,e)=>sum+L.claimAmount(e)-(collected.get(e.id)||0),0);
    return `<section class="people-total"><div><p>Total to collect</p><h2>${L.money(total)}</h2></div><div class="toolbar">${button("Add person","add-person","plus")}${button("Add amount owed","add-claim","plus","primary")}</div></section>
      ${names.length ? names.map(name=>{
        const items=claims.filter(e=>L.nameKey(e.person)===L.nameKey(name));
        const rows=items.map(e=>({e,amount:L.claimAmount(e),rest:L.claimAmount(e)-(collected.get(e.id)||0)}));
        return `<section class="panel person-card"><div class="panel-head"><div><h2>${escape(name)}</h2><p>${countLabel(rows.length,"claim")}</p></div><strong>${L.money(rows.reduce((t,r)=>t+r.rest,0))} owed</strong></div>
          ${rows.map(({e,amount,rest})=>`<div class="claim-line"><div><strong>${escape(e.description)}</strong><p>${L.money(amount)} originally owed · ${L.money(amount-rest)} collected</p></div>
            <div><strong>${L.money(rest)}</strong> ${rest>0 && !demoMode ? button("Collect","collect","arrow-in","soft",idAttr(e.id)) : ""}</div></div>`).join("")}
          ${!demoMode ? button("Add amount owed","add-claim","plus","plain",nameAttr(name)) : ""}</section>`;
      }).join("") : emptyState("No amounts to collect","Add a person here, or fill in their share when recording an expense.")}`;
  }

  function addPerson() {
    editForm("Add person","Use this name when tracking or collecting an amount owed.",textField("Person’s name","person","","maxlength=\"80\""),"Save person",async v=>{
      const name=L.clean(v.person);
      if (!name || name.length>80) throw new Error("Enter a name of 1–80 characters.");
      await writeData(d=>{
        if (d.people.some(p=>L.nameKey(p.name)===L.nameKey(name))) throw new Error("This person already exists.");
        d.people.push({name});
      });
      afterSave(formMonth(),"Person added.","people");
    });
  }
  function personForm({previous,claim,name=""}) {
    const collection=Boolean(claim), amount = previous?.amount ?? (collection ? L.claimAmount(claim)-(paidFor(actual.entries,"claimId").get(claim.id)||0) : null);
    const title=collection ? "Record collection" : "Amount owed";
    const form=editForm(title,collection ? "Apply this repayment to "+claim.description+"." : "Record an existing balance. For a new purchase, use Add expense and enter the person’s share.",
      '<div class="fields">'+textField("Person","person",previous?.person || claim?.person || name,collection ? "readonly" : 'list="people-list" maxlength="80"')+
      dataList("people-list",actual.people.map(p=>p.name))+textField("Description","description",previous?.description || (collection ? "Repayment for "+claim.description : ""),'maxlength="180"')+
      textField("Amount (₹)","amount",L.amountInput(amount),'inputmode="decimal"')+dateField("Date","date",previous?.date || today)+
      (collection ? textField("Deposit to bank or cash","account",previous?.account || "",'list="receive-accounts" maxlength="80"')+dataList("receive-accounts",accountNames(actual,"funding")) : "")+
      '</div>'+(previous ? button("Delete transaction","delete-person-entry","trash","danger") : ""), "Save transaction",async v=>{
        const date=requiredDate(v.date);
        const entry=L.makeEntry({...v,id:previous?.id,month:date.slice(0,7),kind:collection ? "collection" : "receivable",
          claimId:claim?.id,amountPaise:positive(v.amount),person:collection ? claim.person : v.person,date});
        await writeData(d=>{
          if(previous) checkEntry(d,previous);
          if(collection && L.accountFor(d.accounts,entry.account)?.type==="card") throw new Error("Choose a bank or cash account.");
          L.saveEntries(d,[entry]);
        });
        afterSave(entry.month,collection ? "Collection recorded." : "Amount owed saved.","people");
      });
    if(previous) $('[data-action="delete-person-entry"]',form).onclick=async()=>{
      if(!confirm("Delete this transaction?")) return;
      try { await writeData(d=>{checkEntry(d,previous); d.entries=d.entries.filter(e=>e.id!==previous.id);}); afterSave(previous.month,"Transaction deleted.","people"); }
      catch(e) { formError(errorText(e)); }
    };
  }
  function editPersonEntry(previous) { personForm({previous,claim:previous.claimId ? actual.entries.find(e=>e.id===previous.claimId) : null}); }

  function manageCategories(kind="expense") {
    const active=categories(actual,kind);
    const archived=actual.categories.filter(c=>c.kind===kind && !c.active);
    const form=editForm("Manage categories","Removing a category retires it from new-entry suggestions. Past entries keep their category.",
      '<div class="fields">'+field("Category type",'<select name="kind">'+options([["expense","Expense"],["income","Income"]],kind)+'</select>')+
      textField("New category","name","","maxlength=\"80\"")+'</div><div class="category-rows">'+
      [...active.map(name=>({name,active:true})),...archived].map(c=>`<div><span>${escape(c.name)}</span>${button(c.active ? "Remove" : "Restore","category-state","","plain",nameAttr(c.name)+' data-active="'+!c.active+'"')}</div>`).join("")+"</div>","Add category",async v=>{
        const name=L.clean(v.name);
        if(!name) throw new Error("Enter a category name.");
        if(active.some(n=>L.nameKey(n)===L.nameKey(name))) throw new Error("This category is already available.");
        await change(name,true);
      });
    async function change(name,active) {
      await writeData(d=>{
        d.categories=d.categories.filter(c=>c.kind!==kind || L.nameKey(c.name)!==L.nameKey(name));
        d.categories.push({name,kind,active});
      });
      leaveDemo(); render(); manageCategories(kind);
    }
    form.elements.kind.onchange=()=>manageCategories(form.elements.kind.value);
    for(const b of all('[data-action="category-state"]',form)) b.onclick=()=>change(b.dataset.name,b.dataset.active==="true").catch(e=>formError(errorText(e)));
  }

  function repeatDialog(target = formMonth()) {
    const templates=actual.entries.filter(e=>e.monthly && !e.repeatOf);
    const posted=new Set(actual.entries.filter(e=>e.month===target).map(e=>e.repeatOf || e.id));
    const form=editForm("Post monthly repeats","Choose a month and adjust amounts before posting. The original template keeps its default amount.",
      textField("Target month","target",target,'type="month" min="1900-01" max="2199-12"')+
      (templates.length ? '<div class="repeat-list">'+templates.map((e,i)=>{
        const used=posted.has(e.id), available=!used && target>e.month;
        return `<div><label class="check-line"><input type="checkbox" data-repeat="${i}" ${available ? "checked" : "disabled"}><span>${escape(e.description)}<small>${used ? "Already posted" : !available ? "Starts "+L.monthLabel(e.month) : escape(e.account || L.KIND_LABELS[e.kind])}</small></span></label>
          <label class="repeat-amount">Amount (₹)<input data-amount="${i}" inputmode="decimal" value="${L.amountInput(e.amount)}" ${available ? "" : "disabled"}></label>
          ${e.owed ? `<label class="repeat-amount">Their share (₹)<input data-share="${i}" inputmode="decimal" value="${e.owed===e.amount ? "" : L.amountInput(e.owed)}" placeholder="Full amount" ${available ? "" : "disabled"}></label>` : ""}</div>`;
      }).join("")+"</div>" : '<p class="form-note">Open a transaction, select “Repeat monthly” and save it. It will appear here for future months.</p>'),"Post selected",async(v,form)=>{
        if (!L.validMonth(v.target) || v.target!==target) throw new Error("Select a valid target month.");
        const selected=all("[data-repeat]:checked",form);
        if(!selected.length) throw new Error("Select at least one available template.");
        const items=[];
        for (const c of selected) {
          const e=templates[Number(c.dataset.repeat)], amount=L.toPaise($('[data-amount="'+c.dataset.repeat+'"]',form).value);
          if (amount===null) throw new Error("Check the amount for "+e.description+".");
          const [year,m]=target.split("-").map(Number);
          const day=Math.min(Number(e.date?.slice(-2)) || 1,new Date(year,m,0).getDate());
          const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(e.id+"|"+target));
          const id="repeat-"+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
          const share = $('[data-share="'+c.dataset.repeat+'"]',form)?.value;
          const owed = !e.owed ? 0 : share ? positive(share) : amount;
          items.push(L.makeEntry({...e,id,repeatOf:e.id,monthly:false,source:undefined,amountPaise:amount,owedPaise:owed,month:target,date:target+"-"+String(day).padStart(2,"0")},{allowUnassigned:true}));
        }
        await writeData(d=>{
          for(const c of selected) checkEntry(d,templates[Number(c.dataset.repeat)]);
          if(items.some(i=>d.entries.some(e=>e.id===i.id || e.month===target && e.repeatOf===i.repeatOf))) throw new Error("One of these entries was already posted. Reopen the list.");
          L.saveEntries(d,items);
        });
        month=target; afterSave(target,countLabel(items.length,"monthly transaction")+" posted.","transactions");
      });
    form.elements.target.onchange=()=>{if(L.validMonth(form.elements.target.value)) repeatDialog(form.elements.target.value);};
  }
  function setupGuide(front = false) {
    return `<section class="setup-guide ${front ? "front-guide" : "panel"}"><div class="guide-top"><div><h2>${front ? "Set up your ledger" : "Setup guide"}</h2><p>Publish your site, connect Google, then choose where your ledger lives.</p></div>
      ${front ? button("Use local ledger","dismiss-guide","","secondary") : ""}</div>
      <details class="guide-steps" ${front ? "open" : ""}><summary>GitHub Pages &amp; Google Sheets setup</summary>
      <ol><li><strong>Publish the extracted files.</strong> Unzip the download and upload its contents to your repository. Keep index.html at the root and preserve the vendor folder. In Settings → Pages, select Deploy from a branch, main and /(root). Save and open the published URL.</li>
      <li><strong>Enable the Google Sheets API.</strong> In Google Cloud Console, select or create a project. Under APIs &amp; Services → Library, enable Google Sheets API.</li>
      <li><strong>Configure consent.</strong> Open Google Auth Platform → Branding and set the app name and contact emails. In Audience, choose External for a personal Gmail account. While testing, add your Google email as a test user. Under Data Access add the spreadsheets scope (https://www.googleapis.com/auth/spreadsheets).</li>
      <li><strong>Create a Web application client.</strong> In Google Auth Platform → Clients, create an OAuth client of type Web application. Add <code>${escape(location.protocol === "file:" ? "https://YOUR-USERNAME.github.io" : location.origin)}</code> as an Authorized JavaScript origin. Use the published site's origin, without the repository path. Local testing can use http://localhost:8000 as an additional origin. The app uses the client ID only.</li>
      <li><strong>Choose your sheet.</strong> Open Sheets &amp; data → Connect Google, paste the Web client ID and sign in. Create a sheet, or attach one by URL. For an old workbook, use Import Google Sheet or Import Excel, review the counts, then choose Create sheet → Copy current ledger. The verified copy becomes the active database.</li>
      <li><strong>Check your first save.</strong> Add an expense, wait for “Synced”, and open the linked spreadsheet. Find the expense in RL Transactions. Keep the sheet private and make ledger edits in the app. Offline edits stay queued on this device until the app is open, online and signed in again.</li></ol>
      <p class="guide-links"><a href="README.md" download="Rupee-Ledger-Setup.md">Download full setup &amp; migration guide</a> <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">Google Cloud Console ↗</a> <a href="https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site" target="_blank" rel="noopener">GitHub Pages guide ↗</a></p>
      </details>${front ? '<a class="button primary" href="#data">Connect Google Sheets →</a>' : ""}</section>`;
  }
  function statusLabel() {
    if (demoMode) return "Sample ledger";
    if (!actual.cloud) return "On this device";
    const count=(actual.cloud.pending || []).length;
    if (syncBusy) return "Syncing…";
    if (conflictList.length) return "Review sync conflict";
    if (syncError) return count ? "Pending · retry sync" : "Sync needs attention";
    if (!S.authorized()) return count ? "Pending · sign in" : "Connected · sign in";
    if (!navigator.onLine) return count ? "Pending · offline" : "Offline";
    return count ? count+" pending" : "Synced";
  }
  function updateSyncBadge() {
    $("#local-status").textContent=statusLabel();
    $(".local-badge").classList.toggle("syncing",syncBusy);
    const status=$("#sheet-status");
    if(status) status.textContent=statusLabel();
  }
  function cloudPanel() {
    const link=actual.cloud;
    return `<section class="panel cloud-card"><div class="cloud-head"><span class="feature-icon">${icon("layers")}</span><div><h2>Google Sheets</h2><p>${link ? escape(link.title) : "Choose a private spreadsheet for your ledger."}</p></div>
      <span id="sheet-status" class="bill-status">${statusLabel()}</span></div>
      ${link ? `<p class="muted">Last verified sync · ${escape(link.last ? new Date(link.last).toLocaleString("en-IN") : "Pending")}</p>
        <a class="text-button" href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(link.id)}/edit" target="_blank" rel="noopener">Open linked spreadsheet ↗</a>` : ""}
      ${syncError ? '<p class="sync-error" role="status">'+escape(syncError)+'</p>' : ""}
      <div class="toolbar">${button(S.authorized() ? "Google account" : "Connect Google","google-login","shield",S.authorized() ? "secondary" : "primary")}
      ${link ? button("Sync now","sync-now","transfer","secondary") : ""}
      ${conflictList.length ? button("Review conflicts","review-conflicts","edit","soft") : ""}
      ${button("Create sheet","sheet-create","plus")}${button("Attach sheet","sheet-attach","layers")}${button("Import Google Sheet","sheet-import","upload")}</div></section>
      ${setupGuide()}<div class="toolbar">${button("Manage categories","categories","layers")}</div>`;
  }
  function paintCloud() {
    updateSyncBadge();
    if(view==="data") main.innerHTML=renderData();
  }
  function scheduleSync(delay=750) {
    clearTimeout(syncTimer);
    if(actual.cloud && S.authorized() && navigator.onLine) syncTimer=setTimeout(()=>runSync().catch(()=>{}),delay);
    updateSyncBadge();
  }
  function alongsideSync(fn) {
    return navigator.locks ? navigator.locks.request(storageKey+":cloud",fn) : fn();
  }
  let inFlight = null, retryDelay=2500;
  function runSync(choices = {}) {
    if(inFlight) return inFlight;
    inFlight=alongsideSync(async()=>{
      const base=loadSaved();
      if(!base?.cloud) return;
      syncBusy=true; syncError=""; updateSyncBadge();
      const remote=await S.read(base.cloud.id);
      const merged=S.merge(remote.data,base,base.cloud.pending,choices);
      conflictList=merged.conflicts;
      if(conflictList.length) throw new Error("The same record changed in two places. Review the versions before syncing.");
      await S.commit(remote,merged.data);
      await localLock(()=>{
        const current=loadSaved();
        if(current?.cloud?.id!==base.cloud.id) return;
        // Reapply edits entered while the network request was in flight.
        const later=S.track(base,current);
        const rebased=S.merge(merged.data,current,later);
        if(rebased.conflicts.length) throw new Error("A record changed during sync. Retry to review both versions.");
        const next=rebased.data;
        next.cloud={...current.cloud,pending:later.map(c=>({...c,base:merged.data[c.key].find(r=>recordMatches(c,r)) || null})),last:Date.now()};
        next.revision=current.revision;
        const changed=S.track(current,next).length>0;
        // Avoid storage events between idle tabs causing each other to poll.
        if(base.cloud.pending.length || later.length || changed || Date.now()-(current.cloud.last||0)>45000) persist(next);
        else actual=current;
        if(changed && !modal.open) render();
      });
      retryDelay=2500;
    }).catch(e=>{
      syncError=errorText(e);
      if(!conflictList.length && S.authorized() && navigator.onLine) { retryDelay=Math.min(60000,retryDelay*2); scheduleSync(retryDelay); }
      throw e;
    }).finally(()=>{
      syncBusy=false; inFlight=null; paintCloud();
      if(!syncError && actual.cloud?.pending?.length) scheduleSync();
    });
    return inFlight;
  }
  function recordMatches(c,r) {
    return c.id === (["bills","entries"].includes(c.key) ? r.id : (c.key==="categories" ? r.kind+"/" : "")+L.nameKey(r.name));
  }
  function reviewConflicts() {
    const conflicts=conflictList.slice();
    const describe=(key,r)=>r ? S.encode(key,r).filter(v=>v!=="" && v!==false).map(String).join(" · ") : "Deleted";
    editForm("Review sync conflicts","Choose the version to keep for each record. Unrelated changes are preserved.",
      conflicts.map((c,i)=>`<div class="conflict"><strong>${escape(c.mine?.description || c.theirs?.description || c.mine?.name || c.id)}</strong>
        <p>Device · ${escape(describe(c.key,c.mine))}</p><p>Sheet · ${escape(describe(c.key,c.theirs))}</p>
        <select aria-label="Version to keep" name="c${i}"><option value="">Select a version</option><option value="device">Keep device version</option><option value="sheet">Keep sheet version</option></select></div>`).join(""),"Apply choices",async v=>{
          const choices={};
          conflicts.forEach((c,i)=>{if(!v["c"+i]) throw new Error("Choose a version for each record."); choices[c.tag]={remote:c.theirs,use:v["c"+i]};});
          await runSync(choices); modal.close(); render();
      },true);
  }
  function loginDialog(next) {
    let cached=""; try{cached=localStorage.getItem(storageKey+":client")||"";}catch{}
    const form=editForm("Connect Google","Sign in with an account that can edit your chosen spreadsheet.",
      textField("Web application client ID","client",cached,'placeholder="…apps.googleusercontent.com" autocomplete="off"')+
      '<p class="form-note">The setup guide shows how to create this ID. Keep the client secret out of the site.</p>',"Sign in with Google",async v=>{
        const id=v.client.trim();
        await S.signIn(id);
        localStorage.setItem(storageKey+":client",id); syncError="";
        modal.close(); render();
        if(next) next(); else if(actual.cloud) runSync().catch(()=>{}); else notify("Google connected. Create or attach a sheet.");
      });
    const submit=$('button[type="submit"]',form);
    submit.disabled=true;
    S.loadSDK().then(()=>{submit.disabled=false;}).catch(e=>{formError(errorText(e),form);});
  }
  function withGoogle(fn) { if(S.authorized()) fn(); else loginDialog(fn); }
  function sourceInput() { return textField("Google Sheets URL or spreadsheet ID","source","","placeholder=\"https://docs.google.com/spreadsheets/d/…\""); }
  async function snapshotForSwitch() {
    if(actual.cloud) await runSync();
    const base=loadSaved() || L.emptyData();
    if(base.cloud?.pending?.length) throw new Error("Finish syncing pending edits before changing sheets.");
    return base;
  }
  async function activate(id,data,base,title) {
    const remote=await S.read(id);
    if(S.track(data,remote.data).length) throw new Error("The destination changed during verification. Your current ledger is still active. Review the destination and attach again.");
    await localLock(()=>{
      const current=loadSaved() || L.emptyData();
      if(current.cloud?.id!==base.cloud?.id || S.track(base,current).length) throw new Error("This device changed during the copy. Your current ledger is still active. Attach the destination again to merge changes.");
      const next=remote.data;
      next.cloud={id,title:remote.title || title,last:Date.now(),pending:[]}; next.revision=current.revision;
      persist(next);
    });
    firstSetup=false;
    localStorage.setItem(storageKey+":guide","done");
    conflictList=[]; syncError=""; leaveDemo();
    modal.close(); goTo("data"); notify("Spreadsheet verified and connected.");
  }
  function createSheet() {
    editForm("Create Google Sheet","Choose what to put in the new spreadsheet. It becomes active after verification.",
      textField("Spreadsheet name","title","Rupee Ledger",'maxlength="100"')+field("Starting data",'<select name="mode"><option value="copy">Copy current ledger and use the new sheet</option><option value="blank">Start a blank ledger</option></select>')+
      '<p class="form-note">Starting blank downloads a backup of existing device records. The previous spreadsheet stays available in Google Drive.</p>',"Create and connect",async(v,form)=>{
        if(form.dataset.created) throw new Error("A sheet was created. Use Attach sheet with ID "+form.dataset.created+" to finish connecting it.");
        if(!v.title.trim()) throw new Error("Enter a name for your spreadsheet.");
        const base=await snapshotForSwitch(), hasData=S.keys.some(k=>base[k].length);
        if(v.mode==="blank" && hasData) {
          if(!confirm("Start the active ledger at zero? A JSON copy will download before the switch.")) return;
          download("rupee-ledger-before-switch-"+today+".json",JSON.stringify(L.validateBackup(base)),"application/json");
        }
        const data=v.mode==="blank" ? L.emptyData() : L.validateBackup(base);
        const id=await S.install("",v.title.trim(),data);
        form.dataset.created=id;
        try{await activate(id,data,base,v.title);}catch(e){throw new Error(errorText(e)+" New sheet ID: "+id);}
      });
  }
  function attachSheet(importOnly=false) {
    editForm(importOnly ? "Import Google Sheet" : "Attach Google Sheet",
      importOnly ? "Review records before adding them to the current ledger." : "Read the sheet first, then review what will be connected.",
      sourceInput(),"Read spreadsheet",async v=>{
        const id=S.sheetId(v.source), meta=await S.metadata(id), book=S.book(meta);
        if(!importOnly && book.revision!=null) return reviewExisting(await S.read(id,meta));
        const titles=[...book.titles.keys()];
        if(!importOnly && titles.some(t=>Object.values(S.tabs).some(([name])=>name===t) || t===S.marker)) throw new Error("A reserved RL tab already exists. Check the spreadsheet or choose a different destination.");
        sourceOptions(book,meta,importOnly);
      });
  }
  function reviewExisting(remote) {
    editForm("Connect existing ledger",remote.title,
      `<p>${countLabel(remote.data.entries.length,"transaction")} in the sheet · ${countLabel(actual.entries.length,"transaction")} on this device.</p>
      ${field("Device records",'<select name="mode"><option value="merge">Merge device records with the sheet</option><option value="sheet">Use the sheet as it is</option></select>')}
      <p class="form-note">Merge matches stable record IDs. Choosing the sheet alone downloads a backup of any device records that differ.</p>`,"Connect ledger",async v=>{
        const base=await snapshotForSwitch(), latest=await S.read(remote.id);
        if(S.track(remote.data,latest.data).length) throw new Error("The target changed. Read it again to review its latest records.");
        let data=latest.data;
        if(v.mode==="merge") {
          const merged=S.merge(data,base,S.track(L.emptyData(),base));
          if(merged.conflicts.length) throw new Error("Matching records have different values. Keep a copy of your device ledger, then choose the sheet version or use a fresh destination.");
          data=merged.data;
          await S.commit(latest,data);
        }else if(S.track(base,data).length && S.keys.some(k=>base[k].length)){
          download("rupee-ledger-before-attach-"+today+".json",JSON.stringify(L.validateBackup(base)),"application/json");
        }
        await activate(remote.id,data,base,remote.title);
      });
  }
  function sourceOptions(book,meta,importOnly) {
    const titles=[...book.titles.keys()].filter(t=>!Object.values(S.tabs).some(([n])=>n===t) && t!==S.marker);
    const monthly=titles.filter(WorkbookImport.monthOfSheet);
    const opts=[...(monthly.length ? [["monthly","Import matching monthly workbook tabs"]] : []),...titles.map((t,i)=>["tab"+i,"Map columns in "+t]),...(!importOnly ? [["empty","Use current ledger; preserve existing tabs"]] : [])];
    if(!opts.length) throw new Error("This spreadsheet has no source tabs. To use its ledger records, choose Attach sheet.");
    editForm(importOnly ? "Choose import source" : "Prepare existing spreadsheet",book.title,
      field("Data source",'<select name="source">'+options(opts,!importOnly && !monthly.length ? "empty" : opts[0][0])+'</select>')+
      '<p class="form-note">The monthly workbook layout includes account balances. For a transaction table, map the columns in one tab at a time. Existing source tabs are preserved.</p>',"Continue",async v=>{
        if(v.source==="empty") return reviewSheetImport(book,meta,null,importOnly);
        if(v.source==="monthly"){
          const matrices=await S.values(book.id,monthly.map(t=>S.quote(t)+"!A:T"));
          const grids=monthly.map((name,i)=>({name,rows:new Map(matrices[i].map((row,n)=>[n+1,Object.fromEntries(row.map((v,j)=>[String.fromCharCode(65+j),v]))]))}));
          return reviewSheetImport(book,meta,WorkbookImport.fromGrids(grids),importOnly);
        }
        const title=titles[Number(v.source.slice(3))];
        const [rows]=await S.values(book.id,[S.quote(title)]);
        if(!rows.length) throw new Error("This tab is empty. Choose another tab or use the current ledger.");
        mapSheet(book,meta,title,rows,importOnly);
      });
  }
  function mapSheet(book,meta,title,rows,importOnly,headerIndex=0) {
    const specs=[["description","Description",/description|particular|expense name/i],["amount","Amount (₹)",/^amount|^value$/i],["date","Date",/^date$|transaction date/i],["month","Reporting month",/month|period/i],["kind","Type",/^type$|^kind$/i],["account","Bank or card",/bank|^account$|payment account/i],["category","Category",/categor/i],["paid","Status",/paid|status/i],["toAccount","To account",/to account|target/i],["note","Notes",/note|remark/i]];
    const headers=rows[headerIndex], columns=headers.map((h,i)=>[String(i),String(i+1)+" · "+String(h || "Unnamed").slice(0,100)]);
    const form=editForm("Map sheet columns",title,
      '<div class="fields">'+textField("Header row","header",headerIndex+1,`type="number" min="1" max="${rows.length}"`)+textField("Fallback reporting month","period",formMonth(),'type="month"')+
      specs.map(([key,label,pattern])=>field(label,'<select name="'+key+'">'+options([["","—"],...columns],String(headers.findIndex(h=>pattern.test(String(h)))))+'</select>')).join("")+'</div>'+
      '<p class="form-note">Description and amount are required. Dates determine the reporting month when available. Every non-empty row below the header is validated.</p>',"Preview import",async v=>{
        if(v.description==="" || v.amount==="") throw new Error("Map both Description and Amount.");
        const entries=[], months=new Set();
        const tabId=book.titles.get(title).sheetId;
        for(let i=headerIndex+1;i<rows.length;i++){
          const row=rows[i]; if(!row.some(x=>x!=="" && x!=null)) continue;
          try {
            const f=Object.fromEntries(specs.map(([key])=>[key,v[key]==="" ? "" : row[Number(v[key])] ?? ""]));
            const date=WorkbookImport.dateFromExcel(f.date,false);
            if(f.date!=="" && !date) throw new Error("Unrecognised transaction date.");
            const m=typeof f.month==="number" ? WorkbookImport.dateFromExcel(f.month,false).slice(0,7) : String(f.month).trim();
            const paid=L.parseStatus(f.paid); if(paid===null) throw new Error("Unrecognised payment status.");
            const type=String(f.kind||"expense").toLowerCase().trim();
            const kind=L.KINDS.find(k=>k===type || L.KIND_LABELS[k].toLowerCase()===type);
            if(!kind || ["collection","receivable"].includes(kind)) throw new Error("Use Expense, Income, Transfer or Card repayment.");
            const entry=L.makeEntry({...f,kind,date,month:m || date.slice(0,7) || v.period,paid,id:["gs",book.id,tabId,i+1].join(":"),source:{sheet:title.slice(0,31),row:i+1}},{allowUnassigned:true});
            entries.push(entry); months.add(entry.month);
          }catch(e){throw new Error("Row "+(i+1)+" · "+errorText(e));}
        }
        if(!entries.length) throw new Error("No rows below the selected header.");
        reviewSheetImport(book,meta,{entries,accounts:[],months:[...months],issues:{}},importOnly);
      },true);
    form.elements.header.onchange=()=>{const n=Number(form.elements.header.value); if(Number.isInteger(n)&&n>=1&&n<=rows.length) mapSheet(book,meta,title,rows,importOnly,n-1);};
  }
  function reviewSheetImport(book,meta,bundle,importOnly) {
    const preview=L.validateBackup(actual);
    const added=bundle ? L.mergeWorkbook(preview,bundle) : 0;
    const issues=bundle?.issues || {};
    editForm(importOnly ? "Review Google Sheet import" : "Review sheet connection",book.title,
      `<div class="import-metrics">${importMetric("New transactions",added)}${importMetric("Previously imported",(bundle?.entries.length||0)-added)}${importMetric("Total after import",preview.entries.length)}</div>
      ${bundle ? '<p class="form-note">Reporting months · '+escape(bundle.months.map(m=>L.monthLabel(m)).join(", "))+'</p>' : ""}
      ${bundle?.skippedTabs?.length ? '<p>Monthly tabs skipped because their layout differs · '+escape(bundle.skippedTabs.join(", "))+'</p>' : ""}
      ${issues.incomplete ? '<p>'+issues.incomplete+' incomplete income or transfer rows skipped. Review the source before switching.</p>' : ""}
      ${issues.noAmount ? '<p>'+issues.noAmount+' rows with missing or zero amounts skipped.</p>' : ""}
      ${issues.unmatchedCard ? '<p>'+issues.unmatchedCard+' card repayments need a destination card.</p>' : ""}
      ${issues.missingTitle ? '<p>'+issues.missingTitle+' expenses will use an unnamed description.</p>' : ""}
      ${bundle?.entries.length ? previewTable(bundle.entries) : ""}
      <p>${importOnly ? "These rows will be added to your current ledger." : "The app will add its own RL tabs alongside the source tabs, verify the copy, and switch future saves to this sheet."}</p>`,
      importOnly ? "Import rows" : "Initialize and connect",async()=>{
        if(importOnly){
          const count=await writeData(d=>L.mergeWorkbook(d,bundle));
          afterSave(bundle.months.slice().sort().at(-1)||formMonth(),countLabel(count,"transaction")+" imported.","data");
        }else{
          const base=await snapshotForSwitch(), data=L.validateBackup(base);
          if(bundle) L.mergeWorkbook(data,bundle);
          await S.install(book.id,book.title,data,meta);
          await activate(book.id,data,base,book.title);
        }
      },true);
  }
  function extraActions() {
    const billFor=b=>actual.bills.find(x=>x.id===b.dataset.id);
    return {
      "categories":()=>manageCategories(),
      "post-repeats":()=>repeatDialog(),
      "add-person":addPerson,
      "add-claim":b=>personForm({name:b.dataset.name}),
      "collect":b=>personForm({claim:actual.entries.find(e=>e.id===b.dataset.id)}),
      "add-bill":b=>editBill(b.dataset.name),
      "edit-bill":b=>{const bill=billFor(b); if(bill) editBill(bill.card,bill);},
      "pay-bill":b=>{const bill=billFor(b); if(bill) payBill(bill);},
      "clear-dashboard":()=>{dashboardFilters={...DEFAULT_FILTERS}; render();},
      "dismiss-guide":()=>{firstSetup=false; try {localStorage.setItem(storageKey+":guide","done");}catch{} render();},
      "google-login":()=>loginDialog(),
      "sheet-create":()=>withGoogle(createSheet),
      "sheet-attach":()=>withGoogle(()=>attachSheet()),
      "sheet-import":()=>withGoogle(()=>attachSheet(true)),
      "sync-now":()=>withGoogle(()=>runSync().then(()=>notify("Ledger synced.")).catch(e=>notify(errorText(e),true))),
      "review-conflicts":reviewConflicts
    };
  }
  const actions = {
    "add-entry": () => openEntry(),
    "open-bulk": openBulk,
    "previous-month": () => setMonth(L.addMonths(reportingMonth(), -1)),
    "next-month": () => setMonth(L.addMonths(reportingMonth(), 1)),
    "close-dialog": closeDialog,
    "edit-entry": (control) => {
      const entry = actual.entries.find((item) => item.id === control.dataset.id);
      if (entry) openEntry(entry);
    },
    "toggle-paid": (control) => togglePaid(control.dataset.id),
    "add-account": () => openAccount(),
    "edit-account": (control) => {
      const account = L.accountFor(actual.accounts, control.dataset.name);
      if (account) openAccount(account);
    },
    "pick-workbook": () => $("#workbook-file").click(),
    "pick-backup": () => $("#backup-file").click(),
    "download-backup": () => download("rupee-ledger-backup-" + today + ".json", JSON.stringify(L.validateBackup(actual), null, 2), "application/json"),
    "export-csv": () => {
      const entries = filterEntries(dataInView());
      const prefix = demoMode ? "rupee-ledger-demo-" : "rupee-ledger-";
      download(prefix + month + ".csv", L.exportCSV(entries), "text/csv;charset=utf-8");
    },
    "start-fresh": startFresh,
    "show-demo": showDemo,
    "clear-filters": () => {
      filters = { ...DEFAULT_FILTERS };

      render();
      $('[data-filter="query"]')?.focus();
    },
    ...extraActions()
  };

  document.addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="#"]');
    const next = link?.getAttribute("href").slice(1);
    if (next && Object.hasOwn(VIEWS, next) && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
      event.preventDefault();
      goTo(next);
      return;
    }
    const control = event.target.closest("[data-action]");
    if (control && Object.hasOwn(actions, control.dataset.action)) actions[control.dataset.action](control);
  });
  $("#period-select").addEventListener("change", (event) => setMonth(event.target.value));
  main.addEventListener("input", filterChanged);
  main.addEventListener("change", filterChanged);
  $("#workbook-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file) openWorkbook(file);
  });
  $("#backup-file").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file) openBackup(file);
  });
  modal.addEventListener("cancel", (event) => {
    if ($("#dialog-form")?.dataset.saving) event.preventDefault();
  });
  modal.addEventListener("close", () => { dialogVersion += 1; });
  window.addEventListener("hashchange", () => {
    const next = location.hash.slice(1);
    if (Object.hasOwn(VIEWS, next)) goTo(next);
    else if (!next) goTo("overview");
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    try {
      actual = loadSaved() || L.emptyData();
      storageIssue = "";
    } catch (error) {
      storageIssue = errorText(error);
    }
    if (actual.cloud && !syncBusy) scheduleSync();
    render();
  });

  window.addEventListener("online",()=>scheduleSync(100));
  window.addEventListener("offline",paintCloud);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden) scheduleSync(200);});
  setInterval(()=>{if(!document.hidden && !syncBusy && !conflictList.length) scheduleSync(100); else updateSyncBadge();},60000);
  const boot = $("#boot");
  boot.hidden=false;
  setTimeout(()=>{boot.hidden=true;},matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420);
  const initialView = location.hash.slice(1);
  if (Object.hasOwn(VIEWS, initialView)) view = initialView;
  render();
})();
