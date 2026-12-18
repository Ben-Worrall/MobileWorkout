#!/usr/bin/env node
// Verifies the v1.4.0 cloud rules (body weights + profile pictures) against the live Supabase project.
// Usage: SUPABASE_SERVICE_KEY=sb_secret_... node scripts/v140-test.js   (creates and deletes its own test users)
const URL = 'https://shrawyvdtfrccroetnxy.supabase.co';
const ANON = 'sb_publishable_ELZL-cFF_0FBVFn5i--Kzg_G4Lz5S_B';
const SVC = process.env.SUPABASE_SERVICE_KEY;
if (!SVC) { console.error('Set SUPABASE_SERVICE_KEY first.'); process.exit(2); }
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); };

const admin = async (method, path, body) => {
  const r = await fetch(URL + path, { method, headers: { apikey: SVC, Authorization: 'Bearer ' + SVC, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return r.json().catch(() => ({}));
};
const login = async (email, password) => {
  const r = await fetch(URL + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return (await r.json()).access_token;
};
const call = async (token, method, path, body, prefer) => {
  const headers = { apikey: ANON, Authorization: 'Bearer ' + (token || ANON), 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(URL + '/rest/v1/' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
};
const upload = async (token, path, bytes) => {
  const r = await fetch(`${URL}/storage/v1/object/avatars/${path}`, {
    method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + (token || ANON), 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes,
  });
  return r.status;
};
// smallest valid JPEG header bytes are enough for the storage rules
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');

(async () => {
  const s = Date.now(), users = [];
  const mk = async tag => {
    const u = await admin('POST', '/auth/v1/admin/users', { email: `v140.${tag}.${s}@example.com`, password: 'V140Test-1234', email_confirm: true });
    users.push(u.id);
    return { id: u.id, token: await login(u.email, 'V140Test-1234') };
  };
  try {
    const A = await mk('a'), B = await mk('b');
    const row = { id: 'bw-2026-12-13', date: '2026-12-13', weight: 80.5, created_at: Date.now() };

    let r = await call(A.token, 'POST', 'body_weights?on_conflict=user_id,id', { ...row, user_id: A.id }, 'resolution=merge-duplicates,return=minimal');
    check('A can save a weigh-in', r.status === 201, 'HTTP ' + r.status + ' ' + r.text.slice(0, 80));
    r = await call(B.token, 'POST', 'body_weights?on_conflict=user_id,id', { ...row, weight: 70, user_id: B.id }, 'resolution=merge-duplicates,return=minimal');
    check('B can save a weigh-in with the SAME date id', r.status === 201, 'HTTP ' + r.status + ' ' + r.text.slice(0, 80));
    r = await call(A.token, 'POST', 'body_weights?on_conflict=user_id,id', { ...row, weight: 81, user_id: A.id }, 'resolution=merge-duplicates,return=minimal');
    check('re-saving the same day updates it', r.status === 200 || r.status === 201, 'HTTP ' + r.status);
    r = await call(A.token, 'GET', 'body_weights?select=*');
    check('A sees only their own weigh-in, updated', r.json && r.json.length === 1 && r.json[0].weight === 81, JSON.stringify(r.json));
    r = await call(B.token, 'GET', `body_weights?select=*&user_id=eq.${A.id}`);
    check('B cannot read A\'s weigh-ins', Array.isArray(r.json) && r.json.length === 0);
    r = await call(B.token, 'POST', 'body_weights', { id: 'bw-x', date: '2026-12-01', weight: 1, user_id: A.id }, 'return=minimal');
    check('B cannot write a weigh-in into A\'s account', r.status >= 400, 'HTTP ' + r.status);
    r = await call(null, 'GET', 'body_weights?select=*');
    check('anonymous cannot read weigh-ins', r.status >= 400 || (Array.isArray(r.json) && r.json.length === 0), 'HTTP ' + r.status);

    check('A can upload their own profile picture', (await upload(A.token, `${A.id}/avatar.jpg`, JPEG)) === 200);
    const st = await upload(B.token, `${A.id}/avatar.jpg`, JPEG);
    check('B cannot overwrite A\'s profile picture', st >= 400, 'HTTP ' + st);
    const an = await upload(null, `${A.id}/evil.jpg`, JPEG);
    check('anonymous cannot upload', an >= 400, 'HTTP ' + an);
    const pub = await fetch(`${URL}/storage/v1/object/public/avatars/${A.id}/avatar.jpg`);
    check('profile pictures are viewable by link (friends can see them)', pub.status === 200, 'HTTP ' + pub.status);

    await call(A.token, 'POST', 'profiles', { user_id: A.id, username: 'v140a_' + String(s).slice(-6) }, 'return=minimal');
    r = await call(A.token, 'PATCH', `profiles?user_id=eq.${A.id}`, { avatar_url: 'https://example.com/a.jpg' }, 'return=minimal');
    check('A can set avatar_url on their profile', r.status === 204, 'HTTP ' + r.status);
    r = await call(A.token, 'POST', 'rpc/my_friends', {});
    check('my_friends still works (now returns avatar_url)', r.status === 200, 'HTTP ' + r.status + ' ' + r.text.slice(0, 80));

    await fetch(`${URL}/storage/v1/object/avatars/${A.id}/avatar.jpg`, { method: 'DELETE', headers: { apikey: SVC, Authorization: 'Bearer ' + SVC } });
  } finally {
    for (const id of users) await admin('DELETE', '/auth/v1/admin/users/' + id);
  }
  console.log(`\n${pass} passed, ${fail} failed. Test users deleted.`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
