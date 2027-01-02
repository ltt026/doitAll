<div align="center">

# doitAll

**One hub to do all my work, with any model. When one free limit runs out, the next model answers.**

![Server](https://img.shields.io/badge/server-Python_and_FastAPI-0b6b73?style=flat-square&labelColor=14211f)
![Runs on](https://img.shields.io/badge/runs_on-your_own_computer-0b6b73?style=flat-square&labelColor=14211f)
![License](https://img.shields.io/badge/license-MIT-7a5200?style=flat-square&labelColor=14211f)

<img src="docs/hub.jpg" alt="The start screen: projects on the left, and a message box in front of a clock tower with a tree in winter" width="860">

<img src="docs/chat.jpg" alt="A chat on a wooden background, with the projects on the left and the project's files on the right" width="860">

</div>

## Where it stands

**Version 0.2, early.** You can chat, switch models, keep project notes, ask about your files and run the demo. All of that is tested against pretend providers, **not yet with real keys**, so expect a few rough edges there.

## The idea

Every AI app keeps its own copy of what you're working on, so switching means explaining it all again. Here, the project holds the context. Its notes and chats are files on your computer, and whichever model you pick reads them first.

## What it does

| | |
|---|---|
| **Any model** | Switch between Gemini, Groq, OpenRouter and local models in the middle of a chat |
| **Free limits** | Auto counts today's requests and moves to the next provider when one runs out |
| **Shared notes** | Each project has a `context.md` that every model reads before it answers |
| **Files** | Add PDFs, Word documents, slides, text and web pages, or link a code folder. Answers link to the page, slide or lines they used |
| **Note drafts** | Turns a chat into updated notes. Nothing is saved until you press Save |
| **Private projects** | Only models on this Mac can answer. The server enforces it, not only the page |
| **No surprise bills** | Paid OpenRouter models are off by default, and Auto never picks one |

## Try the demo

You need [uv](https://docs.astral.sh/uv/), which gets the right Python and packages for you. On a Mac with Homebrew: `brew install uv`.

```sh
git clone https://github.com/lttjiong/doitAll.git
cd doitAll
uv run hub --demo
```

It uses pretend models and sample projects, needs no keys and saves nothing.

## Set up

```sh
cp .env.example .env   # then paste in the keys you want
uv run hub             # http://localhost:4141
```

Each key is optional, and the links to get them are in `.env.example`.

For local models, install [Ollama](https://ollama.com) and run `ollama pull gpt-oss:20b`. It is a 14 GB download and suits a Mac with 24 GB of memory.

## How Auto picks a model

It tries Gemini, then Groq, then OpenRouter, then the model on your computer. It skips one when:

- today's free requests are used up, or it recently refused a request over a limit
- the notes and message are too long for it
- it fails before the reply starts
- the project is private and the model is online

Each reply shows which model wrote it, and which ones were skipped and why. If a model you chose yourself fails, you see the reason instead of an answer from a different one.

## How it uses your files

Small free limits can't take a whole textbook or codebase. So for each message, the hub searches your files on your own computer and sends only the parts that match, as many as the model has room for. **Pin** sends a file every time, as far as it fits.

- **Citations:** the small numbers in an answer open the exact text it was given, and the PDF at that page. If an answer cites nothing, it says so. A citation shows where to look, not that the answer is right.
- **Linked folders** are read fresh for every message and never changed. Git's ignore rules apply.
- **Passwords and keys:** files such as `.env` and `*.pem` are never read, but a key pasted into ordinary code would be.
- **Search goes by words, not meaning.** If it misses something, use the words the file uses.
- **Not yet:** scans, handwriting and pictures.

## Good to know

- **Free means the key has no billing.** The hub can't see whether your Google or Groq account has billing turned on. Use a Google project without it.
- **Free online models may train on what you send.** New projects start private for that reason.
- **Limits are the hub's own count.** It doesn't see use of the same keys elsewhere. If a provider refuses a request, Auto moves on anyway.
- **Long chats are shortened.** Older messages are left out when a model can't fit them. The notes always go in.
- **It only runs on this computer.** Other devices on your network can't open it.

## Where things are

Projects are plain files in `data/`, which Git ignores. Back that folder up yourself.

| | |
|---|---|
| `hub/providers.py` | How to talk to each provider |
| `hub/router.py` | Which model answers, limits, and what fits |
| `hub/files.py` | A project's files and linked folder |
| `hub/extract.py` | Turning documents into text |
| `hub/search.py` | Finding the parts that match |
| `hub/store.py` | Reading and writing project files |
| `hub/app.py` | The web server and its rules |
| `hub/demo.py` | Pretend models and sample projects |
| `public/` | The page, in JavaScript. `scene.js` draws the tower, and `tower.js` runs its controls and the fox |

`uv run pytest` runs the tests against pretend providers. The server is Python with FastAPI.

## The look

You start in the live clock tower from [my website](https://lttjiong.github.io), with a plain, modern interface in the same colours on top.

- **Turn the clock:** drag the hand, or click an hour. The light follows. It has a 24-hour face with noon at the top. **Back to now** returns to the real time
- **Change the season:** the menu at the top. Your pick is remembered, and picking the real season follows the calendar again
- **The fox** sleeps until a model is working, in the browser tab too

The scene only draws on the start screen. It stops during chats, so it doesn't slow down a model running on your computer.

## What's next

[TODO.md](TODO.md) has the full plan. In order:

1. **Real keys:** send real messages through each provider and fix what differs from the tests
2. **LM Studio:** use its local models as well as Ollama's
3. **Today page:** the next step in each project, and Continue to pick up where you stopped
4. **Practice:** quizzes from your own material that bring back what you got wrong
5. **Paid plans:** Claude through Claude Code, and ChatGPT through Codex
6. **Study and research:** flashcards, reading lists, and citations only from saved sources

Connecting [Tack](https://github.com/lttjiong/tack), my to-do app, waits for its first production release.
