// Everything is kept as plain files, so any other tool can read them too:
//   data/projects/<id>/project.json, context.md, chats/<id>.json
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const id4 = () => randomBytes(4).toString('hex');

export const starterNotes = name => `# ${name}

## Goal


## Decisions


## Where things stand


## Next

`;

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(path.join(dir, 'projects'), { recursive: true });
  }

  file(...parts) { return path.join(this.dir, ...parts); }

  write(file, text) {
    // Write to one side, then swap, so a crash never leaves half a file.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, text);
    fs.renameSync(`${file}.tmp`, file);
  }

  json(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
      if (e.code === 'ENOENT') return fallback;
      throw e;
    }
  }

  usage() { return this.json(this.file('usage.json'), {}); }
  saveUsage(u) { this.write(this.file('usage.json'), JSON.stringify(u, null, 2)); }

  projects() {
    return fs.readdirSync(this.file('projects')).filter(d => ID.test(d)).map(d => this.project(d)).filter(Boolean)
      .sort((a, b) => b.touched - a.touched);
  }

  project(id) {
    if (!ID.test(id)) return null;
    const p = this.json(this.file('projects', id, 'project.json'), null);
    return p && { ...p, id };
  }

  notes(id) {
    try { return fs.readFileSync(this.file('projects', id, 'context.md'), 'utf8'); } catch { return ''; }
  }

  createProject({ name, isPrivate }) {
    const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    let id = slug || `project-${id4()}`;
    if (fs.existsSync(this.file('projects', id))) id += `-${id4()}`;
    this.saveNotes(id, starterNotes(name));
    return this.saveProject({ id, name, isPrivate });
  }

  saveProject({ id, name, isPrivate }) {
    const p = { name, isPrivate, touched: Date.now() };
    this.write(this.file('projects', id, 'project.json'), JSON.stringify(p, null, 2));
    return { ...p, id };
  }

  saveNotes(id, text) { this.write(this.file('projects', id, 'context.md'), text); }

  chats(id) {
    const dir = this.file('projects', id, 'chats');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => this.chat(id, f.slice(0, -5))).filter(Boolean)
      .map(({ messages, ...c }) => c).sort((a, b) => b.touched - a.touched);
  }

  chat(id, chatId) {
    if (!ID.test(chatId)) return null;
    return this.json(this.file('projects', id, 'chats', `${chatId}.json`), null);
  }

  createChat(first) {
    return { id: `${Date.now().toString(36)}-${id4()}`, title: first.replace(/\s+/g, ' ').slice(0, 60), messages: [] };
  }

  saveChat(id, chat) {
    chat.touched = Date.now();
    this.write(this.file('projects', id, 'chats', `${chat.id}.json`), JSON.stringify(chat, null, 2));
  }
}
