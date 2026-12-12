// web routes for the portfolio tracker
import express from "express";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";

// create the server and prepare database access
const app = express();
const PORT = process.env.PORT || 3000;
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const db = await openDatabase();

// read json requests and serve the public folder
app.use(express.json({ limit: "2mb" }));
app.use(express.static(fileURLToPath(new URL("./public/", import.meta.url))));

// check that the server and database respond
app.get("/api/health", async (req, res) => {
  await db.query("SELECT 1");
  res.json({
    status: "ok",
    database: "ok",
    project: pkg.name,
    node: process.version,
    express: pkg.dependencies.express,
    servedAt: new Date().toISOString(),
  });
});

// read stock records for the interface
app.get("/api/stocks", async (req, res) => {
  res.json(await db.query(`
    SELECT
      stock_id,
      ticker,
      company,
      currency
    FROM Stocks
    ORDER BY ticker
  `));
});

// load the homepage portfolio choices
app.get("/api/portfolios", async (req, res) => {
  res.json(await db.query(`
    SELECT
      portfolio_id,
      name,
      currency
    FROM Portfolios
    ORDER BY portfolio_id
  `));
});

// load dropdown choices and date ranges together
app.get("/api/metadata", async (req, res) => res.json(await db.operation("metadata")));
// read trades with optional stock and date filters
app.get("/api/trades", async (req, res) => res.json(await db.operation("list_trades", req.query)));
// create a trade from the submitted fields
app.post("/api/trades", async (req, res) => {
  const { trade_id, ...fields } = req.body || {};
  res.status(201).json(await db.operation("save_trade", fields));
});
// edit the trade identified by the url
app.put("/api/trades/:id", async (req, res) => {
  res.json(await db.operation("save_trade", { ...req.body, trade_id: req.params.id }));
});
// delete a trade after checking later holdings
app.delete("/api/trades/:id", async (req, res) => {
  res.json(await db.operation("delete_trade", { trade_id: req.params.id }));
});
// register a new stock
app.post("/api/stocks", async (req, res) => res.status(201).json(await db.operation("add_stock", req.body)));
// read one page of saved closing prices
app.get("/api/prices", async (req, res) => res.json(await db.operation("list_prices", req.query)));
// save or update closing prices
app.post("/api/prices", async (req, res) => res.json(await db.operation("save_prices", req.body)));
// remove one stock and date closing price
app.delete("/api/prices/:stockId/:date", async (req, res) => {
  res.json(await db.operation("delete_price", { stock_id: req.params.stockId, price_date: req.params.date }));
});
// calculate holdings and values for a date range
app.get("/api/reports/history", async (req, res) => res.json(await db.operation("report", req.query)));
// reuse the report for a single date
app.get("/api/reports/holdings", async (req, res) => {
  res.json(await db.operation("report", { ...req.query, start: req.query.asOf, end: req.query.asOf }));
});

// turn application errors into readable responses
app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  const status = { INVALID_INPUT: 400, NOT_FOUND: 404, CONFLICT: 409 }[error.code];
  if (status) return res.status(status).json({ error: error.message });
  if (error.type === "entity.parse.failed") return res.status(400).json({ error: "Request body must be valid JSON." });
  if (error.type === "entity.too.large") return res.status(413).json({ error: "Too much data in one request. Save fewer rows at a time." });
  const busy = error.code === "SQLITE_BUSY" || error.code === "SQLITE_LOCKED";
  res.status(busy ? 503 : 500).json({
    error: busy ? "Database is busy. Please retry shortly." : "An internal server error occurred.",
  });
});

// start listening on the configured port
const server = app.listen(PORT, () => {
  console.log(`CS348 project running at http://localhost:${PORT}`);
});

// report startup failures
server.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});

let shuttingDown = false;
// finish open requests before stopping
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
}
// handle keyboard interruption and stop requests
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
