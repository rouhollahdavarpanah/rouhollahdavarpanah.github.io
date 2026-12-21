/* Renders everything in data/content.js into the page. */
(function () {
  const S = window.SITE || {};

  /* merge the daily automatic data (data/metrics.js): Scholar citation counts and
     works found on ORCID. Anything written by hand in data/content.js wins. */
  const A = window.SITE_AUTO || null;
  if (A) {
    const nt = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/₂/g, '2').replace(/[^a-z0-9]+/g, ' ').trim();
    const same = (x, y) => { x = nt(x); y = nt(y); return x && y && (x === y || x.startsWith(y) || y.startsWith(x)); };
    S.publications = S.publications || [];
    (A.added || []).forEach(p => { if (!S.publications.some(q => (p.doi && q.doi && p.doi.toLowerCase() === q.doi.toLowerCase()) || same(q.t, p.t))) S.publications.push(p); });
    const C = A.cites || {}, keys = Object.keys(C);
    S.publications.forEach(p => { const k = keys.find(k => same(k, p.t)); if (k !== undefined) p.c = C[k]; });
    S.publications.sort((x, y) => (+y.y || 0) - (+x.y || 0));
  }
  const fmtDate = d => { try { return new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { return d; } };
  const citeNote = A && A.updated && A.scholar ? 'Citation counts from Google Scholar, updated automatically every day (last change ' + fmtDate(A.updated) + ').'
    : 'Citation counts from Google Scholar, checked ' + (S.citationsChecked || '') + '.';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const col = c => `var(--${c || 'water'})`;
  const ext = u => /^https?:/.test(u) ? ' target="_blank" rel="noopener"' : '';

  /* theme switch */
  const root = document.documentElement;
  try { const t = localStorage.getItem('theme'); if (t) root.dataset.theme = t; } catch (e) {}
  $('themebtn').addEventListener('click', () => {
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch (e) {}
  });

  /* toast for copy actions */
  const toast = document.createElement('div'); toast.className = 'toast'; toast.setAttribute('role', 'status'); document.body.appendChild(toast);
  let toastT;
  async function copy(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast.textContent = okMsg; }
    catch (e) { toast.textContent = 'Copy failed in this browser'; }
    toast.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => toast.classList.remove('show'), 1800);
  }

  /* about */
  /* key figures, calculated from the publication list so they always agree with it */
  {
    const P = S.publications || [], cites = P.map(p => p.c || 0).sort((a, b) => b - a);
    let total = cites.reduce((a, b) => a + b, 0), h = cites.filter((c, i) => c >= i + 1).length;
    if (A && A.scholar && Number.isFinite(A.scholar.citations)) { total = A.scholar.citations; if (Number.isFinite(A.scholar.h_index)) h = A.scholar.h_index; }
    const others = new Set(); P.forEach(p => p.a.forEach(n => { if (n !== S.me && !/^et al/.test(n)) others.add(n); }));
    const facts = [[total, 'citations'], [h, 'h-index'], [P.filter(p => p.type === 'j').length, 'journal articles'], [others.size, 'co-authors']];
    $('facts').innerHTML = facts.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join('');
    $('metricsSource').textContent = citeNote;
  }
  const icons = {
    orcid: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#a6ce39"/><path d="M8 7.2v.01M8 10v7M11 10v7h2.6a3.5 3.5 0 0 0 0-7H11" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
    scholar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 10l10 7 10-7z" fill="#4285f4"/><circle cx="12" cy="16" r="4.5" fill="#356ac3"/></svg>',
    rg: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="22" height="22" x="1" y="1" rx="4" fill="#00ccbb"/><text x="12" y="16.5" text-anchor="middle" font-family="Georgia,serif" font-size="11" font-weight="700" fill="#fff">RG</text></svg>',
    github: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 1.5a10.5 10.5 0 0 0-3.3 20.5c.5.1.7-.2.7-.5v-1.8c-2.9.6-3.5-1.4-3.5-1.4-.5-1.2-1.2-1.5-1.2-1.5-1-.6.1-.6.1-.6 1 .1 1.6 1.1 1.6 1.1.9 1.6 2.5 1.2 3.1.9.1-.7.4-1.2.7-1.4-2.3-.3-4.8-1.2-4.8-5.2 0-1.1.4-2.1 1.1-2.8-.1-.3-.5-1.3.1-2.8 0 0 .9-.3 2.9 1.1a10 10 0 0 1 5.3 0c2-1.4 2.9-1.1 2.9-1.1.6 1.5.2 2.5.1 2.8.7.7 1.1 1.7 1.1 2.8 0 4-2.5 4.9-4.8 5.2.4.3.7 1 .7 1.9v2.9c0 .3.2.6.7.5A10.5 10.5 0 0 0 12 1.5z"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="22" height="22" x="1" y="1" rx="4" fill="#0a66c2"/><path d="M7 10v7M7 7v.01M11 17v-7m0 3.5c0-2 1.2-3.6 3-3.6s2.5 1.3 2.5 3.4V17" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/></svg>'
  };
  $('ids').innerHTML = (S.links || []).map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${icons[l.id] || ''}${esc(l.label)}</a>`).join('');

  /* research */
  $('themes').innerHTML = (S.themes || []).map(x => `<article class="theme${x.lead ? ' lead1' : ''}" style="--c:${col(x.c)}"><span class="k"><i></i>${esc(x.k)}</span><h3>${esc(x.h)}</h3><p>${esc(x.p)}</p><div class="chipsrow">${x.t.map(s => `<span>${esc(s)}</span>`).join('')}</div></article>`).join('');
  $('code').innerHTML = (S.code || []).map(x => `<a href="${esc(x.url)}"${ext(x.url)}><small>${esc(x.s)}</small><h3>${esc(x.h)}</h3><p>${esc(x.p)}</p></a>`).join('');

  /* optional sections */
  const row = x => `<li><div>${x.url ? `<a href="${esc(x.url)}"${ext(x.url)}>${esc(x.t)}</a>` : esc(x.t)}${x.o ? `<small>${esc(x.o)}</small>` : ''}</div><span>${esc(x.d)}</span></li>`;
  if ((S.updates || []).length) { $('updates').hidden = false; $('updatesList').innerHTML = S.updates.map(row).join(''); }
  if ((S.talks || []).length) { $('extra').hidden = false; $('talksBox').hidden = false; $('talks').innerHTML = S.talks.map(row).join(''); }
  if ((S.teaching || []).length) { $('extra').hidden = false; $('teachBox').hidden = false; $('teaching').innerHTML = S.teaching.map(row).join(''); }

  /* publications */
  const pubs = S.publications || [];
  const kinds = { j: ['Journal article', 'water'], pre: ['Preprint', 'co2'], ch: ['Book chapter', 'food'], conf: ['Conference', 'energy'] };
  const detail = p => [p.vol ? p.vol + (p.no ? `(${p.no})` : '') : '', p.pages || ''].filter(Boolean).join(', ');
  const cite = p => `${p.a.join(', ')} (${p.y}). ${p.t}. ${p.v}${detail(p) ? ', ' + detail(p) : ''}.${p.doi ? ' https://doi.org/' + p.doi : ''}`;
  function bib(p) {
    const key = p.a[0].split(',')[0].toLowerCase().replace(/[^a-z]/g, '') + p.y + p.t.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
    const f = [['author', p.a.join(' and ')], ['title', p.t], ['year', p.y]];
    if (p.type === 'j') { f.push(['journal', p.v]); if (p.vol) f.push(['volume', p.vol]); if (p.no) f.push(['number', p.no]); if (p.pages) f.push(['pages', p.pages.replace('–', '--')]); }
    else f.push(['howpublished', p.v]);
    if (p.doi) f.push(['doi', p.doi]);
    return `@${p.type === 'j' ? 'article' : 'misc'}{${key},\n${f.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`;
  }
  $('coauthors').textContent = 'Peer reviewed articles and preprints. ' + citeNote;
  const maxC = Math.max(1, ...pubs.map(p => p.c || 0));
  let fType = 'all', fQ = '', fSort = 'y';
  const present = Object.keys(kinds).filter(k => pubs.some(p => p.type === k));
  $('filters').innerHTML = [['all', 'All']].concat(present.map(k => [k, kinds[k][0] + 's'])).map(([k, l], i) => `<button type="button" data-f="${k}" aria-pressed="${i === 0}">${l} (${k === 'all' ? pubs.length : pubs.filter(p => p.type === k).length})</button>`).join('');
  function renderPubs() {
    const q = fQ.trim().toLowerCase();
    const rows = pubs.map((p, i) => ({ p, i }))
      .filter(({ p }) => fType === 'all' || p.type === fType)
      .filter(({ p }) => !q || [p.t, p.v, p.y, p.a.join(' '), (p.tags || []).join(' ')].join(' ').toLowerCase().includes(q))
      .sort((a, b) => fSort === 'c' ? (b.p.c || 0) - (a.p.c || 0) : b.p.y - a.p.y || a.i - b.i);
    $('pubs').innerHTML = rows.map(({ p, i }) => `<li class="pub">
      <div class="y">${esc(p.y)}</div>
      <div><span class="badge" style="--c:${col(kinds[p.type][1])}">${kinds[p.type][0]}${p.oa ? ' · Open access' : ''}</span>
      <h3>${esc(p.t)}</h3><p class="au">${p.a.map(n => n === S.me ? `<b>${esc(n)}</b>` : esc(n)).join(', ')}</p>
      <p class="ve"><em>${esc(p.v)}</em>${detail(p) ? ', ' + esc(detail(p)) : ''}</p>
      <div class="act">${p.doi ? `<a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">DOI ${esc(p.doi)}</a>` : ''}<button type="button" data-cite="${i}">Copy citation</button><button type="button" data-bib="${i}">Copy BibTeX</button></div></div>
      <div class="cit">${p.c != null ? `<b>${p.c}</b><span>citations</span><i style="width:${Math.max(6, p.c / maxC * 100)}%"></i>` : ''}</div></li>`).join('');
    $('noPubs').hidden = rows.length > 0;
  }
  $('filters').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; fType = b.dataset.f; $('filters').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); renderPubs(); });
  $('q').addEventListener('input', e => { fQ = e.target.value; renderPubs(); });
  $('sort').addEventListener('change', e => { fSort = e.target.value; renderPubs(); });
  $('pubs').addEventListener('click', e => {
    const c = e.target.closest('[data-cite]'), b = e.target.closest('[data-bib]');
    if (c) copy(cite(pubs[c.dataset.cite]), 'Citation copied');
    if (b) copy(bib(pubs[b.dataset.bib]), 'BibTeX copied');
  });
  $('bibAll').addEventListener('click', () => copy(pubs.map(bib).join('\n\n'), 'BibTeX for all publications copied'));
  renderPubs();

  /* experience */
  const tl = a => (a || []).map(x => `<li${x.now ? ' class="now"' : ''}><span class="when">${esc(x.w)}</span><h3>${esc(x.h)}</h3><div class="where">${esc(x.o)}</div><p>${esc(x.p)}</p></li>`).join('');
  $('work').innerHTML = tl(S.work); $('edu').innerHTML = tl(S.education);
  const li = a => (a || []).map(([t, y]) => `<li>${esc(t)}<span>${esc(y)}</span></li>`).join('');
  $('honors').innerHTML = li(S.honors); $('certs').innerHTML = li(S.certificates);

  /* projects */
  const projects = S.projects || [];
  const fields = [...new Set(projects.map(p => p.k))];
  let pf = 'all';
  $('pfilters').innerHTML = ['all'].concat(fields).map((k, i) => `<button type="button" data-f="${esc(k)}" aria-pressed="${i === 0}">${k === 'all' ? 'All fields' : esc(k)}</button>`).join('');
  const renderProjects = () => $('plist').innerHTML = projects.filter(p => pf === 'all' || p.k === pf).map(p => `<div class="proj" style="--c:${col(p.c)}"><span class="k">${esc(p.k)}</span><h3>${esc(p.h)}</h3><p>${esc(p.p)}</p><div class="t">${esc(p.t)}</div></div>`).join('');
  $('pfilters').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pf = b.dataset.f; $('pfilters').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); renderProjects(); });
  renderProjects();
  $('kit').innerHTML = (S.skills || []).map(([h, p]) => `<div><h3>${esc(h)}</h3><p>${esc(p)}</p></div>`).join('');

  /* contact */
  $('cgrid').innerHTML = (S.contact || []).map(c => c.url
    ? `<a href="${esc(c.url)}"${ext(c.url)}><small>${esc(c.l)}</small><span>${esc(c.v)}</span></a>`
    : `<div class="${c.wide ? 'wide' : ''}"><small>${esc(c.l)}</small><span>${esc(c.v)}</span></div>`).join('');
  $('yr').textContent = new Date().getFullYear();

  /* header state and active link (cached geometry to avoid layout thrashing on scroll) */
  const head = $('top'), story = $('story');
  const navs = [...document.querySelectorAll('nav.links a')];
  let storyEnd = 0;
  const measureStory = () => { storyEnd = story.offsetTop + story.offsetHeight - 90; };
  const onScroll = () => {
    const y = scrollY;
    head.classList.toggle('solid', y > storyEnd);
    head.classList.toggle('dim', y > 40 && y <= storyEnd);
  };
  measureStory();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { measureStory(); onScroll(); }).observe(story);
  addEventListener('resize', () => { measureStory(); onScroll(); }, { passive: true });
  addEventListener('scroll', onScroll, { passive: true }); onScroll();
  const secObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) navs.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }), { rootMargin: '-45% 0px -50% 0px' });
  document.querySelectorAll('main section[id], #story').forEach(s => secObs.observe(s));

  /* small-screen menu */
  const menuBtn = $('menubtn');
  const closeMenu = () => { head.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); };
  menuBtn.addEventListener('click', () => { const o = !head.classList.contains('open'); head.classList.toggle('open', o); menuBtn.setAttribute('aria-expanded', String(o)); });
  navs.forEach(a => a.addEventListener('click', closeMenu));
  addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

  /* CO2 lab read-outs. The basin script picks up window.__ppm. */
  const ppm = $('ppm');
  function lab() {
    const v = +ppm.value; window.__ppm = v;
    const gs = Math.max(.2, 1.4 - .4 * v / 330);                 /* SWAT default (Easterling et al. 1992) */
    const base = 1.4 - .4 * 425 / 330;
    const grow = 1 + .3 * (1 - Math.exp(-(v - 280) / 300));      /* sketch */
    const g0 = 1 + .3 * (1 - Math.exp(-(425 - 280) / 300));
    const pct = x => (x >= 0 ? '+' : '−') + Math.abs(Math.round(x * 100)) + '%';
    $('ppmOut').textContent = v + ' ppm';
    $('gGs').style.width = Math.min(100, gs / 1.06 * 100) + '%'; $('gGsV').textContent = pct(gs / base - 1);
    $('gGr').style.width = Math.min(100, grow / 1.3 * 100) + '%'; $('gGrV').textContent = pct(grow / g0 - 1);
    const half = 3 + Math.abs(v - 425) / 375 * 34;
    $('gQ').style.left = (50 - half * .6) + '%'; $('gQ').style.width = (half * 1.6) + '%';
    if (window.__basinPoke) window.__basinPoke();
  }
  ppm.addEventListener('input', lab); lab();
})();
