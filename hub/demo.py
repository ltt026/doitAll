"""Pretend models and sample projects: no keys, no internet, nothing saved."""

import asyncio
import re
from dataclasses import dataclass

from .files import Files
from .providers import Model, Part, Provider, ProviderError
from .store import Store

REPLY = """This is a sample reply from the pretend **{name}** model. With a real key, this is where its answer appears.

Things to try:

- Switch the model under the message box, then ask a follow-up. The chat carries over.
- Turn **Private** on. Only models on this Mac can answer then.
- Open **Notes** and press **Draft**."""

NOVEL = """# Webnovel

## Goal
Finish the outline for the first arc.

## Decisions
- One narrator

## Next
- List the open plot threads
"""

SITE = """# Sample website

## Goal
A one-page site for a bike repair shop.

## Decisions
- Plain HTML, no framework
- Booking by phone only for now

## Where things stand
The header and price list are done.

## Next
- Opening hours section
"""


@dataclass
class Pretend(Provider):
    model: str = ""
    full: bool = False

    async def models(self):
        return [Model(self.model)]

    async def stream(self, model, messages):
        await asyncio.sleep(0.25)
        if self.full:
            raise ProviderError("free limit reached", 429, 3600)
        system = messages[0]["content"]
        reply = REPLY.format(name=self.name)
        if system.startswith("You keep the notes"):
            notes = re.search(r"<notes>\n(.*?)\n</notes>", system, re.S)[1].rstrip()
            reply = f"{notes}\n- Sample line added by the demo"
        elif found := re.search(r"^\[(\d+)\] Opening hours.*?$\n(.*?)\n", system, re.S | re.M):
            reply = f"From your files: {found[2]} [{found[1]}]\n\n{reply}"
        for word in re.split(r"(?<=\s)", reply):
            await asyncio.sleep(0.012)
            yield Part(text=word)
        yield Part(tokens=180)


def providers() -> list[Provider]:
    return [
        Pretend("gemini", "Gemini", 20_000, model="sample-flash", full=True),
        Pretend("groq", "Groq", 20_000, model="sample-120b", daily=100),
        Pretend("openrouter", "OpenRouter", 20_000, model="sample-model:free", daily=50),
        Pretend("ollama", "On this Mac", 20_000, model="sample-local:20b", local=True),
    ]


HOURS = b"""The shop is open Tuesday to Saturday, from 9:00 to 18:00.

Repairs must be dropped off before 16:00 to be ready the next day.
"""


def fill(store: Store) -> None:
    for name, private, notes in (("Webnovel", True, NOVEL), ("Sample website", False, SITE)):
        id = store.create_project(name, private)["id"]
        store.save_notes(id, notes)
    Files(store).add(id, "Opening hours.txt", HOURS)
