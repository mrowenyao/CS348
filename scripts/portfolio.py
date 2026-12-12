"""portfolio queries, validation, and calculations."""

from bisect import bisect_right
from collections import defaultdict
from datetime import date, timedelta
import re
import sqlite3

# largest whole number javascript can represent exactly
SAFE_INTEGER = 9007199254740991


# carry a readable error and response code
class AppError(Exception):
    def __init__(self, message, code="INVALID_INPUT"):
        super().__init__(message)
        self.code = code


# check a positive whole number
def integer(value, label, maximum=SAFE_INTEGER):
    if isinstance(value, bool) or not re.fullmatch(r"[0-9]+", str(value)):
        raise AppError(f"{label} must be a positive whole number.")
    value = int(value)
    if not 0 < value <= maximum:
        raise AppError(f"{label} must be between 1 and {maximum:,}.")
    return value


# check a real calendar date
def day(value, label):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise AppError(f"Enter a valid {label}.")
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise AppError(f"Enter a valid {label}.")
    if parsed.year < 1900:
        raise AppError(f"{label.capitalize()} must be in 1900 or later.")
    return value


# trim and validate a text value
def text(value, label, limit, optional=False):
    if optional and value is None:
        return None
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise AppError(f"{label} must be text of at most {limit} characters.")
    value = value.strip()
    if not value and not optional:
        raise AppError(f"{label} is required.")
    return value or None


# check that a referenced record exists
def exists(db, table, key, value, label):
    # table names are fixed; user values use placeholders
    if not db.execute(f"""
        SELECT 1
        FROM {table}
        WHERE {key} = ?
    """, (value,)).fetchone():
        raise AppError(f"{label} was not found.", "NOT_FOUND")


# load dropdown choices and stored date ranges
def metadata(db, payload):
    # include stocks with no saved closing prices
    stocks = db.execute("""
        SELECT
            s.*,
            MIN(p.price_date) AS first_price_date,
            MAX(p.price_date) AS last_price_date,
            COUNT(p.price_date) AS price_count
        FROM Stocks s
        LEFT JOIN Prices p
            ON p.stock_id = s.stock_id
        GROUP BY s.stock_id
        ORDER BY s.ticker
    """).fetchall()
    coverage = db.execute("""
        SELECT
            MIN(price_date) AS start,
            MAX(price_date) AS end
        FROM Prices
    """).fetchone()
    return {
        "stocks": [dict(row) for row in stocks],
        "portfolios": [dict(row) for row in db.execute("""
            SELECT
                p.*,
                MIN(t.trade_date) AS first_trade_date,
                MAX(t.trade_date) AS last_trade_date
            FROM Portfolios p
            LEFT JOIN Trades t
                ON t.portfolio_id = p.portfolio_id
            GROUP BY p.portfolio_id
            ORDER BY p.portfolio_id
        """)],
        "coverage": dict(coverage),
    }


# build optional filters with separate bound values
def trade_filters(db, payload):
    portfolio = integer(payload.get("portfolioId"), "Portfolio")
    exists(db, "Portfolios", "portfolio_id", portfolio, "Portfolio")
    clauses, params = ["t.portfolio_id = ?"], [portfolio]
    if payload.get("stockId"):
        stock = integer(payload["stockId"], "Stock")
        exists(db, "Stocks", "stock_id", stock, "Stock")
        clauses.append("t.stock_id = ?")
        params.append(stock)
    for field, operator in [("start", ">="), ("end", "<=")]:
        if payload.get(field):
            clauses.append(f"t.trade_date {operator} ?")
            params.append(day(payload[field], field + " date"))
    if payload.get("start") and payload.get("end") and payload["start"] > payload["end"]:
        raise AppError("Start date must be on or before end date.")
    return "\n            AND ".join(clauses), params


# join stock labels to the filtered trade records
def list_trades(db, payload):
    where, params = trade_filters(db, payload)
    rows = db.execute(f"""
        SELECT
            t.*,
            s.ticker,
            s.company
        FROM Trades t
        JOIN Stocks s
            ON s.stock_id = t.stock_id
        WHERE {where}
        ORDER BY
            t.trade_date DESC,
            t.trade_id DESC
    """, params).fetchall()
    return [dict(row) for row in rows]


