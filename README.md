<div align="center">

# Hub

**One place for my projects, with any model. When one free limit runs out, the next model answers.**

<img src="docs/hub.png" alt="Hub: projects on the left, a chat in the middle, the project's notes on the right" width="860">

</div>

## What it does

| | |
|---|---|
| **Any model** | Switch between Gemini, Groq, OpenRouter and local models in the middle of a chat |
| **Free limits** | Auto counts today's requests and moves to the next provider when one runs out |
| **Shared notes** | Each project has a `context.md` that every model reads before it answers |
| **Note drafts** | Turns a chat into updated notes. Nothing is saved until you press Save |
| **Private projects** | Only models on this Mac can answer. The server enforces it, not only the page |
| **No surprise bills** | Paid OpenRouter models are off by default, and Auto never picks one |

## Try the demo

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing else to install.

```sh
git clone https://github.com/ltt026/doitAll.git
cd doitAll
npm run demo
```

It uses pretend models and sample projects, needs no keys and saves nothing.

## Set up

```sh
cp .env.example .env   # then paste in the keys you want
npm start              # http://localhost:4141
```

Each key is optional, and the links to get them are in `.env.example`.

For local models, install [Ollama](https://ollama.com) and run `ollama pull gpt-oss:20b`. It is a 14 GB download and suits a Mac with 24 GB of memory.

## Good to know

- **Free means the key has no billing.** Hub can't see whether your Google or Groq account has billing turned on. Use a Google project without it.
- **Free online models may train on what you send.** New projects start private for that reason.
- **Limits are Hub's own count.** It doesn't see use of the same keys elsewhere. If a provider refuses a request, Auto moves on anyway.
- **Long chats are shortened.** Older messages are left out when a model can't fit them. The notes always go in.
- **It only runs on this computer.** Other devices on your network can't open it.

## Where things are

Projects are plain files in `data/`, which Git ignores. Back that folder up yourself.

| | |
|---|---|
| `lib/providers.js` | How to talk to each provider |
| `lib/router.js` | Which model answers, limits, and what fits |
| `lib/store.js` | Reading and writing project files |
| `lib/app.js` | The web server and its rules |
| `public/` | The page |

`npm test` runs the tests against pretend providers.

**Status:** new. It has been tested with pretend providers, not yet with real keys.
