from pathlib import Path
import os
import socket
import sys
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.server import create_server


def resolve_database_arg() -> str | None:
    uri = (
        os.environ.get("MONGODB_URI")
        or os.environ.get("MONGODB_SMOKETEST_URI")
        or ""
    ).strip()
    return uri or None


def pick_free_port(host: str = "127.0.0.1") -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def main() -> None:
    host = "127.0.0.1"
    raw_port = os.environ.get("E2E_PORT", "").strip()
    port = int(raw_port) if raw_port else pick_free_port(host)

    database = resolve_database_arg()
    server = create_server(database)

    if hasattr(server, "server_address") and isinstance(server.server_address, tuple):
        actual_port = server.server_address[1] or port
    else:
        actual_port = port

    print(f"E2E_READY http://{host}:{actual_port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()