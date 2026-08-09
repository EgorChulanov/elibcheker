/* Правила вынесения вердикта по одной ссылке. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  const LEVEL = { OK: 'ok', WARN: 'warn', FAKE: 'fake', UNKNOWN: 'unknown' };

  /**
   * Готовит корпус к сопоставлению: индексы, диапазон лет, множество источников.
   * @param {any[]} pubs
   */
  function buildIndex(pubs) {
    const bm = new EC.BM25();
    const years = [];
    const sources = new Set();
    for (const p of pubs) {
      bm.add(p, [p.title, p.keywords, p.abstract, p.source].filter(Boolean).join(' \n '));
      if (p.year) years.push(p.year);
      if (p.source) sources.add(EC.text.normalize(p.source));
    }
    bm.finalize();
    years.sort((a, b) => a - b);
    return {
      pubs,
      bm,
      minYear: years.length ? years[0] : null,
      maxYear: years.length ? years[years.length - 1] : null,
      sources,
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
   * @param {{reference:string, context:string, source:string}} row
   * @param {ReturnType<buildIndex>} index
   * @param {any} settings
   */
  function evaluate(row, index, rawSettings) {
    // Пороги могут не быть проставлены вызывающим кодом — восстанавливаем из строгости.
    const settings = EC.corpus.resolveSettings(rawSettings);
    const ref = EC.refparse.parse(row.reference);
    const reasons = [];
    const out = {
      ref,
      level: LEVEL.UNKNOWN,
      titleScore: 0,
      match: null,
      reasons,
      contextScore: null,
    };

    if (!index.pubs.length) {
      reasons.push('Корпус публикаций автора пуст — сначала соберите список работ.');
      return out;
    }

    if (!ref.parsed) {
      out.level = LEVEL.WARN;
      reasons.push('Не удалось разобрать библиографическое описание — проверьте вручную.');
    }

    const m = bestTitleMatch(ref, index);
    out.titleScore = m.score;
    out.match = m.pub;

    if (m.viaDoi) {
      out.level = LEVEL.OK;
      reasons.push('Совпадение по DOI с реальной работой автора.');
      return out;
    }

    const refYear = ref.year;
    const pubYear = m.pub ? m.pub.year : null;
    const yearDelta = refYear && pubYear ? Math.abs(refYear - pubYear) : null;

    if (m.score >= settings.okTitle) {
      if (yearDelta == null || yearDelta <= settings.yearTolerance) {
        out.level = LEVEL.OK;
        reasons.push('Название совпадает с реальной работой автора' + (pubYear ? ` (${pubYear})` : '') + '.');
      } else {
        out.level = LEVEL.WARN;
        reasons.push(
          `Название совпадает, но год не тот: в ссылке ${refYear}, у автора ${pubYear}.`
        );
      }
    } else if (m.score >= settings.fakeTitle) {
      out.level = LEVEL.WARN;
      reasons.push(
        `Похоже, но не идентично. Ближайшая реальная работа: «${trim(m.pub && m.pub.title)}»` +
          (pubYear ? ` (${pubYear})` : '') +
          `, совпадение ${pct(m.score)}.`
      );
    } else {
      out.level = LEVEL.FAKE;
      reasons.push(
        `У автора нет работы с таким названием. Ближайшая: «${trim(m.pub && m.pub.title)}», совпадение всего ${pct(m.score)}.`
      );
    }

    // Год вне диапазона публикационной активности — сильный признак выдумки.
    if (refYear && index.minYear && index.maxYear) {
      if (refYear < index.minYear - 1 || refYear > index.maxYear + 1) {
        reasons.push(
          `Год ${refYear} вне диапазона публикаций автора (${index.minYear}–${index.maxYear}).`
        );
        if (out.level === LEVEL.WARN) out.level = LEVEL.FAKE;
      }
    }

    // Издательство/журнал, которых нет ни в одной реальной работе.
    const srcProbe = ref.publisher || ref.source;
    if (srcProbe && out.level !== LEVEL.OK) {
      const known = [...index.sources].some(
        (s) => EC.sim.trigramDice(s, srcProbe) >= 0.6
      );
      if (!known) {
        reasons.push(`Источник «${trim(srcProbe, 60)}» не встречается ни в одной работе автора.`);
      }
    }

    // Тематическая проверка контекста цитирования.
    // Намеренно консервативна: BM25 на маленьком корпусе шумит, а ложная тревога
    // на честной ссылке дороже пропущенной подозрительной.
    if (settings.checkContext && row.context && row.context.length > 60 && out.level === LEVEL.OK) {
      const hits = index.bm.search(row.context, 5);
      const top = hits[0];
      out.contextScore = top ? Number(top.score.toFixed(2)) : 0;

      if (!top || top.score === 0) {
        reasons.push('Контекст цитирования не пересекается по словам ни с одной вашей работой.');
        out.level = LEVEL.WARN;
      } else if (m.pub) {
        const mine = hits.find((h) => EC.corpus.makeKey(h.doc) === EC.corpus.makeKey(m.pub));
        const mineScore = mine ? mine.score : 0;
        // Сообщаем, только если другая работа подходит по теме заметно лучше.
        if (top.score >= 2.5 * Math.max(mineScore, 0.01) && EC.corpus.makeKey(top.doc) !== EC.corpus.makeKey(m.pub)) {
          reasons.push(
            `По теме контекст ближе к другой вашей работе: «${trim(top.doc.title)}». Возможно, ссылка не на ту статью.`
          );
        }
      }
    }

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

  EC.verdict = { LEVEL, buildIndex, evaluate, bestTitleMatch };
})(window.EC);
