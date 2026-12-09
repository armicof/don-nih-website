import os
import sys
from pathlib import Path
from urllib.parse import urlparse
from pymongo import MongoClient

# Running a script by path sets sys.path[0] to frontend/e2e, not the repo root.
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.server import create_server


def resolve_database_arg():
    uri = os.environ.get("MONGODB_URI", "").strip()
    db_name = os.environ.get("MONGODB_DB_NAME", "").strip()

    if not db_name and uri:
        parsed = urlparse(uri)
        db_name = parsed.path.lstrip("/")

    if not db_name:
        db_name = "donnih_ci_e2e"

    # Jika create_server menerima objek PyMongo Database:
    if uri:
        client = MongoClient(uri)
        return client[db_name]

    # Jika create_server hanya menerima nama database (str), kembalikan `db_name` saja
    return db_name


def main() -> None:
    database = resolve_database_arg()
    server = create_server(database)
    server.serve_forever()


if __name__ == "__main__":
    main()
