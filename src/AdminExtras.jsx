// Admin: dosya durumu, arkadaşlar/kullanıcı silme, bildirim temizleme
import { useCallback, useEffect, useState } from 'react';
import { arrayRemove, collection, doc, getDoc, getDocs, writeBatch } from 'firebase/firestore';
import { auth, db } from './firebase';
import { publishCatalog, publishSets, publishColors, fetchColors } from './catalog';

const ms = (t) => t?.toMillis?.() ?? 0;
const when = (t) => (ms(t) ? new Date(ms(t)).toLocaleString('tr') : 'hiç');
const online = (u) => Date.now() - ms(u.lastSeenAt) < 150000;
const fail = (e) => (e.code === 'permission-denied' ? 'Yetki yok: Google ile giriş yap ve UID’ni admins koleksiyonuna ekle.' : e.message);
const all = async (name) => (await getDocs(collection(db, name))).docs;
const btn = { padding: '8px 12px', borderRadius: 8, border: '1px solid #4c3a8a', background: '#1c1830', color: '#ddd6fe', cursor: 'pointer', fontSize: 12 };
const box = { padding: 12, borderRadius: 12, border: '1px solid #2a2740', background: '#14131f', color: '#e2e8f0', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 };
const page = { padding: 14, display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 760, margin: '0 auto' };

async function commit(ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    ops.slice(i, i + 400).forEach(([type, ref, data]) => (type === 'del' ? b.delete(ref) : b.update(ref, data)));
    await b.commit();
  }
}

const FILES = [
  ['Item kataloğu', 'current', publishCatalog, (d) => `Sürüm ${d.version}`],
  ['Renk dosyası', 'colors', publishColors, async () => `${Object.keys(await fetchColors()).length} item rengi`],
  ['Set dosyası', 'sets', publishSets, (d) => `${d.sets?.length ?? 0} set`],
];

function FileCard({ title, id, publish, detail }) {
  const [state, setState] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const s = await getDoc(doc(db, 'catalog', id));
      setState(s.exists() ? { ok: true, at: when(s.data().updatedAt), info: await detail(s.data()) } : { ok: false });
    } catch (e) { setMsg(fail(e)); }
  }, [id, detail]);
  useEffect(() => { load(); }, [load]);
  const upload = async (e) => {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;
    setBusy(true); setMsg(`${file.name} (${(file.size / 1048576).toFixed(1)} MB) yükleniyor, sayfayı kapatma…`);
    try { await publish(file); setMsg(`✅ ${file.name} yüklendi.`); await load(); } catch (err) { setMsg(`❌ Yüklenemedi: ${fail(err)}`); }
    setBusy(false); input.value = '';
  };
  return (
    <div style={box}>
      <b>{title}</b>
      <span style={{ color: state?.ok ? '#4ade80' : '#f87171' }}>{!state ? 'Kontrol ediliyor…' : state.ok ? `✅ Yüklü · ${state.info} · ${state.at}` : '❌ Yüklü değil'}</span>
      <input type="file" accept=".json,.txt,application/json" disabled={busy} onChange={upload} />
      {busy && <progress style={{ width: '100%' }} />}
      {msg && <span>{msg}</span>}
    </div>
  );
}

export function FilesTab() {
  return <div style={page}>{FILES.map(([title, id, publish, detail]) => <FileCard key={id} title={title} id={id} publish={publish} detail={detail} />)}</div>;
}

// Kullanıcıları ve onlara bağlı her kaydı siler (adminler korunur)
async function wipeUsers(ids) {
  const users = await all('users');
  const gone = new Set(users.filter((u) => ids.includes(u.id) && !u.data().isAdmin && u.id !== auth.currentUser?.uid).map((u) => u.id));
  const ops = [];
  const links = { notifications: ['userId', 'fromUid'], friendRequests: ['from', 'to'], roomInvites: ['invitedUid', 'inviterUid'], gameRoomInvites: ['invitedUid', 'inviterUid'], rooms: ['ownerId'], game_rooms: ['ownerId'] };
  for (const [name, keys] of Object.entries(links)) {
    (await all(name)).forEach((d) => { if (keys.some((k) => gone.has(d.data()[k]))) ops.push(['del', d.ref]); });
  }
  gone.forEach((id) => ['userPrivate', 'itemStats', 'users'].forEach((c) => ops.push(['del', doc(db, c, id)])));
  users.forEach((u) => {
    const lost = (u.data().friends || []).filter((f) => gone.has(f));
    if (lost.length && !gone.has(u.id)) ops.push(['upd', u.ref, { friends: arrayRemove(...lost) }]);
  });
  await commit(ops);
  return gone.size;
}

