import { resolvePortfolio, savedPortfolioId } from "./portfolio-selection.js";

const $ = (id) => document.getElementById(id);
// select the current tool and keep its loaded state
const page = document.body.dataset.page;
const state = { meta: null, portfolioId: "", trades: [], deleteId: null, reportRequest: 0, ledgerRequest: 0, priceRequest: 0, priceList: [], priceBefore: null, priceRowId: 0 };
// format money and escape text before displaying it
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const money = (cents) => cents == null ? "Unavailable" : dollars.format(cents / 100);
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const prettyDate = (value) => value ? new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—";
const portfolioId = () => state.portfolioId;
// use the local calendar date for new trades
const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

// send a request and read its json response
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...options.headers } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "The request could not be completed.");
  return body;
}

// show or clear feedback beside the controls
function message(id, text, error = false) {
  const element = $(id);
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle("error", error);
}

// disable a button while its request runs
async function busy(id, label, action) {
  const button = $(id), previous = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { return await action(); }
  finally { button.disabled = false; button.textContent = previous; }
}

// build dropdown options from stored records
function fillOptions(id, rows, label, placeholder = null) {
  const select = $(id);
  if (!select) return;
  const selected = select.value;
  select.replaceChildren();
  if (placeholder !== null) select.add(new Option(placeholder, ""));
  // show the label while storing the record id
  for (const row of rows) select.add(new Option(label(row), String(row.stock_id ?? row.portfolio_id)));
  if ([...select.options].some((option) => option.value === selected)) select.value = selected;
}

// load stock choices and choose report date defaults
async function loadMetadata() {
  state.meta = await api("/api/metadata");
  const { portfolios, stocks, coverage } = state.meta;
  // use the portfolio chosen on the homepage
  const preferredId = state.portfolioId || new URLSearchParams(location.search).get("portfolioId") || savedPortfolioId();
  const selected = resolvePortfolio(portfolios, preferredId);
  if (!selected) throw new Error("No portfolio is available. Return to Workspace to choose a portfolio.");
  state.portfolioId = String(selected.portfolio_id);
  $("active-portfolio").textContent = selected.name;
  for (const id of ["report-stock", "trade-filter-stock"]) fillOptions(id, stocks, (row) => row.ticker, "All stocks");
  fillOptions("trade-stock", stocks, (row) => `${row.ticker} · ${row.company}`, stocks.length ? null : "Add a stock first");
  fillOptions("price-stock", stocks, (row) => `${row.ticker} · ${row.company}`, stocks.length ? null : "Add a stock first");
  if ($("data-dialog")) {
    $("save-prices").disabled = !stocks.length;
    $("price-stock").disabled = !stocks.length;
  }
  if (page === "history") {
    $("generate-report").disabled = false;
    // include trades even when closing prices are missing
    const starts = [coverage.start, selected.first_trade_date].filter(Boolean).sort();
    const ends = [coverage.end, selected.last_trade_date].filter(Boolean).sort();
    const rangeEnd = ends.at(-1) || localToday();
    const rangeStart = starts[0] || rangeEnd;
    const yearAgo = new Date(`${rangeEnd}T12:00:00Z`);
    yearAgo.setUTCDate(yearAgo.getUTCDate() - 365);
    if (!$("report-start").value) $("report-start").value = [rangeStart, yearAgo.toISOString().slice(0, 10)].sort().at(-1);
    if (!$("report-end").value) $("report-end").value = rangeEnd;
  }
  updateTradeCoverage();
  $("connection-dot").classList.add("online");
  $("connection-label").textContent = "Database connected";
}

// build a stock label with escaped text
function stockCell(row) {
  return `<div class="stock-cell"><span class="ticker-icon" aria-hidden="true">${escape(row.ticker.slice(0, 2))}</span><div><strong>${escape(row.ticker)}</strong><small>${escape(row.company)}</small></div></div>`;
}

