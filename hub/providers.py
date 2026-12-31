"""Talks to each model provider. Every provider offers two things: models() and stream()."""

import codecs
import json
import re
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx


class ProviderError(Exception):
    """A problem worth showing to the user, in plain words."""

    def __init__(self, message: str, status: int = 0, retry_after: float = 0):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


@dataclass
class Model:
    id: str
    free: bool = True


@dataclass
class Part:
    """One piece of a reply. Usually only one of these is set."""

    text: str = ""
    cut: bool = False
    tokens: int = 0


@dataclass
class Provider:
    id: str
    name: str
    budget: int  # the most tokens to send
    per: str = "account"  # limits are counted for the whole account, or for each model
    daily: int = 0  # 0 means there is no daily count to keep
    zone: str = "UTC"  # where the provider's day starts
    local: bool = False
    ready: bool = True
    prefer: list[Callable[[str], bool]] = field(default_factory=lambda: [lambda _: True])

    async def models(self) -> list[Model]:
        raise NotImplementedError

    def stream(self, model: str, messages: list[dict]) -> AsyncIterator[Part]:
        raise NotImplementedError


def explain(status: int) -> str:
    if status in (401, 403):
        return "the key was refused"
    if status >= 500:
        return "the service is having trouble"
    return {
        402: "needs credits",
        404: "that model isn't available",
        413: "the message was too long",
        429: "free limit reached",
    }.get(status, f"the request was refused ({status})")