export function FriendsTab() {
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState('Yükleniyor…');
  const load = useCallback(async () => {
    try { setUsers((await all('users')).map((d) => ({ ...d.data(), id: d.id }))); setMsg(''); } catch (e) { setMsg(fail(e)); }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const name = (u) => u.displayName || u.ww?.username || u.ww?.nick || u.id;
  const list = users.filter((u) => `${name(u)} ${u.id}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => online(b) - online(a) || ms(b.lastSeenAt || b.lastLoginAt) - ms(a.lastSeenAt || a.lastLoginAt));
  const remove = async (ids) => {
    setMsg('Siliniyor…');
    try { const n = await wipeUsers(ids); await load(); setMsg(`${n} kullanıcı silindi.`); } catch (e) { setMsg(fail(e)); }
  };
  return (
    <div style={page}>
      <input style={{ ...box, fontSize: 16 }} placeholder="Kullanıcı ara" value={q} onChange={(e) => setQ(e.target.value)} />
      <div style={{ color: '#94a3b8', fontSize: 12 }}>{users.length} kullanıcı · {users.filter(online).length} çevrimiçi {msg}</div>
      {list.slice(0, 200).map((u) => (
        <div key={u.id} style={box}>
          <div style={{ cursor: 'pointer' }} onClick={() => setOpen(open === u.id ? null : u.id)}>
            {online(u) ? '🟢' : '⚪'} <b>{name(u)}</b>{u.isAdmin ? ' (admin)' : ''} · {u.friends?.length || 0} arkadaş
          </div>
          {open === u.id && (
            <>
              <small>Son görülme: {when(u.lastSeenAt || u.lastLoginAt)}</small>
              {(u.friends || []).map((f) => {
                const x = byId.get(f);
                return <div key={f}>{x && online(x) ? '🟢' : '⚪'} {x ? name(x) : `${f} (silinmiş)`} <small>{x && !online(x) ? when(x.lastSeenAt || x.lastLoginAt) : ''}</small></div>;
              })}
              {!u.isAdmin && <button type="button" style={btn} onClick={() => window.confirm(`${name(u)} tamamen silinsin mi? Geri alınamaz.`) && remove([u.id])}>🗑 Kullanıcıyı tamamen sil</button>}
            </>
          )}
        </div>
      ))}
      <button type="button" style={{ ...btn, color: '#fca5a5' }} onClick={() => window.prompt('Admin olmayan TÜM kullanıcılar silinecek. Onay için SİL yaz.') === 'SİL' && remove(users.map((u) => u.id))}>⚠️ Tüm kullanıcıları sil</button>
    </div>
  );
}

const CLEAN = [
  ['Okunmuş bildirimler', 'notifications', (d) => d.read],
  ['7 günden eski bildirimler', 'notifications', (d) => ms(d.createdAt) < Date.now() - 7 * 86400000],
  ['Tüm bildirimler', 'notifications', () => true],
  ['Arkadaşlık istekleri', 'friendRequests', () => true],
  ['Oda davetleri', 'roomInvites', () => true],
  ['Oyun davetleri', 'gameRoomInvites', () => true],
];

export function NotifsTab() {
  const [data, setData] = useState({});
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    try {
      const names = [...new Set(CLEAN.map((c) => c[1]))];
      const docs = await Promise.all(names.map(all));
      setData(Object.fromEntries(names.map((n, i) => [n, docs[i]])));
    } catch (e) { setMsg(fail(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <div style={page}>
      {CLEAN.map(([label, name, test]) => {
        const hit = (data[name] || []).filter((d) => test(d.data()));
        return (
          <button key={label} type="button" style={{ ...btn, textAlign: 'left' }} disabled={!hit.length}
            onClick={async () => {
              if (!window.confirm(`${hit.length} kayıt silinsin mi?`)) return;
              try { await commit(hit.map((d) => ['del', d.ref])); setMsg(`${hit.length} kayıt silindi.`); await load(); } catch (e) { setMsg(fail(e)); }
            }}>
            🗑 {label} ({hit.length})
          </button>
        );
      })}
      <span style={{ color: '#a78bfa', fontSize: 13 }}>{msg}</span>
    </div>
  );
}
