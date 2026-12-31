"""Starts the hub: `uv run hub`, or `uv run hub --demo` for pretend models."""

import argparse
import os
import tempfile
from pathlib import Path

import uvicorn
from dotenv import load_dotenv

from . import demo
from .app import create_app
from .providers import make_providers
from .router import Router
from .store import Store

ROOT = Path(__file__).parent.parent


def serve(app, port: int, name: str) -> None:
    print(f"{name} is at http://localhost:{port}  (press Control C to stop)", flush=True)
    # 127.0.0.1 keeps it on this computer: nothing else on the network can open it.
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning", timeout_graceful_shutdown=1)


def main() -> None:
    parser = argparse.ArgumentParser(prog="hub", description="One place for my projects, with any model.")
    parser.add_argument("--demo", action="store_true", help="use pretend models and sample projects")
    if parser.parse_args().demo:
        with tempfile.TemporaryDirectory(prefix="hub-demo-") as folder:
            store = Store(folder)
            demo.fill(store)
            serve(create_app(store, Router(demo.providers(), store), demo=True), int(os.environ.get("PORT") or 4142), "Demo")
        return
    load_dotenv(ROOT / ".env")
    store = Store(os.environ.get("HUB_DATA") or ROOT / "data")
    router = Router(make_providers(dict(os.environ)), store, allow_paid=os.environ.get("ALLOW_PAID") == "1")
    serve(create_app(store, router), int(os.environ.get("PORT") or 4141), "Hub")


if __name__ == "__main__":
    main()
