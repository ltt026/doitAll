"""The web server: the page, and the small API behind it."""

import asyncio
import json
import logging
import mimetypes
import re
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, StringConstraints
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException as StarletteHTTPException

from .extract import Unreadable
from .files import MAX_FILE, Files
from .providers import ProviderError
from .router import Router
from .store import Store

PUBLIC = Path(__file__).parent.parent / "public"
MAX_BODY = 2_000_000
log = logging.getLogger("hub")
mimetypes.add_type("image/avif", ".avif")  # not every system knows it

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]

CHAT_PROMPT = """You are helping with the project "{name}". Use the notes below as the background. If something isn't in the notes or the conversation, say so instead of guessing.

<notes>
{notes}
</notes>"""

NOTES_PROMPT = """You keep the notes for a project up to date. Below are the current notes. Using the conversation that follows, write the full updated notes in Markdown. Keep the same headings. Keep everything that is still true. Add only what the user said or decided, not suggestions they did not accept. Be brief. Reply with the notes only.

<notes>
{notes}
</notes>"""


class NewProject(BaseModel):
    name: Name
    isPrivate: bool = True  # private unless the page clearly says otherwise


class ProjectChange(BaseModel):
    name: Name | None = None
    isPrivate: bool | None = None
    notes: str | None = None


class Question(BaseModel):
    chat: str | None = None
    text: Annotated[str, StringConstraints(max_length=200_000)] = ""
    model: str = "auto"
    retry: bool = False


class DraftRequest(BaseModel):
    chat: str
    model: str = "auto"


class WebPage(BaseModel):
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=2000)]


class Pin(BaseModel):
    pinned: bool


class FolderChange(BaseModel):
    path: str | None = None
    file: str | None = None
    pinned: bool = False


def cited(text: str) -> set[int]:
    """The numbers in citations like [2] and [1, 3]. Some models write them as 【2】."""
    return {int(n) for group in re.findall(r"[\[【]([\d,\s]+)[\]】]", text) for n in re.findall(r"\d+", group)}


class Guard:
    """Stops other websites from reaching the hub through your browser."""

    def __init__(self, app):
        self.app = app

    def problem(self, scope) -> tuple[int, str] | None:
        h = Headers(scope=scope)
        host = h.get("host", "")
        if host.rsplit(":", 1)[0] not in ("localhost", "127.0.0.1"):
            return 403, "Open the hub at localhost."
        if scope["method"] in ("GET", "HEAD"):
            return None
        upload = scope["method"] == "POST" and scope["path"].endswith("/files")
        if h.get("content-type") != ("application/octet-stream" if upload else "application/json") or h.get("origin", f"http://{host}") != f"http://{host}":
            return 403, "Blocked."
        size = h.get("content-length", "")
        if not size.isdigit() or int(size) > (MAX_FILE if upload else MAX_BODY):
            return 413, "That is too long."
        return None

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        if problem := self.problem(scope):
            return await JSONResponse({"error": problem[1]}, problem[0])(scope, receive, send)

        async def with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["cache-control"] = "no-store" if scope["path"].startswith("/api/") else "no-cache"
                headers["x-content-type-options"] = "nosniff"
                headers["content-security-policy"] = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'"
            await send(message)

        await self.app(scope, receive, with_headers)


