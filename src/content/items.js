/* Сбор корпуса публикаций автора.

   Основной способ — fetchAll: расширение живёт на домене elibrary.ru, поэтому
   может само запросить все страницы списка через fetch (куки уходят вместе с
   запросом) и разобрать их, не открывая вкладок и не заставляя листать руками.

   Резервный способ — crawl: переходы по ссылкам пагинации в открытой вкладке.
   Нужен, если пагинация сделана только на javascript и параметр страницы в URL
   не работает. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const RE_YEAR = /\b(1[89]\d{2}|20[0-4]\d)\b/;
  const FETCH_DELAY_MS = 350; // вежливая пауза между запросами
  const MAX_PAGES = 60;

  /* ================= Разбор одной записи списка ================= */

  function parsePublicationRow(rec) {
    // Заголовок берём из ссылки на карточку работы — самый надёжный источник.
    const titleLink =
      rec.links.find((l) => l.itemId && l.text && l.text.length > 8) ||
      rec.links.find((l) => l.itemId);
    const title = titleLink ? titleLink.text.replace(/\s+/g, ' ').trim() : '';
    if (!title || title.length < 6) return null;

    const rest = rec.full.replace(title, ' ');
    const ym = RE_YEAR.exec(rest);
    const year = ym ? Number(ym[1]) : null;

    // Источник — фрагмент до года; берём последний осмысленный кусок.
    let source = '';
    const tail = rest.split(RE_YEAR)[0] || '';
    const parts = tail.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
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

  /** Разбирает документ страницы списка в массив публикаций. */
  function publicationsFromDoc(doc) {
    return EC.table.extractRecords(doc).map(parsePublicationRow).filter(Boolean);
  }

  /* ================= Сбор с открытой страницы ================= */

  async function harvestList() {
    const pubs = publicationsFromDoc(document);
    if (!pubs.length) return { added: 0, updated: 0, seen: 0, total: await EC.corpus.count() };
    const r = await EC.corpus.putMany(pubs);
    await EC.corpus.setMeta('lastHarvest', Date.now());
    return { added: r.added, updated: r.updated, total: r.total, seen: pubs.length };
  }

  /* ================= Полный сбор через fetch ================= */

  /**
   * Загружает страницу eLibrary с правильной кодировкой.
   * Сайт отдаёт windows-1251; наивный response.text() даёт кракозябры.
   * @param {string} url
   * @returns {Promise<Document>}
   */
  async function fetchDoc(url) {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error('eLibrary ответил ' + res.status);
    const buf = await res.arrayBuffer();

    let enc = (res.headers.get('content-type') || '').match(/charset=["']?([\w-]+)/i);
    enc = enc && enc[1];
    if (!enc) {
      const head = new TextDecoder('ascii').decode(buf.slice(0, 4096));
      const meta = head.match(/charset=["']?([\w-]+)/i);
      enc = (meta && meta[1]) || 'windows-1251';
    }
    let html;
    try {
      html = new TextDecoder(enc).decode(buf);
    } catch (e) {
      html = new TextDecoder('windows-1251').decode(buf);
    }
    return new DOMParser().parseFromString(html, 'text/html');
  }

  /** «Всего найдено 123 …» и «Показано … с 1 по 100» — сколько всего и по сколько на странице. */
  function readTotals(doc) {
    const text = (doc.body && doc.body.textContent) || '';
    const totalM = text.match(/Всего\s+(?:найдено|публикаций|документов)[^\d]{0,20}(\d+)/i);
    const rangeM = text.match(/с\s+(\d+)\s+по\s+(\d+)/i);
    return {
      total: totalM ? Number(totalM[1]) : null,
      from: rangeM ? Number(rangeM[1]) : null,
      to: rangeM ? Number(rangeM[2]) : null,
    };
  }

  /** Базовый URL списка публикаций автора. */
  function listUrl(authorId, pageNum) {
    const u = new URL('https://elibrary.ru/author_items.asp');
    u.searchParams.set('authorid', String(authorId));
    if (pageNum && pageNum > 1) u.searchParams.set('pagenum', String(pageNum));
    return u.href;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Собирает весь список публикаций автора без участия пользователя.
   * @param {string|number} authorId
   * @param {(info:{page:number, pages:number|null, collected:number, total:number|null})=>void} [onProgress]
   * @returns {Promise<{ok:boolean, collected:number, total:number, pages:number, reason?:string}>}
   */
  async function fetchAll(authorId, onProgress) {
    if (!authorId) return { ok: false, collected: 0, total: 0, pages: 0, reason: 'не известен id автора' };

    const first = await fetchDoc(listUrl(authorId, 1));
    const totals = readTotals(first);
    let pubs = publicationsFromDoc(first);

    if (!pubs.length) {
      return {
        ok: false,
        collected: 0,
        total: await EC.corpus.count(),
        pages: 1,
        reason: 'на первой странице списка не распознано ни одной работы',
      };
    }

    const perPage = totals.from && totals.to ? totals.to - totals.from + 1 : pubs.length;
    const pages = totals.total ? Math.min(Math.ceil(totals.total / perPage), MAX_PAGES) : MAX_PAGES;
    const firstTitle = pubs[0].title;

    let saved = await EC.corpus.putMany(pubs);
    let collected = pubs.length;
    if (onProgress) onProgress({ page: 1, pages: totals.total ? pages : null, collected, total: totals.total });

    for (let page = 2; page <= pages; page++) {
      await sleep(FETCH_DELAY_MS);
      let doc;
      try {
        doc = await fetchDoc(listUrl(authorId, page));
      } catch (e) {
        return finish(saved, collected, page - 1, 'сеть: ' + e.message);
      }
      const batch = publicationsFromDoc(doc);
      if (!batch.length) return finish(saved, collected, page - 1, 'страницы закончились');

      // Проверка, что параметр страницы вообще сработал: иначе получим ту же
      // первую страницу и будем молча «собирать» одно и то же.
      if (page === 2 && batch[0].title === firstTitle) {
        return finish(
          saved,
          collected,
          1,
          'пагинация не управляется адресом страницы — нужен резервный способ'
        );
      }

      saved = await EC.corpus.putMany(batch);
      collected += batch.length;
      if (onProgress) onProgress({ page, pages: totals.total ? pages : null, collected, total: totals.total });
    }

    return finish(saved, collected, pages, null);
  }

  async function finish(saved, collected, pages, reason) {
    await EC.corpus.setMeta('lastHarvest', Date.now());
    const total = await EC.corpus.count();
    return { ok: !reason, collected, total, pages, reason: reason || undefined };
  }

  /* ================= Карточка работы ================= */

  /** Подтягивает аннотацию, ключевые слова и DOI с открытой карточки работы. */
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
    const yearM = RE_YEAR.exec(body);

    const pub = {
      elibId: idm[1],
      title,
      year: yearM ? Number(yearM[1]) : null,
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

  /* ================= Резервный обход по вкладке ================= */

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
    await EC.corpus.setCrawl({ active: true, page: 1, startedAt: Date.now(), emptyStreak: 0, collected: 0 });
    return continueCrawl();
  }

  async function stopCrawl(reason) {
    const c = await EC.corpus.getCrawl();
    await EC.corpus.setCrawl(c ? Object.assign({}, c, { active: false, reason }) : null);
    return { stopped: true, reason };
  }

  async function continueCrawl() {
    const crawl = await EC.corpus.getCrawl();
    if (!crawl || !crawl.active) return { active: false };

    const r = await harvestList();
    const emptyStreak = r.seen ? 0 : (crawl.emptyStreak || 0) + 1;
    const collected = (crawl.collected || 0) + (r.seen || 0);
    const page = crawl.page || 1;

    if (emptyStreak >= 2) return stopCrawl('на двух страницах подряд ничего не найдено');
    if (page >= MAX_PAGES) return stopCrawl('достигнут предел страниц');

    const next = findNextPageLink(page + 1);
    if (!next) return stopCrawl('это последняя страница списка');

    await EC.corpus.setCrawl(Object.assign({}, crawl, { page: page + 1, emptyStreak, collected }));
    setTimeout(() => next.click(), 1200);
    return { active: true, page: page + 1, collected, total: r.total };
  }

  EC.items = {
    harvestList,
    harvestItemPage,
    parsePublicationRow,
    publicationsFromDoc,
    fetchDoc,
    fetchAll,
    readTotals,
    listUrl,
    startCrawl,
    stopCrawl,
    continueCrawl,
    findNextPageLink,
  };
})(window.EC);
