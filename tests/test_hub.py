import asyncio
import json

import pytest

from hub.providers import Part, make_providers
from hub.router import fit

pytestmark = pytest.mark.anyio


async def test_auto_uses_the_first_provider_and_saves_the_chat(start):
    async with start() as h:
        p = h.project()
        r = await h.post(f"projects/{p}/ask", {"text": "hi"})
        assert r.said == "gemini café"
        call = h.fake.calls[0].data
        assert call["model"] == "gemini-3.8-flash"
        assert "## Goal" in call["messages"][0]["content"]
        assert [m["role"] for m in h.store.chat(p, r.chat)["messages"]] == ["user", "assistant"]


async def test_auto_moves_on_at_a_limit_then_waits_for_the_reset(start):
    async with start(gemini={"status": 429, "headers": {"retry-after": "30"}}) as h:
        p = h.project()
        r = await h.post(f"projects/{p}/ask", {"text": "hi"})
        assert r.said == "groq café"
        assert r.events[0]["why"] == "free limit reached"
        await h.post(f"projects/{p}/ask", {"chat": r.chat, "text": "more"})
        assert h.asked == ["gemini", "groq", "groq"]
        h.clock.now += 31
        await h.post(f"projects/{p}/ask", {"chat": r.chat, "text": "more"})
        assert h.asked[-2:] == ["gemini", "groq"]


async def test_auto_moves_on_when_the_daily_count_is_used_up(start):
    async with start(env={"GEMINI_API_KEY": "", "GROQ_DAILY": "1"}) as h:
        p = h.project()
        assert (await h.post(f"projects/{p}/ask", {"text": "1"})).said == "groq café"
        assert (await h.post(f"projects/{p}/ask", {"text": "2"})).said == "openrouter café"
        h.clock.now += 86_400
        assert (await h.post(f"projects/{p}/ask", {"text": "3"})).said == "groq café"


async def test_an_error_before_the_reply_starts_also_moves_on(start):
    async with start(gemini={"events": [{"error": {"code": 503}}]}) as h:
        assert (await h.post(f"projects/{h.project()}/ask", {"text": "hi"})).said == "groq café"


async def test_a_reply_that_breaks_halfway_is_kept_and_not_restarted(start):
    async with start(gemini={"drop": True}) as h:
        p = h.project()
        r = await h.post(f"projects/{p}/ask", {"text": "hi"})
        assert r.said == "gemini café"
        assert h.store.chat(p, r.chat)["messages"][1]["cut"] is True
        assert h.asked == ["gemini"]


async def test_stop_keeps_what_had_arrived(start):
    async with start() as h:
        p = h.project()

        async def slow(model, messages):
            for _ in range(200):
                yield Part(text="word ")
                await asyncio.sleep(0.01)

        h.router.providers[0].stream = slow
        async with h.client.stream("POST", f"/api/projects/{p}/ask", json={"text": "hi"}) as res:
            await anext(res.aiter_bytes())
        await asyncio.sleep(0.2)
        saved = h.store.chat(p, res.headers["x-chat"])["messages"][1]
        assert saved["cut"] is True and len(saved["content"]) < 200
        # The chat is free again straight away.
        assert (await h.post(f"projects/{p}/ask", {"chat": res.headers["x-chat"], "text": "x", "model": "groq:openai/gpt-oss-120b"})).said == "groq café"


async def test_stop_also_works_before_the_model_says_anything(start):
    async with start(gemini={"silent": True}) as h:
        async with h.client.stream("POST", f"/api/projects/{h.project()}/ask", json={"text": "hi"}):
            await h.until_asked()
        await asyncio.wait_for(h.fake.hung_up.wait(), 2)
        assert h.asked == ["gemini"]


async def test_one_answer_at_a_time_in_each_chat(start):
    async with start(gemini={"silent": True}) as h:
        p = h.project()
        async with h.client.stream("POST", f"/api/projects/{p}/ask", json={"text": "hi"}) as res:
            await h.until_asked()
            assert (await h.post(f"projects/{p}/ask", {"chat": res.headers["x-chat"], "text": "again"})).status == 409


async def test_a_private_project_never_reaches_an_online_model(start):
    async with start() as h:
        p = h.project(private=True)
        r = await h.post(f"projects/{p}/ask", {"text": "secret"})
        assert r.said == "local"
        forced = await h.post(f"projects/{p}/ask", {"text": "secret", "model": "groq:openai/gpt-oss-120b"})
        assert "private" in forced.events[0]["message"]
        await h.post(f"projects/{p}/draft", {"chat": r.chat})
        cloud = await h.post(f"projects/{p}/ask", {"text": "secret", "model": "ollama:big:cloud"})
        assert cloud.events[0]["type"] == "error"
        assert set(h.asked) == {"ollama"}
        assert all(c.data["model"] == "gpt-oss:20b" for c in h.fake.calls)


