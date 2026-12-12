import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

// locate files relative to this module
export const databasePath = fileURLToPath(new URL("./data/portfolio.sqlite", import.meta.url));
const helperPath = fileURLToPath(new URL("./scripts/sqlite_bridge.py", import.meta.url));
const python = process.env.PYTHON_BIN || "python3";

// send one request to the python sqlite helper
function callSqlite(request) {
  return new Promise((resolve, reject) => {
    // start python directly and keep values out of shell commands
    const child = execFile(python, [helperPath, databasePath], {
      encoding: "utf8",
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout) => {
      if (error) {
        if (error.code === "ENOENT") {
          error.message = "Python 3 was not found. Install Python 3 or set PYTHON_BIN to its executable path.";
        }
        reject(error);
        return;
      }
      // read the helper result or pass its error back
      try {
        const response = JSON.parse(stdout);
        if (!response.ok) {
          const failure = new Error(response.error);
          failure.code = response.code;
          reject(failure);
          return;
        }
        resolve(response.result);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.on("error", reject);
    // pass values as json through standard input
    child.stdin.end(JSON.stringify(request));
  });
}

// initialize sqlite and expose the database helpers
export async function openDatabase() {
  const initialization = await callSqlite({ action: "initialize" });
  return {
    initialization,
    // run a named operation with its own transaction
    operation(operation, payload = {}) {
      return callSqlite({ action: "operation", operation, payload });
    },
    // run a read-only query with bound values
    query(sql, params = []) {
      return callSqlite({ action: "query", sql, params });
    },
  };
}
