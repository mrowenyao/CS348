import unittest
from common import DatabaseCheck
from portfolio import AppError

class TransactionChecks(DatabaseCheck):
    def test_trade_and_price_batch_rollback(self):
        stock = self.add_stock()
        self.trade(stock, "2024-01-01", "BUY", 2)

        with self.assertRaises(AppError):
            self.trade(stock, "2024-01-02", "SELL", 3)
        self.assertEqual(self.query("SELECT side, share FROM Trades"), [{"side": "BUY", "share": 2}])

        # the first price must also roll back when the second is invalid
        with self.assertRaises(AppError):
            self.run_operation("save_prices", {"stock_id": stock, "prices": [
                {"price_date": "2024-01-01", "close_price": 1000},
                {"price_date": "2024-01-02", "close_price": -1},
            ]})
        self.assertEqual(self.query("SELECT * FROM Prices"), [])

        result = self.run_operation("save_prices", {"stock_id": stock, "prices": [
            {"price_date": "2024-01-01", "close_price": 1000},
            {"price_date": "2024-01-02", "close_price": 1100},
        ]})
        self.assertEqual(result["saved"], 2)
        self.assertEqual(self.query("SELECT COUNT(*) AS count FROM Prices")[0]["count"], 2)


if __name__ == "__main__":
    unittest.main()
