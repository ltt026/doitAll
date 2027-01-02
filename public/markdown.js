// A small Markdown reader. Text is escaped first, so a model's reply can never add its own HTML.
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let known = new Set(); // the citation numbers that exist for the reply being drawn

const cite = (all, list) => {
  const numbers = list.split(',').map(n => n.trim());
  if (!numbers.every(n => known.has(n))) return all;
  return numbers.map(n => `<button type="button" class="cite" data-cite="${n}" aria-label="Source ${n}">${n}</button>`).join('');
};

function inline(s) {
  return s.split(/(`[^`]+`)/).map(part => {
    if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      .replace(/ ?[\[【](\d+(?:\s*,\s*\d+)*)[\]】]/g, cite)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  }).join('');
}

export function render(src, cites = []) {
  known = new Set(cites.map(c => String(c.n)));
  const out = [];
  let list = null, para = [];
  const endPara = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  const endList = () => { if (list) out.push(`</${list}>`); list = null; };
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^\s*(`{3,})/))) {
      endPara(); endList();
      const code = [];
      while (++i < lines.length && !lines[i].trim().startsWith(m[1])) code.push(lines[i]);
      out.push(`<div class="code"><button type="button" data-copy>Copy</button><pre><code>${esc(code.join('\n'))}</code></pre></div>`);
    } else if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      endPara(); endList();
      const cells = l => l.trim().slice(1, -1).split('|').map(c => inline(c.trim()));
      out.push(`<div class="table"><table><tr>${cells(line).map(c => `<th>${c}</th>`).join('')}</tr>`);
      i++;
      while (/^\s*\|.*\|\s*$/.test(lines[i + 1] || '')) out.push(`<tr>${cells(lines[++i]).map(c => `<td>${c}</td>`).join('')}</tr>`);
      out.push('</table></div>');
    } else if ((m = line.match(/^(#{1,6})\s+(.*)/))) {
      endPara(); endList(); out.push(`<h4>${inline(m[2])}</h4>`);
    } else if ((m = line.match(/^\s*(?:[-*+]|(\d+)[.)])\s+(.*)/))) {
      endPara();
      const kind = m[1] ? 'ol' : 'ul';
      if (list !== kind) { endList(); out.push(m[1] ? `<ol start="${m[1]}">` : '<ul>'); list = kind; }
      out.push(`<li>${inline(m[2])}</li>`);
    } else if (!line.trim()) endPara();
    else { endList(); para.push(line); }
  }
  endPara(); endList();
  return out.join('');
}
