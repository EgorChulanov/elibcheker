/* Разбор библиографических описаний (ГОСТ-подобных, русских и латинских). */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const RE_DOI = /\b10\.\d{4,9}\/[^\s,;"'<>()]+/i;
  const RE_YEAR = /\b(1[89]\d{2}|20[0-4]\d)\b/g;
  const RE_PAGES_RANGE = /(?:^|[\s.,;(])с\.?\s*(\d{1,4})\s*[-–—]\s*(\d{1,4})/i;
  const RE_PAGES_TOTAL = /\b(\d{1,4})\s*с\.(?!\w)/i;
  const RE_VOLUME = /(?:^|[\s.,;(])(?:том|т)\.?\s*(\d{1,3})(?!\d)/i;
  const RE_ISSUE = /(?:№|no\.?|вып\.?)\s*(\d{1,4})/i;
  const RE_URL = /https?:\/\/\S+/i;

  // "Чуланова О.Л.", "Чуланова О. Л.", "Чуланова, О. Л." (APA), "Ivanov A.B."
  const RE_AUTHOR_INITIALS = /([А-ЯЁA-Z][а-яёa-z-]{1,30}),?\s+([А-ЯЁA-Z]\.\s?[А-ЯЁA-Z]?\.?)/g;

  // APA-стиль, который любят выдавать нейросети:
  // "Чуланова, О. Л., Ивонина, А. И. (2021). Название. Журнал, 8, 34-41."
  const RE_APA =
    /^((?:[А-ЯЁA-Z][а-яёa-z-]{1,30},\s*(?:[А-ЯЁA-Z]\.\s*){1,3},?\s*)+)\((\d{4})\)\.\s*(.+)$/;

  const CITY_ABBR =
    /(?:^|[\s.,;(])(м|спб|л|н\.?\s?новгород|мск|москва|санкт-петербург|екатеринбург|казань|новосибирск|ростов[\s-]на[\s-]дону)\.?\s*:/i;

  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .replace(/ /g, ' ')
      .trim();
  }

  /** Извлекает всех авторов вида «Фамилия И.О.». */
  function extractAuthors(raw) {
    const out = [];
    RE_AUTHOR_INITIALS.lastIndex = 0;
    let m;
    while ((m = RE_AUTHOR_INITIALS.exec(raw))) {
      out.push({
        surname: m[1],
        initials: m[2].replace(/\s+/g, ''),
        norm: EC.text.normalizeAuthor(m[1] + ' ' + m[2].replace(/\./g, ' ')),
      });
      if (out.length > 12) break;
    }
    return out;
  }

  /** Все годы, встреченные в строке (может быть несколько: год издания + год доступа). */
  function extractYears(raw) {
    RE_YEAR.lastIndex = 0;
    const years = [];
    let m;
    while ((m = RE_YEAR.exec(raw))) years.push(Number(m[1]));
    return years;
  }

  /**
   * Отрезает ведущий блок авторов, чтобы остался заголовок.
   * "Чуланова О.Л., Иванов А.Б. Название работы // ..." -> "Название работы // ..."
   */
  function stripLeadingAuthors(s) {
    // Порядковый номер строки списка («5.», «12)») прилипает к описанию — убираем.
    let cur = clean(s).replace(/^\d{1,4}\s*[.)]\s*/, '');
    for (let i = 0; i < 8; i++) {
      const m = /^([А-ЯЁA-Z][а-яёa-z-]{1,30}),?\s+([А-ЯЁA-Z]\.\s?){1,3}[,;]?\s*/.exec(cur);
      if (!m) break;
      cur = cur.slice(m[0].length);
    }
    return cur.trim();
  }

  /**
   * Разбор APA-стиля. Возвращает null, если формат не тот.
   * @param {string} raw
   */
  function parseApa(raw) {
    const m = RE_APA.exec(raw);
    if (!m) return null;
    const rest = m[3];
    // "Название. Журнал, 8, 34-41. (РИНЦ)." -> части по точке с пробелом.
    const parts = rest.split(/\.\s+/).map((s) => s.trim()).filter(Boolean);
    const title = (parts[0] || '').replace(/[.,;:\s]+$/, '');
    const sourcePart = parts[1] || '';
    const source = sourcePart.split(',')[0].replace(/[.,;:\s]+$/, '');
    return { title, source, year: Number(m[2]) };
  }

  /**
   * Разбор одной библиографической ссылки.
   * @param {string} rawInput
   * @returns {{
   *   raw:string, authors:{surname:string,initials:string,norm:string}[],
   *   title:string, source:string, publisher:string, city:string,
   *   year:number|null, years:number[], pages:string, volume:string,
   *   issue:string, doi:string, url:string, kind:'article'|'book'|'unknown',
   *   parsed:boolean
   * }}
   */
  function parse(rawInput) {
    const raw = clean(rawInput);
    const res = {
      raw,
      authors: extractAuthors(raw),
      title: '',
      source: '',
      publisher: '',
      city: '',
      year: null,
      years: extractYears(raw),
      pages: '',
      volume: '',
      issue: '',
      doi: '',
      url: '',
      kind: 'unknown',
      parsed: false,
    };
    if (!raw) return res;

    const doi = RE_DOI.exec(raw);
    if (doi) res.doi = doi[0].replace(/[.,;]$/, '');
    const url = RE_URL.exec(raw);
    if (url) res.url = url[0];

    const pr = RE_PAGES_RANGE.exec(raw);
    if (pr) res.pages = pr[1] + '-' + pr[2];
    else {
      const pt = RE_PAGES_TOTAL.exec(raw);
      if (pt) res.pages = pt[1] + ' с.';
    }
    const vol = RE_VOLUME.exec(raw);
    if (vol) res.volume = vol[1];
    const iss = RE_ISSUE.exec(raw);
    if (iss) res.issue = iss[1];

    // Год издания: первый год, не являющийся годом «дата обращения».
    const accessed = /дата\s+обращения[^)]*?(\d{4})/i.exec(raw);
    const accessedYear = accessed ? Number(accessed[1]) : null;
    const candidates = res.years.filter((y) => y !== accessedYear);
    res.year = candidates.length ? candidates[0] : res.years[0] || null;

    // APA-формат разбирается отдельными правилами — в нём нет «//» и ГОСТ-пунктуации.
    const apa = parseApa(raw.replace(/^\d{1,4}\s*[.)]\s*/, ''));
    if (apa && apa.title.length >= 4) {
      res.title = apa.title;
      res.source = apa.source;
      res.year = apa.year;
      res.kind = 'article';
      res.parsed = true;
      return res;
    }

    // Разделение на «заголовок» и «источник».
    const body = raw.split(RE_URL)[0];
    let head = body;
    let tail = '';
    const slashSlash = body.indexOf('//');
    if (slashSlash > -1) {
      head = body.slice(0, slashSlash);
      tail = body.slice(slashSlash + 2);
      res.kind = 'article';
    }

    // Заголовок: убираем авторов, обрезаем по " / " (сведения об ответственности)
    // и по " : " с подзаголовком типа «: учебник».
    let title = stripLeadingAuthors(head);
    title = title.split(' / ')[0];
    // Тире отделяет заголовок от выходных данных: «Название. — М. : Юрайт, 2023. — 320 с.»
    title = title.split(/\s[—–-]\s|\.\s*[—–]/)[0];
    title = title.replace(/\s*:\s*(учеб[а-я.]*|моногр[а-я.]*|практикум|сб[а-я.]*\s*(ст|науч)[а-я.]*).*$/i, '');
    // Обрезаем по городу издания, если тире не было: «Название. Свердловск : Изд-во...»
    const cityCut = CITY_ABBR.exec(title);
    if (cityCut && cityCut.index > 8) title = title.slice(0, cityCut.index);
    title = title.replace(/[.,;:\s]+$/, '');
    res.title = clean(title);

    if (tail) {
      // Источник (журнал/сборник) — до первого года или до " . " с цифрами.
      let src = tail;
      const yIdx = src.search(/\b(1[89]\d{2}|20[0-4]\d)\b/);
      if (yIdx > 0) src = src.slice(0, yIdx);
      src = src.replace(/[.,;:\-–—\s]+$/, '');
      res.source = clean(src);
    } else {
      // Книга: «М. : Юрайт, 2023» — город и издательство.
      const cityM = CITY_ABBR.exec(body);
      if (cityM) {
        res.city = clean(cityM[1]);
        const after = body.slice(cityM.index + cityM[0].length);
        const pub = after.split(/[,;]|\b(?:1[89]\d{2}|20[0-4]\d)\b/)[0];
        res.publisher = clean(pub).replace(/[.,;:\s]+$/, '');
        res.kind = 'book';
      } else {
        const colon = /:\s*([^,;0-9]{3,40})[,;]\s*(?:1[89]\d{2}|20[0-4]\d)/.exec(body);
        if (colon) {
          res.publisher = clean(colon[1]);
          res.kind = 'book';
        }
      }
    }

    res.parsed = Boolean(res.title && res.title.length >= 4);
    return res;
  }

  EC.refparse = { parse, parseApa, extractAuthors, extractYears, stripLeadingAuthors, clean };
})(window.EC);
