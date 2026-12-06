import { t } from './i18n.js';
import { escapeHtml } from './banner.js';
import { isQuestTracked } from './quest-log-window.js';
import { groupModes, itemModes, objectiveAvailableInScene, objectiveProgress } from './quest-rules.js';
import { holderFor, itemData } from './quest-items.js';
import { applyQuestAppearance } from './themes.js';

const POS_STORAGE_KEY = 'loom-achievement.trackerPos';

export class HudTracker {
  constructor({ isGM, getSetting, getStageId, getQuestItem, getOwnedActorIds, onOpenManager, onOpenQuestLog, onUseItem }) {
    this.isGM = isGM;
    this.getSetting = getSetting;
    this.getStageId = getStageId;
    this.getQuestItem = getQuestItem;
    this.getOwnedActorIds = getOwnedActorIds;
    this.onOpenManager = onOpenManager;
    this.onOpenQuestLog = onOpenQuestLog;
    this.onUseItem = onUseItem;
    this.root = null;
    this.tip = null;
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
    this.hideTip();
    const stageId = this.getStageId?.();
    const sceneLinks = state?.sceneQuests?.[stageId] ?? {};
    const visibleQuests = (state?.quests || []).filter((q) => {
      if (q.status === 'hidden' && !gm) return false;
      if (!isQuestTracked(q.id)) return false;
      const status = q.status || 'active';
      return status === 'active' || (status === 'completed' && q.showWhenCompleted);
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
            const icon = itemModes.has(r.mode) ? this._itemIcon(q, r, current, stageId) : '';
            return `
              <li class="la-req-item ${done ? 'is-done' : ''} ${objectives.includes(r.id) ? 'is-in-scene' : ''}">
                <span class="la-req-box" role="img" aria-label="${done ? t('Objective.Done') : t('Objective.Pending')}"></span>
                ${icon}
                <span class="la-req-text">${escapeHtml(r.label)}${countText}${secretTag}</span>
              </li>
            `;
          })
          .join('');

        return `
          <div class="la-quest-card ${isInScene ? 'is-in-scene' : ''}" data-open-quest="${q.id}" data-category="${escapeHtml(q.category || 'main')}" data-status="${escapeHtml(q.status || 'active')}">
            <div class="la-quest-card-head">
              <span class="la-quest-name">${escapeHtml(q.title)}</span>
              ${q.status === 'completed' ? `<span class="la-tracker-status">${t('Status.completed')}</span>` : ''}
              ${isInScene ? `<span class="la-tracker-scene">${t('Tracker.FromScene')}</span>` : ''}
            </div>
            ${reqs.length ? `<ul class="la-req-list">${reqList}</ul>` : ''}
          </div>
        `;
      })
      .join('');
  }

  /** Ícone do item de missão na linha do objetivo; "use-item" fica clicável só para quem tem o item. */
  _itemIcon(quest, req, current, stageId) {
    const item = this.getQuestItem?.(req.itemKey);
    if (!item) return '';
    const img = item.imgUrl || item.img || 'icons/svg/item-bag.svg';
    const usesItem = req.mode === 'use-item';
    const usable = this._canUse(quest, req, stageId);
    const attrs = usable ? 'data-use-item role="button" tabindex="0"' : '';
    return `<span class="la-req-icon ${usesItem ? 'is-use' : ''} ${usesItem && !usable ? 'is-dim' : ''}" data-tip-quest="${escapeHtml(quest.id)}" data-tip-req="${escapeHtml(req.id)}" ${attrs}><img src="${escapeHtml(img)}" alt=""><b class="la-req-count">${current}</b></span>`;
  }

  _canUse(quest, req, stageId) {
    return req.mode === 'use-item'
      && Boolean(holderFor(req.holders, this.getOwnedActorIds?.() ?? []))
      && !objectiveProgress(quest, req).done
      && objectiveAvailableInScene(this.lastState?.sceneQuests, stageId, quest.id, req.id);
  }

  _findObjective(el) {
    const anchor = el.closest('[data-tip-quest]');
    const quest = this.lastState?.quests?.find((entry) => entry.id === anchor?.dataset.tipQuest);
    const req = quest?.requirements?.find((entry) => entry.id === anchor?.dataset.tipReq);
    return { quest, req };
  }

  _tooltipHtml(quest, req, stageId) {
    const item = this.getQuestItem?.(req.itemKey) ?? {};
    const img = item.imgUrl || item.img || 'icons/svg/item-bag.svg';
    const holders = (req.holders ?? []).map((holder) => (holder.quantity > 1 ? `${holder.name} ×${holder.quantity}` : holder.name));
    const who = holders.length ? t('QuestItem.HeldBy', { names: holders.join(', ') }) : t('QuestItem.NoneHeld');
    let use = '';
    if (req.mode === 'use-item') {
      if (this._canUse(quest, req, stageId)) use = t('QuestItem.UseHint');
      else if (!objectiveAvailableInScene(this.lastState?.sceneQuests, stageId, quest.id, req.id)) use = t('QuestItem.UseOtherScene');
      else use = t('QuestItem.UseNotHeld');
    }
    return `
      <div class="la-item-tip-head"><img src="${escapeHtml(img)}" alt=""><strong>${escapeHtml(item.name || req.label)}</strong></div>
      <p class="la-item-tip-desc">${escapeHtml(itemData(item).description || '')}</p>
      <p class="la-item-tip-holders">${escapeHtml(who)}</p>
      ${use ? `<p class="la-item-tip-use">${escapeHtml(use)}</p>` : ''}`;
  }

  _showTip(anchor) {
    const { quest, req } = this._findObjective(anchor);
    if (!quest || !req) return;
    if (!this.tip) {
      this.tip = document.createElement('div');
      this.tip.className = 'la-item-tip';
      document.body.appendChild(this.tip);
    }
    this.tip.innerHTML = this._tooltipHtml(quest, req, this.getStageId?.());
    const rect = anchor.getBoundingClientRect();
    this.tip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 248))}px`;
    this.tip.style.top = `${rect.bottom + 6}px`;
    this.tip.classList.add('is-visible');
  }

  hideTip() {
    this.tip?.classList.remove('is-visible');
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
      const icon = ev.target.closest('[data-use-item]');
      if (icon) {
        const { quest, req } = this._findObjective(icon);
        if (quest && req) this.onUseItem?.(quest, req);
        return;
      }
      const card = ev.target.closest('[data-open-quest]');
      if (card) {
        this.onOpenQuestLog?.(card.dataset.openQuest);
      }
    });

    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target.closest?.('[data-use-item]')) ev.target.click();
    });

    el.addEventListener('mouseover', (ev) => {
      const anchor = ev.target.closest('[data-tip-quest]');
      if (anchor) this._showTip(anchor);
    });
    el.addEventListener('mouseout', (ev) => {
      const anchor = ev.target.closest('[data-tip-quest]');
      if (anchor && !anchor.contains(ev.relatedTarget)) this.hideTip();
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
