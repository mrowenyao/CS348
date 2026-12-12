PRAGMA foreign_keys = ON;

-- portfolio names, currency, and creation time
CREATE TABLE Portfolios (
    portfolio_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
    created_at TEXT NOT NULL
        DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- stock identifiers and display names
CREATE TABLE Stocks (
    stock_id INTEGER PRIMARY KEY,
    ticker TEXT NOT NULL UNIQUE
        CHECK (length(trim(ticker)) > 0
            AND ticker = trim(ticker)
            AND ticker = upper(ticker)),
    company TEXT NOT NULL CHECK (length(trim(company)) > 0),
    currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD')
) STRICT;

-- one closing price per stock and date
CREATE TABLE Prices (
    stock_id INTEGER NOT NULL,
    price_date TEXT NOT NULL
        CHECK (price_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
    close_price INTEGER NOT NULL CHECK (close_price > 0),
    PRIMARY KEY (stock_id, price_date),
    FOREIGN KEY (stock_id) REFERENCES Stocks(stock_id) ON DELETE RESTRICT
) STRICT;

-- purchases and sales linked to stocks and portfolios
CREATE TABLE Trades (
    trade_id INTEGER PRIMARY KEY,
    stock_id INTEGER NOT NULL,
    portfolio_id INTEGER NOT NULL,
    trade_date TEXT NOT NULL
        CHECK (trade_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
    side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    share INTEGER NOT NULL CHECK (share > 0),
    price INTEGER NOT NULL CHECK (price > 0),
    FOREIGN KEY (portfolio_id) REFERENCES Portfolios(portfolio_id)
        ON DELETE RESTRICT,
    FOREIGN KEY (stock_id) REFERENCES Stocks(stock_id) ON DELETE RESTRICT
) STRICT;

-- support portfolio and date filters
CREATE INDEX index_portfolio_date
    ON Trades (portfolio_id, trade_date);

-- support stock history and balance checks
CREATE INDEX index_stock_check
    ON Trades (portfolio_id, stock_id, trade_date);