// fetch and display trades matching the filters
async function loadLedger() {
  // ignore responses from older filter requests
  const request = ++state.ledgerRequest;
  const params = new URLSearchParams({ portfolioId: portfolioId(), stockId: $("trade-filter-stock").value, start: $("trade-filter-start").value, end: $("trade-filter-end").value });
  let rows;
  try { rows = await api(`/api/trades?${params}`); }
  catch (error) {
    if (request === state.ledgerRequest) {
      state.trades = [];
      $("ledger-summary").textContent = "Trade list could not be loaded.";
      $("trades-body").innerHTML = '<tr><td colspan="7" class="table-empty">Check your filters and try again.</td></tr>';
    }
    throw error;
  }
  if (request !== state.ledgerRequest) return;
  state.trades = rows;
  const filters = params.get("stockId") || params.get("start") || params.get("end");
  $("ledger-summary").textContent = rows.length ? `${rows.length} ${rows.length === 1 ? "trade" : "trades"}${filters ? " matching your filters" : " recorded"} · Most recent first` : filters ? "No trades match these filters." : "No trades recorded yet.";
  $("trades-body").innerHTML = rows.length ? rows.map((row) => `<tr><td>${prettyDate(row.trade_date)}</td><td>${stockCell(row)}</td><td><span class="trade-side ${row.side === "SELL" ? "sell" : ""}">${row.side === "BUY" ? "BUY" : "SELL"}</span></td><td class="numeric">${row.share.toLocaleString()}</td><td class="numeric">${money(row.price)}</td><td class="numeric">${money(row.share * row.price)}</td><td><div class="row-actions"><button data-edit="${row.trade_id}" aria-label="Edit ${escape(row.ticker)} trade on ${row.trade_date}">Edit</button><button data-delete="${row.trade_id}" aria-label="Delete ${escape(row.ticker)} trade on ${row.trade_date}">Delete</button></div></td></tr>`).join("") : `<tr><td colspan="7" class="table-empty">${filters ? "Try a different stock or date range." : "No trades yet. Record your first purchase to start your history."}</td></tr>`;
}

// clear the report after a failed request
function clearReport() {
  for (const id of ["starting-value", "ending-value", "purchase-value", "sale-value"]) $(id).textContent = "—";
  $("value-chart").hidden = true;
  $("chart-empty").hidden = false;
  $("holdings-body").innerHTML = '<tr><td colspan="5" class="table-empty">Your historical holdings will appear here.</td></tr>';
  $("holdings-foot").hidden = true;
  $("missing-notice").hidden = true;
  $("position-count").textContent = "0 positions";
  $("chart-subtitle").textContent = "End-of-day market value · USD";
  $("holdings-subtitle").textContent = "Your positions at the end of the selected range";
  $("starting-caption").textContent = "Before your selected range";
  $("ending-caption").textContent = "At the close of your end date";
  $("chart-empty-title").textContent = "Your history starts here.";
  $("chart-empty-message").textContent = "Record trades from the Trade ledger page to see your holdings.";
}

// fill the holdings table and summary from the report
async function loadReport() {
  // prevent an older response from replacing a newer report
  const request = ++state.reportRequest;
  message("report-error", "");
  const params = new URLSearchParams({ portfolioId: portfolioId(), stockId: $("report-stock").value, start: $("report-start").value, end: $("report-end").value });
  try {
    const report = await api(`/api/reports/history?${params}`);
    if (request !== state.reportRequest) return;
    $("starting-value").textContent = money(report.starting_value_cents);
    $("ending-value").textContent = money(report.ending_value_cents);
    $("purchase-value").textContent = money(report.buy_cents);
    $("sale-value").textContent = money(report.sell_cents);
    $("starting-caption").textContent = `Before ${prettyDate(report.start)}`;
    $("ending-caption").textContent = `As of ${prettyDate(report.end)}`;
    $("holdings-subtitle").textContent = `As of ${prettyDate(report.end)} · ${$("report-stock").selectedOptions[0].textContent}`;
    $("position-count").textContent = `${report.holdings.length} ${report.holdings.length === 1 ? "position" : "positions"}`;
    $("holdings-body").innerHTML = report.holdings.length ? report.holdings.map((row) => `<tr><td>${stockCell(row)}</td><td class="numeric">${row.share.toLocaleString()}</td><td class="numeric">${money(row.close_price)}</td><td>${prettyDate(row.price_date)}</td><td class="numeric">${money(row.value_cents)}</td></tr>`).join("") : '<tr><td colspan="5" class="table-empty">No shares held on this date. Try a date after a purchase.</td></tr>';
    $("holdings-foot").hidden = false;
    // label partial totals when some prices are unavailable
    $("holdings-total-label").textContent = report.complete ? "Total holdings value" : "Known subtotal · incomplete";
    $("holdings-total").textContent = money(report.complete ? report.ending_value_cents : report.known_subtotal_cents);
    $("missing-notice").hidden = report.complete;
    drawChart(report);
  } catch (error) {
    if (request !== state.reportRequest) return;
    clearReport();
    message("report-error", error.message, true);
  }
}

