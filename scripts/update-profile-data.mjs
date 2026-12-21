/* Daily updater for data/metrics.js. Run by .github/workflows/update-profile-data.yml.

   What it does
   1. Google Scholar (through SerpApi, needs the SERPAPI_KEY secret):
      total citations, h-index, i10-index and the citation count of each paper.
   2. ORCID: finds published works that are not yet listed in data/content.js
      and adds them, with authors, volume and pages from Crossref.
   If a source fails, the values it gave last time are kept, so the site never breaks.
   The file is only rewritten when a number or a work actually changes.

   Local test with saved responses: FIXTURES=folder node scripts/update-profile-data.mjs
   (folder holding scholar.json, orcid.json and crossref-<doi with / replaced by _>.json) */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHOLAR_ID = 'nRksePcAAAAJ';
const ORCID = '0000-0001-7932-3141';
const OUT = path.join(ROOT, 'data', 'metrics.js');
const FIX = process.env.FIXTURES;

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/₂/g, '2').replace(/[^a-z0-9]+/g, ' ').trim();
const sameTitle = (a, b) => { const x = norm(a), y = norm(b); return x && y && (x === y || x.startsWith(y) || y.startsWith(x)); };

async function getJSON(url, fixture) {
  if (FIX) return JSON.parse(fs.readFileSync(path.join(FIX, fixture), 'utf8'));
  const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'academic-site-updater/1.0' } });
  if (!r.ok) throw new Error(`${r.status} ${url.replace(/api_key=[^&]+/, 'api_key=***')}`);
  return r.json();
}

/* publications written by hand in data/content.js */
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data', 'content.js'), 'utf8'), ctx);
const manual = ctx.window.SITE.publications || [];

/* what we published last time */
let prev = { updated: null, scholar: null, cites: {}, added: [] };
if (fs.existsSync(OUT)) {
  const c = { window: {} };
  try { vm.runInNewContext(fs.readFileSync(OUT, 'utf8'), c); prev = { ...prev, ...c.window.SITE_AUTO }; } catch (e) { console.warn('Could not read old metrics.js:', e.message); }
}
const next = JSON.parse(JSON.stringify(prev));

/* 1. Google Scholar via SerpApi */
if (process.env.SERPAPI_KEY || FIX) {
  try {
    const j = await getJSON(`https://serpapi.com/search.json?engine=google_scholar_author&author_id=${SCHOLAR_ID}&hl=en&num=100&api_key=${process.env.SERPAPI_KEY}`, 'scholar.json');
    if (j.error) throw new Error(j.error);
    const t = j.cited_by?.table || [];
    const pick = k => t.find(r => r[k])?.[k]?.all;
    const total = pick('citations'), h = pick('h_index'), i10 = pick('i10_index');
    if (Number.isFinite(total)) next.scholar = { citations: total, h_index: h ?? null, i10_index: i10 ?? null };
    const cites = {};
    for (const a of j.articles || []) cites[norm(a.title)] = a.cited_by?.value ?? 0;
    if (Object.keys(cites).length) next.cites = cites;
    console.log(`Scholar: ${total} citations, h-index ${h}, ${Object.keys(cites).length} papers`);
  } catch (e) { console.warn('Scholar skipped, keeping old values:', e.message); }
} else console.warn('SERPAPI_KEY is not set, Scholar skipped');

/* 2. ORCID works missing from content.js */
const typeOf = { 'journal-article': 'j', 'preprint': 'pre', 'book-chapter': 'ch', 'conference-paper': 'conf', 'conference-abstract': 'conf' };
try {
  const o = await getJSON(`https://pub.orcid.org/v3.0/${ORCID}/works`, 'orcid.json');
  const works = (o.group || []).map(g => g['work-summary'][0]).map(w => ({
    type: typeOf[w.type], title: w.title?.title?.value, year: +w['publication-date']?.year?.value || null,
    doi: (w['external-ids']?.['external-id'] || []).find(e => e['external-id-type'] === 'doi')?.['external-id-value']?.toLowerCase()
  })).filter(w => w.type && w.title);
  const known = [...manual, ...next.added];
  const isKnown = w => known.some(p => (w.doi && p.doi && p.doi.toLowerCase() === w.doi) || sameTitle(p.t, w.title));
  /* a preprint whose paper is already listed is the same work */
  const hasPaper = w => w.type === 'pre' && [...known, ...works.filter(x => x.type !== 'pre').map(x => ({ t: x.title }))].some(p => sameTitle(p.t, w.title));
  for (const w of works) {
    if (isKnown(w) || hasPaper(w)) continue;
    const p = { y: w.year, type: w.type, t: w.title, a: [], v: '', doi: w.doi || undefined, auto: true };
    if (w.doi) {
      try {
        const m = (await getJSON(`https://api.crossref.org/works/${encodeURIComponent(w.doi)}`, `crossref-${w.doi.replace(/\//g, '_')}.json`)).message;
        const ini = g => String(g || '').split(/[\s-]+/).filter(Boolean).map(x => x[0].toUpperCase() + '.').join(' ');
        p.a = (m.author || []).map(a => a.family ? `${a.family}, ${ini(a.given)}`.trim() : a.name).filter(Boolean);
        p.v = (m['container-title'] || [])[0] || m.publisher || '';
        if (m.volume) p.vol = m.volume;
        if (m.issue) p.no = m.issue;
        if (m.page) p.pages = m.page.replace('-', '–'); else if (m['article-number']) p.pages = m['article-number'];
        const yy = m.published?.['date-parts']?.[0]?.[0]; if (yy) p.y = yy;
        if ((m.title || [])[0]) p.t = m.title[0];
      } catch (e) { console.warn('Crossref failed for', w.doi, e.message); }
    }
    if (!p.a.length) continue;              /* never show a work without its authors */
    console.log('New work from ORCID:', p.t);
    next.added.push(p);
    known.push(p);
  }
} catch (e) { console.warn('ORCID skipped, keeping old list:', e.message); }

/* write only when something changed */
const body = o => JSON.stringify({ scholar: o.scholar, cites: o.cites, added: o.added });
if (body(next) === body(prev) && fs.existsSync(OUT)) { console.log('No change.'); process.exit(0); }
next.updated = new Date().toISOString().slice(0, 10);
fs.writeFileSync(OUT, `/* Written automatically every day by scripts/update-profile-data.mjs. Do not edit by hand:
   to change a paper, edit data/content.js instead (it always wins over this file). */
window.SITE_AUTO = ${JSON.stringify(next, null, 2)};
`);
console.log('data/metrics.js updated', next.updated);
