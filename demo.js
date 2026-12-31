// The hub with pretend models and sample projects: no keys, no internet, nothing saved.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProviderError } from './lib/providers.js';
import { Router } from './lib/router.js';
import { Store } from './lib/store.js';
import { createApp } from './lib/app.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const REPLY = name => `This is a sample reply from the pretend **${name}** model. With a real key, this is where its answer appears.

Things to try:

- Switch the model under the message box, then ask a follow-up. The chat carries over.
- Turn **Private** on. Only models on this Mac can answer then.
- Press **Draft from this chat** in the notes.`;

const fake = (id, name, model, { local = false, daily = 0, full = false } = {}) => ({
  id, name, local, daily, budget: 20_000, per: 'account', zone: 'UTC', ready: true, prefer: [() => true],
  list: async () => [{ id: model, free: true }],
  async *stream({ messages }) {
    await wait(250);
    if (full) throw new ProviderError('free limit reached', { status: 429, retryAfter: 3600 });
    const drafting = messages[0].content.startsWith('You keep the notes');
    const notes = messages[0].content.match(/<notes>\n([\s\S]*?)\n<\/notes>/)?.[1].trimEnd();
    for (const w of (drafting ? `${notes}\n- Sample line added by the demo` : REPLY(name)).split(/(?<=\s)/)) { await wait(12); yield { text: w }; }
    yield { tokens: 180 };
  },
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-demo-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit());

const store = new Store(dir);
const novel = store.createProject({ name: 'Webnovel', isPrivate: true });
store.saveNotes(novel.id, '# Webnovel\n\n## Goal\nFinish the outline for the first arc.\n\n## Decisions\n- One narrator\n\n## Next\n- List the open plot threads\n');
await wait(5);
const site = store.createProject({ name: 'Sample website', isPrivate: false });
store.saveNotes(site.id, '# Sample website\n\n## Goal\nA one-page site for a bike repair shop.\n\n## Decisions\n- Plain HTML, no framework\n- Booking by phone only for now\n\n## Where things stand\nThe header and price list are done.\n\n## Next\n- Opening hours section\n');

const router = new Router([
  fake('gemini', 'Gemini', 'sample-flash', { full: true }),
  fake('groq', 'Groq', 'sample-120b', { daily: 100 }),
  fake('openrouter', 'OpenRouter', 'sample-model:free', { daily: 50 }),
  fake('ollama', 'On this Mac', 'sample-local:20b', { local: true }),
], store);
const port = Number(process.env.PORT) || 4142;
createApp({ store, router, demo: true }).listen(port, '127.0.0.1', () => console.log(`Demo is at http://localhost:${port}`));
