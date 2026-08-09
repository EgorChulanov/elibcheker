/* Точка входа контент-скрипта: определяет тип страницы eLibrary и запускает сценарий. */
(function (EC) {
  'use strict';

  const path = location.pathname.toLowerCase();
  const isRefsPage = /author_refs\.asp/.test(path);
  const isItemsPage = /author_items\.asp|authoritems\.asp/.test(path);
  const isItemPage = /item\.asp/.test(path);

  /** Запоминаем id автора: попап по нему строит прямые ссылки на нужные страницы. */
  function rememberAuthorId() {
    const m = /[?&]authorid=(\d+)/i.exec(location.search);
    if (m) EC.corpus.setMeta('authorId', m[1]);
    return m ? m[1] : null;
  }

  /** Ссылка на список публикаций автора — чтобы вести пользователя за руку. */
  function itemsPageUrl() {
    const id = rememberAuthorId();
    return id ? `https://elibrary.ru/author_items.asp?authorid=${id}` : null;
  }

  async function onItemsPage() {
    const crawl = await EC.corpus.getCrawl();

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
      if (r.active) {
        p.update(`Страница ${r.page - 1} готова. Всего работ: ${r.total}. Перехожу дальше…`, null);
      } else {
        const total = await EC.corpus.count();
        p.done(
          `Готово. Собрано работ: ${total}. ` +
            (r.reason ? `Причина остановки: ${r.reason}.` : '') +
            ' Теперь откройте страницу ссылок на публикации.'
        );
      }
      return;
    }

    // Обычный заход: тихо собираем текущую страницу и предлагаем собрать всё.
    const r = await EC.items.harvestList();
    const total = await EC.corpus.count();
    EC.ui.cta({
      id: 'harvest-offer',
      title: 'Проверка цитирований',
      text: r.seen
        ? `На этой странице ${r.seen} работ, всего собрано ${total}. Могу пролистать весь список сам — это нужно один раз.`
        : 'Не удалось распознать работы на этой странице. Откройте список публикаций автора.',
      action: 'Собрать все мои работы',
      secondary: 'Позже',
      onAction: async (card) => {
        card.remove();
        const p = EC.ui.progress({
          title: 'Собираю список ваших работ',
          onStop: async () => {
            await EC.items.stopCrawl('остановлено вручную');
            p.done('Сбор остановлен. Собранное сохранено.');
          },
        });
        p.update('Начинаю…', null);
        const res = await EC.items.startCrawl();
        if (!res.active) {
          const t = await EC.corpus.count();
          p.done(`Готово. Собрано работ: ${t}.`);
        }
      },
    });
  }

  async function onRefsPage() {
    const total = await EC.corpus.count();
    if (!total) {
      const url = itemsPageUrl();
      EC.ui.cta({
        id: 'need-corpus',
        title: 'Сначала нужен список ваших работ',
        text: 'Чтобы отличить настоящую ссылку от выдуманной, расширению нужно знать, что вы написали на самом деле. Это делается один раз.',
        action: url ? 'Открыть список моих работ' : 'Понятно',
        onAction: () => {
          if (url) location.href = url;
        },
      });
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
    if (msg.type === 'ec:startCrawl') {
      if (!isItemsPage) {
        sendResponse({ error: 'not-items-page' });
        return false;
      }
      EC.items.startCrawl().then((r) => sendResponse(r));
      return true;
    }
    if (msg.type === 'ec:stopCrawl') {
      EC.items.stopCrawl('остановлено из попапа').then((r) => sendResponse(r));
      return true;
    }
    if (msg.type === 'ec:page') {
      sendResponse({ page: isRefsPage ? 'refs' : isItemsPage ? 'items' : isItemPage ? 'item' : 'other' });
      return false;
    }
    return false;
  });

  main().catch((e) => {
    console.error('[РИНЦ-проверка]', e);
    EC.ui.toast('Ошибка расширения: ' + e.message, 9000);
  });
})(window.EC);
