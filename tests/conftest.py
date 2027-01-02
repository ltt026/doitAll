"""Pretend providers on this computer, so tests never use a real key or the internet."""

import asyncio
import json
import time
from contextlib import asynccontextmanager
from types import SimpleNamespace

import httpx
import pytest
import uvicorn

from hub.app import create_app
from hub.providers import make_providers
from hub.router import Router
from hub.store import Store

LISTS = {
    "gemini": ["models/gemini-3.8-flash", "models/gemini-4-carbon", "models/gemini-embedding-1"],
    "groq": ["openai/gpt-oss-120b", "whisper-large"],
    "openrouter": ["z-ai/glm-5.3:free", "big/paid-model"],
}
TAGS = {"models": [{"name": "big:cloud", "remote_host": "https://ollama.com"}, {"name": "gpt-oss:20b"}]}


def says(text):
    return {"choices": [{"delta": {"content": text}}]}


@pytest.fixture
def anyio_backend():
    return "asyncio"


class Fake:
    """A small web server that plays all four providers. `plans` changes how each one answers."""

    def __init__(self, plans):
        self.plans, self.calls, self.hung_up = plans, [], asyncio.Event()
        self.pages, self.base = {}, ""

    async def handle(self, reader, writer):
        try:
            head = (await reader.readuntil(b"\r\n\r\n")).decode().lower()
            path = head.split()[1]
            who = path.split("/")[1]
            size = next((int(h.split(":")[1]) for h in head.split("\r\n") if h.startswith("content-length")), 0)
            data = json.loads(await reader.readexactly(size)) if size else None
            status, headers, body, plan = 200, {}, b"", {}
            if path in self.pages:
                headers, body = {"content-type": self.pages[path][0]}, self.pages[path][1]
            elif path.endswith("/models"):
                body = json.dumps({"data": [{"id": i} for i in LISTS[who]]}).encode()
            elif path.endswith("/api/tags"):
                body = json.dumps(TAGS).encode()
            else:
                self.calls.append(SimpleNamespace(who=who, data=data))
                plan = self.plans.get(who, {})
                status, headers = plan.get("status", 200), plan.get("headers", {})
                if who == "ollama":
                    body = b'{"message":{"content":"local"}}\n{"done":true,"eval_count":2}\n'
                elif status == 200:
                    events = plan.get("events", [says(f"{who} café\u2028")])
                    body = "".join(f"data: {json.dumps(e, ensure_ascii=False)}\n\n" for e in events).encode()
                    body += b"" if plan.get("drop") else b"data: [DONE]\n\n"
            if plan.get("silent"):
                await reader.read()  # returns only when the hub closes the connection
                self.hung_up.set()
                return
            # A dropped reply promises more than it sends.
            length = len(body) + (50 if plan.get("drop") else 0)
            extra = "".join(f"{k}: {v}\r\n" for k, v in headers.items())
            writer.write(f"HTTP/1.1 {status} X\r\ncontent-length: {length}\r\nconnection: close\r\n{extra}\r\n".encode())
            # One byte at a time, to check that split lines and split letters survive.
            for i in range(len(body)):
                writer.write(body[i : i + 1])
                await writer.drain()
        except asyncio.IncompleteReadError:
            pass  # the hub hung up before asking anything
        finally:
            writer.close()


class Hub:
    def __init__(self, base, store, router, fake, clock):
        self.base, self.store, self.router, self.fake, self.clock = base, store, router, fake, clock
        self.client = httpx.AsyncClient(base_url=base, trust_env=False, timeout=10)

    @property
    def asked(self):
        return [c.who for c in self.fake.calls]

    async def post(self, path, data, **headers):
        r = await self.client.post(f"/api/{path}", json=data, headers=headers)
        events = [json.loads(line) for line in r.text.split("\n") if line]
        said = "".join(e["text"] for e in events if e.get("type") == "text").strip()
        return SimpleNamespace(status=r.status_code, chat=r.headers.get("x-chat"), events=events, said=said)

    async def until_asked(self):
        async with asyncio.timeout(2):
            while not self.fake.calls:
                await asyncio.sleep(0.01)

    def project(self, private=False):
        return self.store.create_project("Site", private)["id"]


@pytest.fixture
def start(tmp_path):
    @asynccontextmanager
    async def run(*, allow_paid=False, env=None, **plans):
        fake = Fake(plans)
        server = await asyncio.start_server(fake.handle, "127.0.0.1", 0)
        base = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        fake.base = base
        names = ("GEMINI", "GROQ", "OPENROUTER")
        settings = {f"{n}_API_KEY": "k" for n in names} | {f"{n}_URL": f"{base}/{n.lower()}" for n in (*names, "OLLAMA")}
        clock = SimpleNamespace(now=time.time())
        store = Store(tmp_path)
        router = Router(make_providers(settings | (env or {})), store, allow_paid=allow_paid, now=lambda: clock.now)
        web = uvicorn.Server(uvicorn.Config(create_app(store, router), host="127.0.0.1", port=0, log_level="warning"))
        task = asyncio.create_task(web.serve())
        while not web.started:
            await asyncio.sleep(0.01)
        hub = Hub(f"http://127.0.0.1:{web.servers[0].sockets[0].getsockname()[1]}", store, router, fake, clock)
        try:
            yield hub
        finally:
            await hub.client.aclose()
            web.should_exit = True
            await task
            server.close()

    return run
