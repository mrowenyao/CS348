"""receive json requests and use the installed sqlite interface."""

import json
from pathlib import Path
import sqlite3
import sys
from portfolio import operation


# locate the current schema
SCHEMA_VERSION = 2
SCHEMA_PATH = Path(__file__).resolve().parent.parent / "schema.sql"


# run schema statements inside the current transaction
def execute_sql_file(connection, path):
    # run statements separately to keep the transaction open
    statement = ""
    for line in path.read_text().splitlines(keepends=True):
        statement += line
        if sqlite3.complete_statement(statement):
            connection.execute(statement)
            statement = ""
    if statement.strip():
        raise ValueError(f"Incomplete statement in {path.name}")


# prepare a new database or open the current version
def initialize(connection):
    connection.execute("PRAGMA journal_mode = WAL")
    # keep initialization in one transaction
    connection.execute("BEGIN IMMEDIATE")
    try:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        # create tables for a new database
        if version == 0:
            execute_sql_file(connection, SCHEMA_PATH)
            connection.execute("""
                INSERT INTO Portfolios (name)
                VALUES (?)
            """, ("My Portfolio",))
        elif version != SCHEMA_VERSION:
            raise ValueError(
                f"Unsupported schema version {version}; expected {SCHEMA_VERSION}"
            )
        # reject broken references before committing
        if connection.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise ValueError("Database contains an invalid foreign-key reference")
        connection.execute("PRAGMA user_version = 2")
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    return {"schemaVersion": SCHEMA_VERSION, "sqliteVersion": sqlite3.sqlite_version}


# open a connection and dispatch the requested operation
def handle(request, database_path):
    action = request["action"]
    if action == "initialize":
        database_path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(str(database_path), timeout=5)
    elif action in ("query", "operation"):
        # read requests require an existing database
        connection = sqlite3.connect(
            database_path.as_uri() + "?mode=rw", uri=True, timeout=5
        )
    else:
        raise ValueError("Unknown database operation")

    try:
        # return named columns and enforce foreign keys
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        if action == "initialize":
            return initialize(connection)
        if action == "operation":
            return operation(connection, request["operation"], request.get("payload", {}))
        # writes use the named transaction handlers
        # keep generic queries read-only and bind their values
        connection.execute("PRAGMA query_only = ON")
        cursor = connection.execute(request["sql"], request.get("params", []))
        return [dict(row) for row in cursor.fetchall()]
    finally:
        connection.close()


# read one request and return its result as json
def main():
    try:
        request = json.load(sys.stdin)
        result = handle(request, Path(sys.argv[1]).resolve())
        response = {"ok": True, "result": result}
    except Exception as error:
        code = getattr(error, "code", getattr(error, "sqlite_errorname", "SQLITE_ERROR"))
        # recognize lock errors on older python versions
        if isinstance(error, sqlite3.OperationalError) and (
            "locked" in str(error).lower() or "busy" in str(error).lower()
        ):
            code = "SQLITE_BUSY"
        response = {"ok": False, "error": str(error), "code": code}
    # send the response back to the javascript process
    json.dump(response, sys.stdout)


if __name__ == "__main__":
    main()
