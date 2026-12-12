from pathlib import Path
import sys
import tempfile
import unittest

# make the application scripts available from any working directory
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sqlite_bridge import handle


class DatabaseCheck(unittest.TestCase):
    # start each check with its own empty database
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.database = Path(self.folder.name) / "check.sqlite"
        handle({"action": "initialize"}, self.database)

    # use the same database bridge as the application
    def run_operation(self, name, payload):
        return handle(
            {"action": "operation", 
             "operation": name,
             "payload": payload}, 
             self.database)

    # register a stock and return its id
    def add_stock(self, ticker="TEST"):
        return self.run_operation(
            "add_stock", 
            {"ticker": ticker, 
             "company": "Test Company"}
             )["stock_id"]

    # record a trade for the default portfolio
    def trade(self, stock, when, side, shares, trade_id=None):
        fields = {"portfolio_id": 1, "stock_id": stock, "trade_date": when,
            "side": side, "share": shares, "price": 1000}
        if not trade_id:
            fields["trade_id"] = trade_id
        return self.run_operation("save_trade", fields)

    # read saved rows without changing them
    def query(self, sql, params=()):
        return handle(
            {"action": "query", 
             "sql": sql, 
             "params": params}, 
             self.database)
