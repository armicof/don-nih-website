from pathlib import Path
import os
import sys
from urllib.parse import urlparse
from pymongo import MongoClient

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.server import create_server


def resolve_database_arg():
    uri = (
        os.environ.get("MONGODB_URI")
        or os.environ.get("MONGODB_SMOKETEST_URI")
        or ""
    ).strip()
    db_name = os.environ.get("MONGODB_DB_NAME", "").strip()

    if not db_name and uri:
        parsed = urlparse(uri)
        db_name = parsed.path.lstrip("/")

    if not db_name:
        db_name = "donnih_ci_e2e"

    if uri:
        client = MongoClient(uri)
        return client[db_name]

    return db_name


def main() -> None:
    database = resolve_database_arg()
    server = create_server(database)
    server.serve_forever()


if __name__ == "__main__":
    main()