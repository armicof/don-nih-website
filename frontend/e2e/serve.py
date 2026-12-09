import os
from urllib.parse import urlparse
from pymongo import MongoClient

# Sesuaikan import ini dengan lokasi definisi create_server di proyekmu
from backend.server import create_server


def resolve_database_arg():
    uri = os.environ.get("MONGODB_SMOKETEST_URI", "").strip()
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