// draw known values and leave gaps for missing prices
function drawChart(report) {
  const series = report.series, values = series.filter((p) => p.value_cents != null).map((p) => p.value_cents);
  $("chart-subtitle").textContent = `${prettyDate(report.start)} — ${prettyDate(report.end)} · USD`;
  $("chart-empty").hidden = true;
  $("value-chart").hidden = false;
  $("chart-accessible").textContent = `Daily holdings value from ${prettyDate(report.start)} to ${prettyDate(report.end)}. Starting value ${money(report.starting_value_cents)}. Ending value ${money(report.ending_value_cents)}. ${series.some((point) => point.value_cents == null) ? "Some prices are missing; gaps indicate incomplete valuations." : ""}`;
  // keep share counts visible when no chart values are known
  if (!values.length) {
    $("value-chart").hidden = true;
    $("chart-empty").hidden = false;
    $("chart-empty-title").textContent = "Holdings recorded. Prices needed.";
    $("chart-empty-message").textContent = "Your shares are shown in the table. Add closing prices in Trade ledger’s Manage data to calculate historical market value.";
    return;
  }
  const maximum = Math.max(100, ...values) * 1.12;
  const x = (i) => 75 + i * 900 / Math.max(1, series.length - 1);
  const y = (value) => 225 - value / maximum * 195;
  let svg = '<defs><linearGradient id="value-fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--chart-line)" stop-opacity=".18"/><stop offset="1" stop-color="var(--chart-line)" stop-opacity=".01"/></linearGradient></defs>';
  for (let i = 0; i < 4; i++) {
    const value = maximum * i / 3, lineY = y(value);
    svg += `<line x1="75" y1="${lineY}" x2="975" y2="${lineY}" stroke="var(--line)" stroke-dasharray="3 5"/><text x="60" y="${lineY + 4}" text-anchor="end">${compact.format(value / 100)}</text>`;
  }
  let segment = [];
  // finish the current line segment before a missing value
  function flush() {
    if (!segment.length) return;
    const path = segment.map((point, i) => `${i ? "L" : "M"}${point[0]},${point[1]}`).join(" ");
    svg += `<path d="${path} L${segment.at(-1)[0]},225 L${segment[0][0]},225 Z" fill="url(#value-fill)"/><path d="${path}" fill="none" stroke="var(--chart-line)" stroke-width="2.5" stroke-linejoin="round"/>`;
    if (segment.length === 1) svg += `<circle cx="${segment[0][0]}" cy="${segment[0][1]}" r="3" fill="var(--chart-line)"/>`;
    segment = [];
  }
  series.forEach((point, index) => {
    if (point.value_cents == null) flush();
    else segment.push([x(index), y(point.value_cents)]);
  });
  flush();
  const every = Math.max(1, Math.floor(series.length / 100));
  series.forEach((point, index) => {
    if (point.value_cents != null && (index % every === 0 || index === series.length - 1)) svg += `<circle cx="${x(index)}" cy="${y(point.value_cents)}" r="7" fill="transparent"><title>${prettyDate(point.date)}: ${money(point.value_cents)}</title></circle>`;
  });
  const ticks = [...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])];
  for (const index of ticks) if (series[index]) svg += `<text x="${x(index)}" y="254" text-anchor="${index === 0 ? "start" : index === series.length - 1 ? "end" : "middle"}">${prettyDate(series[index].date)}</text>`;
  $("value-chart").innerHTML = svg;
}

