import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeProviders } from '../lib/providers.js';
import { Router, fit } from '../lib/router.js';
import { Store } from '../lib/store.js';
import { createApp } from '../lib/app.js';
import { render } from '../public/markdown.js';

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

// Pretend providers on this computer, so tests never use a real key or the internet.
async function setup(t, { gemini = {}, groq = {}, allowPaid, env = {} } = {}) {
  const calls = [];
  const fake = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const who = req.url.split('/')[1], data = raw && JSON.parse(raw);
    if (req.url.endsWith('/models')) {
      const ids = { gemini: ['models/gemini-3.8-flash', 'models/gemini-4-carbon', 'models/gemini-embedding-1'], groq: ['openai/gpt-oss-120b', 'whisper-large'], openrouter: ['z-ai/glm-5.3:free', 'big/paid-model'] }[who];
      return res.end(JSON.stringify({ data: ids.map(id => ({ id })) }));
    }
    if (req.url.endsWith('/api/tags')) return res.end(JSON.stringify({ models: [{ name: 'big:cloud', remote_host: 'https://ollama.com' }, { name: 'gpt-oss:20b' }] }));
    calls.push({ who, data });
    if (who === 'ollama') { res.write('{"message":{"content":"local"}}\n'); return res.end('{"done":true,"eval_count":2}\n'); }
    const plan = { gemini, groq }[who] || {};
    if (plan.status) { res.writeHead(plan.status, plan.headers); return res.end(); }
    const sse = Buffer.from((plan.events || [{ choices: [{ delta: { content: `${who} café` } }] }]).map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + (plan.drop ? '' : 'data: [DONE]\n\n'));
    // One byte at a time, to check that split lines and split letters survive.
    for (const b of sse) res.write(Buffer.from([b]));
    plan.drop ? setTimeout(() => res.destroy(), 30) : res.end();
  });
  const base = `http://127.0.0.1:${await listen(fake)}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-test-'));
  const store = new Store(dir);
  const providers = makeProviders({
    GEMINI_API_KEY: 'k', GROQ_API_KEY: 'k', OPENROUTER_API_KEY: 'k',
    GEMINI_URL: `${base}/gemini`, GROQ_URL: `${base}/groq`, OPENROUTER_URL: `${base}/openrouter`, OLLAMA_URL: `${base}/ollama`, ...env,
  });
  const clock = { now: Date.now() };
  const router = new Router(providers, store, { allowPaid, now: () => clock.now });
  const app = createApp({ store, router });
  const port = await listen(app);
  t.after(() => { app.closeAllConnections(); app.close(); fake.closeAllConnections(); fake.close(); fs.rmSync(dir, { recursive: true }); });
  const post = async (p, data, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
    const body = await res.text();
    return { status: res.status, chat: res.headers.get('x-chat'), events: body.trim().split('\n').map(l => JSON.parse(l)) };
  };
  return { store, router, calls, post, port, clock };
}
const said = r => r.events.filter(e => e.type === 'text').map(e => e.text).join('');

test('Auto uses the first provider, and the chat is saved', async t => {
  const h = await setup(t);
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  const r = await h.post(`projects/${p.id}/ask`, { text: 'hi' });
  assert.equal(said(r), 'gemini café');
  assert.equal(h.calls[0].data.model, 'gemini-3.8-flash');
  assert.match(h.calls[0].data.messages[0].content, /## Goal/);
  assert.deepEqual(h.store.chat(p.id, r.chat).messages.map(m => m.role), ['user', 'assistant']);
});

test('Auto moves on at a limit, then leaves that provider alone until it resets', async t => {
  const h = await setup(t, { gemini: { status: 429, headers: { 'retry-after': '30' } } });
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  const r = await h.post(`projects/${p.id}/ask`, { text: 'hi' });
  assert.equal(said(r), 'groq café');
  assert.equal(r.events[0].why, 'free limit reached');
  await h.post(`projects/${p.id}/ask`, { chat: r.chat, text: 'more' });
  assert.deepEqual(h.calls.map(c => c.who), ['gemini', 'groq', 'groq']);
  h.clock.now += 31_000;
  await h.post(`projects/${p.id}/ask`, { chat: r.chat, text: 'more' });
  assert.equal(h.calls.at(-2).who, 'gemini');
});

test('Auto moves on when the daily count is used up, and starts again the next day', async t => {
  const h = await setup(t, { env: { GEMINI_API_KEY: '', GROQ_DAILY: '1' } });
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  assert.equal(said(await h.post(`projects/${p.id}/ask`, { text: '1' })), 'groq café');
  assert.equal(said(await h.post(`projects/${p.id}/ask`, { text: '2' })), 'openrouter café');
  h.clock.now += 86_400_000;
  assert.equal(said(await h.post(`projects/${p.id}/ask`, { text: '3' })), 'groq café');
});

test('An error inside a reply that has not started also moves on', async t => {
  const h = await setup(t, { gemini: { events: [{ error: { code: 503 } }] } });
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  assert.equal(said(await h.post(`projects/${p.id}/ask`, { text: 'hi' })), 'groq café');
});

test('A reply that breaks halfway is kept and marked, not restarted', async t => {
  const h = await setup(t, { gemini: { drop: true } });
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  const r = await h.post(`projects/${p.id}/ask`, { text: 'hi' });
  assert.equal(said(r), 'gemini café');
  assert.equal(h.store.chat(p.id, r.chat).messages[1].cut, true);
  assert.equal(h.calls.length, 1);
});

test('Stop keeps what had arrived and ends the request', async t => {
  const h = await setup(t);
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  h.router.providers[0].stream = async function* () { for (let i = 0; i < 200; i++) { yield { text: 'word ' }; await new Promise(r => setTimeout(r, 10)); } };
  const stop = new AbortController();
  const res = await fetch(`http://127.0.0.1:${h.port}/api/projects/${p.id}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"hi"}', signal: stop.signal });
  await res.body.getReader().read();
  stop.abort();
  await new Promise(r => setTimeout(r, 150));
  const saved = h.store.chat(p.id, res.headers.get('x-chat')).messages[1];
  assert.equal(saved.cut, true);
  assert.ok(saved.content.length < 200);
});

