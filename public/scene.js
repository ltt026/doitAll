// The live clock tower from lttjiong.github.io, without its photo screens and garden.
// Each season is a set of five pictures (daylight, lamplight, fill, masks, depth) that a shader mixes live.

const DAY = 1440;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, k) => a + (b - a) * k;
const mod = (a, n) => ((a % n) + n) % n;
const ease = x => x * x * (3 - 2 * x);
const turn = d => mod(d + DAY / 2, DAY) - DAY / 2; // the shorter way round the clock
const nowMinutes = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };

// ---------- shaders, as on the website ----------

const HEAD = `#version 300 es
precision highp float;precision highp sampler2DArray;out vec4 o;uniform vec2 R;uniform float t;
float h2(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y);}
float fb(vec2 p){return vn(p)*.55+vn(p*2.1+7.)*.3+vn(p*4.3+3.)*.15;}
vec2 P(){vec2 p=gl_FragCoord.xy/R.y;p.y=1.-p.y;return p;}
`;
const HANDS = `float seg(float a,float b,float x){return smoothstep(a-.004,a+.004,x)*smoothstep(b+.004,b-.004,x);}
vec2 hands(vec2 q,float hr,float mi){vec2 h=vec2(sin(hr),-cos(hr)),m=vec2(sin(mi),-cos(mi));float a=dot(q,h),p=abs(dot(q,vec2(-h.y,h.x))),k=0.,g=0.,l=length(q);
 float w=.014+.040*exp(-pow((a-.30)*9.,2.))+.020*exp(-pow((a+.16)*16.,2.));k=seg(-.20,.555,a)*smoothstep(w+.004,w-.004,p);vec2 c=q-h*.615;float r=length(c),an=atan(c.y,c.x);g=smoothstep(.050+.022*abs(cos(an*4.))+.004,.046+.022*abs(cos(an*4.)),r);k=max(k,smoothstep(.006,0.,abs(r-.086)-.006));
 float a2=dot(q,m),p2=abs(dot(q,vec2(-m.y,m.x))),w2=mix(.014,.003,clamp(a2/.9,0.,1.))+.014*exp(-pow((a2-.52)*13.,2.));k=max(k,seg(-.24,.90,a2)*smoothstep(w2+.004,w2-.004,p2));k=max(k,smoothstep(.062,.055,l));g=max(g,smoothstep(.022,.016,l));return vec2(k,g);}
`;
const ROOM = HANDS + `uniform sampler2D D0,N0,F0,M0,Z0,D1,N1,F1,M1,Z1;uniform vec4 pl,cu;uniform vec3 lc,fc;uniform vec2 sn,mn,pr,hp;uniform float hr,mi,nt,la,kx,gu,sl,ia,w0,w1,rf,hv;
 vec3 glass(vec2 q){float y=q.y*.5+.5;vec3 s=lc*mix(.62,1.15,smoothstep(0.,1.,y));float cl=fb(q*vec2(1.3,3.)+vec2(t*.014,2.));s=mix(s,lc*1.5+.012,smoothstep(.42,.85,cl)*.6);float ds=length(q-sn),dm=length(q-mn);s+=lc*(1.-nt)*(1.1*exp(-ds*ds*26.)+.55*exp(-ds*2.4));s+=vec3(.66,.72,.84)*nt*(.52*smoothstep(.19,.165,dm)*(.72+.45*fb(q*11.))+.16*exp(-dm*2.4));
  vec2 gg=q*19.;float h=h2(floor(gg));s+=nt*step(.91,h)*smoothstep(.16,0.,length(fract(gg)-.5))*.35*(.5+.5*sin(t*1.1+h*80.));float pane=h2(floor(vec2(atan(q.y,q.x)*3.82,length(q)*6.)));s*=.86+.24*pane;s*=vec3(1.04,.96,.80);s*=1.-.34*smoothstep(.48,.8,fb(q*3.1+4.));s*=.93+.14*fb(q*46.);
  vec2 hs=hands(q-vec2(.020,.030),hr,mi),hh=hands(q,hr,mi);s*=1.-.30*max(hs.x,hs.y);s=mix(s,vec3(.016,.010,.006)+lc*.02,hh.x);s*=mix(1.,.62,nt)*mix(vec3(1.),vec3(.80,.92,1.12),nt);return mix(s,vec3(.62,.40,.16)*(.35+lc),hh.y);}
 vec3 room(sampler2D D,sampler2D N,sampler2D F,sampler2D M,sampler2D Z,vec2 uv,vec2 p,float wi){float z=texture(Z,uv).r;vec2 u=uv+pr*(z-.22);float fo=texture(M,u).b;
  vec2 sw=vec2(sin(t*.62+u.y*3.)*.0022+sin(t*1.5+u.x*9.)*.0008,sin(t*.9+u.x*7.)*.0007)*(1.+gu*2.5)+(vec2(vn(u*38.+vec2(t*.9,0.)),vn(u*38.+vec2(7.,t*.8)))-.5)*.0016*(1.+gu*4.)*(1.-wi*.8);u+=sw*fo*vec2(1.,1.4);
  vec3 m=texture(M,u).rgb,d=texture(D,u).rgb,n=texture(N,u).rgb,f=texture(F,u).rgb;d*=d*3.;n*=n*4.;n=n/(1.+n*.42);f*=f;float fk=.95+.05*sin(t*7.+u.x*20.)*sin(t*4.3+u.y*13.);
  vec3 c=d*lc*sl+n*vec3(1.,.50,.19)*la*fk+f*fc;vec2 dq=(u-cu.xy)*vec2(ia,1.)/cu.z;c+=glass(dq)*m.r;if(hv>.01&&length(dq)<1.){vec2 hh=hands(dq,hr,mi);float hs=clamp(hh.x+hh.y,0.,1.);c=mix(c,vec3(1.,.55,.17)*.95,hs*(1.-m.r*.55)*hv);}c+=lc*m.g*.24*(.5+1.*fb(vec2(p.x*3.-p.y*.9+t*.02,p.y*.8-t*.012)*2.));
  if(wi>.5){vec2 g=floor(u*vec2(820.,470.));float h=h2(g);c+=step(.9972,h)*smoothstep(.10,.3,f.g)*(.5+.5*sin(t*1.7+h*9000.))*.22*(lc+la*vec3(.5,.28,.1));}return c;}
 void main(){vec2 p=P();vec2 uv=(p-pl.xy)/pl.zw;vec3 c=room(D1,N1,F1,M1,Z1,uv,p,w1);if(kx<1.){float n=fb(uv*vec2(5.,3.)+3.),ds=clamp(length((uv-vec2(.5,.66))*vec2(ia,1.))/.95,0.,1.);float k=rf>.5?kx:smoothstep(0.,1.,clamp((kx*1.0-(ds*.34+n*.20))/.46,0.,1.));c=mix(room(D0,N0,F0,M0,Z0,uv,p,w0),c,k);}
  float a=R.x/R.y;c+=vec3(1.,.62,.28)*.030*exp(-length((p-hp)*vec2(1.,1.1))*3.);c*=1.-.55*pow(length((p/vec2(a,1.)-.5)*1.22),3.);c*=1.12;c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);c=pow(c,vec3(1./2.2));c=mix(c,c*c*(3.-2.*c),.30);
  float gr=h2(gl_FragCoord.xy+fract(t)*61.);c+=(gr-.5)*.035*(1.-.5*c);c*=.975+.05*vn(gl_FragCoord.xy*.35);o=vec4(c,1.);}`;
