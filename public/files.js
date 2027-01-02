// The Files panel: added files and web pages, one linked folder, and the box that shows a cited part.
const $ = id => document.getElementById(id);
let api, el, showPanel, project = null, list = { sources: [], folder: '' }, busy = 0;

const path = rest => `projects/${project.id}/${rest}`;
const note = (text = '', bad = false) => { $('filesNote').textContent = text; $('filesNote').hidden = !text; $('filesNote').classList.toggle('err', bad); };

export async function openFiles(p) {
  const changed = project?.id !== p.id;
  project = p;
  if (!changed) return draw();
  list = { sources: [], folder: '' };
  note();
  draw();
  await refresh().catch(e => note(e.message, true));
}

async function refresh() {
  const where = project.id, found = await api(path('files'));
  if (project.id === where) { list = found; draw(); }
}

// ---------- the list ----------

const pinButton = (on, set) => {
  const b = el('button', { className: 'ghost', textContent: 'Pin', title: 'Always send this file, as far as it fits' });
  b.setAttribute('aria-pressed', on);
  b.onclick = () => work('', () => set(!on));
  return b;
};

function row(name, detail, ...buttons) {
  return el('div', { className: 'file' }, el('span', { title: detail ? `${name}\n${detail}` : name, textContent: name }), el('div', {}, ...buttons));
}

function draw() {
  const { sources, folder } = list, parts = [];
  $('addFolder').hidden = !!folder;
  const count = sources.length + (folder?.files?.length || 0);
  if (!count && !folder) parts.push(el('p', { className: 'path', textContent: 'Or drop files anywhere.' }));
  // The one line that stays: it says who can see what's here.
  if (count && !project.isPrivate) parts.push(el('p', { className: 'path', textContent: 'Online models can read these' }));
  parts.push(...[...sources].reverse().map(s => row(s.name, s.url ? `${new URL(s.url).hostname}, ${s.size}` : s.size,
    pinButton(s.pinned, pinned => api(path(`files/${s.id}`), 'PUT', { pinned })),
    el('button', { className: 'ghost', textContent: 'Remove', title: 'Remove it from the project. Your own copy isn’t touched', onclick: () => work('', () => api(path(`files/${s.id}`), 'DELETE', {})) }))));
  if (folder) parts.push(...drawFolder(folder));
  $('fileList').replaceChildren(...parts);
}

function drawFolder(folder) {
  const head = el('h3', { title: folder.path }, folder.path.split('/').pop(), el('button', { className: 'ghost', textContent: 'Unlink', onclick: () => work('', () => api(path('folder'), 'PUT', { path: '' })) }));
  if (folder.missing) return [head, el('p', { className: 'err', textContent: 'This folder isn’t there anymore. Unlink it, or put it back.' })];
  const rows = el('div'), filter = el('input', { id: 'filter', type: 'search', placeholder: 'Find' });
  filter.setAttribute('aria-label', 'Find a file in the folder');
  const show = () => {
    const words = filter.value.toLowerCase().split(/\s+/);
    const hits = folder.files.filter(f => words.every(w => f.name.toLowerCase().includes(w))).sort((a, b) => b.pinned - a.pinned);
    rows.replaceChildren(...hits.slice(0, 40).map(f => row(f.name, '', pinButton(f.pinned, pinned => api(path('folder'), 'PUT', { file: f.name, pinned })))));
    if (hits.length > 40) rows.append(el('p', { className: 'path', textContent: `${hits.length - 40} more. Type to find one.` }));
    if (!hits.length) rows.append(el('p', { className: 'path', textContent: folder.files.length ? 'No file has that name.' : 'There is nothing to read in this folder.' }));
  };
  filter.oninput = show;
  show();
  const extra = folder.more ? [el('p', { className: 'err', textContent: 'This folder is very big, so only the first 4,000 files are read.' })] : [];
  return [head, ...extra, filter, rows];
}

// ---------- adding ----------

