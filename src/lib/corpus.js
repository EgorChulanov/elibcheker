/* Хранилище корпуса публикаций автора и настроек.
   Namespace: chrome.storage.local — единственное хранилище, общее для контент-скрипта
   и попапа. IndexedDB здесь не годится: у контент-скрипта она принадлежит origin'у
   elibrary.ru, а у попапа — origin'у расширения, и данные бы не сошлись. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const KEY_PUBS = 'publications';
  const KEY_META = 'meta';
  const KEY_SETTINGS = 'settings';

  /**
   * @typedef {{key:string, elibId:string|null, title:string, year:number|null,
   *   source:string, authors:string, abstract:string, keywords:string,
   *   doi:string, url:string, addedAt:number}} Publication
   */

  function get(defaults) {
    return new Promise((resolve) => chrome.storage.local.get(defaults, resolve));
  }

  function set(obj) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(obj, () => {
        const e = chrome.runtime.lastError;
        if (e) reject(new Error(e.message));
        else resolve();
      });
    });
  }

  /** Ключ дедупликации: elibId, иначе нормализованное название + год. */
  function makeKey(pub) {
    if (pub.elibId) return 'id:' + pub.elibId;
    return 't:' + EC.text.normalize(pub.title).slice(0, 120) + '|' + (pub.year || '');
  }

  /** @returns {Promise<Publication[]>} */
  async function getAll() {
    const r = await get({ [KEY_PUBS]: {} });
    return Object.values(r[KEY_PUBS] || {});
  }

  async function count() {
    const r = await get({ [KEY_PUBS]: {} });
    return Object.keys(r[KEY_PUBS] || {}).length;
  }

  /**
   * Добавляет/обновляет публикации. Непустые поля не затираются пустыми:
   * список работ даёт название и год, карточка работы — аннотацию и ключевые слова.
   * @param {Partial<Publication>[]} pubs
   * @returns {Promise<{added:number, updated:number, total:number}>}
   */
  async function putMany(pubs) {
    const r = await get({ [KEY_PUBS]: {} });
    const map = r[KEY_PUBS] || {};
    let added = 0;
    let updated = 0;
    for (const p of pubs) {
      if (!p || !p.title) continue;
      const key = makeKey(p);
      const prev = map[key];
      if (prev) {
        const merged = Object.assign({}, prev);
        for (const [k, v] of Object.entries(p)) {
          if (v !== '' && v != null) merged[k] = v;
        }
        merged.key = key;
        map[key] = merged;
        updated++;
      } else {
        map[key] = Object.assign({ abstract: '', keywords: '', doi: '', source: '', authors: '' }, p, {
          key,
          addedAt: Date.now(),
        });
        added++;
      }
    }
    await set({ [KEY_PUBS]: map });
    return { added, updated, total: Object.keys(map).length };
  }

  async function clear() {
    await set({ [KEY_PUBS]: {} });
  }

  async function setMeta(k, v) {
    const r = await get({ [KEY_META]: {} });
    const m = r[KEY_META] || {};
    m[k] = v;
    await set({ [KEY_META]: m });
  }

  async function getMeta(k, fallback) {
    const r = await get({ [KEY_META]: {} });
    const m = r[KEY_META] || {};
    return k in m ? m[k] : fallback;
  }

  /* --- Настройки --- */

  /** Шаблон обращения в РИНЦ по выдуманной ссылке. Редактируется в настройках. */
  const DEFAULT_TEMPLATE =
    'В работе «{citing_title}» ({citing_authors}) в списке литературы указана ссылка ' +
    'на мою публикацию:\n\n{fake_ref}\n\n' +
    'Публикации с таким названием у меня нет. Прошу проверить корректность ' +
    'списка литературы данной работы.\n\n{author_name}';

  const DEFAULT_SETTINGS = {
    /** Проверять тематическое соответствие контекста цитирования. */
    checkContext: true,
    /** Автоматически ставить галочки на выдуманных ссылках. */
    autoTick: false,
    /** Показывать панель отладки разбора страницы. */
    debug: false,
    /** Подпись, подставляемая в шаблон обращения. */
    authorName: '',
    /** Шаблон обращения. */
    template: DEFAULT_TEMPLATE,
  };

  async function getSettings() {
    const r = await get({ [KEY_SETTINGS]: {} });
    return Object.assign({}, DEFAULT_SETTINGS, r[KEY_SETTINGS] || {});
  }

  async function setSettings(patch) {
    const cur = await getSettings();
    const next = Object.assign(cur, patch);
    await set({ [KEY_SETTINGS]: next });
    return next;
  }

  /* --- Состояние автосбора списка работ --- */

  function getCrawl() {
    return get({ crawl: null }).then((r) => r.crawl);
  }

  function setCrawl(v) {
    return set({ crawl: v });
  }

  EC.corpus = {
    getAll,
    count,
    putMany,
    clear,
    setMeta,
    getMeta,
    makeKey,
    getSettings,
    setSettings,
    getCrawl,
    setCrawl,
    DEFAULT_SETTINGS,
    DEFAULT_TEMPLATE,
    KEY_PUBS,
  };
})(window.EC);
