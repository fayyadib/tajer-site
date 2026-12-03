// database.rules.json from the repo to Firebase, and back (adapted from Al-Saigh's .github/scripts/firebase-rules.mjs).
//   node .github/scripts/firebase-rules.mjs check    ← the file reads as rules (no secret needed)
//   node .github/scripts/firebase-rules.mjs diff     ← compares the file with what is live, in the run's summary
//   node .github/scripts/firebase-rules.mjs deploy   ← puts the file live, then reads it back to confirm
//
// · Signs in with the service account in FIREBASE_SERVICE_ACCOUNT (env SA): a JWT signed with node:crypto,
//   exchanged for an OAuth token. No packages. The key, the token and any URL carrying them are never printed.
// · Compared by meaning, not text: comments are stripped on both sides and the JSON compared.
// · The database: https://<project>-default-rtdb.<region>.firebasedatabase.app, region europe-west1 (Belgium)
//   unless RTDB_REGION or DB_URL says otherwise.
import { createSign } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';

const MIRROR = 'database.rules.json';
const SCOPES = ['https://www.googleapis.com/auth/firebase.database', 'https://www.googleapis.com/auth/userinfo.email'];
const NET_MS = 20000;

function summary(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
}
function fail(msg) {
  console.log(`::error title=القواعد::${msg}`);
  process.exit(1);
}

/** Strips // and /* *\/ comments outside strings, so the rules read as JSON. */
export function stripComments(src) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      out += c;
      if (c === '\\') { out += src[++i] ?? ''; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  return out;
}
const canonical = (src) => JSON.stringify(JSON.parse(stripComments(src)), null, 2);

function readMirror() {
  const text = readFileSync(MIRROR, 'utf8');
  let rules;
  try { rules = JSON.parse(stripComments(text)); } catch (e) { fail(`${MIRROR} ما بيتقري JSON: ${e.message}`); }
  if (!rules || typeof rules.rules !== 'object') fail(`${MIRROR} لازم يبدأ بـ "rules"`);
  return text;
}

function account() {
  let sa;
  try { sa = JSON.parse(process.env.SA || ''); } catch { return null; }
  return sa && sa.client_email && sa.private_key && sa.project_id ? sa : null;
}

function dbUrl(sa) {
  if (process.env.DB_URL) return process.env.DB_URL.replace(/\/+$/, '');
  return `https://${sa.project_id}-default-rtdb.${process.env.RTDB_REGION || 'europe-west1'}.firebasedatabase.app`;
}

async function token(sa) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const claims = b64({ iss: sa.client_email, scope: SCOPES.join(' '), aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 });
  const sig = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
    signal: AbortSignal.timeout(NET_MS),
  });
  if (!res.ok) fail(`ما قدرنا ناخد رمز دخول من قوقل (${res.status})`);
  return (await res.json()).access_token;
}

async function rulesCall(sa, tok, method, body) {
  const res = await fetch(`${dbUrl(sa)}/.settings/rules.json`, {
    method,
    headers: { authorization: `Bearer ${tok}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body,
    signal: AbortSignal.timeout(NET_MS),
  });
  const text = await res.text();
  if (res.status === 404 || /ensure that you have the URL|not found/i.test(text)) {
    fail(`قاعدة البيانات مش موجودة في ${new URL(dbUrl(sa)).host}. اعملها من Firebase ← Realtime Database ← Create database (Belgium).`);
  }
  if (!res.ok) fail(`${method} القواعد رجعت ${res.status}: ${text.slice(0, 300)}`);
  return text;
}

const cmd = process.argv[2];
const mirror = readMirror();
if (cmd === 'check') {
  summary('القواعد بتتقري صاح.');
  process.exit(0);
}
const sa = account();
if (!sa) {
  summary('القواعد بتتقري صاح. ما في سر FIREBASE_SERVICE_ACCOUNT، فما اتقارنت بالمنشورة.');
  process.exit(0);
}
const tok = await token(sa);
if (cmd === 'diff') {
  const live = await rulesCall(sa, tok, 'GET');
  const same = canonical(live) === canonical(mirror);
  summary(same ? 'القواعد في الملف هي نفسها المنشورة.' : '**القواعد في الملف غير المنشورة.** بتتنشر لما الطلب يندمج في main.');
} else if (cmd === 'deploy') {
  await rulesCall(sa, tok, 'PUT', mirror);
  const after = await rulesCall(sa, tok, 'GET');
  if (canonical(after) !== canonical(mirror)) fail('اتنشرت، لكن المقروء بعد النشر غير الملف');
  summary(`القواعد اتنشرت في ${new URL(dbUrl(sa)).host} واتقرت تاني: هي نفس الملف.`);
} else {
  fail(`أمر ما معروف: ${cmd || '(فاضي)'} — check | diff | deploy`);
}
