/* Точка входа контент-скрипта: определяет тип страницы eLibrary и запускает сценарий. */
(function (EC) {
  'use strict';

  const path = location.pathname.toLowerCase();
  const isRefsPage = /author_refs\.asp/.test(path);
  const isItemsPage = /author_items\.asp|authoritems\.asp/.test(path);
  const isItemPage = /item\.asp/.test(path);

  /** Запоминаем id автора: по нему собирается вся база и строятся ссылки. */
  function rememberAuthorId() {
    const m = /[?&]authorid=(\d+)/i.exec(location.search);
    if (m) EC.corpus.setMeta('authorId', m[1]);
    return m ? m[1] : null;
  }

  async function authorId() {
    return rememberAuthorId() || (await EC.corpus.getMeta('authorId', null));
  }

  /**
   * Полный сбор списка работ автора без листания страниц.
   * Если пагинация не управляется адресом, честно уходим в резервный обход.
   */
  async function collectEverything(onDone) {
    const id = await authorId();
    let stopped = false;
    const p = EC.ui.progress({
      title: 'Собираю все ваши работы',
      onStop: () => {
        stopped = true;
        p.done('Остановлено. Собранное сохранено.');
      },
    });
    p.update('Открываю список публикаций…', null);

    if (!id) {
      p.done('Не удалось определить id автора. Откройте свой профиль на eLibrary и повторите.');
      return;
    }

    let res;
    try {
      res = await EC.items.fetchAll(id, (info) => {
        if (stopped) return;
        const ratio = info.pages ? info.page / info.pages : null;
        p.update(
          `Страница ${info.page}${info.pages ? ' из ' + info.pages : ''} · работ: ${info.collected}`,
          ratio
        );
      });
    } catch (e) {
      p.done('Ошибка при загрузке: ' + e.message);
      return;
    }
    if (stopped) return;

    if (res.ok) {
      p.done(`Готово. Ваших работ в базе: ${res.total}.`);
      if (onDone) onDone(res);
      return;
    }

    // Резервный путь: пагинация только на javascript — идём по вкладке.
    if (/пагинация/.test(res.reason || '') && isItemsPage) {
      p.update('Адресная пагинация не работает, листаю страницы обычным способом…', null);
      await EC.items.startCrawl();
      return;
    }
    p.done(
      `Собрано работ: ${res.total}. Сбор прерван: ${res.reason || 'неизвестная причина'}.` +
        (isItemsPage ? '' : ' Попробуйте со страницы списка публикаций.')
    );
    if (onDone) onDone(res);
  }

  function offerCollect(title, text) {
    EC.ui.cta({
      id: 'collect-offer',
      title,
      text,
      action: 'Собрать мои работы',
      secondary: 'Позже',
      onAction: (card) => {
        card.remove();
        collectEverything(() => {
          if (isRefsPage) EC.refs.run(true);
        });
      },
    });
  }

  async function onItemsPage() {
    const crawl = await EC.corpus.getCrawl();

    // Резервный обход продолжается после перезагрузки страницы.
    if (crawl && crawl.active) {
      const p = EC.ui.progress({
        title: 'Собираю список ваших работ',
        onStop: async () => {
          await EC.items.stopCrawl('остановлено вручную');
          p.done('Сбор остановлен. Собранное сохранено.');
        },
      });
      p.update('Страница ' + (crawl.page || 1) + '…', null);
      const r = await EC.items.continueCrawl();
      if (r.active) p.update(`Страница ${r.page - 1} готова. Работ: ${r.total}. Иду дальше…`, null);
      else p.done(`Готово. Ваших работ в базе: ${await EC.corpus.count()}.`);
      return;
    }

    // Тихо забираем открытую страницу и предлагаем собрать всё сразу.
    await EC.items.harvestList();
    const total = await EC.corpus.count();
    offerCollect(
      'Проверка цитирований',
      `В базе ${total} ваших работ. Могу загрузить весь список целиком — сам, без листания страниц.`
    );
  }

  async function onRefsPage() {
    const total = await EC.corpus.count();
    if (!total) {
      offerCollect(
        'Сначала нужен список ваших работ',
        'Чтобы отличить настоящую ссылку от выдуманной, нужно знать, что вы написали. ' +
          'Займёт несколько секунд, делается один раз.'
      );
    }
    await EC.refs.run(false);
  }

  async function main() {
    rememberAuthorId();
    if (isRefsPage) return onRefsPage();
    if (isItemsPage) return onItemsPage();
    if (isItemPage) {
      const p = await EC.items.harvestItemPage();
      if (p) EC.ui.toast('Работа добавлена в проверку: ' + p.title.slice(0, 70));
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;
    if (msg.type === 'ec:rerun') {
      main().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.type === 'ec:collectAll') {
      collectEverything(() => {
        if (isRefsPage) EC.refs.run(true);
      });
      sendResponse({ started: true });
      return false;
    }
    if (msg.type === 'ec:page') {
      sendResponse({
        page: isRefsPage ? 'refs' : isItemsPage ? 'items' : isItemPage ? 'item' : 'other',
      });
      return false;
    }
    return false;
  });

  main().catch((e) => {
    console.error('[РИНЦ-проверка]', e);
    EC.ui.toast('Ошибка расширения: ' + e.message, 9000);
  });
})(window.EC);
