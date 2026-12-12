Requirements

Use: Node.js 20 (express 5 needs Node.js 18+).

Python 3.10+ (sqlite3). 
The SQLite library used by Python must be version 3.37.0 or greater!

self note commands:

node --version
npm --version
python3 --version
python3 -c "import sqlite3; print(sqlite3.sqlite_version)"

Setup

Open  the project root.
install the javascript dependency:

npm install

To start:

npm start

After, open http://localhost:3000 (or whichever the port is set to)

separate initialize + check:

npm run db:init
node server.js
node scripts/init-db.js. 

known problem: "if Python is not available as python3, set the
PYTHON_BIN environment variable to the Python executable before starting"

Site guide:

Trade ledger: Add/sell stocks at closing prices
Historical value: View stocks at closing prices

Can filter options, values preserved

warning: don't delete a populated database as an update.

Verification

python3 -m unittest discover -s scripts/verify -v

python3 scripts/verify/file.py

