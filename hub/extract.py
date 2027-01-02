"""Turns a file into text, and remembers where each part came from: a page, a slide, a heading or lines."""

import io
import posixpath
import re
import zipfile
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import PurePath
from xml.etree import ElementTree

from pypdf import PdfReader
from pypdf.errors import PyPdfError

CHUNK = 1400  # characters, about 400 tokens: small enough that several fit the smallest free limit
DOCUMENTS = {".pdf", ".docx", ".pptx", ".html", ".htm"}
BIG = 100_000_000  # the most one part of a zipped document may unpack to


class Unreadable(Exception):
    """Why a file can't be used, in words for the user."""


@dataclass
class Part:
    where: str
    text: str


def read(name: str, data: bytes) -> list[Part]:
    kind = PurePath(name).suffix.lower()
    if kind in DOCUMENTS:
        reader = {".pdf": pdf, ".docx": docx, ".pptx": pptx}.get(kind, page)
        try:
            pages = reader(data)
        except Unreadable:
            raise
        except (PyPdfError, zipfile.BadZipFile, ElementTree.ParseError, KeyError, ValueError, RecursionError, NotImplementedError):
            raise Unreadable("This file is damaged, or isn't really the type its name says.") from None
        parts = [Part(p.where, piece) for p in pages for piece in split(tidy(p.text))]
    else:
        parts = plain(data)
    if not parts:
        scan = " It may be a scan or handwriting, which can't be read yet." if kind == ".pdf" else ""
        raise Unreadable("There is no text in this file." + scan)
    return parts


# ---------- each kind of file ----------


def plain(data: bytes) -> list[Part]:
    if b"\0" in data[:8000]:
        raise Unreadable("This isn't a text file, PDF, Word document, slide deck or web page.")
    try:
        lines = data.decode("utf-8-sig").splitlines()
    except UnicodeDecodeError:
        raise Unreadable("The text in this file can't be read. Save it as UTF-8 and try again.") from None
    parts, start, size = [], 0, 0
    for i, line in enumerate(lines + [""]):
        # A blank line is a good place to stop once a part is nearly full.
        full = size + len(line) > CHUNK or (size > CHUNK * 0.7 and not line.strip())
        if i > start and (full or i == len(lines)):
            text = "\n".join(lines[start:i])
            if text.strip():
                where = f"line {i}" if i == start + 1 else f"lines {start + 1} to {i}"
                parts += [Part(where, text[j : j + CHUNK * 2]) for j in range(0, len(text), CHUNK * 2)]
            start, size = i, 0
        size += len(line) + 1
    return parts


def pdf(data: bytes) -> list[Part]:
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise Unreadable("This PDF has a password. Save a copy without one and add that.")
    return [Part(f"page {n}", p.extract_text() or "") for n, p in enumerate(reader.pages, 1)]


def tag(el) -> str:
    return el.tag.rsplit("}", 1)[-1]


def attribute(el, name: str) -> str:
    return next((v for k, v in el.attrib.items() if k.rsplit("}", 1)[-1] == name), "")


class Zipped:
    """The XML files inside a Word document or slide deck."""

    def __init__(self, data: bytes):
        self.zip = zipfile.ZipFile(io.BytesIO(data))

    def xml(self, path: str):
        if self.zip.getinfo(path).file_size > BIG:
            raise Unreadable("This file is too big to open.")
        return ElementTree.fromstring(self.zip.read(path))

    def links(self, path: str) -> dict[str, tuple[str, str]]:
        """What a file points to: link id -> (kind of link, path)."""
        folder, name = posixpath.split(path)
        rels = f"{folder}/_rels/{name}.rels"
        if rels not in self.zip.namelist():
            return {}
        return {
            attribute(r, "Id"): (attribute(r, "Type").rsplit("/", 1)[-1], posixpath.normpath(posixpath.join(folder, attribute(r, "Target"))).lstrip("/"))
            for r in self.xml(rels)
        }


