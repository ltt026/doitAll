"""Chooses which model answers, keeps count of free limits, and moves on when one runs out."""

import asyncio
import json
import math
import re
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx

from .providers import Model, Provider, ProviderError
from .store import Store


def estimate(text: str) -> int:
    return math.ceil(len(text) / 3.5)


def by_version(model: Model) -> list:
    """Sorts 3.10 after 3.9."""
    return [int(p) if p.isdigit() else p for p in re.split(r"([0-9]+)", model.id.lower())]


def fit(system: str, history: list[dict], budget: int) -> tuple[list[dict], int] | None:
    """Keeps the notes and the newest messages that fit, and counts the ones left out.

    Returns None if even the last message doesn't fit.
    """
    left = budget - estimate(system)
    kept = []
    for m in reversed(history):
        left -= estimate(m["content"]) + 4
        if left < 0:
            break
        kept.insert(0, {"role": m["role"], "content": m["content"]})
    if not kept:
        return None
    return [{"role": "system", "content": system}, *kept], len(history) - len(kept)


@dataclass
class Listing:
    at: float
    models: list[Model] = field(default_factory=list)
    problem: str = ""


class Router:
    def __init__(self, providers: list[Provider], store: Store, *, allow_paid: bool = False, now: Callable[[], float] = time.time):
        self.providers = providers
        self.store = store
        self.allow_paid = allow_paid
        self.now = now
        self.listings: dict[str, Listing] = {}
        self.resting: dict[str, float] = {}

    # ---------- limits ----------

    def slot(self, p: Provider, model: str) -> str:
        return f"{p.id}:{model}" if p.per == "model" else p.id

    def day(self, p: Provider) -> str:
        return datetime.fromtimestamp(self.now(), ZoneInfo(p.zone)).date().isoformat()

    def used(self, p: Provider, model: str) -> int:
        u = self.store.usage().get(self.slot(p, model))
        return u["requests"] if u and u["day"] == self.day(p) else 0

    def count(self, p: Provider, model: str, *, requests: int = 0, tokens: int = 0) -> None:
        usage, slot, day = self.store.usage(), self.slot(p, model), self.day(p)
        u = usage.get(slot)
        if not u or u["day"] != day:
            u = {"requests": 0, "tokens": 0}
        usage[slot] = {"day": day, "requests": u["requests"] + requests, "tokens": u["tokens"] + tokens}
        self.store.save_usage(usage)

    # ---------- models ----------

    async def listing(self, p: Provider) -> Listing:
        if not p.ready:
            return Listing(0, problem="no key yet")
        saved = self.listings.get(p.id)
        if saved and self.now() - saved.at < (10 if p.local or saved.problem else 600):
            return saved
        entry = Listing(self.now())
        try:
            found = [m for m in await p.models() if m.free or self.allow_paid]
            entry.models = sorted(found, key=by_version, reverse=True)
            if not found:
                entry.problem = "no model installed" if p.id == "ollama" else "no free models listed"
        except ProviderError as e:
            entry.problem = "Ollama isn't running" if p.id == "ollama" else str(e)
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
            entry.problem = "unreadable model list"
        self.listings[p.id] = entry
        return entry

    def best(self, p: Provider, models: list[Model]) -> str | None:
        free = [m.id for m in models if m.free]
        return next((m for test in p.prefer for m in free if test(m)), None)

    async def status(self, p: Provider) -> dict:
        found = await self.listing(p)
        best = self.best(p, found.models)
        rest = self.resting.get(self.slot(p, best), 0) - self.now() if best else 0
        return {
            "id": p.id, "name": p.name, "local": p.local, "problem": found.problem, "best": best,
            "models": [{"id": m.id, "free": m.free} for m in found.models],
            "used": self.used(p, best) if best else 0, "daily": p.daily, "resting": max(0, math.ceil(rest)),
        }

    # ---------- answering ----------

    async def ask(self, *, choice: str, private: bool, system: str, history: list[dict], files=None) -> AsyncIterator[dict]:
        """Yields skip, start, text and done events. Raises ProviderError if nothing could answer.

        `files` picks the parts of the project's files that fit in a number of tokens.
        """
        auto = choice == "auto"
        want_provider, _, want_model = choice.partition(":")
        if auto:
            pool = [p for p in self.providers if p.ready and (p.local or not private)]
        else:
            pool = [p for p in self.providers if p.id == want_provider]
        if not pool:
            raise ProviderError("No model is set up.")
        reasons = []

        for p in pool:
            # Checked again here, whatever the page sent.
            if private and not p.local:
                raise ProviderError("This project is private, so only models on this Mac can answer.")
            found = await self.listing(p)
            if auto:
                model = self.best(p, found.models)
            else:
                model = next((m.id for m in found.models if m.id == want_model), None)
            full, cites, short = system, [], []
            if files and model:
                # Files get up to 60% of what's left, so the conversation still fits beside them.
                room = int((p.budget - estimate(system) - estimate(history[-1]["content"])) * 0.6)
                extra, cites, short = await asyncio.to_thread(files, room)
                full += extra
            prompt = fit(full, history, p.budget)
            why = self.blocked(p, model, found, prompt)

            if not why:
                messages, dropped = prompt
                started, tokens, cut = False, 0, False
                try:
                    self.count(p, model, requests=1)
                    async for part in p.stream(model, messages):
                        if part.text:
                            if not started:
                                started = True
                                yield {"type": "start", "provider": p.name, "model": model, "dropped": dropped, "cites": cites, "short": short}
                            yield {"type": "text", "text": part.text}
                        cut = cut or part.cut
                        tokens = part.tokens or tokens
                    self.count(p, model, tokens=tokens)
                    why = "it sent an empty reply"
                except ProviderError as e:
                    if e.status == 429:
                        self.resting[self.slot(p, model)] = self.now() + (e.retry_after or 60)
                    why, cut = str(e), True
                except (httpx.HTTPError, json.JSONDecodeError):
                    why, cut = "the connection dropped", True
                if started:
                    # Even if it broke halfway, half a reply is on screen, so don't start again with another model.
                    yield {"type": "done", "cut": cut}
                    return

            reasons.append(f"{p.name}: {why}")
            if auto:
                yield {"type": "skip", "provider": p.name, "why": why}
        raise ProviderError(". ".join(reasons) + ".")

    def blocked(self, p: Provider, model: str | None, found: Listing, prompt) -> str:
        """Why this provider can't be asked right now, or an empty string if it can."""
        if found.problem:
            return found.problem
        if not model:
            return "that model isn't available"
        if not prompt:
            return "the notes and message are too long for it"
        if p.daily and self.used(p, model) >= p.daily:
            return "today's free requests are used up"
        if self.resting.get(self.slot(p, model), 0) > self.now():
            return "resting after hitting a limit"
        return ""