class Reply(Response):
    """Sends a model's answer to the page as it arrives, one JSON event per line.

    Closing the page or pressing Stop cancels the model's work, even if it hasn't said anything yet.
    """

    def __init__(self, events, *, chat: str = "", save: Callable[[dict], None] = lambda _: None, finished: Callable[[], None] = lambda: None):
        super().__init__()
        self.events, self.chat, self.save, self.finished = events, chat, save, finished

    async def __call__(self, scope, receive, send):
        work = asyncio.create_task(self.answer(send))
        gone = asyncio.create_task(self.closed(receive))
        try:
            await asyncio.wait({work, gone}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            gone.cancel()
            work.cancel()
            await asyncio.gather(work, gone, return_exceptions=True)
            self.finished()

    async def closed(self, receive):
        while (await receive())["type"] != "http.disconnect":
            pass

    async def answer(self, send):
        async def line(event):
            await send({"type": "http.response.body", "body": json.dumps(event).encode() + b"\n", "more_body": True})

        reply = {"role": "assistant", "content": "", "skipped": [], "cites": [], "short": []}
        last, ended = None, False
        try:
            headers = [(b"content-type", b"application/x-ndjson"), (b"x-chat", self.chat.encode())]
            await send({"type": "http.response.start", "status": 200, "headers": headers})
            async for e in self.events:
                match e["type"]:
                    case "skip":
                        reply["skipped"].append(f"{e['provider']}: {e['why']}")
                    case "start":
                        reply |= {k: e[k] for k in ("provider", "model", "cites", "short")}
                    case "text":
                        reply["content"] += e["text"]
                    case "done":
                        reply["cut"], last = e["cut"], e
                        continue
                await line(e)
            ended = True
        except ProviderError as e:
            last = {"type": "error", "message": str(e)}
            ended = True
        except Exception:
            log.exception("The hub failed while answering")
            last = {"type": "error", "message": "Something went wrong in the hub."}
        finally:
            if not ended:
                reply["cut"] = True
            # Save before the last event, so the page can reload the chat as soon as it sees it.
            if reply["content"]:
                # Keep only the parts the answer used, and how many it was given.
                reply["given"], used = len(reply["cites"]), cited(reply["content"])
                reply["cites"] = [c for c in reply["cites"] if c["n"] in used]
                self.save(reply)
        if last:
            await line(last)
        await send({"type": "http.response.body", "body": b""})


def create_app(store: Store, router: Router, *, demo: bool = False) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(Guard)
    # One reply at a time in each chat, so two answers can't overwrite each other.
    busy: set[str] = set()
    files = Files(store)

    @app.exception_handler(StarletteHTTPException)
    async def failed(_, e):
        return JSONResponse({"error": "Not found." if e.status_code == 404 else e.detail}, e.status_code)

    @app.exception_handler(RequestValidationError)
    async def unreadable(_, e):
        return JSONResponse({"error": "Something in that request is missing or too long."}, 400)

    @app.exception_handler(Unreadable)
    async def not_read(_, e):
        return JSONResponse({"error": str(e)}, 422)

    @app.exception_handler(Exception)
    async def broke(_, e):
        return JSONResponse({"error": "Something went wrong in the hub."}, 500)

    def get_project(id: str) -> dict:
        if project := store.project(id):
            return project
        raise HTTPException(404)

    def get_chat(id: str, chat_id: str) -> dict:
        if chat := store.chat(id, chat_id):
            return chat
        raise HTTPException(404)

    @app.get("/api/status")
    async def status():
        return {"demo": demo, "providers": await asyncio.gather(*map(router.status, router.providers))}

    @app.get("/api/projects")
    async def projects():
        return store.projects()

    @app.post("/api/projects")
    async def create(b: NewProject):
        return store.create_project(b.name, b.isPrivate)

    @app.get("/api/projects/{id}")
    async def project(id: str):
        return {**get_project(id), "notes": store.notes(id), "chats": store.chats(id)}

    @app.put("/api/projects/{id}")
    async def change(id: str, b: ProjectChange):
        p = get_project(id)
        if b.notes is not None:
            store.save_notes(id, b.notes)
        private = p["isPrivate"] if b.isPrivate is None else b.isPrivate
        return store.save_project(id, b.name or p["name"], private)

    @app.get("/api/projects/{id}/chats/{chat_id}")
    async def chat(id: str, chat_id: str):
        get_project(id)
        return get_chat(id, chat_id)

    # ---------- files ----------

    @app.get("/api/projects/{id}/files")
    async def list_files(id: str):
        get_project(id)
        return await asyncio.to_thread(files.overview, id)

    @app.post("/api/projects/{id}/files")
    async def add_file(id: str, name: str, request: Request):
        get_project(id)
        return await asyncio.to_thread(files.add, id, name, await request.body())

    @app.post("/api/projects/{id}/pages")
    async def add_page(id: str, b: WebPage):
        get_project(id)
        return await asyncio.to_thread(files.add_page, id, b.url)

    def get_source(id: str, source: str) -> None:
        get_project(id)
        if not files.source(id, source):
            raise HTTPException(404)

    @app.put("/api/projects/{id}/files/{source}")
    async def pin_source(id: str, source: str, b: Pin):
        get_source(id, source)
        files.pin(id, source, b.pinned)
        return {}

    @app.delete("/api/projects/{id}/files/{source}")
    async def remove_source(id: str, source: str):
        get_source(id, source)
        files.remove(id, source)
        return {}

    @app.get("/api/projects/{id}/files/{source}/original")
    async def original(id: str, source: str):
        get_project(id)
        # Only PDFs are shown. Any other file could run as a page of the hub.
        if file := files.original(id, source):
            return FileResponse(file, media_type="application/pdf")
        raise HTTPException(404)

    @app.put("/api/projects/{id}/folder")
    async def change_folder(id: str, b: FolderChange):
        get_project(id)
        if b.path is not None:
            files.link(id, b.path)
        if b.file is not None:
            files.pin_file(id, b.file, b.pinned)
        return await asyncio.to_thread(files.overview, id)

    @app.post("/api/choose-folder")
    async def choose_folder():
        """Opens the Mac's own folder window. Browsers don't tell a page where a folder is."""
        if sys.platform != "darwin":
            return {"path": None}
        script = 'POSIX path of (choose folder with prompt "Choose a folder for this project")'
        run = await asyncio.create_subprocess_exec("osascript", "-e", script, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        try:
            out, _ = await asyncio.wait_for(run.communicate(), 300)
        except TimeoutError:
            run.kill()
            out = b""
        return {"path": out.decode().strip()}

    # ---------- answering ----------

    @app.post("/api/projects/{id}/ask")
    async def ask(id: str, b: Question):
        p = get_project(id)
        if not b.retry and not b.text.strip():
            raise HTTPException(400, "The message is empty.")
        chat = get_chat(id, b.chat) if b.chat else store.new_chat(b.text)
        if chat["id"] in busy:
            raise HTTPException(409, "That chat is still answering.")
        messages = chat["messages"]
        if not b.retry:
            messages.append({"role": "user", "content": b.text})
            store.save_chat(id, chat)
        elif messages and messages[-1]["role"] == "assistant":
            messages.pop()
        if not messages:
            raise HTTPException(400, "There is nothing to answer.")

        def save(reply):
            messages.append(reply)
            store.save_chat(id, chat)

        busy.add(chat["id"])
        system = CHAT_PROMPT.format(name=p["name"], notes=store.notes(id))
        # Old citation numbers would mean something else next to the new parts.
        history = [{"role": m["role"], "content": re.sub(r" ?[\[【][\d,\s]+[\]】]", "", m["content"]) if m["role"] == "assistant" and m.get("cites") else m["content"]} for m in messages]
        try:
            reader = await asyncio.to_thread(files.reader, id, history)
        except BaseException:
            busy.discard(chat["id"])
            raise
        events = router.ask(choice=b.model, private=p["isPrivate"], system=system, history=history, files=reader)
        return Reply(events, chat=chat["id"], save=save, finished=lambda: busy.discard(chat["id"]))

    @app.post("/api/projects/{id}/draft")
    async def draft(id: str, b: DraftRequest):
        # Only a draft. Nothing is saved until the user presses Save.
        p = get_project(id)
        history = [*get_chat(id, b.chat)["messages"], {"role": "user", "content": "Write the updated notes now."}]
        system = NOTES_PROMPT.format(notes=store.notes(id))
        return Reply(router.ask(choice=b.model, private=p["isPrivate"], system=system, history=history))

    app.mount("/", StaticFiles(directory=PUBLIC, html=True))
    return app
