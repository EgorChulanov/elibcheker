/* Страница ссылок на публикации автора (author_refs.asp): вердикт у каждой строки. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const L = EC.verdict.LEVEL;

  /** Формулировки для человека, а не для алгоритма. */
  const LABEL = {
    ok: 'Работа настоящая',
    fake: 'Такой работы у вас нет',
    unknown: 'Не удалось прочитать',
  };
  const FILTERS = [
    { f: 'all', t: 'Все' },
    { f: 'fake', t: 'Выдуманные' },
    { f: 'ok', t: 'Настоящие' },
  ];

  const state = {
    settings: null,
    index: null,
    results: [],
    decisions: {},
    filter: 'all',
  };

  function E(tag, cls, text) {
    return EC.ui.el(tag, cls, text);
  }

  function hashRef(s) {
    const n = EC.text.normalize(s).slice(0, 300);
    let h = 5381;
    for (let i = 0; i < n.length; i++) h = ((h << 5) + h + n.charCodeAt(i)) | 0;
    return 'r' + (h >>> 0).toString(36);
  }

  function loadDecisions() {
    return new Promise((resolve) => {
      chrome.storage.local.get({ decisions: {} }, (r) => resolve(r.decisions || {}));
    });
  }

  function saveDecisions() {
    chrome.storage.local.set({ decisions: state.decisions });
  }

  function effectiveLevel(rec, res) {
    const d = state.decisions[hashRef(rec.reference)];
    return d ? d.level : res.level;
  }

  /* --- Метка в строке --- */

  function renderRow(rec, res) {
    const key = hashRef(rec.reference);
    const decision = state.decisions[key];
    const level = decision ? decision.level : res.level;

    let host = rec.el.querySelector('.ec-mark');
    if (!host) host = mountMark(rec);
    host.innerHTML = '';
    host.dataset.level = level;

    const chip = E('button', 'ec-chip-v');
    chip.appendChild(E('span', 'ec-dot'));
    chip.appendChild(E('span', 'ec-chip-t', LABEL[level]));
    if (decision) chip.appendChild(E('span', 'ec-chip-hand', 'ваше решение'));
    chip.appendChild(E('span', 'ec-chip-caret', '▾'));

    const details = buildDetails(rec, res, key);
    details.hidden = true;
    chip.addEventListener('click', () => {
      details.hidden = !details.hidden;
      chip.classList.toggle('ec-open', !details.hidden);
    });

    host.append(chip, details);
    rec.el.classList.remove('ec-row-fake', 'ec-row-warn', 'ec-row-ok', 'ec-row-unknown');
    rec.el.classList.add('ec-row', 'ec-row-' + level);
    applyFilter(rec, level);
  }

  function mountMark(rec) {
    const host = E('div', 'ec-mark');
    let cells = Array.from(rec.el.children).filter((c) => /^td$/i.test(c.tagName));
    if (!cells.length) cells = Array.from(rec.el.children);
    let target = cells[cells.length - 1] || rec.el;
    const probe = (rec.reference || '').slice(0, 40);
    for (const c of cells) {
      if (probe && EC.table.txt(c).includes(probe)) {
        target = c;
        break;
      }
    }
    // Внутри ячейки записи лежит вложенная таблица с «Источник:» и «Контекст:».
    // Ставим метку перед ней — сразу под самим описанием ссылки, а не в конце.
    const nested = target.querySelector('table');
    if (nested) target.insertBefore(host, nested);
    else target.appendChild(host);
    return host;
  }

  /* --- Текст обращения в РИНЦ --- */

  /**
   * Подставляет данные записи в шаблон. Ничего не отправляет: текст открывается
   * в окне, человек его читает, правит и отсылает сам.
   * @param {object} rec
   */
  /**
   * Вытаскивает из блока «Источник:» название цитирующей работы и её авторов.
   * eLibrary печатает название ЗАГЛАВНЫМИ, а сразу за ним идут авторы обычным
   * регистром — поэтому заголовок это ведущий отрезок без строчных букв.
   */
  function citingInfo(rec) {
    const src = rec.source || '';
    const capM = src.match(/^[^а-яёa-z]{10,400}/);
    const title = (capM ? capM[0] : src.slice(0, 160)).trim().replace(/[,\s]+$/, '') || '—';
    const authorsM = src
      .slice(capM ? capM[0].length : 0)
      .match(/([А-ЯЁ][а-яё-]+\s+[А-ЯЁ]\.\s?[А-ЯЁ]?\.[,\s]*)+/);
    const authors = authorsM ? authorsM[0].trim().replace(/[,\s]+$/, '') : '—';
    return { title, authors, raw: src };
  }

  function fillTemplate(rec) {
    const s = state.settings || {};
    const src = rec.source || '';
    const { title: citingTitle, authors: citingAuthors } = citingInfo(rec);

    return String(s.template || EC.corpus.DEFAULT_TEMPLATE)
      .replace(/\{citing_title\}/g, citingTitle)
      .replace(/\{citing_authors\}/g, citingAuthors)
      .replace(/\{citing_venue\}/g, src.slice(0, 300))
      .replace(/\{fake_ref\}/g, rec.reference)
      .replace(/\{author_name\}/g, s.authorName || '')
      .replace(/\{date\}/g, new Date().toLocaleDateString('ru-RU'))
      .trim();
  }

  const MODAL_HINT =
    'Расширение только готовит текст. Прочитайте, поправьте, скопируйте — ' +
    'и отправьте сами через форму на eLibrary. Ничего не уходит автоматически.';

  function composeOne(rec) {
    const links = [];
    const link = rec.links.find((l) => l.itemId);
    if (link) links.push({ label: 'Открыть цитирующую работу', href: link.href });
    EC.ui.modal({
      title: 'Обращение по одной ссылке',
      hint: MODAL_HINT,
      text: fillTemplate(rec),
      links,
    });
  }

  function composeAll() {
    const fakes = state.results.filter(({ rec, res }) => effectiveLevel(rec, res) === L.FAKE);
    if (!fakes.length) {
      note('Выдуманных ссылок на странице нет — обращение не нужно.');
      return;
    }
    const s = state.settings || {};
    const blocks = fakes.map(({ rec }, i) => {
      const c = citingInfo(rec);
      return `${i + 1}) ${rec.reference}\n   Указана в работе: «${c.title}» (${c.authors})`;
    });
    const text =
      'В списках литературы перечисленных ниже работ указаны ссылки на мои публикации, ' +
      'которых не существует:\n\n' +
      blocks.join('\n\n') +
      '\n\nПрошу проверить корректность списков литературы этих работ.\n\n' +
      (s.authorName || '');
    EC.ui.modal({
      title: `Обращение по всем выдуманным ссылкам (${fakes.length})`,
      hint: MODAL_HINT,
      text: text.trim(),
    });
  }

  function buildDetails(rec, res, key) {
    const box = E('div', 'ec-details');

    if (res.reasons.length) {
      const ul = E('ul', 'ec-why');
      res.reasons.forEach((r) => ul.appendChild(E('li', null, r)));
      box.appendChild(ul);
    }

    if (res.match) {
      const cmp = E('div', 'ec-cmp');
      const a = E('div', 'ec-cmp-col');
      a.appendChild(E('div', 'ec-cmp-k', 'В ссылке студента'));
      a.appendChild(E('div', 'ec-cmp-v', res.ref.title || '— не разобрано —'));
      if (res.ref.year) a.appendChild(E('div', 'ec-cmp-sub', String(res.ref.year)));

      const b = E('div', 'ec-cmp-col');
      b.appendChild(E('div', 'ec-cmp-k', 'Ваша ближайшая работа'));
      const link = E('a', 'ec-cmp-v ec-cmp-link', res.match.title);
      link.href = res.match.url || '#';
      link.target = '_blank';
      link.rel = 'noopener';
      b.appendChild(link);
      if (res.match.year) b.appendChild(E('div', 'ec-cmp-sub', String(res.match.year)));

      cmp.append(a, E('div', 'ec-cmp-vs', '≠'), b);
      box.appendChild(cmp);

      const meter = E('div', 'ec-meter');
      const fill = E('div', 'ec-meter-fill');
      fill.style.width = Math.round((res.titleScore || 0) * 100) + '%';
      meter.appendChild(fill);
      const wrap = E('div', 'ec-meter-wrap');
      wrap.appendChild(E('div', 'ec-meter-k', 'Совпадение названий'));
      wrap.appendChild(meter);
      wrap.appendChild(E('div', 'ec-meter-v', Math.round((res.titleScore || 0) * 100) + '%'));
      box.appendChild(wrap);
    }

    const actions = E('div', 'ec-row-actions');
    const bOk = E('button', 'ec-b ec-b-ok', 'Это моя работа');
    const bBad = E('button', 'ec-b ec-b-bad', 'Такой работы нет');
    const bMsg = E('button', 'ec-b', 'Текст обращения');
    const bReset = E('button', 'ec-b ec-b-ghost', 'Сбросить');
    bOk.addEventListener('click', () => decide(rec, res, key, L.OK));
    bBad.addEventListener('click', () => decide(rec, res, key, L.FAKE));
    bMsg.addEventListener('click', () => composeOne(rec));
    bReset.addEventListener('click', () => decide(rec, res, key, null));
    actions.append(bOk, bBad, bMsg, bReset);
    box.appendChild(actions);

    return box;
  }

  function decide(rec, res, key, level) {
    if (level) state.decisions[key] = { level, at: Date.now() };
    else delete state.decisions[key];
    saveDecisions();
    renderRow(rec, res);
    updatePanel();
  }

  function applyFilter(rec, level) {
    const f = state.filter;
    rec.el.style.display = f === 'all' || f === level ? '' : 'none';
  }

  function refilter() {
    state.results.forEach(({ rec, res }) => applyFilter(rec, effectiveLevel(rec, res)));
  }

  /* --- Панель --- */

  let panel = null;
  let panelParts = {};

  function buildPanel() {
    panel = E('div', 'ec-card ec-panel');

    const head = E('div', 'ec-panel-head');
    const title = E('div', 'ec-panel-title');
    title.appendChild(E('span', 'ec-logo', '✓'));
    title.appendChild(E('span', null, 'Проверка цитирований'));
    const fold = E('button', 'ec-fold', '−');
    fold.title = 'Свернуть';
    fold.addEventListener('click', () => {
      const c = panel.classList.toggle('ec-collapsed');
      fold.textContent = c ? '+' : '−';
    });
    head.append(title, fold);

    const tiles = E('div', 'ec-tiles');
    panelParts.tiles = tiles;

    const filters = E('div', 'ec-filters');
    FILTERS.forEach(({ f, t }) => {
      const b = E('button', 'ec-fchip' + (f === 'all' ? ' ec-on' : ''), t);
      b.dataset.f = f;
      b.addEventListener('click', () => {
        filters.querySelectorAll('.ec-fchip').forEach((x) => x.classList.remove('ec-on'));
        b.classList.add('ec-on');
        state.filter = f;
        refilter();
      });
      filters.appendChild(b);
    });

    const actions = E('div', 'ec-panel-actions');
    const bCsv = E('button', 'ec-b ec-b-primary', 'Скачать отчёт (Excel)');
    bCsv.addEventListener('click', exportCsv);
    const bTick = E('button', 'ec-b', 'Отметить выдуманные галочками');
    bTick.addEventListener('click', tickIncorrect);
    const bMsg = E('button', 'ec-b', 'Текст обращения в РИНЦ');
    bMsg.addEventListener('click', composeAll);
    actions.append(bCsv, bMsg, bTick);

    const note = E('div', 'ec-note');
    panelParts.note = note;

    panel.append(head, tiles, filters, actions, note);
    EC.ui.dock().appendChild(panel);
    requestAnimationFrame(() => panel.classList.add('ec-in'));
  }

  function updatePanel() {
    if (!panel) return;
    const counts = { ok: 0, fake: 0, unknown: 0 };
    state.results.forEach(({ rec, res }) => counts[effectiveLevel(rec, res)]++);

    const tiles = panelParts.tiles;
    tiles.innerHTML = '';
    [
      { k: 'fake', n: counts.fake, t: 'выдуманных' },
      { k: 'ok', n: counts.ok, t: 'настоящих' },
    ].forEach(({ k, n, t }) => {
      const tile = E('div', 'ec-tile ec-t-' + k);
      tile.appendChild(E('div', 'ec-tile-n', String(n)));
      tile.appendChild(E('div', 'ec-tile-t', t));
      tiles.appendChild(tile);
    });
    const total = state.results.length;
    const unknown = counts.unknown ? `, ${counts.unknown} не удалось прочитать` : '';
    note(`Ссылок на странице: ${total}${unknown}.`);
  }

  function note(msg) {
    if (panelParts.note) panelParts.note.textContent = msg || '';
  }

  function tickIncorrect() {
    let n = 0;
    state.results.forEach(({ rec, res }) => {
      if (effectiveLevel(rec, res) !== L.FAKE) return;
      if (rec.checkbox && !rec.checkbox.disabled && !rec.checkbox.checked) {
        rec.checkbox.click();
        n++;
      }
    });
    note(
      n
        ? `Отмечено галочками: ${n}. Запрос в РИНЦ расширение не отправляет — нажмите кнопку на странице сами.`
        : 'Отмечать нечего: чекбоксов нет или они уже стоят.'
    );
  }

  /* --- Отчёт --- */

  function csvEscape(v) {
    return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  }

  function exportCsv() {
    const rows = [
      ['Вердикт', 'Совпадение названий, %', 'Почему', 'Ссылка в работе студента', 'Контекст цитирования', 'Ваша ближайшая работа', 'Ссылка на источник'],
    ];
    state.results.forEach(({ rec, res }) => {
      rows.push([
        LABEL[effectiveLevel(rec, res)],
        Math.round((res.titleScore || 0) * 100),
        res.reasons.join(' | '),
        rec.reference,
        rec.context,
        res.match ? res.match.title + (res.match.year ? ` (${res.match.year})` : '') : '',
        rec.links[0] ? rec.links[0].href : '',
      ]);
    });
    const csv = '﻿' + rows.map((r) => r.map(csvEscape).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'proverka-citirovaniy-' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    note('Отчёт сохранён в «Загрузки».');
  }

  /* --- Отладка --- */

  function renderDebug(records) {
    const box = E('div', 'ec-debug');
    box.appendChild(E('div', 'ec-debug-head', `Отладка: распознано строк — ${records.length}`));
    const pre = document.createElement('pre');
    pre.textContent = JSON.stringify(
      records.slice(0, 5).map((r) => ({
        reference: r.reference,
        context: r.context.slice(0, 300),
        source: r.source,
        elibId: r.elibId,
        hasCheckbox: Boolean(r.checkbox),
        cells: r.cellTexts.map((t) => t.slice(0, 120)),
      })),
      null,
      2
    );
    box.appendChild(pre);
    document.body.appendChild(box);
  }

  /* --- Запуск --- */

  async function run(force) {
    state.settings = await EC.corpus.getSettings();
    state.decisions = await loadDecisions();

    const pubs = await EC.corpus.getAll();
    state.index = EC.verdict.buildIndex(pubs);

    const records = EC.table.extractRecords();
    if (!panel) buildPanel();
    if (state.settings.debug) renderDebug(records);

    if (!records.length) {
      note('Не удалось распознать список ссылок. Включите отладку в настройках расширения.');
      return;
    }

    state.results = records.map((rec) => ({
      rec,
      res: EC.verdict.evaluate(rec, state.index),
    }));
    state.results.forEach(({ rec, res }) => renderRow(rec, res));
    updatePanel();

    if (!pubs.length) {
      note('Список ваших работ пока не собран — вердикты будут пустыми.');
    }
    if (state.settings.autoTick) tickIncorrect();
    if (force) note('Пересчитано.');
  }

  EC.refs = { run, hashRef };
})(window.EC);