const DRIFT_VERTEX = `layout(location=1) in vec4 a;layout(location=2) in vec2 b;uniform float A,hh;out vec3 c;void main(){gl_Position=vec4(a.x/A*2.-1.,1.-2.*a.y,0,1);gl_PointSize=a.z*hh;c=vec3(a.w,b);}`;
const DRIFT = `in vec3 c;uniform float kd;uniform vec3 c0,c1;void main(){vec2 p=(gl_PointCoord-.5)*2.;if(kd<.5){float r=length(p);o=vec4(c1*vec3(1.,.95,.87),exp(-r*r*4.2)*c.z);return;}if(kd>1.5&&kd<2.5){float r=length(p);float pu=.5+.5*sin(c.y*2.);o=vec4(vec3(1.,.86,.42),(exp(-r*r*5.)*.55+smoothstep(.2,.1,r))*pu*c.z);return;}float s=sin(c.x),k=cos(c.x);p=vec2(k*p.x+s*p.y,-s*p.x+k*p.y);p.x/=max(abs(cos(c.y)),.22);float v=p.y*.5+.5;float e=.52*pow(max(sin(3.1416*pow(clamp(v,0.,1.),.7)),0.),.8)-abs(p.x);float a=smoothstep(0.,.14,e);if(a<.01)discard;o=vec4(mix(c0,c1,v)*(.91+.09*cos(c.y)),a*c.z);}`;
const FULL = 'layout(location=0) in vec2 a;void main(){gl_Position=vec4(a,0,1);}';

