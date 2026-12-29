import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { Peer } from 'peerjs';
import { doc, increment, runTransaction, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../App';

const MODEL = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/models/gltf/Soldier.glb';
const PREFIX = 'wwfps-';
const WIN = 8;
const GUNS = [
  { id: 'knife', name: 'Bıçak', price: 0, dmg: 55, rate: 500, mag: Infinity, reload: 0, spread: 0, range: 2.4, len: 0.35 },
  { id: 'pistol', name: 'Tabanca', price: 0, dmg: 34, rate: 260, mag: 12, reload: 1400, spread: 0.008, len: 0.3 },
  { id: 'smg', name: 'Hafif makineli', price: 800, dmg: 19, rate: 70, mag: 35, reload: 1900, spread: 0.03, auto: true, len: 0.5 },
  { id: 'shotgun', name: 'Pompalı', price: 1200, dmg: 16, rate: 900, mag: 7, reload: 2600, spread: 0.07, pellets: 7, len: 0.6 },
  { id: 'rifle', name: 'Tüfek', price: 1800, dmg: 27, rate: 100, mag: 30, reload: 2200, spread: 0.018, auto: true, len: 0.7 },
  { id: 'sniper', name: 'Keskin nişancı', price: 2800, dmg: 100, rate: 1300, mag: 5, reload: 2800, spread: 0.001, len: 1 },
];
const WOLVES = [
  { id: 'boran', name: 'Boran (iri yeleli)', price: 2500, wide: 1.15, ear: 0.2, mane: 0.5, shade: 0.7 },
  { id: 'ayaz', name: 'Ayaz (çevik görünümlü, uzun kulaklı)', price: 2500, wide: 0.85, ear: 0.55, mane: 0.15, shade: 1.25 },
];
const CLAW = 1000;
const SLAP = { dmg: 40, rate: 600, range: 2.8 };
const SLASH = { dmg: 55, rate: 550, range: 3 };
const HEAVY = { dmg: 100, rate: 1500, range: 3 };
const house = (x, z) => [[x, z - 5, 12, 4, 1], [x - 4, z + 5, 4, 4, 1], [x + 4, z + 5, 4, 4, 1], [x - 6, z - 3, 1, 4, 3], [x - 6, z + 3, 1, 4, 3], [x + 6, z - 3, 1, 4, 3], [x + 6, z + 3, 1, 4, 3]];
const BOXES = [
  ...house(-22, -18), ...house(22, -18), ...house(-22, 18), ...house(22, 18),
  [0, 0, 8, 5, 8], [-6, 0, 3, 1.2, 3], [6, 0, 3, 1.2, 3], [-34, 0, 2, 3, 14], [34, 0, 2, 3, 14],
  [-10, -28, 10, 2.5, 2], [10, 28, 10, 2.5, 2], [10, -13, 2, 3, 8], [-10, 13, 2, 3, 8], [0, -22, 4, 1.2, 4], [0, 22, 4, 1.2, 4],
  [0, -39, 100, 7, 2], [0, 39, 100, 7, 2], [-49, 0, 2, 7, 76], [49, 0, 2, 7, 76],
];
const spawnPoint = (team, i) => [team ? 44 : -44, 0, (i - 1.5) * 3];

export default function Fps({ onExit }) {
  const [session, setSession] = useState(null);
  const [name, setName] = useState('Oyuncu');
  const [code, setCode] = useState('');
  const { user, userDoc } = useAuth();
  const [shop, setShop] = useState(false);
  const [chat, setChat] = useState(null);
  const [lines, setLines] = useState([]);
  const [note, setNote] = useState('');
  const inv = useRef({ own: [] });
  inv.current = { own: userDoc?.fps?.own || [], wolf: userDoc?.fps?.wolf };
  const api = useRef({});
  const [hud, setHud] = useState({ hp: 100, ammo: 12, gun: 'Tabanca', sc: [0, 0], list: [], msg: 'Bağlanıyor…' });
  const mount = useRef(null);

  useEffect(() => {
    if (!session) return;
    const { host, room, nick } = session;
    const el = mount.current;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xbfdcef);
    const camera = new THREE.PerspectiveCamera(75, el.clientWidth / el.clientHeight, 0.05, 200);
    camera.rotation.order = 'YXZ';
    scene.add(camera, new THREE.HemisphereLight(0xffffff, 0x665544, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(10, 30, 15);
    scene.add(sun);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);

    const box = (w, h, d, color) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
    const floor = box(100, 1, 80, 0xe8f4fb);
    floor.position.y = -0.5;
    scene.add(floor);
    const solids = BOXES.map(([x, z, w, h, d], i) => {
      const m = box(w, h, d, i % 3 ? 0x8fc4dd : 0x6f8fa8);
      m.position.set(x, h / 2, z);
      scene.add(m);
      return m;
    });
    const gun = box(0.09, 0.13, 1, 0x222222);
    camera.add(gun);

    let gltf = null;
    const actors = {};
    new GLTFLoader().load(MODEL, (g) => { gltf = g; });

    const me = { id: null, pos: new THREE.Vector3(), vy: 0, hp: 100, al: true, tm: 0, ground: true };
    const keys = {};
    let wolf = null, weapon = 1, ammo = GUNS.map((g) => g.mag), reloadEnd = 0, nextShot = 0, firing = false;
    let world = { p: {}, sc: [0, 0], msg: '' };
    let conn = null, resetTimer = null, dead = false;
    const conns = {};
    const players = {};
    const peer = host ? new Peer(PREFIX + room) : new Peer();

    const spawn = (p) => { me.pos.set(...p); me.vy = 0; camera.rotation.set(0, me.tm ? Math.PI / 2 : -Math.PI / 2, 0); ammo = GUNS.map((g) => g.mag); reloadEnd = 0; };

    const sendTo = (id, m) => { if (id === me.id) receive(m); else if (conns[id]?.open) conns[id].send(m); };
    const teamList = (t) => Object.values(players).filter((p) => p.tm === t);
    const resetRound = () => {
      resetTimer = null;
      if (world.sc.some((s) => s >= WIN)) world.sc = [0, 0];
      world.msg = '';
      [0, 1].forEach((t) => teamList(t).forEach((p, i) => {
        Object.assign(p, { hp: 100, al: true, p: spawnPoint(t, i) });
        sendTo(p.id, { t: 'spawn', p: p.p, tm: t });
      }));
    };
    const checkRound = () => {
      if (resetTimer || !teamList(0).length || !teamList(1).length) return;
      const loser = [0, 1].find((t) => teamList(t).every((p) => !p.al));
      if (loser === undefined) return;
      const w = 1 - loser;
      world.sc[w] += 1;
      world.msg = `${w ? 'Kırmızı' : 'Mavi'} takım ${world.sc[w] >= WIN ? 'maçı' : 'turu'} kazandı`;
      resetTimer = setTimeout(resetRound, 3000);
    };
    const addPlayer = (id, n) => {
      const tm = teamList(0).length <= teamList(1).length ? 0 : 1;
      const first = !teamList(tm).length;
      players[id] = { id, n: String(n).slice(0, 16), tm, hp: 100, al: true, p: spawnPoint(tm, teamList(tm).length), ry: 0, mv: false, k: 0, d: 0 };
      sendTo(id, { t: 'spawn', p: players[id].p, tm, id });
      if (first && teamList(1 - tm).length) resetRound();
    };
    const handle = (id, m) => {
      const p = players[id];
      if (m.t === 'join') { if (!p && Object.keys(players).length < 8) addPlayer(id, m.n); else if (!p) conns[id]?.close(); return; }
      if (!p) return;
      if (m.t === 's') Object.assign(p, { p: m.p, ry: m.ry, mv: m.mv, w: WOLVES.some((w) => w.id === m.w) ? m.w : null });
      if (m.t === 'chat') say(`${p.n}: ${String(m.m).slice(0, 120)}`);
      if (m.t === 'hit') {
        const v = players[m.id];
        if (!v || !v.al || !p.al || v.tm === p.tm || resetTimer) return;
        v.hp -= Math.min(Math.max(m.dmg, 0), 400);
        if (v.hp <= 0) { v.hp = 0; v.al = false; v.d += 1; p.k += 1; sendTo(id, { t: 'kill' }); say(`${p.n} ☠ ${v.n}`); checkRound(); }
      }
    };

    function say(line) {
      const m = { t: 'line', line };
      Object.values(conns).forEach((c) => c.open && c.send(m));
      receive(m);
    }
    function receive(m) {
      if (m.t === 'line') setLines((l) => [...l.slice(-5), m.line]);
      if (m.t === 'kill') updateDoc(doc(db, 'users', user.uid), { coins: increment(50) }).catch(() => setNote('Para eklenemedi'));
      if (m.t === 'spawn') { if (m.id) me.id = m.id; me.tm = m.tm; me.al = true; me.hp = 100; spawn(m.p); }
      if (m.t === 'w') { world = m; apply(); }
    }
    function apply() {
      const mine = world.p[me.id];
      if (mine) { me.hp = mine.hp; me.al = mine.al; }
    }
    const toHost = (m) => { if (host) handle(me.id, m); else if (conn?.open) conn.send(m); };
    const fail = (msg) => { if (!dead) setHud((h) => ({ ...h, msg })); };

    peer.on('error', (e) => fail(e.type === 'unavailable-id' ? 'Bu oda kodu kullanımda' : e.type === 'peer-unavailable' ? 'Oda bulunamadı' : 'Bağlantı hatası: ' + e.type));
    peer.on('open', () => {
      if (host) {
        me.id = peer.id;
        addPlayer(me.id, nick);
        peer.on('connection', (c) => {
          conns[c.peer] = c;
          c.on('data', (m) => handle(c.peer, m));
          c.on('close', () => { delete conns[c.peer]; delete players[c.peer]; checkRound(); });
        });
      } else {
        conn = peer.connect(PREFIX + room);
        conn.on('open', () => conn.send({ t: 'join', n: nick }));
        conn.on('data', receive);
        conn.on('close', () => { conn = null; world.p = {}; fail('Oda kapandı veya dolu'); });
      }
    });

    const ray = new THREE.Raycaster();
    const shoot = (now, heavy) => {
      const claws = wolf && inv.current.own.includes('claw-' + wolf);
      const g = wolf ? (claws ? (heavy ? HEAVY : SLASH) : SLAP) : GUNS[weapon];
      if (!me.al || now < nextShot || reloadEnd) return;
      if (!wolf && !ammo[weapon]) { reloadEnd = now + g.reload; return; }
      if (!wolf) ammo[weapon] -= 1;
      nextShot = now + g.rate;
      const spread = (g.spread || 0) * (me.ground ? 1 : 4);
      const targets = [...solids, floor, ...Object.values(actors).filter((a) => a.alive).flatMap((a) => a.hit)];
      ray.far = g.range || 200;
      for (let i = 0; i < (g.pellets || 1); i++) {
        ray.setFromCamera(new THREE.Vector2((Math.random() - 0.5) * spread * 2, (Math.random() - 0.5) * spread * 2), camera);
        const first = ray.intersectObjects(targets, false)[0];
        if (first?.object.userData.id) toHost({ t: 'hit', id: first.object.userData.id, dmg: g.dmg * (!g.range && first.object.userData.head ? (g.pellets ? 1.5 : 4) : 1) });
      }
      gun.position.z += g.range ? -0.4 : 0.08;
    };

    const wolfActor = (id, p) => {
      const w = WOLVES.find((x) => x.id === p.w);
      const fur = new THREE.Color(p.tm ? 0xc0392b : 0x2f6fd0).multiplyScalar(w.shade);
      const root = new THREE.Group();
      const part = (sx, sy, sz, x, y, z, c = fur) => { const m = box(sx, sy, sz, c); m.position.set(x, y, z); root.add(m); return m; };
      const body = part(0.8 * w.wide, 1, 0.55, 0, 1.45, 0);
      const head = part(0.5, 0.45, 0.5, 0, 2.25, -0.15);
      part(0.26, 0.2, 0.35, 0, 2.17, -0.52);
      part(w.mane + 0.6, w.mane, 0.4, 0, 1.95, 0.1, fur.clone().multiplyScalar(0.6));
      [-1, 1].forEach((k) => { part(0.12, w.ear, 0.1, k * 0.17, 2.47 + w.ear / 2, -0.1); part(0.08, 0.06, 0.02, k * 0.12, 2.32, -0.41, 0xffee55); });
      const limbs = [-1, 1].flatMap((k) => [part(0.22, 0.95, 0.25, k * 0.55 * w.wide, 1.4, 0), part(0.27, 0.95, 0.3, k * 0.22, 0.48, 0)]);
      body.userData = { id };
      head.userData = { id, head: true };
      scene.add(root);
      const update = (mv) => limbs.forEach((l, i) => { l.rotation.x = mv ? Math.sin(performance.now() / 90) * (i === 1 || i === 2 ? 0.7 : -0.7) : 0; });
      return { root, update, hit: [body, head], tm: p.tm, w: p.w, alive: true };
    };

    const actor = (id, p) => {
      const root = new THREE.Group();
      const model = clone(gltf.scene);
      model.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.set(p.tm ? 0xff7766 : 0x77aaff); o.frustumCulled = false; } });
      const body = box(0.7, 1.5, 0.5, 0);
      const head = box(0.35, 0.35, 0.35, 0);
      body.position.y = 0.75;
      head.position.y = 1.68;
      body.userData = { id };
      head.userData = { id, head: true };
      body.material.visible = head.material.visible = false;
      root.add(model, body, head);
      scene.add(root);
      const mixer = new THREE.AnimationMixer(model);
      const clip = (n) => mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, n));
      const idle = clip('Idle'), run = clip('Run');
      idle.play();
      run.play();
      const update = (mv, dt) => { idle.setEffectiveWeight(mv ? 0 : 1); run.setEffectiveWeight(mv ? 1 : 0); mixer.update(dt); };
      return { root, update, hit: [body, head], tm: p.tm, w: p.w, alive: true };
    };

    const solidAt = (x, y, z) => BOXES.find(([bx, bz, w, h, d]) => Math.abs(x - bx) < w / 2 + 0.35 && Math.abs(z - bz) < d / 2 + 0.35 && y < h - 0.01);

    const down = (e) => {
      if (e.target.tagName === 'INPUT') return;
      keys[e.code] = true;
      const n = e.code.startsWith('Digit') ? Number(e.code[5]) - 1 : -1;
      if (GUNS[n] && (!GUNS[n].price || inv.current.own.includes(GUNS[n].id))) { weapon = n; reloadEnd = 0; }
      if (e.code === 'KeyR' && !wolf && !reloadEnd && ammo[weapon] < GUNS[weapon].mag) reloadEnd = performance.now() + GUNS[weapon].reload;
      if (e.code === 'KeyV') {
        const id = inv.current.wolf;
        if (wolf) wolf = null;
        else if (inv.current.own.includes(id)) wolf = id;
        else setNote('Önce marketten (B) bir kurt al');
        reloadEnd = 0;
      }
      if (e.code === 'KeyT' || e.code === 'KeyB') {
        e.preventDefault();
        Object.keys(keys).forEach((k) => delete keys[k]);
        firing = false;
        document.exitPointerLock();
        if (e.code === 'KeyT') setChat(''); else setShop((v) => !v);
      }
      if (e.code === 'Space') e.preventDefault();
    };
    api.current.send = (m) => toHost({ t: 'chat', m });
    const up = (e) => { keys[e.code] = false; };
    const locked = () => document.pointerLockElement === renderer.domElement;
    const mouseDown = (e) => {
      if (e.button === 2 && locked()) return shoot(performance.now(), true);
      if (e.button) return;
      if (!locked()) return renderer.domElement.requestPointerLock();
      firing = true;
      shoot(performance.now());
    };
    const mouseUp = () => { firing = false; };
    const move = (e) => {
      if (!locked()) return;
      camera.rotation.y -= e.movementX * 0.0022;
      camera.rotation.x = Math.max(-1.5, Math.min(1.5, camera.rotation.x - e.movementY * 0.0022));
    };
    const resize = () => { camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); renderer.setSize(el.clientWidth, el.clientHeight); };
    const events = [[window, 'keydown', down], [window, 'keyup', up], [renderer.domElement, 'mousedown', mouseDown], [window, 'mouseup', mouseUp], [window, 'mousemove', move], [window, 'resize', resize], [renderer.domElement, 'contextmenu', (e) => e.preventDefault()]];
    events.forEach(([t, n, f]) => t.addEventListener(n, f));

    const net = setInterval(() => {
      if (!me.id) return;
      toHost({ t: 's', p: me.pos.toArray(), ry: camera.rotation.y, w: wolf, mv: ['KeyW', 'KeyA', 'KeyS', 'KeyD'].some((k) => keys[k]) });
      if (host) {
        const m = { t: 'w', p: players, sc: world.sc, msg: world.msg };
        Object.values(conns).forEach((c) => c.open && c.send(m));
        apply.call(null, (world.p = players));
      }
      const mine = world.p[me.id];
      setHud({
        hp: me.hp, sc: [...world.sc], gun: wolf ? (inv.current.own.includes('claw-' + wolf) ? 'Pençe' : 'Tokat') : GUNS[weapon].name, ammo: wolf || GUNS[weapon].range ? '' : reloadEnd ? '…' : ammo[weapon],
        list: Object.values(world.p).map((p) => ({ ...p })),
        msg: world.msg || (mine && !mine.al ? 'Öldün, tur bitince doğacaksın' : ''),
      });
    }, 50);

    let last = performance.now();
    renderer.setAnimationLoop((now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (reloadEnd && now >= reloadEnd) { ammo[weapon] = GUNS[weapon].mag; reloadEnd = 0; }
      if (firing && !wolf && GUNS[weapon].auto) shoot(now);
      if (me.al) {
        const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
        const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
        const speed = ((keys.ShiftLeft ? 3.5 : wolf ? 10 : 7) * dt) / (Math.hypot(f, s) || 1);
        const sin = Math.sin(camera.rotation.y), cos = Math.cos(camera.rotation.y);
        const nx = me.pos.x + (-sin * f + cos * s) * speed;
        const nz = me.pos.z + (-cos * f - sin * s) * speed;
        if (!solidAt(nx, me.pos.y, me.pos.z)) me.pos.x = nx;
        if (!solidAt(me.pos.x, me.pos.y, nz)) me.pos.z = nz;
        if (keys.Space && me.ground) me.vy = 6.5;
        me.vy -= 18 * dt;
        let y = me.pos.y + me.vy * dt;
        const under = solidAt(me.pos.x, y, me.pos.z);
        const floorY = under ? under[3] : 0;
        me.ground = y <= floorY;
        if (me.ground) { y = floorY; me.vy = 0; }
        me.pos.y = y;
      }
      camera.position.set(me.pos.x, me.al ? me.pos.y + (wolf ? 2.3 : 1.65) : 25, me.pos.z);
      const g = GUNS[weapon];
      gun.visible = me.al;
      gun.material.color.set(wolf ? (me.tm ? 0xc0392b : 0x2f6fd0) : 0x222222);
      gun.scale.set(wolf ? 2 : 1, wolf ? 1.5 : 1, wolf ? 0.4 : g.len);
      gun.position.x = 0.22;
      gun.position.y = -0.2;
      gun.position.z += (-0.3 - g.len / 2 - gun.position.z) * 0.2;
      if (gltf) {
        Object.entries(world.p).forEach(([id, p]) => {
          if (id === me.id) return;
          if (actors[id] && (actors[id].tm !== p.tm || actors[id].w !== p.w)) { scene.remove(actors[id].root); delete actors[id]; }
          const a = actors[id] || (actors[id] = p.w ? wolfActor(id, p) : actor(id, p));
          const target = new THREE.Vector3(...p.p);
          if (a.root.position.distanceTo(target) > 5) a.root.position.copy(target); else a.root.position.lerp(target, 0.3);
          a.root.rotation.y = p.ry;
          a.root.visible = a.alive = p.al;
          a.update(p.mv, dt);
        });
      }
      Object.keys(actors).forEach((id) => { if (!world.p[id]) { scene.remove(actors[id].root); delete actors[id]; } });
      renderer.render(scene, camera);
    });

    return () => {
      dead = true;
      clearInterval(net);
      clearTimeout(resetTimer);
      renderer.setAnimationLoop(null);
      events.forEach(([t, n, f]) => t.removeEventListener(n, f));
      if (locked()) document.exitPointerLock();
      setLines([]); setShop(false); setChat(null);
      peer.destroy();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [session]);

  const start = (host) => {
    const room = host ? Math.random().toString(36).slice(2, 7).toUpperCase() : code.trim().toUpperCase();
    if (room) setSession({ host, room, nick: name.trim() || 'Oyuncu' });
  };
  const buy = async (id, price) => {
    const ref = doc(db, 'users', user.uid);
    try {
      await runTransaction(db, async (tx) => {
        const d = (await tx.get(ref)).data();
        const own = d.fps?.own || [];
        if (own.includes(id)) return;
        if ((d.coins || 0) < price) throw new Error('Yetersiz para');
        tx.update(ref, { coins: d.coins - price, 'fps.own': [...own, id] });
      });
      setNote('Alındı');
    } catch (e) { setNote(e.message); }
  };
  const items = [
    ...GUNS.filter((g) => g.price),
    ...WOLVES,
    ...WOLVES.map((w) => ({ id: 'claw-' + w.id, name: w.name.split(' ')[0] + ' pençesi', price: CLAW })),
  ];
  const input = { padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' };
  const btn = { ...input, cursor: 'pointer', background: '#7c3aed' };

  if (!session) return (
    <div style={{ maxWidth: 320, margin: '0 auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 10, color: '#fff' }}>
      <h2>Mini FPS (PC)</h2>
      <input style={input} value={name} maxLength={16} onChange={(e) => setName(e.target.value)} placeholder="İsmin" />
      <button style={btn} onClick={() => start(true)}>Oda kur</button>
      <input style={input} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Oda kodu" />
      <button style={btn} onClick={() => start(false)}>Odaya katıl</button>
      <button style={input} onClick={onExit}>Geri</button>
      <small>WASD hareket, Space zıpla, Shift yavaş, 1-6 silah, R şarjör, B market, T mesaj, V kurt, sağ tık ağır pençe</small>
    </div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, color: '#fff', textShadow: '0 1px 3px #000', userSelect: 'none' }}>
      <div ref={mount} style={{ width: '100%', height: '100%' }} />
      <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', pointerEvents: 'none', fontSize: 22 }}>+</div>
      <div style={{ position: 'absolute', top: 10, left: 12 }}>
        <div>Oda: {session.room} | Mavi {hud.sc[0]} - {hud.sc[1]} Kırmızı</div>
        {hud.list.map((p) => <div key={p.id} style={{ color: p.tm ? '#fca5a5' : '#93c5fd', fontSize: 12 }}>{p.n} {p.k}/{p.d}</div>)}
      </div>
      <div style={{ position: 'absolute', top: '30%', width: '100%', textAlign: 'center', pointerEvents: 'none' }}>{hud.msg}</div>
      <div style={{ position: 'absolute', bottom: 16, left: 16, fontSize: 22 }}>Can {hud.hp}</div>
      <div style={{ position: 'absolute', bottom: 16, right: 16, fontSize: 22 }}>{hud.gun} {hud.ammo}</div>
      <div style={{ position: 'absolute', bottom: 60, left: 16, fontSize: 13 }}>
        {lines.map((l, i) => <div key={i}>{l}</div>)}
        {chat !== null && <input autoFocus style={input} value={chat} maxLength={120} onChange={(e) => setChat(e.target.value)} onKeyDown={(e) => {
          if (e.key === 'Enter' && chat.trim()) api.current.send(chat.trim());
          if (e.key === 'Enter' || e.key === 'Escape') setChat(null);
        }} />}
      </div>
      <div style={{ position: 'absolute', bottom: 16, width: '100%', textAlign: 'center', pointerEvents: 'none' }}>Para {userDoc?.coins || 0} {note}</div>
      {shop && <div style={{ position: 'absolute', top: '10%', left: '50%', transform: 'translateX(-50%)', width: 380, maxHeight: '75%', overflow: 'auto', background: '#0f172a', padding: 12, borderRadius: 10 }}>
        {items.map((it) => {
          const owned = inv.current.own.includes(it.id);
          const isWolf = WOLVES.some((w) => w.id === it.id);
          return <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
            <span>{it.name}</span>
            <button style={btn} disabled={owned && !isWolf} onClick={() => owned ? updateDoc(doc(db, 'users', user.uid), { 'fps.wolf': it.id }) : buy(it.id, it.price)}>
              {!owned ? it.price : !isWolf ? 'Sende' : inv.current.wolf === it.id ? 'Seçili' : 'Seç'}
            </button>
          </div>;
        })}
        <button style={input} onClick={() => setShop(false)}>Kapat (B)</button>
      </div>}
      <button style={{ ...input, position: 'absolute', top: 10, right: 12 }} onClick={() => setSession(null)}>Çık</button>
    </div>
  );
}
