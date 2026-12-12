import unittest
from common import DatabaseCheck
from portfolio import AppError


class TradeChecks(DatabaseCheck):
    def test_balance_and_rejected_changes(self):
        stock = self.add_stock()
        buy = self.trade(stock, "2024-01-01", "BUY", 10)["trade_id"]
        self.trade(stock, "2024-01-03", "SELL", 7)

        with self.assertRaises(AppError):
            self.trade(stock, "2024-01-04", "SELL", 4)

        # editing or deleting the buy would make the later sale invalid
        with self.assertRaises(AppError):
            self.trade(stock, "2024-01-01", "BUY", 6, buy)
        with self.assertRaises(AppError):
            self.run_operation("delete_trade", {"trade_id": buy})

        rows = self.query("SELECT side, share FROM Trades ORDER BY trade_date")
        self.assertEqual(rows, [{"side": "BUY", "share": 10}, {"side": "SELL", "share": 7}])
        report = self.run_operation("report", {"portfolioId": 1, "start": "2024-01-01", "end": "2024-01-04"})
        self.assertEqual(report["holdings"][0]["share"], 3)


if __name__ == "__main__":
    unittest.main()
