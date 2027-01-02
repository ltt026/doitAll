// The clock tower behind the page: the season, the light, the time, and the fox.
const $ = id => document.getElementById(id);

// Seasons swap over south of the equator, as on lttjiong.github.io.
const SOUTH = /^(Australia|Antarctica)\/|Auckland|Sao_Paulo|Buenos_Aires|Santiago|Johannesburg|Montevideo|Harare|Maputo/;
function season(now) {
  const m = now.getMonth(), north = m < 2 || m === 11 ? 0 : m < 5 ? 1 : m < 8 ? 2 : 3;
  return SOUTH.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '') ? (north + 2) % 4 : north;
}
function light(now) {
  const h = now.getHours() + now.getMinutes() / 60;
  if (h < 5.5 || h >= 19) return 'night';
  return h < 7.5 || h >= 16.5 ? 'dusk' : 'day';
}

const drums = [0, 1, 2, 3].map(() => {
  const strip = document.createElement('div'), drum = document.createElement('div');
  for (let i = 0; i < 10; i++) strip.append(Object.assign(document.createElement('b'), { textContent: i }));
  drum.className = 'drum';
  drum.append(strip);
  return drum;
});
$('drums').append(drums[0], drums[1], document.createElement('i'), drums[2], drums[3]);

let shown = '', awake = false, timer;

function face() {
  const src = `/icons/fox${season(new Date())}${awake ? '' : 'z'}.png`;
  $('foxFace').src = src;
  $('tabIcon').href = src;
}

// The fox is asleep until a model is working, here and in the browser tab.
export function wake(on) { awake = on; face(); }

function tick() {
  const now = new Date(), h = now.getHours(), m = now.getMinutes();
  [...`${h}`.padStart(2, '0') + `${m}`.padStart(2, '0')].forEach((n, i) => { drums[i].firstChild.style.transform = `translateY(${n * -32}px)`; });
  $('hour').setAttribute('transform', `rotate(${(h % 12 + m / 60) * 30})`);
  $('minute').setAttribute('transform', `rotate(${m * 6})`);
  const s = season(now), next = `/scene/${s}-${light(now)}.webp`;
  if (next !== shown) {
    shown = next;
    const img = new Image();
    img.onload = () => { $('plate').src = next; $('plate').classList.add('in'); };
    img.src = next;
    $('glass').style.maskImage = `url(/scene/${s}-glass.webp)`;
    face();
  }
  clearTimeout(timer);
  timer = setTimeout(tick, 60_050 - Date.now() % 60_000);
}
tick();
// A laptop that was asleep can wake up with the wrong time showing.
addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
