import unittest
from common import DatabaseCheck


class HistoryChecks(DatabaseCheck):
    def test_values_and_price_coverage(self):
        stock = self.add_stock()
        self.trade(stock, "2024-01-01", "BUY", 10)
        self.trade(stock, "2024-01-03", "SELL", 4)
        self.run_operation("save_prices", {"stock_id": stock, "prices": [
            {"price_date": "2024-01-01", "close_price": 1000},
            {"price_date": "2024-01-04", "close_price": 1200},
        ]})

        # earlier trades count and the first price carries through the gap
        report = self.run_operation("report", {"portfolioId": 1, "start": "2024-01-02", "end": "2024-01-04"})
        self.assertEqual(report["starting_value_cents"], 10000)
        self.assertEqual([point["value_cents"] for point in report["series"]], [10000, 6000, 7200])
        self.assertEqual(report["ending_value_cents"], 7200)
        self.assertEqual(report["holdings"][0]["share"], 6)

        # a date beyond coverage keeps shares but has no total value
        report = self.run_operation("report", {"portfolioId": 1, "start": "2024-01-05", "end": "2024-01-05"})
        self.assertFalse(report["complete"])
        self.assertIsNone(report["ending_value_cents"])
        self.assertIsNone(report["series"][0]["value_cents"])
        self.assertEqual(report["holdings"][0]["share"], 6)

    def test_holdings_without_any_prices(self):
        stock = self.add_stock()
        self.trade(stock, "2024-01-01", "BUY", 2)
        report = self.run_operation("report", {"portfolioId": 1, "start": "2024-01-01", "end": "2024-01-01"})
        self.assertFalse(report["complete"])
        self.assertIsNone(report["ending_value_cents"])
        self.assertEqual(report["holdings"][0]["share"], 2)


if __name__ == "__main__":
    unittest.main()
