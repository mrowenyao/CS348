const selectionKey = "holdings.portfolioId";

// read the remembered portfolio id
export function savedPortfolioId() {
  try { return localStorage.getItem(selectionKey); }
  catch { return null; }
}

// remember the portfolio choice in this browser
export function savePortfolioId(id) {
  try { localStorage.setItem(selectionKey, String(id)); }
  catch { /* the tool link also carries this choice */ }
}

// use the requested portfolio or the first available one
export function resolvePortfolio(portfolios, preferredId = savedPortfolioId()) {
  return portfolios.find((item) => String(item.portfolio_id) === String(preferredId))
    || portfolios[0] || null;
}
