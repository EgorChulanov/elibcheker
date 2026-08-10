/* Правила вынесения вердикта по одной ссылке. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const LEVEL = { OK: 'ok', FAKE: 'fake', UNKNOWN: 'unknown' };

  /** Порог совпадения названий. Единственная калибровочная константа. */
  const TITLE_MATCH = 0.62;
  /** Расхождение по году, о котором не стоит и упоминать. */
  const YEAR_SLACK = 1;

  /**
   * Готовит корпус к сопоставлению: индексы, диапазон лет, множество источников.
   * @param {any[]} pubs
   */
  function buildIndex(pubs) {
    const bm = new EC.BM25();
    const years = [];
    const sources = new Set();
    const surnames = new Set();
    for (const p of pubs) {
      bm.add(p, [p.title, p.keywords, p.abstract, p.source].filter(Boolean).join(' \n '));
      if (p.year) years.push(p.year);
      if (p.source) sources.add(EC.text.normalize(p.source));
      if (p.authors) {
        for (const a of EC.refparse.extractAuthors(p.authors)) {
          surnames.add(EC.text.normalize(a.surname));
        }
      }
    }
    bm.finalize();
    years.sort((a, b) => a - b);
    return {
      pubs,
      bm,
      minYear: years.length ? years[0] : null,
      maxYear: years.length ? years[years.length - 1] : null,
      sources,
      surnames,
      hasAbstracts: pubs.some((p) => p.abstract && p.abstract.length > 40),
    };
  }

  /** Находит лучшее совпадение названия ссылки среди публикаций автора. */
  function bestTitleMatch(ref, index) {
    let best = null;
    let bestScore = 0;
    const probe = ref.title || ref.raw;
    for (const p of index.pubs) {
      const s = EC.sim.titleSimilarity(probe, p.title);
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    }
    // Точное совпадение по DOI перевешивает всё.
    if (ref.doi) {
      const byDoi = index.pubs.find(
        (p) => p.doi && p.doi.toLowerCase() === ref.doi.toLowerCase()
      );
      if (byDoi) return { pub: byDoi, score: 1, viaDoi: true };
    }
    return { pub: best, score: bestScore, viaDoi: false };
  }

  /**
   * Выносит вердикт по одной ссылке. Ответ бинарный: такая работа у автора
   * есть или нет. Ошибка в годе или журнале — не отдельная категория, а
   * примечание внутри «есть»: работа существует, в ссылке опечатка.
   *
   * UNKNOWN остаётся только для честных крайних случаев: пустой корпус или
   * нечитаемое описание. Это не настройка, а признание, что данных нет.
   *
   * @param {{reference:string, context:string, source:string}} row
   * @param {ReturnType<buildIndex>} index
   */
  function evaluate(row, index) {
    const ref = EC.refparse.parse(row.reference);
    const reasons = [];
    const notes = [];
    const out = {
      ref,
      level: LEVEL.UNKNOWN,
      titleScore: 0,
      match: null,
      reasons,
      contextScore: null,
    };

    if (!index.pubs.length) {
      reasons.push('Список ваших работ ещё не собран — сравнивать не с чем.');
      return out;
    }
    if (!ref.title || ref.title.length < 5) {
      reasons.push('Не удалось прочитать название в этой ссылке. Посмотрите вручную.');
      return out;
    }

    const m = bestTitleMatch(ref, index);
    out.titleScore = m.score;
    out.match = m.pub;

    if (m.viaDoi) {
      out.level = LEVEL.OK;
      reasons.push('Совпадение по DOI с вашей реальной работой.');
      return out;
    }

    const refYear = ref.year;
    const pubYear = m.pub ? m.pub.year : null;

    /* --- Дополнительные признаки. Не решают, но объясняют. --- */

    const titleMatched = m.score >= TITLE_MATCH;
    // Про выход года за период не говорим, если работа найдена: там уже сказано,
    // что год в ссылке неверный, — второй раз то же самое только путает.
    if (!titleMatched && refYear && index.minYear && index.maxYear &&
        (refYear < index.minYear - 1 || refYear > index.maxYear + 1)) {
      notes.push(`Год ${refYear} вне периода ваших публикаций (${index.minYear}–${index.maxYear}).`);
    }

    const srcProbe = ref.publisher || ref.source;
    if (srcProbe && !titleMatched) {
      const known = [...index.sources].some((s) => EC.sim.trigramDice(s, srcProbe) >= 0.6);
      if (!known) {
        notes.push(`Источник «${trim(srcProbe, 60)}» не встречается ни в одной вашей работе.`);
      }
    }

    // Соавторы: сверяем фамилии из ссылки с фамилиями из ваших работ.
    // Только если фамилий в корпусе достаточно, иначе примечание будет мусорным.
    if (index.surnames.size >= 3) {
      const unknownCoauthors = ref.authors
        .map((a) => a.surname)
        .filter((sn) => {
          const n = EC.text.normalize(sn);
          return ![...index.surnames].some((k) => EC.sim.levSim(k, n) >= 0.85);
        });
      if (unknownCoauthors.length) {
        notes.push(
          `Соавтор${unknownCoauthors.length > 1 ? 'ы' : ''} «${unknownCoauthors.join(', ')}» ` +
            'не встречается в ваших работах.'
        );
      }
    }

    /* --- Решение --- */

    if (titleMatched) {
      out.level = LEVEL.OK;
      reasons.push(
        `Такая работа у вас есть: «${trim(m.pub && m.pub.title)}»` +
          (pubYear ? ` (${pubYear}).` : '.')
      );
      if (refYear && pubYear && Math.abs(refYear - pubYear) > YEAR_SLACK) {
        reasons.push(
          `Но год в ссылке неверный: указан ${refYear}, у вас ${pubYear}. Работа настоящая, ошибка в описании.`
        );
      }
    } else {
      out.level = LEVEL.FAKE;
      reasons.push(
        m.score >= 0.35
          ? `Работы с таким названием у вас нет. Ближе всего «${trim(m.pub && m.pub.title)}», и то лишь на ${pct(m.score)}.`
          : 'Работы с таким названием у вас нет — ни одна ваша публикация даже близко не совпадает.'
      );
    }

    for (const n of notes) reasons.push(n);
    return out;
  }

  function pct(x) {
    return Math.round((x || 0) * 100) + '%';
  }

  function trim(s, n) {
    const max = n || 90;
    const t = String(s || '—');
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  }

  EC.verdict = { LEVEL, TITLE_MATCH, buildIndex, evaluate, bestTitleMatch };
})(window.EC);