# reject a negative share balance on any date
def validate_history(db, portfolio, stock):
    balance = 0
    for row in db.execute("""
        SELECT
            trade_date,
            SUM(
                CASE side
                    WHEN 'BUY' THEN share
                    ELSE -share
                END
            ) AS delta
        FROM Trades
        WHERE portfolio_id = ?
            AND stock_id = ?
        GROUP BY trade_date
        ORDER BY trade_date
    """, (portfolio, stock)):
        balance += row["delta"]
        if balance < 0:
            raise AppError(
                f"This change would leave negative holdings on {row['trade_date']}. "
                "Adjust the purchase or subsequent sale first.", "CONFLICT"
            )
        if balance > SAFE_INTEGER:
            raise AppError("The resulting share balance is too large.")


# create or edit a trade and check affected histories
def save_trade(db, payload):
    previous = None
    trade_id = payload.get("trade_id")
    if trade_id is not None:
        trade_id = integer(trade_id, "Trade")
        previous = db.execute("""
            SELECT *
            FROM Trades
            WHERE trade_id = ?
        """, (trade_id,)).fetchone()
        if previous is None:
            raise AppError("Trade was not found.", "NOT_FOUND")
    portfolio = integer(payload.get("portfolio_id"), "Portfolio")
    stock = integer(payload.get("stock_id"), "Stock")
    exists(db, "Portfolios", "portfolio_id", portfolio, "Portfolio")
    exists(db, "Stocks", "stock_id", stock, "Stock")
    trade_date = day(payload.get("trade_date"), "trade date")
    side = payload.get("side")
    if side not in ("BUY", "SELL"):
        raise AppError("Choose Buy or Sell.")
    share = integer(payload.get("share"), "Shares", 1000000)
    price = integer(payload.get("price"), "Price in cents", 1000000000)
    values = (portfolio, stock, trade_date, side, share, price)
    if previous:
        db.execute("""
            UPDATE Trades
            SET
                portfolio_id = ?,
                stock_id = ?,
                trade_date = ?,
                side = ?,
                share = ?,
                price = ?
            WHERE trade_id = ?
        """, (*values, trade_id))
    else:
        cursor = db.execute("""
            INSERT INTO Trades (
                portfolio_id,
                stock_id,
                trade_date,
                side,
                share,
                price
            )
            VALUES (?, ?, ?, ?, ?, ?)
        """, values)
        trade_id = cursor.lastrowid
    # recheck both histories if a trade changes stock or portfolio
    affected = {(portfolio, stock)}
    if previous:
        affected.add((previous["portfolio_id"], previous["stock_id"]))
    for portfolio_id, stock_id in affected:
        validate_history(db, portfolio_id, stock_id)
    return {"trade_id": trade_id}


# remove a trade and check the remaining history
def delete_trade(db, payload):
    trade_id = integer(payload.get("trade_id"), "Trade")
    old = db.execute("""
        SELECT *
        FROM Trades
        WHERE trade_id = ?
    """, (trade_id,)).fetchone()
    if old is None:
        raise AppError("Trade was not found.", "NOT_FOUND")
    db.execute("""
        DELETE FROM Trades
        WHERE trade_id = ?
    """, (trade_id,))
    validate_history(db, old["portfolio_id"], old["stock_id"])
    return {"trade_id": trade_id}


# register a stock for the dropdown menus
def add_stock(db, payload):
    ticker = text(payload.get("ticker"), "Ticker", 15).upper()
    if not re.fullmatch(r"[A-Z][A-Z0-9.-]*", ticker):
        raise AppError("Ticker must contain letters, digits, dots, or hyphens and start with a letter.")
    company = text(payload.get("company"), "Company name", 160)
    if db.execute("""
        SELECT 1
        FROM Stocks
        WHERE ticker = ?
    """, (ticker,)).fetchone():
        raise AppError("That ticker already exists.", "CONFLICT")
    cursor = db.execute("""
        INSERT INTO Stocks (
            ticker,
            company
        )
        VALUES (?, ?)
    """, (ticker, company))
    return {"stock_id": cursor.lastrowid}


