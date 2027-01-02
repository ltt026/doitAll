// Everything around the scene: the season, the time, its controls, and the fox.
import { createScene } from './scene.js';

const $ = id => document.getElementById(id);
const SEASONS = ['Winter', 'Spring', 'Summer', 'Autumn'];

// Seasons swap over south of the equator, as on the website.
const SOUTH = /^(Australia|Antarctica)\/|Auckland|Sao_Paulo|Buenos_Aires|Santiago|Johannesburg|Montevideo|Harare|Maputo/;
function seasonNow() {
  const m = new Date().getMonth(), north = m < 2 || m === 11 ? 0 : m < 5 ? 1 : m < 8 ? 2 : 3;
  return SOUTH.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '') ? (north + 2) % 4 : north;
}

// A picked season is kept until the real one is picked again. null means follow the calendar.
let picked = null, awake = false;
try { const saved = localStorage.getItem('season'); if (saved in SEASONS) picked = +saved; } catch {}
const season = () => picked ?? seasonNow();

// The fox is asleep until a model is working, here and in the browser tab.
function face() {
  const src = `/icons/fox${season()}${awake ? '' : 'z'}.png`;
  if ($('foxFace').getAttribute('src') !== src) { $('foxFace').src = src; $('tabIcon').href = src; }
}
export function wake(on) { awake = on; face(); }

const clock = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
let scene = null;
try {
  scene = createScene({
    canvas: $('view'), birdCanvas: $('birds'), season: season(),
    calm: matchMedia('(prefers-reduced-motion: reduce)').matches,
    onTime(minutes, byHand) {
      $('time').textContent = clock(minutes);
      $('hand').value = minutes;
      $('hand').setAttribute('aria-valuetext', clock(minutes));
      $('now').hidden = !byHand;
    },
    onSeason: waiting => $('seasons').classList.toggle('waiting', waiting),
    onLost: lost => document.body.classList.toggle('flat', lost),
  });
} catch (e) { console.error(e); }
// Without the scene, the start screen uses the wood instead.
if (!scene) document.body.classList.add('flat');

function setSeason(n) {
  picked = n === seasonNow() ? null : n;
  try { picked === null ? localStorage.removeItem('season') : localStorage.setItem('season', picked); } catch {}
  drawSeason();
}
function drawSeason() {
  scene?.setSeason(season());
  [...$('seasons').children].forEach((b, i) => b.setAttribute('aria-pressed', i === season()));
  face();
}
$('seasons').append(...SEASONS.map((name, i) => Object.assign(document.createElement('button'), { type: 'button', textContent: name, onclick: () => setSeason(i) })));
$('now').onclick = () => { scene?.setTime(null); $('hand').focus({ preventScroll: true }); };
$('hand').oninput = e => scene?.setTime(+e.target.value);
$('hand').onfocus = () => scene?.lightHands($('hand').matches(':focus-visible'));
$('hand').onblur = () => scene?.lightHands(false);

// It only draws on the start screen, so it never competes with a model that is answering.
let pause;
function running() {
  clearTimeout(pause);
  const on = document.body.classList.contains('home') && !document.hidden;
  if (on) scene?.run(true); else pause = setTimeout(() => scene?.run(false), document.hidden ? 0 : 700);
}
new MutationObserver(running).observe(document.body, { attributeFilter: ['class'] });
addEventListener('visibilitychange', running);
setInterval(drawSeason, 60_000);
drawSeason();
running();