async def test_a_model_on_another_machine_is_not_local():
    assert make_providers({"OLLAMA_URL": "http://192.168.1.9:11434"})[-1].local is False
    assert make_providers({})[-1].local is True


async def test_new_projects_are_private_unless_told_otherwise(start):
    async with start() as h:
        assert (await h.post("projects", {"name": "A"})).events[0]["isPrivate"] is True
        assert (await h.post("projects", {"name": "  "})).status == 400


async def test_paid_models_are_refused_unless_allowed(start):
    only_openrouter = {"GEMINI_API_KEY": "", "GROQ_API_KEY": ""}
    async with start(env=only_openrouter) as h:
        r = await h.post(f"projects/{h.project()}/ask", {"text": "hi", "model": "openrouter:big/paid-model"})
        assert r.events[0]["type"] == "error" and not h.asked
    async with start(env=only_openrouter, allow_paid=True) as h:
        await h.post(f"projects/{h.project()}/ask", {"text": "hi"})
        assert h.fake.calls[0].data["model"] == "z-ai/glm-5.3:free"


async def test_drafting_notes_saves_nothing(start):
    async with start() as h:
        p = h.project()
        before = h.store.notes(p)
        r = await h.post(f"projects/{p}/ask", {"text": "hi"})
        assert (await h.post(f"projects/{p}/draft", {"chat": r.chat})).said == "gemini café"
        assert h.store.notes(p) == before


async def test_try_again_replaces_the_last_reply(start):
    async with start() as h:
        p = h.project()
        r = await h.post(f"projects/{p}/ask", {"text": "hi"})
        await h.post(f"projects/{p}/ask", {"chat": r.chat, "retry": True, "model": "groq:openai/gpt-oss-120b"})
        assert [m["content"].strip() for m in h.store.chat(p, r.chat)["messages"]] == ["hi", "groq café"]


async def test_long_chats_keep_the_notes_and_newest_messages():
    history = [{"role": "user", "content": f"{i} " * 100} for i in range(50)]
    messages, dropped = fit("notes", history, 500)
    assert messages[0]["content"] == "notes"
    assert messages[-1]["content"] == history[-1]["content"]
    assert dropped > 0
    assert fit("n" * 5000, history, 500) is None


async def test_other_websites_and_odd_paths_are_blocked(start):
    async with start() as h:
        assert (await h.post("projects", {"name": "A"}, origin="https://example.com")).status == 403
        assert (await h.post("projects", {"name": "A"}, **{"content-type": "text/plain"})).status == 403
        assert (await h.client.get("/api/projects", headers={"host": "evil.example"})).status_code == 403
        for path in ("/api/projects/..%2F..%2Fx", "/..%2Fpyproject.toml", "/..%2F.env", "/docs", "/openapi.json"):
            assert (await h.client.get(path)).status_code == 404, path
        assert h.store.project("../x") is None
        page = await h.client.get("/")
        assert page.status_code == 200 and "default-src 'self'" in page.headers["content-security-policy"]


async def test_names_in_any_language_work_and_repeats_do_not_collide(start):
    async with start() as h:
        ids = [h.store.create_project(n, True)["id"] for n in ("小説", "小説", "Site", "Site")]
        assert len(set(ids)) == 4
        assert len(h.store.projects()) == 4


async def test_files_from_the_first_version_still_open(start):
    async with start() as h:
        folder = h.store.root / "old"
        (folder / "chats").mkdir(parents=True)
        (folder / "project.json").write_text('{\n  "name": "Old",\n  "isPrivate": true,\n  "touched": 1767170000000\n}')
        chat = {"id": "mjt1-ab12cd34", "title": "hi", "messages": [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "yo", "skipped": [], "provider": "Groq", "model": "m", "cut": False}], "touched": 1}
        (folder / "chats" / "mjt1-ab12cd34.json").write_text(json.dumps(chat))
        assert (await h.client.get("/api/projects/old")).json()["chats"][0]["title"] == "hi"
        assert (await h.client.get("/api/projects/old/chats/mjt1-ab12cd34")).json() == chat


async def test_every_file_the_page_uses_is_there(start):
    async with start() as h:
        files = ["/style.css", "/app.js", "/tower.js", "/markdown.js", "/fonts/fell.woff2", "/fonts/fell-italic.woff2", "/fonts/fell-sc.woff2"]
        for season in range(4):
            files += [f"/scene/{season}-{kind}.webp" for kind in ("day", "dusk", "night", "glass")]
            files += [f"/icons/fox{season}.png", f"/icons/fox{season}z.png"]
        for file in files:
            assert (await h.client.get(file)).status_code == 200, file
