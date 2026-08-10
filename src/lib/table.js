/* Эвристический разбор таблиц eLibrary.
   Вёрстка eLibrary — старые вложенные таблицы без стабильных id/class,
   поэтому селекторы не жёсткие: ищем «строки, похожие на записи». */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const RE_YEAR = /\b(1[89]\d{2}|20[0-4]\d)\b/;
  const RE_BIB_SIGNAL = /(\/\/|(?:^|[\s.,;(])С\.\s?\d|\b\d{1,4}\s?с\.|:\s*[А-ЯЁ][а-яё]+,\s*(?:1[89]\d{2}|20[0-4]\d))/;
  const RE_AUTHOR = /[А-ЯЁ][а-яё-]{1,30}\s+[А-ЯЁ]\.\s?[А-ЯЁ]?\./;

  /* Подписи блоков внутри записи.
     Без требования пробела перед словом: у страниц, загруженных через fetch,
     нет innerText, а textContent склеивает блоки без разделителей
     («...С. 45-52.Источник:АДАПТАЦИЯ...»). */
  const LABELS = {
    source: /(?:источник|опубликовано\s+в|издание)\s*:/i,
    context: /(?:контекст(?:\s+цитирования)?|фрагмент)\s*:/i,
    reference: /(?:библиографическая\s+ссылка|описание)\s*:/i,
  };

  /** Элементы, которые вставляет само расширение: в разбор попадать не должны. */
  const OWN_UI = '.ec-mark, .ec-details, .ec-dock, .ec-modal-back, .ec-debug';

  /**
   * Текст элемента без вставок самого расширения.
   * Без этой очистки повторная проверка читала бы собственную метку
   * ("...198 с. Такой работы у вас нет") как часть библиографического описания.
   */
  function txt(el) {
    let node = el;
    if (el.querySelector && el.querySelector(OWN_UI)) {
      node = el.cloneNode(true);
      node.querySelectorAll(OWN_UI).forEach((n) => n.remove());
    }
    return (node.innerText || node.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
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
  function findGroup(selector, root) {
    const scope = root || document;
    const qualifying = Array.from(scope.querySelectorAll(selector)).filter((n) =>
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
      const k = n.closest('table') || n.parentElement || scope;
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
   * Основной способ: записи eLibrary пронумерованы («1.», «2.»…), номер лежит
   * в отдельной ячейке. Берём строку, которая непосредственно содержит номер, —
   * это внешняя строка записи, вместе с вложенными «Источник:» и «Контекст:».
   *
   * Так надёжнее эвристики по вложенности: у каждой записи своя внутренняя
   * таблица, и поиск «листовых» строк находил именно её, теряя большинство записей.
   * @returns {HTMLElement[]}
   */
  function findNumberedRows(root) {
    const cells = Array.from((root || document).querySelectorAll('td, th'));
    const found = [];
    const seen = new Set();

    for (const cell of cells) {
      const t = txt(cell);
      const m = /^(\d{1,4})\s*\.$/.exec(t);
      if (!m) continue;
      const row = cell.closest('tr');
      if (!row || seen.has(row)) continue;
      // У записи должен быть осмысленный объём текста, иначе это разметка.
      if (txt(row).length < 60) continue;
      seen.add(row);
      found.push({ n: Number(m[1]), row });
    }
    if (found.length < 2) return [];

    // Номера должны возрастать — иначе мы поймали что-то другое.
    found.sort((a, b) => a.n - b.n);
    const rows = found.map((f) => f.row);
    // Отбрасываем вложенные друг в друга строки, оставляя внешние.
    return rows.filter((r) => !rows.some((o) => o !== r && o.contains(r)));
  }

  /**
   * Записи списка. Порядок попыток: нумерация -> эвристика по таблицам ->
   * блочная разметка (если eLibrary когда-нибудь переверстают).
   * @returns {HTMLElement[]}
   */
  function findRecordRows(root) {
    const numbered = findNumberedRows(root);
    if (numbered.length >= 2) return numbered;
    const rows = findGroup('tr', root);
    if (rows.length >= 2) return rows;
    const blocks = findGroup('li, div', root);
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
      const raw = a.getAttribute('href') || '';
      const idm = /item\.asp\?id=(\d+)/i.exec(raw);
      // href держим и в исходном виде: в документах из fetch базовый URL чужой,
      // и a.href резолвится не от elibrary.ru.
      let abs = raw;
      try {
        abs = new URL(raw, 'https://elibrary.ru/').href;
      } catch (e) {
        /* оставляем как есть */
      }
      rec.links.push({ href: abs, hrefRaw: raw, text: txt(a), itemId: idm ? idm[1] : null });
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

  /**
   * @param {Document|Element} [root] откуда читать; по умолчанию — текущая страница.
   *   Нужен для разбора страниц, загруженных через fetch, а не открытых в браузере.
   * @returns {ReturnType<parseRow>[]}
   */
  function extractRecords(root) {
    return findRecordRows(root).map(parseRow);
  }

  EC.table = {
    extractRecords,
    findRecordRows,
    findNumberedRows,
    findGroup,
    parseRow,
    splitByLabels,
    txt,
    looksLikeRecord,
  };
})(window.EC);