// ---------- colours and sprites ----------

const LIGHT = [[0,[66,76,92]],[5,[92,94,104]],[6.5,[226,170,128]],[8.5,[226,212,180]],[12,[240,230,202]],[16,[240,218,170]],[18.5,[240,170,86]],[20.3,[200,110,62]],[21.4,[124,90,84]],[22.6,[74,80,96]],[24,[66,76,92]]];
function lightAt(minutes) {
  const h = minutes / 60;
  let i = 0;
  while (i < LIGHT.length - 2 && LIGHT[i + 1][0] < h) i++;
  const [a, x] = LIGHT[i], [b, y] = LIGHT[i + 1], f = clamp((h - a) / (b - a));
  return x.map((c, j) => mix(c, y[j], f) / 255);
}

// What falls in each season: shape, two colours, how many, size, strength.
const FALLING = [
  { kind: 0, from: [1, 1, 1], to: [.96, .95, .93], n: 100, size: .62, alpha: .75 },
  { kind: 1, from: [.9, .66, .6], to: [.98, .89, .84], n: 40, size: 1, alpha: .9 },
  { kind: 2, from: [1, 1, 1], to: [1, 1, 1], n: 24, size: .9, alpha: .9 },
  { kind: 3, from: [.52, .24, .1], to: [.86, .52, .2], n: 34, size: 1.15, alpha: .9 },
];
const BIRD = [['.......ooo..','......obbbo.','......obkbyy','.ooo.obbrro.','obbboobrrro.','.oobbbbrrro.','...oobbrro..','.....oooo...','......l.l...'],['o.........o','oo.......oo','.ooo...ooo.','..oobbboo..','....bbb....','.....o.....'],['...........','...........','ooo.....ooo','.oobbbbboo.','..ooobooo..','.....o.....'],['....bbb....','..oobbboo..','.oo..o..oo.','oo.......oo','o.........o','...........']];
const FEATHERS = [{b:'#8a6244',r:'#cf5a2c'},{b:'#5f6a66',r:'#ecd0a4'},{b:'#8d7434',r:'#f0c050'},{b:'#4a3a2e',r:'#8a5a38'}];
const PERCHES = [[.3596, .4681], [.6155, .4388], [.4367, .3596], [.5611, .3359], [.3276, .4342], [.667, .4737]];

const PARTS = ['d', 'n', 'f', 'm', 'z'];
const ASPECT = 1920 / 1100, CLOCK = [.5, .3941, .362]; // where the clock sits in the pictures

/**
 * Draws the tower on `canvas` and the birds on `birdCanvas`.
 * onTime(minutes, byHand) runs when the shown minute changes. onSeason(waiting) runs while a season loads.
 * Returns null if the browser can't do it.
 */
