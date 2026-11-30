// Builds dist/ from src/ for Firebase Hosting: fills the download button from site.config.json, puts a fingerprint
// on the stylesheet and the fonts so they can be cached for a year, and stops with a clear message on a bad setting.
// No dependencies:  node scripts/build.mjs        (PROJECT_ID, from the deploy workflow, gives the site's address)
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const out = join(root, 'dist');
const cfg = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));

function fail(msg) {
  console.error(`build: ${msg}`);
  process.exit(1);
}
const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 10);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ------------------------------------------------------------------ the settings
const project = String(process.env.PROJECT_ID || '').trim();
const siteUrl = String(cfg.siteUrl || (project ? `https://${project}.web.app` : '')).trim().replace(/\/+$/, '');
const apkUrl = String(cfg.apkUrl || '').trim();
const playUrl = String(cfg.playUrl || '').trim();
const whatsapp = String(cfg.whatsapp || '').replace(/[\s+\-()]/g, '');
const apkMb = Number(cfg.apkSizeMb) || 0;
for (const [key, value] of [['siteUrl', siteUrl], ['apkUrl', apkUrl], ['playUrl', playUrl]]) {
  if (value && !/^https:\/\/[^\s"'<>]+$/.test(value)) fail(`${key} لازم يكون رابط كامل يبدأ بـ https://  ←  ${value}`);
}
if (whatsapp && !/^\d{8,15}$/.test(whatsapp)) {
  fail(`whatsapp لازم يكون أرقام بس، بالصيغة الدولية من غير + (مثلًا 2499xxxxxxxx)  ←  ${cfg.whatsapp}`);
}

// ------------------------------------------------------------------ the download button: APK, then Play, then WhatsApp, then «قريبًا»
const svg = (d, sw = 2.5, size = 24) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" ` +
  `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  play: '<path d="M8 5.5v13l10-6.5z"/>',
  chat: '<path d="M4 18.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
};
const waHref = whatsapp ? `https://wa.me/${whatsapp}?text=${encodeURIComponent('السلام عليكم، عندي سؤال عن تطبيق تاجر')}` : '';

let mode, cta, note;
if (apkUrl) {
  mode = 'APK';
  cta = `<a class="cta" href="${esc(apkUrl)}">${svg(ICON.download)}نزّل تاجر مجانًا</a>`;
  note = apkMb ? `لتلفونات أندرويد · ${apkMb} ميقا` : 'لتلفونات أندرويد';
} else if (playUrl) {
  mode = 'Google Play';
  cta = `<a class="cta" href="${esc(playUrl)}">${svg(ICON.play)}نزّل تاجر من Google Play</a>`;
  note = 'لتلفونات أندرويد';
} else if (waHref) {
  mode = 'واتساب';
  cta = `<a class="cta" href="${esc(waHref)}">${svg(ICON.chat, 2)}اطلب تاجر في واتساب</a>`;
  note = 'لتلفونات أندرويد · قريب في Google Play';
} else {
  mode = 'قريبًا';
  cta = `<span class="cta is-soon">${svg(ICON.clock, 2.2)}قريبًا على أندرويد</span>`;
  note = 'قريب في Google Play';
}
// the WhatsApp question at the end, unless the button above already opens WhatsApp
const waButton = waHref && mode !== 'واتساب' ? `<a class="wa" href="${esc(waHref)}">${svg(ICON.chat, 2, 20)}اسألنا في واتساب</a>` : '';

// ------------------------------------------------------------------ fonts and images as they are; fingerprints on the rest
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(src, 'img'), join(out, 'img'), { recursive: true });
cpSync(join(src, 'fonts'), join(out, 'fonts'), { recursive: true });

const fontV = {};
for (const f of readdirSync(join(src, 'fonts'))) if (f.endsWith('.woff')) fontV[f] = hash(readFileSync(join(src, 'fonts', f)));
const withFontV = (text) =>
  text.replace(/\/fonts\/([a-z0-9-]+\.woff)/g, (_, f) => (fontV[f] ? `/fonts/${f}?v=${fontV[f]}` : fail(`الخط مش موجود في src/fonts: ${f}`)));

const css = withFontV(readFileSync(join(src, 'style.css'), 'utf8'));
writeFileSync(join(out, 'style.css'), css);

// the privacy page's contact line, once there is a WhatsApp number
const contact = waHref ? `<section><h2>التواصل</h2><p><a href="${esc(waHref)}">راسلنا في واتساب</a></p></section>` : '';

// every page in src/ (index.html, privacy.html…) through the same steps; a marker a page doesn't have is skipped
const pages = readdirSync(src).filter((f) => f.endsWith('.html'));
for (const page of pages) {
  let html = withFontV(readFileSync(join(src, page), 'utf8'));
  if (!html.includes('href="/style.css"')) fail(`${page} لازم يربط /style.css`);
  html = html.replace('href="/style.css"', () => `href="/style.css?v=${hash(css)}"`);
  html = siteUrl
    ? html.replaceAll('{{siteUrl}}', () => esc(siteUrl))
    : html.split('\n').filter((line) => !line.includes('{{siteUrl}}')).join('\n'); // no address yet: no canonical / preview tags
  html = html
    .replace('<!--cta-->', () => cta)
    .replace('<!--cta-end-->', () => cta)
    .replaceAll('<!--cta-note-->', () => note)
    .replace('<!--whatsapp-->', () => waButton)
    .replace('<!--contact-->', () => contact);
  const left = html.match(/\{\{[^}]*\}\}|<!--(cta|whatsapp|contact)[^>]*-->/);
  if (left) fail(`فضلت علامة ما اتملت في ${page}: ${left[0]}`);
  writeFileSync(join(out, page), html);
}

console.log(`الصفحات: ${pages.length} · زر التنزيل: ${mode} · واتساب: ${whatsapp ? 'موجود' : 'لسه'} · الرابط: ${siteUrl || 'لسه'}`);
