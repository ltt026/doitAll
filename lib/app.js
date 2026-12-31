// The web server: the page, and the small API behind it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ProviderError } from './providers.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
const FILES = {
  '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'],
  '/markdown.js': ['markdown.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
};

class Bad extends Error { constructor(status, message) { super(message); this.status = status; } }

async function body(req) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const c of req) { raw += c; if (raw.length > 2_000_000) throw new Bad(413, 'That is too long.'); }
  try { return JSON.parse(raw || '{}'); } catch { throw new Bad(400, 'That request could not be read.'); }
}

const text = (v, max, what) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Bad(400, `${what} is empty or too long.`);
  return v;
};

const chatPrompt = (p, notes) => `You are helping with the project "${p.name}". Use the notes below as the background. If something isn't in the notes or the conversation, say so instead of guessing.

<notes>
${notes}
</notes>`;

const notesPrompt = notes => `You keep the notes for a project up to date. Below are the current notes. Using the conversation that follows, write the full updated notes in Markdown. Keep the same headings. Keep everything that is still true. Add only what the user said or decided, not suggestions they did not accept. Be brief. Reply with the notes only.

<notes>
${notes}
</notes>`;

export function createApp({ store, router, demo = false }) {
  // One reply at a time in each chat, so two answers can't overwrite each other.
  const busy = new Set();

  async function streamed(req, res, options, onEnd) {
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
    const send = e => { if (!res.destroyed) res.write(JSON.stringify(e) + '\n'); };
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    const reply = { role: 'assistant', content: '', skipped: [] };
    let last = null;
    try {
      for await (const e of router.ask({ ...options, signal: stop.signal })) {
        if (e.type === 'skip') reply.skipped.push(`${e.provider}: ${e.why}`);
        if (e.type === 'start') Object.assign(reply, { provider: e.provider, model: e.model });
        if (e.type === 'text') reply.content += e.text;
        if (e.type === 'done') { reply.cut = e.cut; last = e; } else send(e);
      }
    } catch (e) {
      if (stop.signal.aborted) reply.cut = true;
      else {
        if (!(e instanceof ProviderError)) console.error(e);
        last = { type: 'error', message: e instanceof ProviderError ? e.message : 'Something went wrong in the hub.' };
      }
    }
    // Save before the last event, so the page can reload the chat as soon as it sees it.
    if (reply.content) onEnd?.(reply);
    if (last) send(last);
    res.end();
  }

  async function api(req, res, url) {
    const [, , kind, id, sub, chatId] = url.pathname.split('/');
    const send = data => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
    const route = `${req.method} ${kind}${id ? '/:id' : ''}${sub ? `/${sub}` : ''}${chatId ? '/:chat' : ''}`;

    if (route === 'GET status') return send({ demo, providers: await router.status() });
    if (route === 'GET projects') return send(store.projects());
    if (route === 'POST projects') {
      const b = await body(req);
      // Private unless the page clearly says otherwise.
      return send(store.createProject({ name: text(b.name, 80, 'The name').trim(), isPrivate: b.isPrivate !== false }));
    }

    const project = id && store.project(id);
    if (!project) throw new Bad(404, 'Not found.');
    if (route === 'GET projects/:id') return send({ ...project, notes: store.notes(id), chats: store.chats(id) });
    if (route === 'PUT projects/:id') {
      const b = await body(req);
      if (typeof b.notes === 'string') store.saveNotes(id, b.notes);
      return send(store.saveProject({
        id,
        name: b.name === undefined ? project.name : text(b.name, 80, 'The name').trim(),
        isPrivate: typeof b.isPrivate === 'boolean' ? b.isPrivate : project.isPrivate,
      }));
    }
    if (route === 'GET projects/:id/chats/:chat') {
      const chat = store.chat(id, chatId);
      if (!chat) throw new Bad(404, 'Not found.');
      return send(chat);
    }
    if (route === 'POST projects/:id/ask') {
      const b = await body(req);
      const chat = b.chat ? store.chat(id, b.chat) : store.createChat(text(b.text, 200_000, 'The message'));
      if (!chat) throw new Bad(404, 'Not found.');
      if (busy.has(chat.id)) throw new Bad(409, 'That chat is still answering.');
      if (b.retry) { if (chat.messages.at(-1)?.role === 'assistant') chat.messages.pop(); }
      else chat.messages.push({ role: 'user', content: text(b.text, 200_000, 'The message') });
      if (!chat.messages.length) throw new Bad(400, 'There is nothing to answer.');
      if (!b.retry) store.saveChat(id, chat);
      busy.add(chat.id);
      res.setHeader('x-chat', chat.id);
      try {
        await streamed(req, res, {
          choice: String(b.model || 'auto'), isPrivate: project.isPrivate,
          system: chatPrompt(project, store.notes(id)), history: chat.messages,
        }, reply => { chat.messages.push(reply); store.saveChat(id, chat); });
      } finally { busy.delete(chat.id); }
      return;
    }
    if (route === 'POST projects/:id/draft') {
      // Only a draft. Nothing is saved until the user presses Save.
      const b = await body(req);
      const chat = store.chat(id, String(b.chat));
      if (!chat) throw new Bad(404, 'Not found.');
      return streamed(req, res, {
        choice: String(b.model || 'auto'), isPrivate: project.isPrivate, system: notesPrompt(store.notes(id)),
        history: [...chat.messages, { role: 'user', content: 'Write the updated notes now.' }],
      });
    }
    throw new Bad(404, 'Not found.');
  }

  return http.createServer(async (req, res) => {
    try {
      // Other websites must not be able to reach the hub through your browser.
      const host = (req.headers.host || '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1'].includes(host)) throw new Bad(403, 'Open the hub at localhost.');
      if (req.method !== 'GET' && (req.headers['content-type'] !== 'application/json'
        || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`))) throw new Bad(403, 'Blocked.');
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      const hit = req.method === 'GET' && FILES[url.pathname];
      if (!hit) throw new Bad(404, 'Not found.');
      res.writeHead(200, {
        'content-type': `${hit[1]}; charset=utf-8`, 'cache-control': 'no-cache',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
      });
      res.end(fs.readFileSync(path.join(PUBLIC, hit[0])));
    } catch (e) {
      if (!(e instanceof Bad)) console.error(e);
      if (res.headersSent) return res.end();
      res.writeHead(e.status || 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e instanceof Bad ? e.message : 'Something went wrong in the hub.' }));
    }
  });
}
