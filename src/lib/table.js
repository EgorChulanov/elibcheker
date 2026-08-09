/* Эвристический разбор таблиц eLibrary.
   Вёрстка eLibrary — старые вложенные таблицы без стабильных id/class,
   поэтому селекторы не жёсткие: ищем «строки, похожие на записи». */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const RE_YEAR = /\b(1[89]\d{2}|20[0-4]\d)\b/;
  const RE_BIB_SIGNAL = /(\/\/|\bС\.\s?\d|\b\d{1,4}\s?с\.|:\s*[А-ЯЁ][а-яё]+,\s*(?:1[89]\d{2}|20[0-4]\d))/;
  const RE_AUTHOR = /[А-ЯЁ][а-яё-]{1,30}\s+[А-ЯЁ]\.\s?[А-ЯЁ]?\./;

  const LABELS = {
    source: /(?:^|\s)(?:источник|опубликовано\s+в|издание)\s*:/i,
    context: /(?:^|\s)(?:контекст(?:\s+цитирования)?|фрагмент)\s*:/i,
    reference: /(?:^|\s)(?:ссылка|библиографическая\s+ссылка|описание)\s*:/i,
  };

  function txt(el) {
    return (el.innerText || el.textContent || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }

  function looksLikeRecord(t) {
    if (t.length < 40) return false;
    if (!RE_YEAR.test(t)) return false;
    return RE_BIB_SIGNAL.test(t) || RE_AUTHOR.test(t);
  }

  /**
   * Находит однородную группу элементов, похожих на записи списка.
   * @param {string} selector
   * @returns {HTMLElement[]}
   */
  function findGroup(selector) {
    const qualifying = Array.from(document.querySelectorAll(selector)).filter((n) =>
      looksLikeRecord(txt(n))
    );
    if (!qualifying.length) return [];
    // Оставляем только «листовые» узлы: без вложенных подходящих записей.
    const leaves = qualifying.filter(
      (n) => !qualifying.some((other) => other !== n && n.contains(other))
    );
    // Группируем по общему контейнеру и берём самую многочисленную группу.
    const byParent = new Map();
    for (const n of leaves) {
      const k = n.closest('table') || n.parentElement || document.body;
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k).push(n);
    }
    let best = [];
    byParent.forEach((rows) => {
      if (rows.length > best.length) best = rows;
    });
    return best;
  }

  /**
   * Записи списка. Сначала пробуем таблицу (обычная вёрстка eLibrary),
   * затем — блочную разметку, если сайт её поменяет.
   * @returns {HTMLElement[]}
   */
  function findRecordRows() {
    const rows = findGroup('tr');
    if (rows.length >= 2) return rows;
    const blocks = findGroup('li, div');
    return blocks.length >= 2 ? blocks : rows.concat(blocks);
  }

  /**
   * Делит текст строки на части по подписям «Источник:», «Контекст:».
   * @param {string} full
   */
  function splitByLabels(full) {
    const marks = [];
    for (const [name, re] of Object.entries(LABELS)) {
      const m = re.exec(full);
      if (m) marks.push({ name, start: m.index, end: m.index + m[0].length });
    }
    if (!marks.length) return null;
    marks.sort((a, b) => a.start - b.start);
    const parts = {};
    // Всё до первой подписи — само библиоописание, если подписи «ссылка» не было.
    const head = full.slice(0, marks[0].start).trim();
    if (head) parts.reference = head;
    for (let i = 0; i < marks.length; i++) {
      const to = i + 1 < marks.length ? marks[i + 1].start : full.length;
      const value = full.slice(marks[i].end, to).trim();
      if (value) parts[marks[i].name] = parts[marks[i].name] ? parts[marks[i].name] : value;
    }
    return parts;
  }

  /**
   * Разбирает строку в структуру записи.
   * @param {HTMLElement} tr
   * @param {number} i
   */
  function parseRow(tr, i) {
    let cells = Array.from(tr.children).filter((c) => /^(td|th)$/i.test(c.tagName));
    if (!cells.length) cells = Array.from(tr.children); // блочная вёрстка
    const cellTexts = cells.map(txt);
    const full = txt(tr);

    const rec = {
      index: i,
      el: tr,
      full,
      reference: '',
      context: '',
      source: '',
      links: [],
      elibId: null,
      checkbox: tr.querySelector('input[type="checkbox"]'),
      cellTexts,
    };

    Array.from(tr.querySelectorAll('a[href]')).forEach((a) => {
      const href = a.getAttribute('href') || '';
      const idm = /item\.asp\?id=(\d+)/i.exec(href);
      rec.links.push({ href: a.href, text: txt(a), itemId: idm ? idm[1] : null });
      if (idm && !rec.elibId) rec.elibId = idm[1];
    });

    const labeled = splitByLabels(full);
    if (labeled) {
      rec.reference = labeled.reference || '';
      rec.context = labeled.context || '';
      rec.source = labeled.source || '';
    }

    if (!rec.reference) {
      // Ячейка с максимальным «библиографическим» весом.
      let best = '';
      let bestScore = -1;
      for (const t of cellTexts) {
        if (t.length < 30) continue;
        let s = 0;
        if (RE_BIB_SIGNAL.test(t)) s += 2;
        if (RE_AUTHOR.test(t)) s += 2;
        if (RE_YEAR.test(t)) s += 1;
        s += Math.min(t.length, 400) / 1000;
        if (s > bestScore) {
          bestScore = s;
          best = t;
        }
      }
      rec.reference = best || full;
    }

    if (!rec.context) {
      // Контекст — самый длинный «нелиблиографический» кусок, не равный описанию.
      const others = cellTexts
        .filter((t) => t.length > 80 && t !== rec.reference && !RE_BIB_SIGNAL.test(t))
        .sort((a, b) => b.length - a.length);
      rec.context = others[0] || '';
    }

    // Подчистка: порядковый номер строки в начале и «хвосты» интерфейса в конце.
    rec.reference = rec.reference
      .replace(/^\d{1,4}\s*[.)]\s*/, '')
      .replace(/\s*(?:добавить|удалить|исправить|отметить|подробнее)\s*$/i, '')
      .trim();

    return rec;
  }

  /** @returns {ReturnType<parseRow>[]} */
  function extractRecords() {
    return findRecordRows().map(parseRow);
  }

  EC.table = { extractRecords, findRecordRows, parseRow, splitByLabels, txt, looksLikeRecord };
})(window.EC);
