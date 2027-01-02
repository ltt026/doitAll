"""Finds the parts of a project's files that match a message. Runs on this computer, with no model."""

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from itertools import zip_longest

from .extract import Part

COMMON = frozenset(
    "a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my no not of on or our "
    "please should so tell that the their them then there these they this to up us was we were what when where which who why will with would you your".split()
)


def stem(word: str) -> str:
    for end in ("ing", "ed", "es", "s"):
        if word.endswith(end) and len(word) - len(end) >= 3 and not word.endswith("ss"):
            return word.removesuffix(end)
    return word.removesuffix("e") if len(word) > 4 else word


def words(text: str) -> list[str]:
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)  # so "openProject" matches "open project"
    text = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)).lower()
    found = []
    for w in re.findall(r"[a-z]+|[0-9]+|[^\W\d_a-z]+", text):
        if w.isascii():
            if w not in COMMON:
                found.append(stem(w))
        elif len(w) < 3 or unicodedata.name(w[0], "").startswith(("CYRILLIC", "GREEK", "ARABIC", "HEBREW")):
            found.append(w)
        else:
            # Chinese, Japanese and similar have no spaces, so use each pair of characters.
            found += [w[i : i + 2] for i in range(len(w) - 1)]
    return found


@dataclass
class Chunk:
    source: str  # a source's id, or "folder"
    name: str
    where: str
    text: str
    counts: Counter = field(repr=False, default_factory=Counter)

    @property
    def title(self) -> str:
        return f"{self.name}, {self.where}"


def chunks(source: str, name: str, parts: list[Part]) -> list[Chunk]:
    # The name counts as part of every chunk, so "what does lecture 3 say" finds lecture3.pdf.
    title = Counter(words(name.rsplit(".", 1)[0]) * 2)
    return [Chunk(source, name, p.where, p.text, Counter(words(f"{p.where} {p.text}")) + title) for p in parts]


def rank(found: list[Chunk], query: dict[str, float]) -> list[Chunk]:
    """Best match first, by BM25: rare words count for more, and long parts get no advantage."""
    if not found or not query:
        return []
    average = sum(c.counts.total() for c in found) / len(found)
    rare = {}
    for w in query:
        n = sum(w in c.counts for c in found)
        rare[w] = math.log(1 + (len(found) - n + 0.5) / (n + 0.5))
    scores = []
    for i, c in enumerate(found):
        length = 1.2 * (0.25 + 0.75 * c.counts.total() / average)
        score = sum(weight * rare[w] * c.counts[w] * 2.2 / (c.counts[w] + length) for w, weight in query.items() if w in c.counts)
        if score:
            scores.append((-score, i))
    scores.sort()
    return [found[i] for s, i in scores if s <= scores[0][0] * 0.2]


def query(history: list[dict]) -> dict[str, float]:
    """The last message, plus a little of the one before it so that "and the second one?" still works."""
    asked = [m["content"] for m in history if m["role"] == "user"][-2:]
    weights = dict.fromkeys(words(asked[0][:4000]), 0.3) if len(asked) > 1 else {}
    return weights | dict.fromkeys(words(asked[-1][:4000]) if asked else [], 1.0)


def openings(found: list[Chunk]) -> list[Chunk]:
    """The first part of every file, then the second of each, and so on."""
    files: dict = {}
    for c in found:
        files.setdefault((c.source, c.name), []).append(c)
    return [c for row in zip_longest(*files.values()) for c in row if c]
