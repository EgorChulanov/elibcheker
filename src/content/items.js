/* Сбор корпуса: список публикаций автора (author_items.asp) и карточки работ (item.asp). */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const RE_YEAR = /\b(1[89]\d{2}|20[0-4]\d)\b/;

  function parsePublicationRow(rec) {
    // Заголовок берём из ссылки на карточку работы — это самый надёжный источник.
    const titleLink =
      rec.links.find((l) => l.itemId && l.text && l.text.length > 8) ||
      rec.links.find((l) => l.itemId);
    const title = titleLink ? titleLink.text.replace(/\s+/g, ' ').trim() : '';
    if (!title || title.length < 6) return null;

    const rest = rec.full.replace(title, ' ');
    const ym = RE_YEAR.exec(rest);
    const year = ym ? Number(ym[1]) : null;

    // Источник — фрагмент между авторами и годом; берём последнюю «длинную» ячейку.
    let source = '';
    const tail = rest.split(RE_YEAR)[0] || '';
    const parts = tail.split(/\s{2,}| {2,}/).map((s) => s.trim()).filter(Boolean);
    if (parts.length) source = parts[parts.length - 1].slice(0, 200);

    const authors = EC.refparse
      .extractAuthors(rest)
      .map((a) => a.surname + ' ' + a.initials)
      .join(', ');

    return {
      elibId: titleLink ? titleLink.itemId : null,
      title,
      year,
      source,
      authors,
      abstract: '',
      keywords: '',
      doi: '',
      url: titleLink ? titleLink.href : location.href,
    };
  }

  async function harvestList() {
    const records = EC.table.extractRecords();
    const pubs = records.map(parsePublicationRow).filter(Boolean);
    if (!pubs.length) return { added: 0, updated: 0, total: await EC.corpus.count() };
    const r = await EC.corpus.putMany(pubs);
    await EC.corpus.setMeta('lastHarvest', Date.now());
    return { added: r.added, updated: r.updated, total: r.total, seen: pubs.length };
  }

  /** Карточка работы: подтягиваем аннотацию, ключевые слова, DOI. */
  async function harvestItemPage() {
    const idm = /[?&]id=(\d+)/i.exec(location.search);
    if (!idm) return null;
    const body = document.body.innerText || '';

    function after(labelRe, maxLen) {
      const m = labelRe.exec(body);
      if (!m) return '';
      return body
        .slice(m.index + m[0].length, m.index + m[0].length + (maxLen || 2500))
        .split(/\n{2,}/)[0]
        .replace(/\s+/g, ' ')
        .trim();
    }

    const titleEl =
      document.querySelector('td[align="left"] > b, .bigtext, h1, font[size="4"] b') || null;
    const title = titleEl ? EC.table.txt(titleEl) : (document.title || '').trim();
    if (!title || title.length < 6) return null;

    const doiM = /\b10\.\d{4,9}\/[^\s,;"'<>()]+/.exec(body);

    const pub = {
      elibId: idm[1],
      title,
      year: (RE_YEAR.exec(body) || [])[1] ? Number(RE_YEAR.exec(body)[1]) : null,
      source: after(/(?:Журнал|Издательство|Источник)\s*:?\s*/i, 200),
      authors: after(/Авторы?\s*:?\s*/i, 300),
      abstract: after(/Аннотация\s*:?\s*/i, 4000),
      keywords: after(/Ключевые\s+слова\s*:?\s*/i, 800),
      doi: doiM ? doiM[0] : '',
      url: location.href,
    };
    await EC.corpus.putMany([pub]);
    return pub;
  }

  /* --- Автообход страниц списка публикаций --- */

  const CRAWL_DELAY_MS = 1600; // вежливая пауза между страницами
  const CRAWL_MAX_PAGES = 200;

  /**
   * Ищет ссылку на следующую страницу списка.
   * eLibrary использует и обычные href, и javascript:goto_page(N) — клик работает в обоих случаях.
   * @param {number} expectedNum номер страницы, которую ждём
   */
  function findNextPageLink(expectedNum) {
    const anchors = Array.from(document.querySelectorAll('a'));
    const byNumber = anchors.find((a) => EC.table.txt(a) === String(expectedNum));
    if (byNumber) return byNumber;
    return anchors.find((a) => {
      const t = EC.table.txt(a).toLowerCase();
      return t === '»' || t === '>' || t === '→' || /^(след|дальше|далее|next)/.test(t);
    });
  }

  async function startCrawl() {
    await EC.corpus.setCrawl({
      active: true,
      page: 1,
      startedAt: Date.now(),
      emptyStreak: 0,
      collected: 0,
      origin: location.href,
    });
    return continueCrawl();
  }

  async function stopCrawl(reason) {
    const c = await EC.corpus.getCrawl();
    await EC.corpus.setCrawl(
      c ? Object.assign({}, c, { active: false, finishedAt: Date.now(), reason }) : null
    );
    return { stopped: true, reason };
  }

  /**
   * Собирает текущую страницу и, если есть следующая, переходит на неё.
   * Продолжение происходит уже после перезагрузки — состояние живёт в storage.
   */
  async function continueCrawl() {
    const crawl = await EC.corpus.getCrawl();
    if (!crawl || !crawl.active) return { active: false };

    const r = await harvestList();
    const emptyStreak = r.seen ? 0 : (crawl.emptyStreak || 0) + 1;
    const collected = (crawl.collected || 0) + (r.seen || 0);
    const page = crawl.page || 1;

    if (emptyStreak >= 2) return stopCrawl('на двух страницах подряд ничего не найдено');
    if (page >= CRAWL_MAX_PAGES) return stopCrawl('достигнут предел страниц');

    const next = findNextPageLink(page + 1);
    if (!next) return stopCrawl('это последняя страница списка');

    await EC.corpus.setCrawl(
      Object.assign({}, crawl, { page: page + 1, emptyStreak, collected })
    );
    setTimeout(() => next.click(), CRAWL_DELAY_MS);
    return { active: true, page: page + 1, collected, total: r.total, delay: CRAWL_DELAY_MS };
  }

  EC.items = {
    harvestList,
    harvestItemPage,
    parsePublicationRow,
    startCrawl,
    stopCrawl,
    continueCrawl,
    findNextPageLink,
    CRAWL_DELAY_MS,
  };
})(window.EC);
