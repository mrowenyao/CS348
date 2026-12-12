import { resolvePortfolio, savePortfolioId } from "./portfolio-selection.js";

const selector = document.getElementById("home-portfolio");
const links = [...document.querySelectorAll("[data-tool-link]")];
const errorMessage = document.getElementById("home-error");

// remember the portfolio and update both tool links
function applySelection() {
  savePortfolioId(selector.value);
  for (const link of links) {
    const url = new URL(link.dataset.toolLink, location.origin);
    url.searchParams.set("portfolioId", selector.value);
    link.href = url.pathname + url.search;
    link.removeAttribute("aria-disabled");
  }
}

// wait for a valid portfolio before opening a tool
links.forEach((link) => link.addEventListener("click", (event) => {
  if (link.getAttribute("aria-disabled") === "true") event.preventDefault();
}));
// save the choice when the dropdown changes
selector.addEventListener("change", applySelection);

// fill the homepage dropdown from the database
async function loadPortfolios() {
  try {
    const response = await fetch("/api/portfolios");
    if (!response.ok) throw new Error("Could not load portfolios. Refresh to try again.");
    const portfolios = await response.json();
    const selected = resolvePortfolio(portfolios);
    if (!selected) throw new Error("No portfolio is available.");
    // use each portfolio name as a label and its id as the value
    selector.replaceChildren(...portfolios.map((row) => new Option(row.name, String(row.portfolio_id))));
    selector.value = String(selected.portfolio_id);
    selector.disabled = false;
    applySelection();
  } catch (error) {
    selector.replaceChildren(new Option("Portfolio unavailable", ""));
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  }
}

// load the homepage when the script starts
loadPortfolios();
