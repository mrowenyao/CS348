import { databasePath, openDatabase } from "../db.js";

// initialize the database without clearing records
const db = await openDatabase();

// show the number of records in each table

console.table(await db.query(`
  SELECT
    'Portfolios' AS name,
    COUNT(*) AS rows
  FROM Portfolios

  UNION

  SELECT
    'Stocks',
    COUNT(*)
  FROM Stocks

  UNION

  SELECT
    'Prices',
    COUNT(*)
  FROM Prices

  UNION

  SELECT
    'Trades',
    COUNT(*)
  FROM Trades
`));