async function work(message, job) {
  busy++;
  if (message) note(message); else note();
  for (const b of ['addFile', 'addPage', 'addFolder']) $(b).disabled = true;
  let problem = '';
  try { await job(); } catch (e) { problem = e.message; }
  try { await refresh(); } catch (e) { problem ||= e.message; }
  if (!--busy) for (const b of ['addFile', 'addPage', 'addFolder']) $(b).disabled = false;
  note(problem, true);
}

function addFiles(files) {
  showPanel('files');
  return work('Reading', async () => {
    const failed = [], to = path('files');
    for (const f of files) {
      note(`Reading ${f.name}`);
      if (f.size > 50_000_000) { failed.push(`${f.name}: it’s over 50 MB.`); continue; }
      const res = await fetch(`/api/${to}?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: await f.arrayBuffer() })
        .catch(() => null);
      if (!res?.ok) failed.push(`${f.name}: ${(await res?.json().catch(() => 0))?.error || 'it couldn’t be added. Folders need Link folder.'}`);
    }
    if (failed.length) throw new Error(failed.join(' '));
  });
}

// One small box asks for a web address or a folder.
function question({ title, label, button, type = 'text', browse = false }) {
  $('askTitle').textContent = title; $('askLabel').textContent = label; $('askOk').textContent = button;
  $('askInput').type = type; $('askInput').value = ''; $('askBrowse').hidden = !browse;
  $('ask1').returnValue = '';
  $('ask1').showModal();
  return new Promise(done => { $('ask1').onclose = () => done($('ask1').returnValue === 'ok' ? $('askInput').value.trim() : ''); });
}

export function showQuote(projectId, c) {
  if (!c) return;
  $('quoteTitle').textContent = `${c.name}, ${c.where}`;
  $('quoteText').textContent = c.text;
  const s = project?.id === projectId && list.sources.find(x => x.id === c.source), page = c.where.match(/^page (\d+)$/)?.[1];
  const href = s?.pdf ? `/api/projects/${projectId}/files/${s.id}/original${page ? `#page=${page}` : ''}` : s?.url || '';
  $('quoteOpen').hidden = !href;
  if (href) $('quoteOpen').href = href;
  $('quoteOpen').textContent = s?.pdf ? `Open the PDF${page ? ` at page ${page}` : ''}` : 'Open the page';
  $('quote').showModal();
}

export function startFiles(tools) {
  ({ api, el, showPanel } = tools);
  $('filesBtn').onclick = () => { showPanel($('files').hidden ? 'files' : ''); if (!$('files').hidden) refresh().catch(e => note(e.message, true)); };
  $('closeFiles').onclick = () => showPanel('');
  $('addFile').onclick = () => $('picker').click();
  $('picker').onchange = () => { const files = [...$('picker').files]; $('picker').value = ''; if (files.length) addFiles(files); };
  $('addPage').onclick = async () => {
    const url = await question({ title: 'Add web page', label: 'Address', button: 'Add' });
    if (url) work('Opening the page', () => api(path('pages'), 'POST', { url }));
  };
  $('addFolder').onclick = async () => {
    const folder = await question({ title: 'Link folder', label: 'Folder', button: 'Link', browse: /Mac/.test(navigator.platform) });
    if (folder) work('Reading the folder', () => api(path('folder'), 'PUT', { path: folder }));
  };
  $('askBrowse').onclick = async () => {
    $('askBrowse').disabled = true;
    try { const { path: chosen } = await api('choose-folder', 'POST', {}); if (chosen) $('askInput').value = chosen; } catch {}
    $('askBrowse').disabled = false;
  };
  $('askOk').value = 'ok';
  $('askCancel').onclick = () => $('ask1').close('');
  $('quoteClose').onclick = () => $('quote').close();

  let depth = 0;
  const carries = e => project && [...e.dataTransfer?.types || []].includes('Files');
  addEventListener('dragenter', e => { if (carries(e)) { e.preventDefault(); depth++; $('drop').hidden = false; } });
  addEventListener('dragover', e => { if (carries(e)) e.preventDefault(); });
  addEventListener('dragleave', e => { if (carries(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
  addEventListener('drop', e => { if (!carries(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; addFiles([...e.dataTransfer.files]); });
}
