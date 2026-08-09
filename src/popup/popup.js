/* Попап: показывает состояние и одну осмысленную кнопку «что делать дальше». */
(function (EC) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const msg = (t) => ($('msg').textContent = t || '');

  const STRICT_HINT = {
    soft: 'Реже помечает ссылки как выдуманные. Меньше ложных тревог, но что-то может проскочить.',
    normal: 'Разумный баланс. Рекомендуется.',
    strict: 'Придирается к любому расхождению. Больше красного — больше ручной работы.',
  };

  function activeTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (t) => resolve((t && t[0]) || null));
    });
  }

  function send(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (r) => {
        resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : r || {});
      });
    });
  }

  function pageKind(url) {
    if (!/elibrary\.ru/.test(url || '')) return 'other';
    if (/author_refs\.asp/i.test(url)) return 'refs';
    if (/author_items\.asp/i.test(url)) return 'items';
    if (/item\.asp/i.test(url)) return 'item';
    return 'elib';
  }

  function renderSteps(steps) {
    const box = $('steps');
    box.innerHTML = '';
    steps.forEach((s, i) => {
      const d = document.createElement('div');
      d.className = 'step' + (s.state ? ' ' + s.state : '');
      const ic = document.createElement('div');
      ic.className = 'step-i';
      ic.textContent = s.state === 'done' ? '✓' : String(i + 1);
      const body = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'step-t';
      t.textContent = s.title;
      body.appendChild(t);
      if (s.detail) {
        const dd = document.createElement('div');
        dd.className = 'step-d';
        dd.textContent = s.detail;
        body.appendChild(dd);
      }
      d.append(ic, body);
      box.appendChild(d);
    });
  }

  async function refresh() {
    const pubs = await EC.corpus.getAll();
    const total = pubs.length;
    const authorId = await EC.corpus.getMeta('authorId', null);
    const tab = await activeTab();
    const kind = pageKind(tab && tab.url);

    $('count').textContent = total;
    $('hero').classList.toggle('ready', total > 0);

    const years = pubs.map((p) => p.year).filter(Boolean).sort((a, b) => a - b);
    const withAbs = pubs.filter((p) => p.abstract && p.abstract.length > 40).length;
    $('heroSub').textContent = total
      ? `${years.length ? years[0] + '–' + years[years.length - 1] : 'годы неизвестны'} · с аннотациями: ${withAbs}`
      : 'Пока пусто — соберём за минуту';

    renderSteps([
      {
        title: 'Собрать список ваших работ',
        detail: total ? `Готово: ${total} работ` : 'Нужно один раз',
        state: total ? 'done' : 'now',
      },
      {
        title: 'Открыть страницу цитирований',
        detail: 'Вердикт появится у каждой ссылки сам',
        state: total ? (kind === 'refs' ? 'done' : 'now') : '',
      },
      {
        title: 'Разобрать красные и скачать отчёт',
        detail: 'Кнопки — на панели справа внизу страницы',
        state: '',
      },
    ]);

    const cta = $('cta');
    cta.hidden = false;

    if (!total && kind === 'items') {
      setCta('Собрать все мои работы', async () => {
        msg('Листаю страницы списка… не закрывайте вкладку.');
        const r = await send(tab.id, { type: 'ec:startCrawl' });
        if (r.error) msg('Обновите страницу и попробуйте снова.');
      });
    } else if (!total && authorId) {
      setCta('Открыть список моих работ', () => {
        chrome.tabs.create({ url: `https://elibrary.ru/author_items.asp?authorid=${authorId}` });
      });
    } else if (!total) {
      setCta('Открыть eLibrary', () => {
        chrome.tabs.create({ url: 'https://elibrary.ru/authors.asp' });
      });
      msg('Войдите в свой профиль автора — расширение подхватит его само.');
    } else if (kind === 'refs') {
      setCta('Пересчитать на странице', async () => {
        const r = await send(tab.id, { type: 'ec:rerun' });
        msg(r.error ? 'Обновите страницу.' : 'Готово.');
      });
    } else if (authorId) {
      setCta('Перейти к ссылкам на мои работы', () => {
        chrome.tabs.create({ url: `https://elibrary.ru/author_refs.asp?authorid=${authorId}` });
      });
    } else {
      setCta('Открыть eLibrary', () => chrome.tabs.create({ url: 'https://elibrary.ru/' }));
    }

    if (total && kind === 'items') {
      msg('Можно дособрать список: нажмите «Собрать все мои работы» на панели внизу страницы.');
    }
  }

  let ctaHandler = null;
  function setCta(label, handler) {
    const cta = $('cta');
    cta.textContent = label;
    if (ctaHandler) cta.removeEventListener('click', ctaHandler);
    ctaHandler = handler;
    cta.addEventListener('click', handler);
  }

  async function initSettings() {
    const s = await EC.corpus.getSettings();

    const seg = $('seg');
    function paint(v) {
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
      $('segHint').textContent = STRICT_HINT[v];
    }
    paint(s.strictness);
    seg.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', async () => {
        await EC.corpus.setSettings({ strictness: b.dataset.v });
        paint(b.dataset.v);
        const tab = await activeTab();
        if (tab && pageKind(tab.url) === 'refs') send(tab.id, { type: 'ec:rerun' });
      });
    });

    for (const k of ['checkContext', 'autoTick', 'debug']) {
      $(k).checked = Boolean(s[k]);
      $(k).addEventListener('change', () => EC.corpus.setSettings({ [k]: $(k).checked }));
    }
  }

  $('export').addEventListener('click', async () => {
    const pubs = await EC.corpus.getAll();
    const blob = new Blob([JSON.stringify(pubs, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'moi-raboty.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    msg('Копия сохранена в «Загрузки».');
  });

  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data)) throw new Error('ожидается список работ');
      const r = await EC.corpus.putMany(data);
      msg(`Загружено: новых ${r.added}, обновлено ${r.updated}.`);
      refresh();
    } catch (err) {
      msg('Не удалось прочитать файл: ' + err.message);
    }
  });

  $('clear').addEventListener('click', async () => {
    if (!confirm('Удалить собранный список ваших работ? Проверка перестанет работать, пока не соберёте заново.')) return;
    await EC.corpus.clear();
    msg('Очищено.');
    refresh();
  });

  refresh();
  initSettings();
})(window.EC);