export function createScene({ canvas, birdCanvas, season, calm, onTime, onSeason, onLost }) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const pen = birdCanvas.getContext('2d');

  let W = 1, H = 1, A = 1, quality = 1, T = 0, box = {}, rect = { left: 0, top: 0 };
  let roomProgram, driftProgram, fullScreen, driftArray, driftBuffer, lost = false;
  let wanted = season, sets = {}, shown = '', before = '', blend = 1, sharpen = false, waiting = null, failures = 0;
  let time = mod(nowMinutes() - (calm ? 0 : 150), DAY), byHand = null, dragging = false, moved = 0, lastAngle = 0, lastShown = '';
  let glow = 0, focusGlow = false, gust = 0;
  const mouse = { x: -9, y: -9, vx: 0, vy: 0, on: false, px: 0, py: 0, lx: 0, ly: 0 };
  let flakes = [], birds = [], nextEvent = 8, drewBirds = false;

  // ---------- setting up ----------

  function program(fragment, vertex) {
    const p = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, '#version 300 es\n' + vertex], [gl.FRAGMENT_SHADER, HEAD + fragment]]) {
      const s = gl.createShader(kind);
      gl.shaderSource(s, text);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('The scene could not be built');
    const found = {};
    return { p, u: name => found[name] ??= gl.getUniformLocation(p, name) };
  }

  function build() {
    roomProgram = program(ROOM, FULL);
    driftProgram = program(DRIFT, DRIFT_VERTEX);
    fullScreen = gl.createVertexArray();
    gl.bindVertexArray(fullScreen);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    driftArray = gl.createVertexArray();
    driftBuffer = gl.createBuffer();
    gl.bindVertexArray(driftArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, driftBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 24, 16);
    gl.bindVertexArray(null);
    sets = {}; shown = before = ''; blend = 1;
  }

  function resize() {
    rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    W = rect.width; H = rect.height; A = W / H;
    const d = Math.min(devicePixelRatio || 1, 1.5) * quality;
    canvas.width = W * d; canvas.height = H * d;
    birdCanvas.width = W; birdCanvas.height = H;
    const high = Math.max(1, A / ASPECT) * 1.03, wide = high * ASPECT, x = (A - wide) / 2, y = -(high - 1) * .38;
    box = { x, y, wide, high, cx: x + CLOCK[0] * wide, cy: y + CLOCK[1] * high, r: CLOCK[2] * high };
    if (!flakes.length) for (let i = 0; i < 100; i++) flakes.push({ x: Math.random() * A, y: Math.random(), s: .007 + Math.random() ** 3 * .022, r: Math.random() * 6.3, f: Math.random() * 6.3, vx: 0, vy: 0, w: .4 + Math.random() });
  }

  // ---------- seasons: a small set first, then the sharp one ----------

  function load(key) {
    return sets[key] ??= (() => {
      const set = { textures: PARTS.map(() => gl.createTexture()), ok: false };
      const folder = key[0] === 's' ? '/scene/small/' : '/scene/';
      Promise.all(PARTS.map(async (part, i) => {
        const img = new Image();
        img.src = `${folder}${key.at(-1)}l_${part}.avif`;
        await img.decode();
        if (sets[key] !== set) return;
        gl.activeTexture(gl.TEXTURE15);
        gl.bindTexture(gl.TEXTURE_2D, set.textures[i]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      })).then(() => { set.ok = true; }, () => {
        set.bad = true;
        setTimeout(() => { if (sets[key] === set) delete sets[key]; }, Math.min(60, 6 * ++failures) * 1000);
      });
      return set;
    })();
  }
  const drop = key => { sets[key].textures.forEach(t => gl.deleteTexture(t)); delete sets[key]; };
  const of = key => +key.at(-1);
  const changing = () => blend < 1 && of(before) !== of(shown);

  function choosePictures(dt) {
    const sharp = `h${wanted}`, small = `s${wanted}`;
    if (!sets[sharp]?.ok && (load(small).ok || sets[small].bad)) load(sharp);
    const next = sets[sharp]?.ok ? sharp : sets[small]?.ok ? small : '';
    if (next && next !== shown && blend >= 1) {
      before = shown || next; shown = next;
      sharpen = of(before) === of(shown);
      blend = before === next || calm ? 1 : 0;
      if (blend < 1 && !sharpen) gust = Math.max(gust, .75);
    }
    if (blend < 1) blend = Math.min(1, blend + dt / (sharpen ? 1.1 : 3.4));
    else {
      // Only one sharp season stays in memory. Graphics memory is shared with local models.
      for (const key in sets) if (key[0] === 'h' && key !== shown && key !== sharp && sets[key].ok) drop(key);
      before = shown;
    }
    const wait = !!shown && of(shown) !== wanted;
    if (wait !== waiting) onSeason(waiting = wait);
    return shown && sets[shown]?.ok;
  }

  // ---------- drawing ----------

  function drawRoom() {
    const h = time / 60, hour = (time / DAY - .5) * 2 * Math.PI, minute = time % 60 / 60 * 2 * Math.PI;
    const light = lightAt(time), night = h < 12 ? 1 - ease(clamp((h - 4.8) / 1.8)) : ease(clamp((h - 20.6) / 1.5));
    const lamps = h < 12 ? mix(1.12, .2, ease(clamp((h - 5) / 2.2))) : mix(.2, 1.12, ease(clamp((h - 16.6) / 3.2)));
    const fill = mix(1.25, .4, night), sun = [Math.sin(hour) * .5, -Math.cos(hour) * .5];
    const p = roomProgram, u = p.u;
    gl.useProgram(p.p);
    gl.viewport(0, 0, canvas.width, canvas.height);
    [sets[before]?.ok ? sets[before] : sets[shown], sets[shown]].forEach((set, j) => set.textures.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + j * 5 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(u('DNFMZ'[i] + j), j * 5 + i);
    }));
    gl.uniform2f(u('R'), canvas.width, canvas.height);
    gl.uniform4f(u('pl'), box.x, box.y, box.wide, box.high);
    gl.uniform4f(u('cu'), ...CLOCK, 0);
    gl.uniform3f(u('lc'), ...light.map(c => c ** 1.65));
    gl.uniform3f(u('fc'), mix(.95, .66, night) * fill, mix(.8, .66, night) * fill, mix(.66, .8, night) * fill);
    gl.uniform2f(u('sn'), ...sun);
    gl.uniform2f(u('mn'), -sun[0], -sun[1]);
    gl.uniform2f(u('pr'), -mouse.lx * .03, -mouse.ly * .018);
    gl.uniform2f(u('hp'), A / 2, .9);
    const numbers = { t: T, hr: hour, mi: minute, nt: night, la: lamps, kx: ease(blend), gu: calm ? 0 : gust, sl: mix(.78, 1.15, night), ia: ASPECT, w0: +(of(before) === 0), w1: +(of(shown) === 0), rf: +sharpen, hv: glow };
    for (const name in numbers) gl.uniform1f(u(name), numbers[name]);
    gl.bindVertexArray(fullScreen);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return light;
  }

  function drawFalling(dt) {
    const look = FALLING[of(changing() && blend < .5 ? before : shown)];
    const strength = look.alpha * (changing() ? Math.abs(2 * ease(blend) - 1) : 1), data = new Float32Array(look.n * 6);
    for (let i = 0; i < look.n; i++) {
      const p = flakes[i], a = p.x - mouse.x, b = p.y - mouse.y, near = a * a + b * b;
      if (mouse.on && near < .02) {
        const f = (1 - near / .02) * dt * 1.6;
        p.vx += a * f * 12 + mouse.vx * f * .5;
        p.vy += b * f * 12 + mouse.vy * f * .5;
      }
      p.vx += (.03 * Math.sin(T * .5 + p.w * 9) + .022 - p.vx) * dt * 1.1;
      p.vy += (.02 + p.s * 1.9 - p.vy) * dt * 1.1;
      if (!calm) { p.x += p.vx * dt; p.y += p.vy * dt; p.r += dt * p.w * .7; p.f += dt * p.w * 1.3; }
      if (p.y > 1.04) { p.y = -.04; p.x = Math.random() * A; }
      if (p.x > A + .04) p.x = -.03;
      if (p.x < -.04) p.x = A + .03;
      data.set([p.x, p.y, p.s * 2.1, p.r, p.f, strength * (.45 + Math.min(.5, p.s * 22))], i * 6);
    }
    const { p, u } = driftProgram;
    gl.useProgram(p);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(u('A'), A);
    gl.uniform1f(u('hh'), canvas.height * look.size);
    gl.uniform1f(u('kd'), look.kind);
    gl.uniform3f(u('c0'), ...look.from);
    gl.uniform3f(u('c1'), ...look.to);
    gl.bindVertexArray(driftArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, driftBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.POINTS, 0, look.n);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  // ---------- birds and gusts ----------

  function drawBird(rows, x, y, flip) {
    const c = FEATHERS[wanted], colours = { o: '#21140c', k: '#140b06', b: c.b, r: c.r, y: '#d9a23c', l: '#3a2415' };
    rows.forEach((row, j) => [...row].forEach((dot, i) => {
      if (dot === '.') return;
      pen.fillStyle = colours[dot];
      pen.fillRect(Math.round(x * H + ((flip ? row.length - 1 - i : i) - 5) * 2), Math.round(y * H + (j - rows.length) * 2), 2, 2);
    }));
  }

  function drawBirds(dt, light) {
    if (calm) return;
    if (drewBirds) pen.clearRect(0, 0, W, H);
    birdCanvas.style.opacity = clamp(.4 + .5 * (light[0] + light[1]) / 2);
    if ((nextEvent -= dt) < 0) {
      nextEvent = 16 + Math.random() * 26;
      const q = Math.random(), dark = time < 330 || time > 1290, way = Math.random() < .5 ? 1 : -1;
      if (q < .42 && !dark) {
        const y = .14 + Math.random() * .2;
        for (let i = 0; i < 3 + Math.random() * 4; i++) birds.push({ is: 'passing', x: (way > 0 ? -.1 : A + .1) - way * i * .065, y: y + (i % 2 ? 1 : -1) * i * .014, vx: way * (.16 + Math.random() * .02), t: Math.random() * 6 });
      } else if (q < .8) {
        const [a, b] = PERCHES[Math.random() * PERCHES.length | 0];
        birds.push({ is: 'landing', x: way > 0 ? -.05 : A + .05, y: .1, tx: box.x + a * box.wide, ty: box.y + b * box.high, way, t: 0, stay: 6 + Math.random() * 7 });
      } else gust = 1;
    }
    for (const b of birds) {
      b.t += dt;
      if (b.is === 'passing') {
        b.x += b.vx * dt;
        b.y += Math.sin(b.t * 1.3) * .012 * dt;
        drawBird(BIRD[1 + Math.floor(b.t * 7) % 3], b.x, b.y, b.vx < 0);
        b.gone = b.x < -.3 || b.x > A + .3;
      } else if (b.is === 'sitting') {
        drawBird(BIRD[0], b.x, b.y - (b.t % 2.3 < .12 ? 2 / H : 0), b.t % 5 < 2.5);
        if (b.t > b.stay || mouse.on && Math.hypot(mouse.x - b.x, mouse.y - b.y) < .05) { b.is = 'leaving'; b.t = 0; }
      } else {
        const x = b.is === 'landing' ? b.tx : b.way > 0 ? A + .2 : -.2, y = b.is === 'landing' ? b.ty : -.1;
        const far = Math.hypot(x - b.x, y - b.y), step = .34 * dt;
        if (far < step * 1.5) {
          if (b.is === 'landing') { Object.assign(b, { is: 'sitting', x, y, t: 0 }); gust = Math.max(gust, .12); } else b.gone = true;
        } else { b.x += (x - b.x) / far * step; b.y += (y - b.y) / far * step; }
        drawBird(BIRD[1 + Math.floor(b.t * 10) % 3], b.x, b.y, x < b.x);
      }
    }
    birds = birds.filter(b => !b.gone);
    drewBirds = birds.length > 0;
  }

  // ---------- the loop ----------

  let running = false, last = 0, slow = 0, frame = 0;
  function loop(stamp) {
    if (!running || lost) return;
    frame = requestAnimationFrame(loop);
    // 30 frames a second is plenty for snow. Turning the clock gets every frame.
    if (last && stamp - last < 30 && !dragging && Math.abs(turn((byHand ?? nowMinutes()) - time)) < 1) return;
    const raw = last ? stamp - last : 16, dt = Math.min(raw / 1000, .05);
    last = stamp;
    if (!calm) T += dt;
    slow = raw > 50 && raw < 250 ? slow + 1 : Math.max(0, slow - .5);
    if (slow > 30 && quality > .5) { quality *= .8; slow = 0; resize(); }

    if (!dragging) time = mod(time + turn((byHand ?? nowMinutes()) - time) * (calm ? 1 : 1 - Math.exp(-dt * 2.7)), DAY);
    const goal = byHand ?? nowMinutes(), exact = !dragging && Math.abs(turn(goal - time)) < .6 ? goal : time;
    const key = `${Math.floor(exact)} ${byHand !== null}`;
    if (key !== lastShown) { lastShown = key; onTime(Math.floor(exact), byHand !== null); }

    const follow = 1 - Math.exp(-dt * 3);
    mouse.lx += (mouse.px - mouse.lx) * follow; mouse.ly += (mouse.py - mouse.ly) * follow;
    mouse.vx *= Math.exp(-dt * 6); mouse.vy *= Math.exp(-dt * 6);
    const hover = canvas.style.cursor === 'grab' && mouse.on;
    glow += ((dragging || focusGlow ? 1 : hover ? .7 : 0) - glow) * (calm ? 1 : 1 - Math.exp(-dt * 3.5));
    gust *= Math.exp(-dt * .5);

    if (!choosePictures(dt)) { gl.clearColor(.07, .04, .025, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    const light = drawRoom();
    drawFalling(dt);
    drawBirds(dt, light);
  }

  // ---------- turning the clock ----------

  const inClock = (x, y) => Math.hypot(x - box.cx, y - box.cy) < box.r * 1.05;
  const angle = (x, y) => Math.atan2(x - box.cx, box.cy - y);
  function point(e) {
    const x = (e.clientX - rect.left) / H, y = (e.clientY - rect.top) / H;
    if (mouse.on) { mouse.vx = mix(mouse.vx, (x - mouse.x) * 60, .3); mouse.vy = mix(mouse.vy, (y - mouse.y) * 60, .3); }
    Object.assign(mouse, { x, y, on: true, px: x / A - .5, py: y - .5 });
    return [x, y];
  }
  canvas.addEventListener('pointermove', e => {
    const [x, y] = point(e);
    if (!dragging) { canvas.style.cursor = inClock(x, y) ? 'grab' : 'default'; return; }
    const a = angle(x, y), d = mod(a - lastAngle + Math.PI, 2 * Math.PI) - Math.PI;
    lastAngle = a;
    moved += Math.abs(d);
    byHand = time = mod(time + d / (2 * Math.PI) * DAY, DAY);
  });
  canvas.addEventListener('pointerdown', e => {
    const [x, y] = point(e);
    if (e.button || !inClock(x, y)) return;
    dragging = true; moved = 0; lastAngle = angle(x, y); byHand = time;
    canvas.style.cursor = 'grabbing';
    canvas.setPointerCapture(e.pointerId);
  });
  function release(e) {
    if (!dragging) return;
    dragging = false;
    canvas.style.cursor = 'grab';
    // A click, rather than a drag, sends the hand to that hour.
    if (moved < .03 && e.type === 'pointerup') byHand = mod((angle(...point(e)) / (2 * Math.PI) + .5) * DAY, DAY);
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { mouse.on = false; });

  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; onLost(true); });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; build(); onLost(false); cancelAnimationFrame(frame); last = 0; frame = requestAnimationFrame(loop); });
  new ResizeObserver(resize).observe(canvas);
  build();
  resize();

  return {
    setSeason(n) { wanted = n; },
    setTime(minutes) { byHand = minutes === null ? null : mod(minutes, DAY); },
    lightHands(on) { focusGlow = on; },
    run(on) {
      if (on === running) return;
      running = on; last = 0;
      cancelAnimationFrame(frame);
      if (on) { resize(); frame = requestAnimationFrame(loop); }
    },
  };
}
