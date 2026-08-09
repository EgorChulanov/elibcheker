/* Общие плавающие элементы интерфейса поверх страниц eLibrary. */
window.EC = window.EC || {};
(function (EC) {
  'use strict';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /** Общий контейнер в правом нижнем углу — чтобы карточки не наезжали друг на друга. */
  function dock() {
    let d = document.querySelector('.ec-dock');
    if (!d) {
      d = el('div', 'ec-dock');
      document.body.appendChild(d);
    }
    return d;
  }

  function toast(msg, ms) {
    const t = el('div', 'ec-card ec-toast', msg);
    dock().appendChild(t);
    requestAnimationFrame(() => t.classList.add('ec-in'));
    setTimeout(() => {
      t.classList.remove('ec-in');
      setTimeout(() => t.remove(), 250);
    }, ms || 5000);
    return t;
  }

  /**
   * Карточка-приглашение к действию.
   * @param {{title:string, text:string, action:string, onAction:Function,
   *          secondary?:string, onSecondary?:Function, id?:string}} o
   */
  function cta(o) {
    if (o.id && document.querySelector('[data-ec-id="' + o.id + '"]')) return null;
    const card = el('div', 'ec-card ec-cta');
    if (o.id) card.dataset.ecId = o.id;

    card.appendChild(el('div', 'ec-card-title', o.title));
    card.appendChild(el('div', 'ec-card-text', o.text));

    const row = el('div', 'ec-card-actions');
    const primary = el('button', 'ec-b ec-b-primary', o.action);
    primary.addEventListener('click', () => o.onAction(card));
    row.appendChild(primary);

    if (o.secondary) {
      const sec = el('button', 'ec-b ec-b-ghost', o.secondary);
      sec.addEventListener('click', () => (o.onSecondary ? o.onSecondary(card) : card.remove()));
      row.appendChild(sec);
    }
    card.appendChild(row);
    dock().appendChild(card);
    requestAnimationFrame(() => card.classList.add('ec-in'));
    return card;
  }

  /**
   * Карточка прогресса с бегунком и кнопкой остановки.
   * @param {{title:string, onStop?:Function}} o
   */
  function progress(o) {
    let card = document.querySelector('.ec-progress');
    if (!card) {
      card = el('div', 'ec-card ec-progress');
      card.appendChild(el('div', 'ec-card-title', o.title));
      const bar = el('div', 'ec-bar');
      bar.appendChild(el('div', 'ec-bar-fill'));
      card.appendChild(bar);
      card.appendChild(el('div', 'ec-card-text ec-progress-text', ''));
      const row = el('div', 'ec-card-actions');
      const stop = el('button', 'ec-b ec-b-ghost', 'Остановить');
      stop.addEventListener('click', () => o.onStop && o.onStop());
      row.appendChild(stop);
      card.appendChild(row);
      dock().appendChild(card);
      requestAnimationFrame(() => card.classList.add('ec-in'));
    }
    return {
      el: card,
      update(text, ratio) {
        card.querySelector('.ec-progress-text').textContent = text;
        const fill = card.querySelector('.ec-bar-fill');
        if (ratio == null) {
          fill.classList.add('ec-bar-indet');
        } else {
          fill.classList.remove('ec-bar-indet');
          fill.style.width = Math.round(Math.min(1, Math.max(0, ratio)) * 100) + '%';
        }
      },
      done(text) {
        card.querySelector('.ec-bar').remove();
        card.querySelector('.ec-progress-text').textContent = text;
        const actions = card.querySelector('.ec-card-actions');
        actions.innerHTML = '';
        const close = el('button', 'ec-b ec-b-primary', 'Понятно');
        close.addEventListener('click', () => card.remove());
        actions.appendChild(close);
      },
      remove() {
        card.remove();
      },
    };
  }

  EC.ui = { el, dock, toast, cta, progress };
})(window.EC);
