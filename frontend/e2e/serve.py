
"""Start the production Flask app for the isolated E2E environment."""

from __future__ import annotations

import os
import socket
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.db import DEFAULT_DB_NAME, load_env
from backend.server import create_server



def pick_free_port(host: str = "127.0.0.1") -> int:
    """Return an available local TCP port."""
    with socket.socket(
        socket.AF_INET,
        socket.SOCK_STREAM
    ) as sock:
        sock.bind((host, 0))
        return sock.getsockname()[1]



def main() -> None:
    # Load project .env for local runs.
    # GitHub Actions environment variables take precedence.
    load_env()

    host = os.environ.get(
        "E2E_HOST", "127.0.0.1"
    ).strip() or "127.0.0.1"

    raw_port = os.environ.get("E2E_PORT", "").strip()
    port = int(raw_port) if raw_port else pick_free_port(host)

    # E2E must use the explicit test MongoDB URI.
    # Never silently fall back to a smoketest/production URI.
    database_uri = os.environ.get("MONGODB_URI", "").strip()

    if not database_uri:
        raise RuntimeError(
            "MONGODB_URI wajib diatur untuk menjalankan E2E."
        )

    db_name = (
        os.environ.get("MONGODB_DB_NAME", "").strip()
        or DEFAULT_DB_NAME
    )

    # IMPORTANT:
    # Explicitly pass db_name to prevent create_server()
    # from using DEFAULT_DB_NAME (PSOFP-db123).
    server = create_server(
        database_uri,
        host=host,
        port=port,
        db_name=db_name,
    )

    actual_port = server.server_address[1]

    print(
        f"E2E_READY http://{host}:{actual_port}",
        flush=True,
    )

    server.serve_forever()


if __name__ == "__main__":
    main()