def number(value, default: float = 0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


@asynccontextmanager
async def request(method: str, url: str, *, wait: float, trust_env: bool = True, **options):
    """Opens a request. `wait` is the longest silence allowed, not the longest reply."""
    timeout = httpx.Timeout(wait, connect=10)
    async with httpx.AsyncClient(timeout=timeout, trust_env=trust_env) as client:
        try:
            async with client.stream(method, url, **options) as res:
                if not res.is_success:
                    raise ProviderError(explain(res.status_code), res.status_code, number(res.headers.get("retry-after")))
                yield res
        except httpx.TimeoutException:
            raise ProviderError("took too long to answer") from None
        except httpx.ConnectError:
            raise ProviderError("couldn't connect") from None


async def lines(res: httpx.Response) -> AsyncIterator[str]:
    # httpx can split lines too, but it also splits on rare characters that may appear inside a reply.
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    rest = ""
    async for chunk in res.aiter_bytes():
        *done, rest = (rest + decoder.decode(chunk)).split("\n")
        for line in done:
            if line.strip():
                yield line.strip()
    if rest.strip():
        yield rest.strip()


@dataclass
class OpenAIStyle(Provider):
    """Gemini, Groq and OpenRouter all accept the same request format."""

    url: str = ""
    key: str = ""
    reply: int = 0  # the most tokens to ask for back, or 0 to leave it to the provider
    keep: Callable[[str], bool] = lambda _: True
    is_free: Callable[[str], bool] = lambda _: True

    def __post_init__(self):
        self.ready = bool(self.key)

    @property
    def headers(self) -> dict:
        return {"authorization": f"Bearer {self.key}"}

    async def models(self) -> list[Model]:
        async with request("GET", f"{self.url}/models", headers=self.headers, wait=10) as res:
            data = json.loads(await res.aread()).get("data") or []
        ids = [m["id"].removeprefix("models/") for m in data]
        return [Model(i, self.is_free(i)) for i in ids if self.keep(i)]

    async def stream(self, model: str, messages: list[dict]) -> AsyncIterator[Part]:
        body = {"model": model, "messages": messages, "stream": True, "stream_options": {"include_usage": True}}
        if self.reply:
            body["max_tokens"] = self.reply
        async with request("POST", f"{self.url}/chat/completions", headers=self.headers, json=body, wait=60) as res:
            async for line in lines(res):
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    return
                msg = json.loads(data)
                if error := msg.get("error"):
                    status = int(number(error.get("code") if isinstance(error, dict) else 0, 500)) or 500
                    raise ProviderError(explain(status), status)
                choice = (msg.get("choices") or [{}])[0]
                if text := (choice.get("delta") or {}).get("content"):
                    yield Part(text=text)
                if choice.get("finish_reason") == "length":
                    yield Part(cut=True)
                if usage := msg.get("usage"):
                    yield Part(tokens=usage.get("total_tokens") or 0)


@dataclass
class Ollama(Provider):
    url: str = ""
    context: int = 16_384

    def __post_init__(self):
        # Only this computer counts as local, so private projects can't be sent to another machine.
        self.local = urlsplit(self.url).hostname in ("127.0.0.1", "localhost", "::1")

    def open(self, method: str, path: str, wait: float, **options):
        # trust_env=False keeps local requests away from any proxy set on this computer.
        return request(method, self.url + path, wait=wait, trust_env=False, **options)

    async def models(self) -> list[Model]:
        async with self.open("GET", "/api/tags", 2) as res:
            found = json.loads(await res.aread()).get("models") or []
        # Ollama can also list cloud models. Those leave the computer, so they are left out.
        return [
            Model(m["name"])
            for m in found
            if not (m.get("remote_host") or m.get("remote_model") or m["name"].endswith("cloud") or "embed" in m["name"])
        ]

    async def stream(self, model: str, messages: list[dict]) -> AsyncIterator[Part]:
        # Ollama's own API, because it lets us set the context size. The default can silently drop text.
        body = {"model": model, "messages": messages, "stream": True, "options": {"num_ctx": self.context}}
        async with self.open("POST", "/api/chat", 300, json=body) as res:
            async for line in lines(res):
                msg = json.loads(line)
                if msg.get("error"):
                    raise ProviderError("the local model stopped")
                if text := (msg.get("message") or {}).get("content"):
                    yield Part(text=text)
                if msg.get("done"):
                    tokens = (msg.get("prompt_eval_count") or 0) + (msg.get("eval_count") or 0)
                    yield Part(cut=msg.get("done_reason") == "length", tokens=tokens)


def has(pattern: str) -> Callable[[str], bool]:
    return lambda model: bool(re.search(pattern, model))


def make_providers(env: dict) -> list[Provider]:
    """Auto tries them in this order. The local model comes last because it never runs out."""
    not_chat = has("embed|image|tts|live|audio|robotics|computer|omni")
    not_groq_chat = has("whisper|guard|tts|orpheus|compound")
    local_model = env.get("OLLAMA_MODEL")
    return [
        OpenAIStyle(
            "gemini", "Gemini", budget=30_000, per="model", zone="America/Los_Angeles",
            key=env.get("GEMINI_API_KEY") or "",
            url=env.get("GEMINI_URL") or "https://generativelanguage.googleapis.com/v1beta/openai",
            keep=lambda m: m.startswith(("gemini", "gemma")) and not not_chat(m),
            prefer=[lambda m: "flash" in m and not has("lite|preview|exp")(m), has("flash")],
        ),
        OpenAIStyle(
            # The free plan allows 8,000 tokens a minute, and the reply counts towards it.
            "groq", "Groq", budget=5_000, reply=2_500, per="model",
            daily=int(env.get("GROQ_DAILY") or 100),
            key=env.get("GROQ_API_KEY") or "",
            url=env.get("GROQ_URL") or "https://api.groq.com/openai/v1",
            keep=lambda m: not not_groq_chat(m),
            prefer=[has("gpt-oss-120b"), has("qwen"), has("gpt-oss")],
        ),
        OpenAIStyle(
            "openrouter", "OpenRouter", budget=20_000,
            daily=int(env.get("OPENROUTER_DAILY") or 50),
            key=env.get("OPENROUTER_API_KEY") or "",
            url=env.get("OPENROUTER_URL") or "https://openrouter.ai/api/v1",
            is_free=lambda m: m.endswith(":free"),
            prefer=[has("glm"), has("nemotron.*ultra"), has("gemma"), lambda _: True],
        ),
        Ollama(
            "ollama", "On this Mac", budget=12_288,
            url=env.get("OLLAMA_URL") or "http://127.0.0.1:11434",
            prefer=[lambda m: m == local_model, lambda m: m == "gpt-oss:20b", lambda _: True],
        ),
    ]