// convert dollar text into exact integer cents
function parseMoney(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error("Enter a positive USD price with up to two decimal places.");
  const cents = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("Price must be positive and within the supported range.");
  return cents;
}

// preview the execution price times share quantity
function updatePreview() {
  try {
    const amount = Number($("trade-shares").value) * parseMoney($("trade-price").value);
    $("trade-preview").textContent = Number.isSafeInteger(amount) ? money(amount) : "—";
  } catch { $("trade-preview").textContent = "$0.00"; }
}

// explain optional prices without restricting trade dates
function updateTradeCoverage() {
  if (!$("trade-stock")) return;
  const stock = state.meta?.stocks.find((row) => String(row.stock_id) === $("trade-stock").value);
  $("trade-coverage").textContent = !stock ? "Add a stock in Manage data to record a trade." : stock.price_count ? `Closing prices available: ${prettyDate(stock.first_price_date)} — ${prettyDate(stock.last_price_date)}. Trade dates can be outside this range.` : "Closing prices are optional. Record your trade now and add prices later to calculate its market value.";
  $("save-trade").disabled = !stock;
  $("trade-date").min = "1900-01-01";
  $("trade-date").removeAttribute("max");
}

// open the stock and closing price editor
function openData() {
  if (!$("data-dialog")) return;
  $("data-dialog").showModal();
  loadPriceHistory().catch((error) => message("price-message", error.message, true));
}
// prepare the form for a new or existing trade
function openTrade(row = null) {
  if (!state.meta?.stocks.length) { openData(); return; }
  $("trade-form").reset();
  $("trade-id").value = row?.trade_id || "";
  $("trade-dialog-title").textContent = row ? "Edit your trade" : "Record a trade";
  message("trade-error", "");
  if (row) {
    $("trade-stock").value = row.stock_id;
    $("trade-date").value = row.trade_date;
    $("trade-shares").value = row.share;
    $("trade-price").value = (row.price / 100).toFixed(2);
    $("trade-form").elements.side.value = row.side;
  } else {
    $("trade-date").value = localToday();
  }
  updateTradeCoverage();
  updatePreview();
  $("trade-dialog").showModal();
}

// reload stored data for the current page
async function refresh() {
  await loadMetadata();
  if (page === "trades") await loadLedger();
  else if (page === "history") await loadReport();
  if ($("data-dialog")?.open) await loadPriceHistory(state.priceBefore);
}

// add one date and closing price input row
function addPriceRow(price = {}) {
  const id = ++state.priceRowId;
  const row = document.createElement("div");
  row.className = "price-entry-row";
  row.innerHTML = `<div class="field"><label for="price-date-${id}">Trading date</label><input type="date" id="price-date-${id}" data-price-date min="1900-01-01" value="${escape(price.price_date || "")}" required></div><div class="field"><label for="price-close-${id}">Closing price / USD</label><input id="price-close-${id}" data-price-close type="text" inputmode="decimal" placeholder="0.00" value="${price.close_price == null ? "" : (price.close_price / 100).toFixed(2)}" required></div><button type="button" class="icon-button" data-remove-price-row aria-label="Remove date row">×</button>`;
  $("price-rows").append(row);
  $("add-price-row").disabled = $("price-rows").children.length >= 500;
  return row;
}

// replace the editor with one price row
function resetPriceRows(price = {}) {
  $("price-rows").replaceChildren();
  addPriceRow(price);
}

