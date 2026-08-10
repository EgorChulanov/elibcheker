/* Попап: состояние базы, одна осмысленная кнопка «что делать дальше» и шаблон обращения. */
(function (EC) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const msg = (t) => ($('msg').textContent = t || '');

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

  let handlers = { cta: null, cta2: null };
  function setBtn(id, label, handler) {
    const b = $(id);
    if (!label) {
      b.hidden = true;
      return;
    }
    b.hidden = false;
    b.textContent = label;
    if (handlers[id]) b.removeEventListener('click', handlers[id]);
    handlers[id] = handler;
    b.addEventListener('click', handler);
  }

  async function refresh() {
    const pubs = await EC.corpus.getAll();
    const total = pubs.length;
    const authorId = await EC.corpus.getMeta('authorId', null);
    const tab = await activeTab();
    const kind = pageKind(tab && tab.url);
    const onElib = kind !== 'other';

    $('count').textContent = total;
    $('hero').classList.toggle('ready', total > 0);

    const years = pubs.map((p) => p.year).filter(Boolean).sort((a, b) => a - b);
    $('heroSub').textContent = total
      ? years.length
        ? `публикации ${years[0]}–${years[years.length - 1]}`
        : 'годы не определились'
      : 'Пока пусто — соберём за несколько секунд';

    renderSteps([
      {
        title: 'Загрузить список ваших работ',
        detail: total ? `Готово: ${total} работ` : 'Один раз, автоматически',
        state: total ? 'done' : 'now',
      },
      {
        title: 'Открыть страницу цитирований',
        detail: 'Вердикт появится у каждой ссылки сам',
        state: total ? (kind === 'refs' ? 'done' : 'now') : '',
      },
      {
        title: 'Разобрать красные, скачать отчёт',
        detail: 'Панель — справа внизу страницы',
        state: '',
      },
    ]);

    /* Главная кнопка зависит от того, чего не хватает прямо сейчас. */
    if (!onElib) {
      setBtn('cta', 'Открыть eLibrary', () => chrome.tabs.create({ url: 'https://elibrary.ru/' }));
      setBtn('cta2', null);
      msg('Войдите в свой профиль автора — расширение подхватит его само.');
      return;
    }

    if (!total) {
      setBtn('cta', 'Загрузить все мои работы', async () => {
        const r = await send(tab.id, { type: 'ec:collectAll' });
        msg(r.error ? 'Обновите страницу и попробуйте снова.' : 'Загружаю… прогресс на странице.');
        setTimeout(refresh, 4000);
      });
      setBtn('cta2', kind === 'refs' || !authorId ? null : 'Перейти к ссылкам на мои работы', () =>
        chrome.tabs.create({ url: `https://elibrary.ru/author_refs.asp?authorid=${authorId}` })
      );
      return;
    }

    if (kind === 'refs') {
      setBtn('cta', 'Пересчитать на странице', async () => {
        const r = await send(tab.id, { type: 'ec:rerun' });
        msg(r.error ? 'Обновите страницу.' : 'Готово.');
      });
    } else if (authorId) {
      setBtn('cta', 'Перейти к ссылкам на мои работы', () =>
        chrome.tabs.create({ url: `https://elibrary.ru/author_refs.asp?authorid=${authorId}` })
      );
    } else {
      setBtn('cta', 'Открыть eLibrary', () => chrome.tabs.create({ url: 'https://elibrary.ru/' }));
    }
    setBtn('cta2', 'Обновить список моих работ', async () => {
      const r = await send(tab.id, { type: 'ec:collectAll' });
      msg(r.error ? 'Обновите страницу и попробуйте снова.' : 'Обновляю… прогресс на странице.');
      setTimeout(refresh, 4000);
    });
  }

  async function initSettings() {
    const s = await EC.corpus.getSettings();

    $('authorName').value = s.authorName || '';
    $('authorName').addEventListener('input', () =>
      EC.corpus.setSettings({ authorName: $('authorName').value })
    );

    $('template').value = s.template || EC.corpus.DEFAULT_TEMPLATE;
    $('template').addEventListener('input', () =>
      EC.corpus.setSettings({ template: $('template').value })
    );
    $('tplReset').addEventListener('click', async () => {
      $('template').value = EC.corpus.DEFAULT_TEMPLATE;
      await EC.corpus.setSettings({ template: EC.corpus.DEFAULT_TEMPLATE });
      msg('Шаблон возвращён к стандартному.');
    });

    for (const k of ['autoTick', 'debug']) {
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
    if (!confirm('Удалить загруженный список ваших работ? Проверка перестанет работать, пока не загрузите заново.')) return;
    await EC.corpus.clear();
    msg('Очищено.');
    refresh();
  });

  refresh();
  initSettings();
})(window.EC);
