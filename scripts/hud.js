import { t } from './i18n.js';
import { escapeHtml } from './banner.js';
import { isQuestTracked } from './quest-log-window.js';
import { groupModes, objectiveProgress } from './quest-rules.js';
import { applyQuestAppearance } from './themes.js';

const POS_STORAGE_KEY = 'loom-achievement.trackerPos';

export class HudTracker {
  constructor({ isGM, getSetting, getStageId, onOpenManager, onOpenQuestLog }) {
    this.isGM = isGM;
    this.getSetting = getSetting;
    this.getStageId = getStageId;
    this.onOpenManager = onOpenManager;
    this.onOpenQuestLog = onOpenQuestLog;
    this.root = null;
    this.collapsed = false;
    this.theaterActive = false;
    this.lastState = null;
  }

  mount() {
    if (this.root && document.body.contains(this.root)) return;

    const el = document.createElement('aside');
    el.id = 'la-hud-tracker';
    el.dataset.laTheme = 'gothic';
    el.innerHTML = `
      <div class="la-tracker-header">
        <div class="la-tracker-title">${t('Tracker.Title')}</div>
        <div class="la-tracker-actions">
          <button type="button" class="la-icon-btn" data-action="questlog" title="${t('Tracker.OpenQuestLog')}"><i class="fa-solid fa-book-open"></i></button>
          ${this.isGM() ? `<button type="button" class="la-icon-btn" data-action="manage" title="${t('Tracker.Manage')}"><i class="fa-solid fa-gear"></i></button>` : ''}
          <button type="button" class="la-icon-btn" data-action="toggle" title="${t('Tracker.Collapse')}"><i class="fa-solid fa-minus"></i></button>
        </div>
      </div>
      <div class="la-tracker-body"></div>
    `;

    this._restorePosition(el);
    this._bindEvents(el);
    document.body.appendChild(el);
    this.root = el;
    this.applyVisibility();
  }

  setTheaterMode(active) {
    this.theaterActive = Boolean(active);
    this.applyVisibility();
  }

  applyVisibility() {
    if (!this.root) return;
    const showSetting = this.getSetting('showTracker', true);
    const theaterBehavior = this.getSetting('theaterBehavior', 'compact');

    this.root.classList.toggle('la-theater-mode', this.theaterActive);

    if (!showSetting || (this.theaterActive && theaterBehavior === 'hide')) {
      this.root.classList.add('la-hidden');
      return;
    }

    this.root.classList.remove('la-hidden');
    const shouldCollapse = this.collapsed || (this.theaterActive && theaterBehavior === 'compact');
    this.root.classList.toggle('la-collapsed', shouldCollapse);
  }

  render(state) {
    this.lastState = state;
    if (!this.root) this.mount();
    applyQuestAppearance(this.root, state);
    this.applyVisibility();

    const body = this.root.querySelector('.la-tracker-body');
    if (!body) return;

    const gm = this.isGM();
    const sceneLinks = state?.sceneQuests?.[this.getStageId?.()] ?? {};
    const visibleQuests = (state?.quests || []).filter((q) => {
      if (q.status === 'hidden' && !gm) return false;
      if (!isQuestTracked(q.id)) return false;
      const status = q.status || 'active';
      return status === 'active' || status === 'available' || (status === 'completed' && q.showWhenCompleted);
    }).sort((a, b) => Number(Object.hasOwn(sceneLinks, b.id)) - Number(Object.hasOwn(sceneLinks, a.id)));

    if (!visibleQuests.length) {
      body.innerHTML = `<div class="la-tracker-empty">${t('Tracker.Empty')}</div>`;
      return;
    }

    body.innerHTML = visibleQuests
      .map((q) => {
        const isInScene = Object.hasOwn(sceneLinks, q.id);
        const objectives = sceneLinks[q.id] ?? [];
        const reqs = (q.requirements || []).filter((r) => gm || !r.hidden)
          .sort((a, b) => Number(objectives.includes(b.id)) - Number(objectives.includes(a.id)));
        const reqList = reqs
          .map((r) => {
            const { done, target, current } = objectiveProgress(q, r);
            const secretTag = r.hidden && gm ? ` (${t('Objective.Hidden')})` : '';
            const countText = groupModes.has(r.mode) ? ` (${t('Objective.CharacterCount', { current, target })})` : target > 1 ? ` (${current}/${target})` : '';
            return `
              <li class="la-req-item ${done ? 'is-done' : ''} ${objectives.includes(r.id) ? 'is-in-scene' : ''}">
                <span class="la-req-box" role="img" aria-label="${done ? t('Objective.Done') : t('Objective.Pending')}"></span>
                <span class="la-req-text">${escapeHtml(r.label)}${countText}${secretTag}</span>
              </li>
            `;
          })
          .join('');

        return `
          <div class="la-quest-card ${isInScene ? 'is-in-scene' : ''}" data-open-quest="${q.id}" data-category="${escapeHtml(q.category || 'main')}" data-status="${escapeHtml(q.status || 'active')}">
            <div class="la-quest-card-head">
              <span class="la-quest-name">${escapeHtml(q.title)}</span>
              ${q.status === 'available' ? `<span class="la-tracker-status">${t('Status.available')}</span>` : ''}
              ${q.status === 'completed' ? `<span class="la-tracker-status">${t('Status.completed')}</span>` : ''}
              ${isInScene ? `<span class="la-tracker-scene">${t('Tracker.FromScene')}</span>` : ''}
            </div>
            ${reqs.length ? `<ul class="la-req-list">${reqList}</ul>` : ''}
          </div>
        `;
      })
      .join('');
  }

  _bindEvents(el) {
    el.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'toggle') {
        this.collapsed = !this.collapsed;
        btn.innerHTML = this.collapsed
          ? '<i class="fa-solid fa-plus"></i>'
          : '<i class="fa-solid fa-minus"></i>';
        this.applyVisibility();
      } else if (action === 'manage') {
        this.onOpenManager?.();
      } else if (action === 'questlog') {
        this.onOpenQuestLog?.();
      }
    });

    el.addEventListener('click', (ev) => {
      const card = ev.target.closest('[data-open-quest]');
      if (card) {
        this.onOpenQuestLog?.(card.dataset.openQuest);
      }
    });

    const header = el.querySelector('.la-tracker-header');
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    header?.addEventListener('pointerdown', (ev) => {
      if (ev.target.closest('button')) return;
      dragging = true;
      const rect = el.getBoundingClientRect();
      startX = ev.clientX;
      startY = ev.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      el.style.right = 'auto';
      el.style.left = `${origLeft}px`;
      el.style.top = `${origTop}px`;
      header.setPointerCapture(ev.pointerId);
    });

    header?.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const left = Math.max(8, Math.min(window.innerWidth - 120, origLeft + (ev.clientX - startX)));
      const top = Math.max(8, Math.min(window.innerHeight - 60, origTop + (ev.clientY - startY)));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    });

    header?.addEventListener('pointerup', () => {
      if (!dragging) return;
      dragging = false;
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ left: el.style.left, top: el.style.top }));
      } catch {
        // Ignore storage errors
      }
    });
  }

  _restorePosition(el) {
    try {
      const saved = JSON.parse(localStorage.getItem(POS_STORAGE_KEY) || 'null');
      if (saved?.left && saved?.top) {
        el.style.right = 'auto';
        el.style.left = saved.left;
        el.style.top = saved.top;
      }
    } catch {
      // Use default CSS position
    }
  }
}
