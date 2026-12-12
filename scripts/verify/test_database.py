import unittest
from common import DatabaseCheck, handle


class DatabaseChecks(DatabaseCheck):
    def test_initialize_twice(self):
        # a new database has the expected tables and default portfolio
        tables = self.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        self.assertEqual([row["name"] for row in tables], ["Portfolios", "Prices", "Stocks", "Trades"])
        self.assertEqual(self.query("PRAGMA user_version")[0]["user_version"], 2)
        self.assertEqual(self.query("SELECT name FROM Portfolios"), [{"name": "My Portfolio"}])

        # starting again keeps records and does not add another portfolio
        self.add_stock()
        handle({"action": "initialize"}, self.database)
        self.assertEqual(self.query("SELECT COUNT(*) AS count FROM Stocks")[0]["count"], 1)
        self.assertEqual(self.query("SELECT COUNT(*) AS count FROM Portfolios")[0]["count"], 1)


if __name__ == "__main__":
    unittest.main()
