import io
import subprocess
import zipfile

import pytest
from conftest import says

from hub import extract, search
from hub.extract import Part, Unreadable
from hub.files import Files, secret
from hub.store import Store

pytestmark = pytest.mark.anyio


def make_pdf(*pages):
    """A tiny PDF with one line of text on each page."""
    kids = " ".join(f"{4 + i * 2} 0 R" for i in range(len(pages)))
    objects = ["<</Type/Catalog/Pages 2 0 R>>", f"<</Type/Pages/Kids[{kids}]/Count {len(pages)}>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    for i, text in enumerate(pages):
        draw = f"BT /F1 12 Tf 72 700 Td ({text}) Tj ET"
        objects += [f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents {5 + i * 2} 0 R>>", f"<</Length {len(draw)}>>stream\n{draw}\nendstream"]
    out, places = b"%PDF-1.4\n", []
    for n, o in enumerate(objects, 1):
        places.append(len(out))
        out += f"{n} 0 obj{o}endobj\n".encode()
    table = "".join(f"{p:010} 00000 n \n" for p in places)
    return out + f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n{table}trailer<</Size {len(objects) + 1}/Root 1 0 R>>\nstartxref\n{len(out)}\n%%EOF".encode()


def make_zip(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return out.getvalue()


def make_docx():
    def p(text, style=""):
        return f'<w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>'

    body = p("Before") + p("Methods", "Heading1") + p("We measured owls.")
    return make_zip({"word/document.xml": f'<w:document xmlns:w="w"><w:body>{body}</w:body></w:document>'})


def make_pptx():
    rel = '<Relationships xmlns="r">{}</Relationships>'
    one = '<Relationship Id="{}" Type="x/{}" Target="{}"/>'
    slide = '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>{}</a:t></a:r></a:p></p:sld>'
    return make_zip({
        # Shown in the opposite order to the file names.
        "ppt/presentation.xml": '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldId r:id="r2"/><p:sldId r:id="r1"/></p:presentation>',
        "ppt/_rels/presentation.xml.rels": rel.format(one.format("r1", "slide", "slides/slide1.xml") + one.format("r2", "slide", "slides/slide2.xml")),
        "ppt/slides/slide1.xml": slide.format("Shown last"),
        "ppt/slides/slide2.xml": slide.format("Shown first"),
        "ppt/slides/_rels/slide2.xml.rels": rel.format(one.format("n", "notesSlide", "../notesSlides/n.xml")),
        "ppt/notesSlides/n.xml": slide.format("Say hello"),
    })


# ---------- reading files ----------


async def test_every_kind_of_file_keeps_its_places():
    assert extract.read("a.pdf", make_pdf("Cells", "Owls hunt")) == [Part("page 1", "Cells"), Part("page 2", "Owls hunt")]
    assert [(p.where, p.text) for p in extract.read("a.docx", make_docx())] == [("the start", "Before"), ("“Methods”", "Methods\nWe measured owls.")]
    slides = extract.read("a.pptx", make_pptx())
    assert [p.where for p in slides] == ["slide 1", "slide 2"]
    assert "Shown first" in slides[0].text and "Say hello" in slides[0].text
    web = extract.read("a.html", b"<title>T</title><nav>Menu</nav><p>Top</p><h2>Owls <b>eat</b></h2><p>Mice &amp; voles</p><script>bad()</script>")
    assert [(p.where, p.text) for p in web] == [("the top", "Top"), ("“Owls eat”", "Owls eat\n\nMice & voles")]


async def test_text_keeps_its_line_numbers():
    parts = extract.read("a.py", "\n".join(f"line_{i} = {'x' * 40}" for i in range(1, 101)).encode())
    assert parts[0].where.startswith("lines 1 to ") and parts[-1].where.endswith("to 100")
    first = int(parts[1].where.split()[1])
    assert parts[1].text.startswith(f"line_{first} ")
    assert extract.read("one.txt", b"hello")[0].where == "line 1"


async def test_files_that_cannot_be_read_say_why():
    for name, data, why in (("a.pdf", b"nope", "damaged"), ("a.docx", b"nope", "damaged"), ("a.png", b"\x89PNG\0\0", "isn't a text"), ("a.pdf", make_pdf(""), "scan"), ("a.txt", b"  \n", "no text")):
        with pytest.raises(Unreadable, match=why):
            extract.read(name, data)


# ---------- finding parts ----------


async def test_search_finds_the_right_part():
    found = search.chunks("s", "lecture3.pdf", [Part("page 1", "Mitochondria make energy"), Part("page 2", "Owls hunt at night"), Part("page 3", "def openProject(id): pass")])
    best = lambda q: search.rank(found, search.query([{"role": "user", "content": q}]))[0].where  # noqa: E731
    assert best("When does an owl hunt?") == "page 2"
    assert best("where do we open a project") == "page 3"
    assert best("energy") == "page 1"


async def test_search_works_without_spaces_or_accents():
    found = search.chunks("s", "a", [Part("1", "東京の天気は晴れです"), Part("2", "大阪の料理"), Part("3", "Un résumé précis")])
    assert search.rank(found, search.query([{"role": "user", "content": "天気はどう"}]))[0].where == "1"
    assert search.rank(found, search.query([{"role": "user", "content": "resume"}]))[0].where == "3"


# ---------- a project's files ----------


async def upload(h, project, name, data):
    return await h.client.post(f"/api/projects/{project}/files", params={"name": name}, content=data, headers={"content-type": "application/octet-stream"})


async def test_an_answer_gets_the_matching_part_and_keeps_what_it_cites(start):
    async with start(gemini={"events": [says("At night [1]. Not real [9].")]}) as h:
        p = h.project()
        added = await upload(h, p, "birds.pdf", make_pdf("Cells divide", "Owls hunt at night"))
        assert added.json()["size"] == "2 pages"
        r = await h.post(f"projects/{p}/ask", {"text": "When do owls hunt?"})
        system = h.fake.calls[0].data["messages"][0]["content"]
        assert "[1] birds.pdf, page 2\nOwls hunt at night" in system and "Cells divide" not in system
        reply = h.store.chat(p, r.chat)["messages"][1]
        assert [(c["n"], c["where"]) for c in reply["cites"]] == [(1, "page 2")]
        # Old numbers are not sent again, because the next message gets new parts.
        await h.post(f"projects/{p}/ask", {"chat": r.chat, "text": "And cells?"})
        assert h.fake.calls[1].data["messages"][2]["content"] == "At night. Not real."


async def test_a_question_that_matches_nothing_still_gets_the_openings(start):
    async with start() as h:
        p = h.project()
        await upload(h, p, "a.txt", b"Alpha")
        await h.post(f"projects/{p}/ask", {"text": "please summarise"})
        assert "Alpha" in h.fake.calls[0].data["messages"][0]["content"]


async def test_files_fit_the_smallest_limit(start):
    async with start(env={"GEMINI_API_KEY": ""}) as h:
        p = h.project()
        await upload(h, p, "big.txt", b"\n\n".join(b"owl fact %d " % i + b"word " * 100 for i in range(400)))
        await h.post(f"projects/{p}/ask", {"text": "owl fact"})
        sent = h.fake.calls[0].data["messages"]
        assert sum(len(m["content"]) for m in sent) / 3.5 < 5000
        assert "[2]" in sent[0]["content"]


async def test_pinned_files_always_go_and_say_when_they_do_not_fit(tmp_path):
    files = Files(Store(tmp_path))
    p = files.store.create_project("A", True)["id"]
    rules = files.add(p, "rules.txt", b"\n\n".join(b"rule %d " % i + b"word " * 100 for i in range(50)))
    files.add(p, "owls.txt", b"Owls hunt")
    files.pin(p, rules["id"], True)
    text, cites, short = files.reader(p, [{"role": "user", "content": "owls"}])(2000)
    assert "rule 0" in text and short == ["rules.txt"]
    assert files.reader(p, [{"role": "user", "content": "owls"}])(90_000)[2] == []


async def test_private_projects_send_files_only_to_this_computer(start):
    async with start() as h:
        p = h.project(private=True)
        await upload(h, p, "a.txt", b"secret owls")
        await h.post(f"projects/{p}/ask", {"text": "owls"})
        assert h.asked == ["ollama"] and "secret owls" in h.fake.calls[0].data["messages"][0]["content"]


async def test_removing_a_file_deletes_only_the_copy(start):
    async with start() as h:
        p = h.project()
        id = (await upload(h, p, "a.pdf", make_pdf("Owls"))).json()["id"]
        shown = await h.client.get(f"/api/projects/{p}/files/{id}/original")
        assert shown.headers["content-type"] == "application/pdf" and shown.headers["x-content-type-options"] == "nosniff"
        assert (await h.client.request("DELETE", f"/api/projects/{p}/files/{id}", json={})).status_code == 200
        assert not (h.store.root / p / "sources" / id).exists()
        assert (await h.client.get(f"/api/projects/{p}/files/{id}/original")).status_code == 404


async def test_uploads_are_guarded(start):
    async with start() as h:
        p = h.project()
        bad = await h.client.post(f"/api/projects/{p}/files", params={"name": "a.txt"}, content=b"x", headers={"content-type": "application/octet-stream", "origin": "https://evil.example"})
        assert bad.status_code == 403
        # An added web page is never served back, because it could run as part of the hub.
        id = (await upload(h, p, "a.html", b"<p>Hi</p><script>1</script>")).json()["id"]
        assert (await h.client.get(f"/api/projects/{p}/files/{id}/original")).status_code == 404
        assert "scan" in (await upload(h, p, "a.pdf", make_pdf(""))).json()["error"]


# ---------- a linked folder ----------


def make_folder(tmp_path, git):
    root = tmp_path / "code"
    (root / "node_modules").mkdir(parents=True)
    (root / "src").mkdir()
    for name, text in {"src/owl.py": "def hunt(): pass", ".env": "KEY=1", "notes.md": "# Plan", "node_modules/x.js": "x", "server.pem": "x", "ignored.txt": "x", "key.txt": "-----BEGIN PRIVATE KEY-----", ".gitignore": "ignored.txt"}.items():
        (root / name).write_text(text)
    (root / "pic.png").write_bytes(b"\x89PNG\0\0")
    (root / "paper.pdf").write_bytes(make_pdf("Owls hunt"))
    (tmp_path / "outside.txt").write_text("outside")
    (root / "link.txt").symlink_to(tmp_path / "outside.txt")
    if git:
        subprocess.run(["git", "init", "-q", root], check=True)
        subprocess.run(["git", "-C", root, "add", "-f", ".env", "src/owl.py"], check=True)
    return root


@pytest.mark.parametrize("git", [True, False])
async def test_a_folder_is_read_without_clutter_or_secrets(tmp_path, git):
    files = Files(Store(tmp_path / "data"))
    p = files.store.create_project("A", True)["id"]
    root = make_folder(tmp_path, git)
    files.link(p, str(root))
    names = {f["name"] for f in files.overview(p)["folder"]["files"]}
    assert {"src/owl.py", "notes.md", "paper.pdf"} <= names
    assert not names & {".env", "server.pem", "key.txt", "node_modules/x.js", "pic.png", "link.txt"}
    assert ("ignored.txt" in names) is not git


async def test_a_folder_is_read_fresh_every_time(tmp_path):
    files = Files(Store(tmp_path / "data"))
    p = files.store.create_project("A", True)["id"]
    root = make_folder(tmp_path, False)
    files.link(p, str(root))
    asked = [{"role": "user", "content": "badger"}]
    assert "badger" not in files.reader(p, asked)(5000)[0]
    (root / "src/owl.py").write_text("def badger(): return 'a new line'")
    (root / "notes.md").unlink()
    text = files.reader(p, asked)(5000)[0]
    assert "def badger()" in text and "notes.md" not in text


async def test_folders_that_are_too_wide_are_refused(tmp_path, monkeypatch):
    files = Files(Store(tmp_path / "home" / "data"))
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    p = files.store.create_project("A", True)["id"]
    for path in ("/", str(tmp_path / "home"), str(tmp_path), "nope", str(tmp_path / "missing"), str(tmp_path / "home" / "data" / "projects")):
        with pytest.raises(Unreadable):
            files.link(p, path)


async def test_secret_names():
    assert all(secret(n) for n in (".env", ".env.local", "id_rsa", "Server.PEM", "credentials.json"))
    assert not any(secret(n) for n in (".env.example", "keyboard.py", "environment.ts", "secretary.md"))


# ---------- web pages ----------


async def test_web_pages_are_read_and_bad_addresses_explained(start):
    async with start() as h:
        p = h.project()
        h.fake.pages = {"/owls": ("text/html", b"<title>All about owls</title><h1>Owls</h1><p>They hunt</p>"), "/paper": ("application/pdf", make_pdf("Owls")), "/pic": ("image/png", b"\x89PNG")}
        base = h.fake.base
        r = (await h.client.post(f"/api/projects/{p}/pages", json={"url": f"{base}/owls"})).json()
        assert (r["name"], r["pdf"]) == ("All about owls", False)
        assert (await h.client.post(f"/api/projects/{p}/pages", json={"url": f"{base}/paper"})).json()["name"] == "paper.pdf"
        for url, why in ((f"{base}/pic", "isn't a web page"), ("file:///etc/passwd", "isn't a web address"), ("http://127.0.0.1:9/x", "couldn't be opened")):
            r = await h.client.post(f"/api/projects/{p}/pages", json={"url": url})
            assert r.status_code == 422 and why in r.json()["error"]
