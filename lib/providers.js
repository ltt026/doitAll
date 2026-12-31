// Talks to each model provider. Every provider offers two things: list() and stream().

export class ProviderError extends Error {
  constructor(message, { status = 0, retryAfter = 0 } = {}) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const isLoopback = url => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);

function explain(status) {
  if (status === 401 || status === 403) return 'the key was refused';
  if (status === 404) return "that model isn't available";
  if (status === 413) return 'the message was too long';
  if (status === 429) return 'free limit reached';
  if (status === 402) return 'needs credits';
  if (status >= 500) return 'the service is having trouble';
  return `the request was refused (${status})`;
}

async function request(url, options, signal, wait) {
  // The timer covers only the wait for a first response, not the whole reply.
  const timer = new AbortController();
  const t = setTimeout(() => timer.abort(), wait);
  let res;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.any([timer.signal, ...(signal ? [signal] : [])]) });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ProviderError(timer.signal.aborted ? 'took too long to answer' : "couldn't connect");
  } finally {
    clearTimeout(t);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new ProviderError(explain(res.status), { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || 0 });
  }
  return res;
}

async function* lines(body) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true });
    const parts = rest.split('\n');
    rest = parts.pop();
    for (const p of parts) if (p.trim()) yield p.trim();
  }
  rest += decoder.decode();
  if (rest.trim()) yield rest.trim();
}

// Gemini, Groq and OpenRouter all accept the same request format.
function openaiStyle({ id, name, url, key, budget, reply, daily, per, zone, keep, isFree = () => true, prefer }) {
  const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  return {
    id, name, budget, daily, per, zone, prefer, local: false, ready: !!key,
    async list() {
      const res = await request(`${url}/models`, { headers }, null, 10_000);
      const { data = [] } = await res.json();
      return data
        .map(m => ({ id: m.id.replace(/^models\//, ''), free: isFree(m) }))
        .filter(m => keep(m.id));
    },
    async *stream({ model, messages, signal }) {
      const body = { model, messages, stream: true, stream_options: { include_usage: true } };
      if (reply) body.max_tokens = reply;
      const res = await request(`${url}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) }, signal, 60_000);
      for await (const line of lines(res.body)) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        const msg = JSON.parse(data);
        if (msg.error) throw new ProviderError(explain(Number(msg.error.code) || 500), { status: Number(msg.error.code) || 500 });
        const choice = msg.choices?.[0];
        if (choice?.delta?.content) yield { text: choice.delta.content };
        if (choice?.finish_reason === 'length') yield { cut: true };
        if (msg.usage) yield { tokens: msg.usage.total_tokens };
      }
    },
  };
}

function ollama({ url, model, context = 16_384 }) {
  return {
    id: 'ollama', name: 'On this Mac', budget: context - 4096, daily: 0, per: 'account', zone: 'UTC',
    // Only a loopback address counts as local, so private projects can't be sent to another machine.
    local: isLoopback(url), ready: true,
    prefer: [m => m === model, m => m === 'gpt-oss:20b', () => true],
    async list() {
      const res = await request(`${url}/api/tags`, {}, null, 2_000);
      const { models = [] } = await res.json();
      // Ollama can also list cloud models. Those leave the machine, so they are left out.
      return models
        .filter(m => !m.remote_host && !m.remote_model && !/cloud$/.test(m.name) && !/embed/.test(m.name))
        .map(m => ({ id: m.name, free: true }));
    },
    async *stream({ model, messages, signal }) {
      // Ollama's own API, because it lets us set the context size. The default can silently drop text.
      const body = JSON.stringify({ model, messages, stream: true, options: { num_ctx: context } });
      const res = await request(`${url}/api/chat`, { method: 'POST', body, headers: { 'content-type': 'application/json' } }, signal, 300_000);
      for await (const line of lines(res.body)) {
        const msg = JSON.parse(line);
        if (msg.error) throw new ProviderError('the local model stopped');
        if (msg.message?.content) yield { text: msg.message.content };
        if (msg.done) {
          if (msg.done_reason === 'length') yield { cut: true };
          yield { tokens: (msg.prompt_eval_count || 0) + (msg.eval_count || 0) };
        }
      }
    },
  };
}

// Auto tries them in this order. The local model comes last because it never runs out.
export function makeProviders(env) {
  return [
    openaiStyle({
      id: 'gemini', name: 'Gemini', key: env.GEMINI_API_KEY,
      url: env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta/openai',
      budget: 30_000, daily: 0, per: 'model', zone: 'America/Los_Angeles',
      keep: id => /^(gemini|gemma)/.test(id) && !/embed|image|tts|live|audio|robotics|computer|omni/.test(id),
      prefer: [m => /flash/.test(m) && !/lite|preview|exp/.test(m), m => /flash/.test(m)],
    }),
    openaiStyle({
      id: 'groq', name: 'Groq', key: env.GROQ_API_KEY,
      url: env.GROQ_URL || 'https://api.groq.com/openai/v1',
      // The free plan allows 8,000 tokens a minute, and the reply counts towards it.
      budget: 5_000, reply: 2_500, daily: Number(env.GROQ_DAILY) || 100, per: 'model', zone: 'UTC',
      keep: id => !/whisper|guard|tts|orpheus|compound/.test(id),
      prefer: [m => /gpt-oss-120b/.test(m), m => /qwen/.test(m), m => /gpt-oss/.test(m)],
    }),
    openaiStyle({
      id: 'openrouter', name: 'OpenRouter', key: env.OPENROUTER_API_KEY,
      url: env.OPENROUTER_URL || 'https://openrouter.ai/api/v1',
      budget: 20_000, daily: Number(env.OPENROUTER_DAILY) || 50, per: 'account', zone: 'UTC',
      keep: () => true,
      isFree: m => m.id.endsWith(':free'),
      prefer: [m => /glm/.test(m), m => /nemotron.*ultra/.test(m), m => /gemma/.test(m), () => true],
    }),
    ollama({ url: env.OLLAMA_URL || 'http://127.0.0.1:11434', model: env.OLLAMA_MODEL }),
  ];
}
