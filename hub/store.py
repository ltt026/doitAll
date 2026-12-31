"""Everything is kept as plain files, so any other tool can read them too:

data/projects/<id>/project.json, context.md, chats/<id>.json
"""

import json
import os
import re
import secrets
import time
import unicodedata
from pathlib import Path

ID = re.compile(r"[a-z0-9][a-z0-9-]{0,59}")

STARTER = """# {name}

## Goal


## Decisions


## Where things stand


## Next

"""


def now_ms() -> int:
    return int(time.time() * 1000)


def write(file: Path, text: str) -> None:
    # Write to one side, then swap, so a crash never leaves half a file.
    file.parent.mkdir(parents=True, exist_ok=True)
    side = file.with_name(file.name + ".tmp")
    side.write_text(text, encoding="utf-8", newline="")
    os.replace(side, file)


def write_json(file: Path, data) -> None:
    write(file, json.dumps(data, indent=2, ensure_ascii=False))


def read_json(file: Path, default=None):
    try:
        return json.loads(file.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


class Store:
    def __init__(self, folder: Path | str):
        self.folder = Path(folder)
        self.root = self.folder / "projects"
        self.root.mkdir(parents=True, exist_ok=True)

    def usage(self) -> dict:
        return read_json(self.folder / "usage.json", {})

    def save_usage(self, usage: dict) -> None:
        write_json(self.folder / "usage.json", usage)

    # ---------- projects ----------

    def projects(self) -> list[dict]:
        found = [self.project(d.name) for d in self.root.iterdir()]
        return sorted(filter(None, found), key=lambda p: p["touched"], reverse=True)

    def project(self, id: str) -> dict | None:
        if not ID.fullmatch(id):
            return None
        p = read_json(self.root / id / "project.json") if (self.root / id).is_dir() else None
        return p and {**p, "id": id}

    def create_project(self, name: str, private: bool) -> dict:
        plain = unicodedata.normalize("NFKD", name.lower())
        id = re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:40].strip("-") or f"project-{secrets.token_hex(4)}"
        if (self.root / id).exists():
            id += f"-{secrets.token_hex(4)}"
        self.save_notes(id, STARTER.format(name=name))
        return self.save_project(id, name, private)

    def save_project(self, id: str, name: str, private: bool) -> dict:
        p = {"name": name, "isPrivate": private, "touched": now_ms()}
        write_json(self.root / id / "project.json", p)
        return {**p, "id": id}

    def notes(self, id: str) -> str:
        try:
            return (self.root / id / "context.md").read_text(encoding="utf-8")
        except FileNotFoundError:
            return ""

    def save_notes(self, id: str, text: str) -> None:
        write(self.root / id / "context.md", text)

    # ---------- chats ----------

    def chats(self, id: str) -> list[dict]:
        """Every chat in a project, newest first, without the messages."""
        found = filter(None, (self.chat(id, f.stem) for f in (self.root / id / "chats").glob("*.json")))
        slim = [{k: v for k, v in c.items() if k != "messages"} for c in found]
        return sorted(slim, key=lambda c: c["touched"], reverse=True)

    def chat(self, id: str, chat_id: str) -> dict | None:
        return read_json(self.root / id / "chats" / f"{chat_id}.json") if ID.fullmatch(chat_id) else None

    def new_chat(self, first: str) -> dict:
        title = " ".join(first.split())[:60]
        return {"id": f"{now_ms():x}-{secrets.token_hex(4)}", "title": title, "messages": []}

    def save_chat(self, id: str, chat: dict) -> None:
        chat["touched"] = now_ms()
        write_json(self.root / id / "chats" / f"{chat['id']}.json", chat)