# load closing prices from newest to oldest
def list_prices(db, payload):
    stock = integer(payload.get("stockId"), "Stock")
    exists(db, "Stocks", "stock_id", stock, "Stock")
    clauses, params = ["stock_id = ?"], [stock]
    if payload.get("before"):
        clauses.append("price_date < ?")
        params.append(day(payload["before"], "price date"))
    where = "\n            AND ".join(clauses)
    # fetch one extra row to check for another page
    rows = db.execute(f"""
        SELECT
            price_date,
            close_price
        FROM Prices
        WHERE {where}
        ORDER BY price_date DESC
        LIMIT 101
    """, params).fetchall()
    return {"prices": [dict(row) for row in rows[:100]], "has_more": len(rows) > 100}


# save entered closes and update existing dates
def save_prices(db, payload):
    stock = integer(payload.get("stock_id"), "Stock")
    exists(db, "Stocks", "stock_id", stock, "Stock")
    rows = payload.get("prices")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 500:
        raise AppError("Enter between 1 and 500 closing prices at a time.")
    # reject duplicate dates within this submitted batch
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise AppError("Invalid closing price row.")
        when = day(row.get("price_date"), "price date")
        close = integer(row.get("close_price"), "Closing price in cents", 1000000000)
        if when in seen:
            raise AppError(f"The date {when} appears more than once. Enter each date once.")
        seen.add(when)
        db.execute("""
            INSERT INTO Prices (
                stock_id,
                price_date,
                close_price
            )
            VALUES (?, ?, ?)
            ON CONFLICT (stock_id, price_date)
            DO UPDATE SET
                close_price = excluded.close_price
        """, (stock, when, close))
    return {"saved": len(rows)}


# remove a close while keeping trade records
def delete_price(db, payload):
    stock = integer(payload.get("stock_id"), "Stock")
    when = day(payload.get("price_date"), "price date")
    if not db.execute("""
        SELECT 1
        FROM Prices
        WHERE stock_id = ?
            AND price_date = ?
    """, (stock, when)).fetchone():
        raise AppError("Closing price was not found.", "NOT_FOUND")
    db.execute("""
        DELETE FROM Prices
        WHERE stock_id = ?
            AND price_date = ?
    """, (stock, when))
    return {"price_date": when}


