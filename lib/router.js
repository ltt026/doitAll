// Chooses which model answers, keeps count of free limits, and moves on when one runs out.
import { ProviderError } from './providers.js';

export const estimate = text => Math.ceil(text.length / 3.5);

const byVersion = (a, b) => b.localeCompare(a, 'en', { numeric: true });

// Keeps the notes and the newest messages that fit. Returns null if even the last message doesn't.
export function fit(system, history, budget) {
  let left = budget - estimate(system);
  const kept = [];
  for (let i = history.length - 1; i >= 0; i--) {
    left -= estimate(history[i].content) + 4;
    if (left < 0) break;
    kept.unshift({ role: history[i].role, content: history[i].content });
  }
  if (!kept.length) return null;
  return { messages: [{ role: 'system', content: system }, ...kept], dropped: history.length - kept.length };
}

export class Router {
  constructor(providers, store, { allowPaid = false, now = () => Date.now() } = {}) {
    Object.assign(this, { providers, store, allowPaid, now });
    this.lists = new Map();
    this.resting = new Map();
  }

  slot(p, model) { return p.per === 'model' ? `${p.id}:${model}` : p.id; }

  day(p) { return new Intl.DateTimeFormat('en-CA', { timeZone: p.zone }).format(this.now()); }

  used(p, model) {
    const u = this.store.usage()[this.slot(p, model)];
    return u?.day === this.day(p) ? u.requests : 0;
  }

  count(p, model, { requests = 0, tokens = 0 }) {
    const all = this.store.usage(), slot = this.slot(p, model), day = this.day(p);
    const u = all[slot]?.day === day ? all[slot] : { day, requests: 0, tokens: 0 };
    all[slot] = { day, requests: u.requests + requests, tokens: u.tokens + tokens };
    this.store.saveUsage(all);
  }

  async models(p) {
    if (!p.ready) return { models: [], problem: 'no key yet' };
    const saved = this.lists.get(p.id);
    if (saved && this.now() - saved.at < (p.local || saved.problem ? 10_000 : 600_000)) return saved;
    const entry = { at: this.now(), models: [], problem: '' };
    try {
      entry.models = (await p.list()).filter(m => m.free || this.allowPaid).sort((a, b) => byVersion(a.id, b.id));
      if (!entry.models.length) entry.problem = p.id === 'ollama' ? 'no model installed' : 'no free models listed';
    } catch (e) {
      entry.problem = p.id === 'ollama' ? "Ollama isn't running" : e instanceof ProviderError ? e.message : 'unreadable model list';
    }
    this.lists.set(p.id, entry);
    return entry;
  }

  best(p, models) {
    const free = models.filter(m => m.free).map(m => m.id);
    for (const test of p.prefer) { const hit = free.find(test); if (hit) return hit; }
  }

  async status() {
    return Promise.all(this.providers.map(async p => {
      const { models, problem } = await this.models(p);
      const best = this.best(p, models);
      return {
        id: p.id, name: p.name, local: p.local, problem, models, best,
        used: best ? this.used(p, best) : 0, daily: p.daily,
        resting: best ? Math.max(0, Math.ceil(((this.resting.get(this.slot(p, best)) || 0) - this.now()) / 1000)) : 0,
      };
    }));
  }

  // Yields skip, start, text and done events. Throws a ProviderError if nothing could answer.
  async *ask({ choice = 'auto', isPrivate, system, history, signal }) {
    const auto = choice === 'auto';
    const [wantId, ...rest] = choice.split(':');
    const wantModel = rest.join(':');
    const pool = auto ? this.providers.filter(p => p.ready && (p.local || !isPrivate)) : this.providers.filter(p => p.id === wantId);
    if (!pool.length) throw new ProviderError('No model is set up.');
    const reasons = [];

    for (const p of pool) {
      // Checked again here, whatever the page sent.
      if (isPrivate && !p.local) throw new ProviderError('This project is private, so only models on this Mac can answer.');
      const { models, problem } = await this.models(p);
      const model = auto ? this.best(p, models) : models.find(m => m.id === wantModel)?.id;
      let why = problem || (!model && "that model isn't available");
      const slot = this.slot(p, model);
      const prompt = fit(system, history, p.budget);
      if (!why && !prompt) why = 'the notes and message are too long for it';
      if (!why && p.daily && this.used(p, model) >= p.daily) why = "today's free requests are used up";
      if (!why && this.resting.get(slot) > this.now()) why = 'resting after hitting a limit';

      if (!why) {
        let started = false, tokens = 0, cut = false;
        try {
          this.count(p, model, { requests: 1 });
          for await (const part of p.stream({ model, messages: prompt.messages, signal })) {
            signal?.throwIfAborted();
            if (part.text) {
              if (!started) { started = true; yield { type: 'start', provider: p.name, model, dropped: prompt.dropped }; }
              yield { type: 'text', text: part.text };
            }
            if (part.cut) cut = true;
            if (part.tokens) tokens = part.tokens;
          }
          this.count(p, model, { tokens });
          if (started) { yield { type: 'done', cut }; return; }
          why = 'it sent an empty reply';
        } catch (e) {
          if (signal?.aborted) throw e;
          if (!(e instanceof ProviderError)) e = new ProviderError('the connection dropped');
          if (e.status === 429) this.resting.set(slot, this.now() + (e.retryAfter || 60) * 1000);
          // Half a reply is already on screen, so don't start again with another model.
          if (started) { yield { type: 'done', cut: true }; return; }
          why = e.message;
        }
      }
      reasons.push(`${p.name}: ${why}`);
      if (auto) yield { type: 'skip', provider: p.name, why };
    }
    throw new ProviderError(reasons.join('. ') + '.');
  }
}