// load one page of saved closing prices
async function loadPriceHistory(before = null) {
  const request = ++state.priceRequest;
  const stockId = $("price-stock").value;
  state.priceBefore = before;
  state.priceList = [];
  $("older-prices").disabled = true;
  $("latest-prices").disabled = true;
  if (!stockId) {
    $("price-history-summary").textContent = "Add a stock to start its price history.";
    $("price-history-body").innerHTML = '<tr><td colspan="3" class="table-empty">No closing prices yet.</td></tr>';
    return;
  }
  $("price-history-summary").textContent = "Loading saved prices…";
  $("price-history-body").innerHTML = '<tr><td colspan="3" class="table-empty">Loading…</td></tr>';
  try {
    const params = new URLSearchParams({ stockId });
    if (before) params.set("before", before);
    const result = await api(`/api/prices?${params}`);
    if (request !== state.priceRequest || stockId !== $("price-stock").value) return;
    state.priceList = result.prices;
    const stock = state.meta.stocks.find((item) => String(item.stock_id) === stockId);
    $("price-history-summary").textContent = `${stock.ticker} · ${result.prices.length} displayed · ${stock.price_count} saved`;
    $("price-history-body").innerHTML = result.prices.length ? result.prices.map((row) => `<tr><td>${prettyDate(row.price_date)}</td><td class="numeric">${money(row.close_price)}</td><td><div class="row-actions"><button type="button" data-price-edit="${row.price_date}" aria-label="Edit closing price for ${row.price_date}">Edit</button><button type="button" data-price-delete="${row.price_date}" aria-label="Delete closing price for ${row.price_date}">Delete</button></div></td></tr>`).join("") : '<tr><td colspan="3" class="table-empty">No saved prices for these dates. Add a closing price above.</td></tr>';
    $("older-prices").disabled = !result.has_more;
    $("latest-prices").disabled = !before;
  } catch (error) {
    if (request !== state.priceRequest) return;
    $("price-history-summary").textContent = "Price history could not be loaded.";
    $("price-history-body").innerHTML = '<tr><td colspan="3" class="table-empty">Close and reopen Manage data to try again.</td></tr>';
    throw error;
  }
}

// wire the buttons and forms present on this page
document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
document.querySelectorAll("[data-open-data]").forEach((button) => button.addEventListener("click", openData));
$("manage-data")?.addEventListener("click", openData);
$("new-trade")?.addEventListener("click", () => openTrade());
// apply report filters
$("report-form")?.addEventListener("submit", async (event) => { event.preventDefault(); await busy("generate-report", "Loading…", loadReport); });
// apply or clear ledger filters
$("trade-filter-form")?.addEventListener("submit", (event) => { event.preventDefault(); loadLedger().catch((error) => message("notice", error.message, true)); });
$("clear-trade-filters")?.addEventListener("click", () => { $("trade-filter-form").reset(); loadLedger().catch((error) => message("notice", error.message, true)); });
$("trade-stock")?.addEventListener("change", updateTradeCoverage);
$("trade-shares")?.addEventListener("input", updatePreview);
$("trade-price")?.addEventListener("input", updatePreview);
// handle edit and delete buttons inside table rows
$("trades-body")?.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const row = state.trades.find((trade) => trade.trade_id === Number(button.dataset.edit || button.dataset.delete));
  if (!row) return;
  if (button.dataset.edit) openTrade(row);
  else {
    state.deleteId = row.trade_id;
    $("delete-description").textContent = `${row.side === "BUY" ? "Purchase" : "Sale"} of ${row.share.toLocaleString()} ${row.ticker} shares on ${prettyDate(row.trade_date)} at ${money(row.price)} per share.`;
    message("delete-error", "");
    $("delete-dialog").showModal();
  }
});

// save a new or edited trade using cents and whole shares
$("trade-form")?.addEventListener("submit", async (event) => {
  event.preventDefault(); message("trade-error", "");
  try {
    const id = $("trade-id").value;
    const payload = { portfolio_id: portfolioId(), stock_id: $("trade-stock").value, trade_date: $("trade-date").value, side: $("trade-form").elements.side.value, share: $("trade-shares").value, price: parseMoney($("trade-price").value) };
    await busy("save-trade", "Saving…", () => api(id ? `/api/trades/${id}` : "/api/trades", { method: id ? "PUT" : "POST", body: JSON.stringify(payload) }));
    $("trade-dialog").close();
    message("notice", id ? "Trade updated. Your holdings history has been recalculated." : "Trade recorded. Your holdings history has been updated.");
    await refresh();
  } catch (error) {
    message($("trade-dialog").open ? "trade-error" : "notice", error.message, true);
  }
});

