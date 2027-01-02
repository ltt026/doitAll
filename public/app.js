import { render } from './markdown.js';
import { wake } from './tower.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const s = { projects: [], project: null, chat: null, providers: [], stop: null, savedNotes: '' };

async function api(path, method = 'GET', data) {
  const res = await fetch(`/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: data && JSON.stringify(data) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The hub did not answer.');
  return res.json();
}

const remember = (k, v) => { try { v === undefined ? 0 : localStorage.setItem(k, v); return localStorage.getItem(k); } catch { return null; } };
const url = () => `projects/${s.project.id}`;
const dirty = () => $('notesText').value !== s.savedNotes;

// ---------- sidebar ----------

function drawSide() {
  $('projects').replaceChildren(...s.projects.flatMap(p => {
    const open = p.id === s.project?.id;
    const b = el('button', { onclick: () => openProject(p.id) }, el('span', { textContent: p.name }));
    if (p.isPrivate) b.append(el('small', { textContent: 'Private' }));
    if (open && !s.chat) b.setAttribute('aria-current', 'page');
    const chats = open ? s.project.chats.map(c => {
      const cb = el('button', { className: 'chat', title: c.title, onclick: () => openChat(c.id) }, el('span', { textContent: c.title }));
      if (c.id === s.chat?.id) cb.setAttribute('aria-current', 'page');
      return cb;
    }) : [];
    return [b, ...chats];
  }));
}

function drawProviders() {
  $('limits').replaceChildren(...s.providers.map(p => {
    const left = p.problem || (p.resting ? 'resting' : p.local ? 'no limit' : p.daily ? `${Math.max(0, p.daily - p.used)} left` : `${p.used} used`);
    const row = el('li', {}, el('span', { textContent: p.name }), el('span', { textContent: left }));
    if (p.daily && p.used && !p.problem) {
      const bar = el('i');
      bar.style.width = `${Math.max(0, 1 - p.used / p.daily) * 100}%`;
      row.append(el('div', { className: 'bar' }, bar));
    }
    return row;
  }));
  const pick = remember('model') || 'auto';
  const usable = s.providers.filter(p => p.models.length && (p.local || !s.project?.isPrivate));
  $('model').replaceChildren(
    el('option', { value: 'auto', textContent: s.project?.isPrivate ? 'Auto: on this Mac' : 'Auto: next free model' }),
    ...usable.map(p => el('optgroup', { label: p.name }, ...p.models.map(m =>
      el('option', { value: `${p.id}:${m.id}`, textContent: m.free ? m.id : `${m.id} (paid)` })))));
  $('model').value = pick;
  if ($('model').selectedIndex < 0) $('model').value = 'auto';
}

async function refresh() {
  const [status, projects] = await Promise.all([api('status'), api('projects')]);
  s.providers = status.providers; s.projects = projects; $('demo').hidden = !status.demo;
  if (s.project) { const p = await api(url()); s.project.chats = p.chats; }
  drawSide(); drawProviders();
}

// ---------- chat ----------

function byline(m) {
  const n = el('div', { className: 'by', textContent: `${m.provider}, ${m.model}` });
  if (m.skipped?.length) n.append(el('div', { textContent: `Skipped ${m.skipped.join('; ')}` }));
  if (m.cut) n.append(el('div', { className: 'err', textContent: 'This reply was cut short.' }));
  return n;
}

function bubble(m) {
  if (m.role === 'user') return el('div', { className: 'me', textContent: m.content });
  const n = el('div', { className: 'bot' });
  n.innerHTML = render(m.content);
  n.append(byline(m));
  return n;
}

const again = () => el('button', { className: 'ghost', textContent: 'Try again', onclick: () => ask({ retry: true }) });

function drawLog() {
  const log = $('log');
  document.body.classList.toggle('home', !s.chat);
  if (!s.project) return log.replaceChildren(el('div', { className: 'empty' }, el('b', { textContent: 'Start with a project' }), 'Each one keeps its own chats and notes.'));
  if (!s.chat) return log.replaceChildren(el('div', { className: 'empty' }, el('b', { textContent: 'New chat' }), 'Models read this project’s notes first, so you can switch between them at any time.'));
  log.replaceChildren(...s.chat.messages.map(bubble));
  if (s.chat.messages.length) (log.lastChild.querySelector('.by') || log.lastChild.appendChild(el('div', { className: 'by' }))).append(again());
  log.scrollTop = log.scrollHeight;
}

// Reads the reply as it arrives, one JSON event per line.
async function stream(path, data, onEvent) {
  s.stop = new AbortController();
  wake(true);
  $('send').textContent = 'Stop'; $('draft').disabled = true;
  try {
    const res = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal: s.stop.signal });
    if (!res.ok) throw new Error((await res.json()).error);
    onEvent({ type: 'open', chat: res.headers.get('x-chat') });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const parts = (rest + value).split('\n');
      rest = parts.pop();
      for (const p of parts) onEvent(JSON.parse(p));
    }
  } catch (e) {
    if (e.name === 'AbortError') return true;
    onEvent({ type: 'error', message: e.message });
  } finally {
    s.stop = null; wake(false); $('send').textContent = 'Send'; $('draft').disabled = !s.chat;
  }
}

async function ask({ retry = false } = {}) {
  if (s.stop) return;
  const text = $('text').value;
  if (!retry && !text.trim()) return;
  const where = s.project.id, log = $('log');
  const here = () => s.project?.id === where && live.isConnected;
  if (!s.chat) log.replaceChildren();
  document.body.classList.remove('home');
  log.querySelector('.by .ghost')?.remove();
  if (retry) { if (log.lastChild.className === 'bot') log.lastChild.remove(); }
  else { log.append(bubble({ role: 'user', content: text })); $('text').value = ''; grow(); }
  const reply = { content: '', skipped: [] };
  const live = el('div', { className: 'bot' }, el('div', { className: 'by', textContent: 'Waiting for a model' }));
  log.append(live); log.scrollTop = log.scrollHeight;
  let chatId = s.chat?.id, failed = '';
  const stopped = await stream(`projects/${where}/ask`, { chat: s.chat?.id, text, retry, model: $('model').value }, e => {
    if (e.type === 'open') chatId = e.chat;
    if (e.type === 'skip') { reply.skipped.push(`${e.provider}: ${e.why}`); live.firstChild.textContent = `${e.provider} skipped: ${e.why}`; }
    if (e.type === 'start') Object.assign(reply, e);
    if (e.type === 'error') failed = e.message;
    if (e.type === 'text') {
      const pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
      reply.content += e.text;
      live.innerHTML = render(reply.content); live.append(byline(reply));
      if (pinned) log.scrollTop = log.scrollHeight;
    }
  });
  // After Stop, give the hub a moment to save what had arrived.
  if (stopped) await new Promise(r => setTimeout(r, 300));
  if (!here()) return refresh();
  if (chatId) { s.chat = await api(`projects/${where}/chats/${chatId}`); drawLog(); $('draft').disabled = false; }
  else { live.remove(); if (!retry) $('text').value = text; }
  if (failed) {
    const n = el('div', { className: 'bot err', textContent: `No answer. ${failed}` });
    log.querySelector('.by .ghost')?.remove(); if (chatId) n.append(el('div', { className: 'by' }, again()));
    log.append(n); log.scrollTop = log.scrollHeight;
  }
  refresh();
}

// ---------- projects and notes ----------

const closeMenu = () => { $('app').classList.remove('menu'); $('menu').setAttribute('aria-expanded', false); };
const mayLeave = () => !dirty() || confirm('Leave without saving your notes?');

async function openProject(id) {
  if (!mayLeave()) return;
  s.stop?.abort();
  s.project = await api(`projects/${id}`); s.chat = null;
  remember('project', id);
  setNotes(s.project.notes);
  $('title').textContent = s.project.name; $('private').checked = s.project.isPrivate;
  document.title = `${s.project.name} · doitAll`;
  for (const n of ['privacy', 'notesBtn', 'ask', 'newChat']) $(n).hidden = false;
  closeMenu(); $('draft').disabled = true;
  drawSide(); drawProviders(); drawLog();
}

async function openChat(id) {
  s.stop?.abort();
  s.chat = await api(`${url()}/chats/${id}`);
  closeMenu(); $('draft').disabled = false;
  drawSide(); drawLog();
}

function setNotes(text) { s.savedNotes = text; $('notesText').value = text; notesChanged(); }
function notesChanged() { $('save').disabled = !dirty(); $('discard').hidden = !dirty(); }
function showNotes(on) { $('notes').hidden = !on; $('app').classList.toggle('open', on); $('notesBtn').setAttribute('aria-expanded', on); }

$('notesBtn').onclick = () => showNotes($('notes').hidden);
$('closeNotes').onclick = () => showNotes(false);
$('notesText').oninput = notesChanged;
$('discard').onclick = () => { $('notesText').value = s.savedNotes; hint(); notesChanged(); };
const hint = (t = 'Every model reads these before it answers.') => { $('notesHint').textContent = t; };
$('save').onclick = async () => {
  const notes = $('notesText').value;
  try { await api(url(), 'PUT', { notes }); s.savedNotes = notes; hint('Saved.'); notesChanged(); } catch (e) { hint(e.message); }
};
$('draft').onclick = async () => {
  if (s.stop || (dirty() && !confirm('Replace your unsaved notes with a draft?'))) return;
  const where = s.project.id, before = s.savedNotes;
  let text = '', failed = '', cut = false;
  hint('Writing a draft'); $('notesText').readOnly = true;
  await stream(`${url()}/draft`, { chat: s.chat.id, model: $('model').value }, e => {
    if (e.type === 'text') { text += e.text; if (s.project.id === where) $('notesText').value = text; }
    if (e.type === 'error') failed = e.message;
    if (e.type === 'done') cut = e.cut;
  });
  $('notesText').readOnly = false;
  if (s.project.id !== where) return;
  if (failed || !text) $('notesText').value = before;
  hint(failed ? `No draft. ${failed}` : cut ? 'This draft was cut short. Check the end before saving.' : 'This is a draft. Check it, then save.');
  notesChanged(); refresh();
};

$('private').onchange = async e => {
  const isPrivate = e.target.checked;
  if (!isPrivate && !confirm('Turn private off? Notes and past messages in this project can then be sent to online models, and free ones may use them for training.')) { e.target.checked = true; return; }
  try { await api(url(), 'PUT', { isPrivate }); s.project.isPrivate = isPrivate; await refresh(); } catch { e.target.checked = !isPrivate; }
};

// ---------- controls ----------

const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; };
$('text').oninput = grow;
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } };
$('ask').onsubmit = e => { e.preventDefault(); s.stop ? s.stop.abort() : ask(); };
$('model').onchange = e => remember('model', e.target.value);
$('menu').onclick = () => $('menu').setAttribute('aria-expanded', $('app').classList.toggle('menu'));
$('fox').onclick = $('newChat').onclick = () => s.project && openProject(s.project.id);
$('new').onclick = () => { $('create').reset(); $('dialog').showModal(); };
$('cancel').onclick = () => $('dialog').close();
$('create').onsubmit = async () => {
  const p = await api('projects', 'POST', { name: $('name').value, isPrivate: $('newPrivate').checked });
  s.projects = await api('projects');
  await openProject(p.id);
};
$('log').onclick = async e => {
  if (!e.target.matches('[data-copy]')) return;
  await navigator.clipboard.writeText(e.target.nextSibling.textContent);
  e.target.textContent = 'Copied';
};
addEventListener('beforeunload', e => { if (dirty()) e.preventDefault(); });

for (const n of ['privacy', 'notesBtn', 'ask']) $(n).hidden = true;
$('title').textContent = '';
await refresh();
const last = s.projects.find(p => p.id === remember('project')) || s.projects[0];
if (last) await openProject(last.id); else drawLog();