# calculate historical holdings and market values
def report(db, payload):
    where, params = trade_filters(db, {k: v for k, v in payload.items() if k not in ("start", "end")})
    start = day(payload.get("start"), "start date")
    end = day(payload.get("end"), "end date")
    if start > end:
        raise AppError("Start date must be on or before end date.")
    if (date.fromisoformat(end) - date.fromisoformat(start)).days > 3660:
        raise AppError("Choose a range of ten years or less.")
    stock_filter = integer(payload["stockId"], "Stock") if payload.get("stockId") else None
    stock_query = """
        SELECT *
        FROM Stocks
    """
    if stock_filter:
        stock_query += "WHERE stock_id = ?"
    stock_rows = db.execute(stock_query, (stock_filter,) if stock_filter else ()).fetchall()
    stocks = {row["stock_id"]: dict(row) for row in stock_rows}
    # include earlier trades when calculating opening holdings
    trades = db.execute(f"""
        SELECT t.*
        FROM Trades t
        WHERE {where}
            AND t.trade_date <= ?
        ORDER BY
            t.trade_date,
            t.trade_id
    """, (*params, end)).fetchall()
    # build a running daily share balance for each stock
    balances, changes = {}, defaultdict(lambda: defaultdict(int))
    for row in trades:
        changes[row["stock_id"]][row["trade_date"]] += row["share"] * (1 if row["side"] == "BUY" else -1)
    for stock, daily in changes.items():
        dates, quantities, quantity = [], [], 0
        for when, delta in sorted(daily.items()):
            quantity += delta
            dates.append(when)
            quantities.append(quantity)
        balances[stock] = (dates, quantities)
    # load closing prices independently of trade execution prices
    prices = {}
    for stock in stocks:
        rows = db.execute("""
            SELECT
                price_date,
                close_price
            FROM Prices
            WHERE stock_id = ?
            ORDER BY price_date
        """, (stock,)).fetchall()
        prices[stock] = ([row["price_date"] for row in rows], rows)
    price_dates = [when for dates, _ in prices.values() for when in dates]

    # calculate holdings and known value for one date
    def snapshot(when):
        holdings, subtotal, complete = [], 0, True
        for stock, (dates, quantities) in balances.items():
            # find the share balance on or before this date
            position = bisect_right(dates, when) - 1
            share = quantities[position] if position >= 0 else 0
            if not share:
                continue
            history_dates, history = prices[stock]
            # find the latest close within saved price coverage
            index = bisect_right(history_dates, when) - 1
            available = index >= 0 and when <= history_dates[-1]
            price = history[index] if available else None
            value = share * price["close_price"] if price else None
            # keep a known subtotal when some prices are missing
            if value is not None:
                subtotal += value
            else:
                complete = False
            holdings.append({**stocks[stock], "share": share,
                             "price_date": price["price_date"] if price else None,
                             "close_price": price["close_price"] if price else None,
                             "value_cents": value})
        if subtotal > SAFE_INTEGER:
            raise AppError("Portfolio value exceeds the supported numeric range.")
        return {"total_cents": subtotal if complete else None, "known_subtotal_cents": subtotal,
                "complete": complete, "holdings": sorted(holdings, key=lambda x: x["ticker"])}

    beginning = snapshot((date.fromisoformat(start) - timedelta(days=1)).isoformat())
    ending = snapshot(end)
    # create a chart point for every calendar day in the range
    series, current, end_date = [], date.fromisoformat(start), date.fromisoformat(end)
    while current <= end_date:
        point = snapshot(current.isoformat())
        series.append({"date": current.isoformat(), "value_cents": point["total_cents"]})
        if current == end_date:
            break
        current += timedelta(days=1)
    # sum execution amounts only for trades inside the display range
    period = [row for row in trades if row["trade_date"] >= start]
    buys = sum(row["share"] * row["price"] for row in period if row["side"] == "BUY")
    sells = sum(row["share"] * row["price"] for row in period if row["side"] == "SELL")
    if max(buys, sells) > SAFE_INTEGER:
        raise AppError("Trade totals exceed the supported numeric range.")
    return {"start": start, "end": end, "starting_value_cents": beginning["total_cents"],
            "ending_value_cents": ending["total_cents"], "buy_cents": buys, "sell_cents": sells,
            "holdings": ending["holdings"], "complete": ending["complete"],
            "known_subtotal_cents": ending["known_subtotal_cents"], "series": series,
            "period_trades": list_trades(db, payload), "has_prices": bool(price_dates)}


# allow only these named database operations
READ_ACTIONS = {"metadata": metadata, "list_trades": list_trades, "report": report, "list_prices": list_prices}
WRITE_ACTIONS = {"save_trade": save_trade, "delete_trade": delete_trade,
                 "add_stock": add_stock,
                 "save_prices": save_prices, "delete_price": delete_price}


# run one complete operation in a transaction
def operation(db, action, payload):
    if not isinstance(payload, dict):
        raise AppError("Expected an object of request fields.")
    handler = READ_ACTIONS.get(action) or WRITE_ACTIONS.get(action)
    if handler is None:
        raise AppError("Unknown portfolio operation.")
    # reads share a snapshot; writes reserve the lock before checks
    if action in READ_ACTIONS:
        db.execute("PRAGMA query_only = ON")
        db.execute("BEGIN")
    else:
        db.execute("BEGIN IMMEDIATE")
    try:
        result = handler(db, payload)
        # save only after the complete operation succeeds
        db.commit()
        return result
    except Exception:
        # undo every change when an operation fails
        db.rollback()
        raise