def paragraphs(root):
    """Each paragraph's element and text. Word and PowerPoint both use p for paragraphs and t for text."""
    for p in root.iter():
        if tag(p) == "p":
            yield p, "".join(t.text or "" if tag(t) == "t" else "\t" if tag(t) == "tab" else "" for t in p.iter())


def docx(data: bytes) -> list[Part]:
    parts = [Part("the start", "")]
    for p, text in paragraphs(Zipped(data).xml("word/document.xml")):
        style = next((attribute(s, "val") for s in p.iter() if tag(s) == "pStyle"), "")
        if style.lower().startswith(("heading", "title")) and text.strip():
            parts.append(Part(f"“{text.strip()[:80]}”", ""))
        parts[-1].text += text + "\n"
    return parts


def pptx(data: bytes) -> list[Part]:
    z = Zipped(data)
    links = z.links("ppt/presentation.xml")
    # The slide files aren't always numbered in the order they are shown.
    order = [links[v][1] for s in z.xml("ppt/presentation.xml").iter() if tag(s) == "sldId" for v in s.attrib.values() if v in links]
    parts = []
    for n, path in enumerate(order, 1):
        text = "\n".join(t for _, t in paragraphs(z.xml(path)))
        for kind, target in z.links(path).values():
            if kind == "notesSlide":
                text += "\n\nSpeaker notes:\n" + "\n".join(t for _, t in paragraphs(z.xml(target)))
        parts.append(Part(f"slide {n}", text))
    return parts


class Page(HTMLParser):
    SKIP = {"script", "style", "noscript", "template", "svg", "nav", "footer", "aside", "form", "button"}
    BLOCK = {"p", "div", "li", "tr", "br", "section", "article", "pre", "blockquote", "table", "ul", "ol", "dt", "dd"}
    HEADINGS = {"h1", "h2", "h3", "h4"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.title, self.skipping, self.inside = [Part("the top", "")], "", [], ""

    def handle_starttag(self, name, attrs):
        if name in self.SKIP:
            self.skipping.append(name)
        elif name in self.HEADINGS and not self.skipping:
            self.parts.append(Part("", ""))
            self.inside = name
        elif name == "title" and not self.title:
            self.inside = name
        elif name in self.BLOCK:
            self.parts[-1].text += "\n"

    def handle_endtag(self, name):
        if name in self.skipping:
            # Forgets anything left open inside it, so one missing tag can't hide the rest of the page.
            del self.skipping[self.skipping.index(name) :]
        elif name == self.inside:
            self.inside = ""
            if name in self.HEADINGS:
                self.parts[-1].where = f"“{' '.join(self.parts[-1].text.split())[:80]}”"
                self.parts[-1].text += "\n"

    def handle_data(self, text):
        if self.inside == "title":
            self.title += text
        elif not self.skipping:
            self.parts[-1].text += text


def parse_page(data: bytes) -> Page:
    found = re.search(rb"charset=[\"']?([\w-]+)", data[:3000], re.I)
    try:
        text = data.decode(found[1].decode() if found else "utf-8", "replace")
    except LookupError:
        text = data.decode("utf-8", "replace")
    p = Page()
    p.feed(text)
    p.close()
    return p


def page(data: bytes) -> list[Part]:
    return [Part(p.where or "the page", p.text) for p in parse_page(data).parts]


# ---------- tidying and splitting ----------


def tidy(text: str) -> str:
    text = re.sub(r"(?<=[a-z])-\n(?=[a-z])", "", text.replace("\r", "").replace("\0", ""))  # words broken at a line end
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    return re.sub(r" ?\n ?(\n ?)+", "\n\n", text).strip()


def split(text: str) -> list[str]:
    """Cuts long text at the best break near the limit: a paragraph, then a line, a sentence or a word."""
    pieces = []
    while len(text) > CHUNK:
        window = text[:CHUNK]
        cut = next((i + len(b) for b in ("\n\n", "\n", ". ", " ") if (i := window.rfind(b)) > CHUNK // 2), CHUNK)
        pieces.append(text[:cut].strip())
        text = text[cut:]
    return [p for p in (*pieces, text.strip()) if p]
