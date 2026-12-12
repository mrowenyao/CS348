import unittest
from common import DatabaseCheck
from portfolio import AppError


class InputChecks(DatabaseCheck):
    def test_invalid_inputs(self):
        stock = self.add_stock()
        for when, shares in [("2024-02-30", 1), ("2024-01-01", -1), ("2024-01-01", 1.5)]:
            with self.subTest(date=when, shares=shares):
                with self.assertRaises(AppError):
                    self.trade(stock, when, "BUY", shares)
        with self.assertRaises(AppError):
            self.trade(999, "2024-01-01", "BUY", 1)
        with self.assertRaises(AppError):
            self.run_operation("save_trade", {"portfolio_id": 999, "stock_id": stock,
                "trade_date": "2024-01-01", "side": "BUY", "share": 1, "price": 1000})
        with self.assertRaises(AppError):
            self.run_operation("add_stock", {"ticker": "X'; DROP TABLE Stocks;--", "company": "Invalid"})
        self.assertEqual(self.query("SELECT COUNT(*) AS count FROM Trades")[0]["count"], 0)

    def test_sql_text_is_saved_as_data(self):
        company = "Example'); DROP TABLE Stocks;--"
        self.run_operation("add_stock", {"ticker": "SAFE", "company": company})
        rows = self.query("SELECT company FROM Stocks WHERE ticker = ?", ("SAFE",))
        self.assertEqual(rows[0]["company"], company)
        self.assertEqual(self.query("SELECT COUNT(*) AS count FROM Stocks")[0]["count"], 1)


if __name__ == "__main__":
    unittest.main()