test('A private project never reaches an online model', async t => {
  const h = await setup(t);
  const p = h.store.createProject({ name: 'Novel', isPrivate: true });
  const r = await h.post(`projects/${p.id}/ask`, { text: 'secret' });
  assert.equal(said(r), 'local');
  const forced = await h.post(`projects/${p.id}/ask`, { text: 'secret', model: 'groq:openai/gpt-oss-120b' });
  assert.match(forced.events[0].message, /private/);
  await h.post(`projects/${p.id}/draft`, { chat: r.chat });
  const cloud = await h.post(`projects/${p.id}/ask`, { text: 'secret', model: 'ollama:big:cloud' });
  assert.equal(cloud.events[0].type, 'error');
  assert.deepEqual([...new Set(h.calls.map(c => c.who))], ['ollama']);
  assert.ok(h.calls.every(c => c.data.model === 'gpt-oss:20b'));
});

test('A model on another machine does not count as local', () => {
  assert.equal(makeProviders({ OLLAMA_URL: 'http://192.168.1.9:11434' }).at(-1).local, false);
});

test('New projects are private unless told otherwise', async t => {
  const h = await setup(t);
  assert.equal((await h.post('projects', { name: 'A' })).events[0].isPrivate, true);
});

test('Paid models are refused unless allowed, and Auto never picks one', async t => {
  const h = await setup(t, { env: { GEMINI_API_KEY: '', GROQ_API_KEY: '' } });
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  const r = await h.post(`projects/${p.id}/ask`, { text: 'hi', model: 'openrouter:big/paid-model' });
  assert.equal(r.events[0].type, 'error');
  assert.equal(h.calls.length, 0);
  const paid = await setup(t, { allowPaid: true, env: { GEMINI_API_KEY: '', GROQ_API_KEY: '' } });
  const q = paid.store.createProject({ name: 'Site', isPrivate: false });
  await paid.post(`projects/${q.id}/ask`, { text: 'hi' });
  assert.equal(paid.calls[0].data.model, 'z-ai/glm-5.3:free');
});

test('Drafting notes saves nothing', async t => {
  const h = await setup(t);
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  const before = h.store.notes(p.id);
  const r = await h.post(`projects/${p.id}/ask`, { text: 'hi' });
  assert.equal(said(await h.post(`projects/${p.id}/draft`, { chat: r.chat })), 'gemini café');
  assert.equal(h.store.notes(p.id), before);
});

test('Try again replaces the last reply', async t => {
  const h = await setup(t);
  const p = h.store.createProject({ name: 'Site', isPrivate: false });
  const r = await h.post(`projects/${p.id}/ask`, { text: 'hi' });
  await h.post(`projects/${p.id}/ask`, { chat: r.chat, retry: true, model: 'groq:openai/gpt-oss-120b' });
  assert.deepEqual(h.store.chat(p.id, r.chat).messages.map(m => m.content), ['hi', 'groq café']);
});

test('Long chats keep the notes and the newest messages', () => {
  const history = Array.from({ length: 50 }, (_, i) => ({ role: 'user', content: `${i} `.repeat(100) }));
  const f = fit('notes', history, 500);
  assert.equal(f.messages[0].content, 'notes');
  assert.equal(f.messages.at(-1).content, history.at(-1).content);
  assert.ok(f.dropped > 0);
  assert.equal(fit('n'.repeat(5000), history, 500), null);
});

test('Other websites and odd paths are blocked', async t => {
  const h = await setup(t);
  assert.equal((await h.post('projects', { name: 'A' }, { origin: 'https://example.com' })).status, 403);
  assert.equal((await h.post('projects', { name: 'A' }, { 'content-type': 'text/plain' })).status, 403);
  const status = await new Promise(r => http.get({ port: h.port, host: '127.0.0.1', path: '/api/projects', headers: { host: 'evil.example' } }, x => r(x.statusCode)));
  assert.equal(status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${h.port}/api/projects/..%2F..%2Fx`)).status, 404);
  assert.equal(h.store.project('../x'), null);
});

test('Names in any language work, and repeats do not collide', async t => {
  const h = await setup(t);
  const ids = ['小説', '小説', 'Site', 'Site'].map(name => h.store.createProject({ name, isPrivate: true }).id);
  assert.equal(new Set(ids).size, 4);
});

test('A reply cannot add its own HTML', () => {
  const html = render('<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.y/"onclick=1)\n```\n<script>\n```');
  assert.doesNotMatch(html, /<img|<script|href="javascript|"onclick/);
  assert.match(render('**a** `b`\n\n1. x\n2. y'), /<strong>a<\/strong> <code>b<\/code>.*<ol start="1"><li>x/);
});