// delete the selected trade and refresh its holdings
$("confirm-delete")?.addEventListener("click", async () => {
  message("delete-error", "");
  try {
    await busy("confirm-delete", "Deleting…", () => api(`/api/trades/${state.deleteId}`, { method: "DELETE" }));
    $("delete-dialog").close();
    message("notice", "Trade deleted. Your holdings history has been recalculated.");
    await refresh();
  } catch (error) { message($("delete-dialog").open ? "delete-error" : "notice", error.message, true); }
});

// register a stock and reload the dropdown choices
$("stock-form")?.addEventListener("submit", async (event) => {
  event.preventDefault(); message("stock-message", "");
  try {
    const ticker = $("stock-ticker").value.trim().toUpperCase();
    const result = await busy("add-stock", "Adding…", () => api("/api/stocks", { method: "POST", body: JSON.stringify({ ticker, company: $("stock-name").value }) }));
    $("stock-form").reset();
    await refresh();
    $("price-stock").value = result.stock_id;
    resetPriceRows();
    await loadPriceHistory();
    message("stock-message", `${ticker} added. Enter its historical closing prices below.`);
  } catch (error) { message("stock-message", error.message, true); }
});

// add and remove unsaved closing price input rows
$("add-price-row")?.addEventListener("click", () => {
  if ($("price-rows").children.length < 500) addPriceRow().querySelector("input").focus();
});

$("price-rows")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-price-row]");
  if (!button) return;
  button.closest(".price-entry-row").remove();
  if (!$("price-rows").children.length) addPriceRow();
  $("add-price-row").disabled = false;
});

// change which stock is being edited
$("price-stock")?.addEventListener("change", () => {
  resetPriceRows();
  message("price-message", "");
  loadPriceHistory().catch((error) => message("price-message", error.message, true));
});

// move between the latest and older saved prices
$("latest-prices")?.addEventListener("click", () => loadPriceHistory().catch((error) => message("price-message", error.message, true)));
$("older-prices")?.addEventListener("click", () => {
  const last = state.priceList.at(-1);
  if (last) loadPriceHistory(last.price_date).catch((error) => message("price-message", error.message, true));
});

// save all entered closing prices in one request
$("price-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  message("price-message", "");
  try {
    const stockId = $("price-stock").value;
    const prices = [...$("price-rows").children].map((row) => ({
      price_date: row.querySelector("[data-price-date]").value,
      close_price: parseMoney(row.querySelector("[data-price-close]").value),
    }));
    await busy("save-prices", "Saving…", async () => {
      const result = await api("/api/prices", { method: "POST", body: JSON.stringify({ stock_id: stockId, prices }) });
      resetPriceRows();
      state.priceBefore = null;
      await refresh();
      message("price-message", `${result.saved} closing ${result.saved === 1 ? "price" : "prices"} saved. Historical values have been updated.`);
    });
  } catch (error) { message("price-message", error.message, true); }
});

// edit or delete a saved closing price
$("price-history-body")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-price-edit], [data-price-delete]");
  if (!button) return;
  const row = state.priceList.find((price) => price.price_date === (button.dataset.priceEdit || button.dataset.priceDelete));
  if (!row) return;
  message("price-message", "");
  if (button.dataset.priceEdit) {
    resetPriceRows(row);
    message("price-message", `Editing ${prettyDate(row.price_date)}. Save to replace its closing price.`);
    $("price-rows").querySelector("[data-price-close]").focus();
  } else {
    const stockId = $("price-stock").value;
    if (!window.confirm(`Delete the closing price for ${prettyDate(row.price_date)}? Historical valuations may become incomplete.`)) return;
    button.disabled = true;
    try {
      await api(`/api/prices/${encodeURIComponent(stockId)}/${row.price_date}`, { method: "DELETE" });
      state.priceBefore = null;
      await refresh();
      message("price-message", "Closing price deleted. Historical values have been updated.");
    } catch (error) {
      message("price-message", error.message, true);
      button.disabled = false;
    }
  }
});

// prepare the editor and load the current page
if ($("price-rows")) resetPriceRows();
refresh().catch((error) => {
  $("connection-label").textContent = "Connection unavailable";
  $("connection-dot").classList.remove("online");
  message("notice", `Unable to load your workspace. ${error.message} Refresh to try again.`, true);
});
