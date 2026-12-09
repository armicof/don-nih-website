"""Test-owned HTTP host for MongoDB. Reads MONGODB_URI and MONGODB_DB_NAME from environment."""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.server import create_server


def main() -> None:
    mongo_uri = (os.getenv("MONGODB_URI") or "").strip()
    db_name = (os.getenv("MONGODB_DB_NAME") or "").strip()

    if not mongo_uri:
        raise RuntimeError("MONGODB_URI environment variable is required for E2E.")
    if not db_name:
        raise RuntimeError("MONGODB_DB_NAME environment variable is required for E2E.")

    blocked_db_names = {
        name.strip()
        for name in (
            os.getenv("APP_MONGODB_DB_NAME", ""),
            os.getenv("PROD_MONGODB_DB_NAME", ""),
        )
        if name.strip()
    }
    if db_name in blocked_db_names:
        raise RuntimeError(f"Refusing to run E2E against protected database '{db_name}'.")

    # The mutable allowlist gets the actual OS-assigned port before serving.
    origins = {"http://127.0.0.1:0"}
    server = create_server(
        host="127.0.0.1",
        port=0,
        allowed_origins=origins,
        secure_cookie=False,
        session_hours=1,
    )
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    origins.clear()
    origins.add(origin)

    def stop_on_parent_exit() -> None:
        # EOF also arrives if the Node runner crashes: no orphan HTTP server.
        sys.stdin.buffer.read()
        server.shutdown()

    threading.Thread(target=stop_on_parent_exit, daemon=True).start()
    print(f"E2E_READY {origin}", flush=True)
    try:
        server.serve_forever(poll_interval=0.1)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()