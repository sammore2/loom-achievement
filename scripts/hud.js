import { t } from './i18n.js';
import { escapeHtml } from './banner.js';
import { isQuestTracked } from './quest-log-window.js';
import { groupModes, itemModes, objectiveAvailableInScene, objectiveProgress, rollModes } from './quest-rules.js';
import { holderFor, itemData } from './quest-items.js';
import { effectiveParticipantIds, isQuestVisibleToViewer, questAudience, viewerQuest } from './recipients.js';
import { questSystemId } from './quest-system-rolls.js';
import { applyQuestAppearance } from './themes.js';

const POS_STORAGE_KEY = 'loom-achievement.trackerPos';

export class HudTracker {
  constructor({ isGM, getSetting, getStageId, getQuestItem, getOwnedActorIds, getActors, getUsers, isPlayerId, getSceneOffers, onOpenManager, onOpenQuestLog, onOpenOffer, onUseItem, onUpdateObjective, onRollObjective, getSystemId }) {
    this.onRollObjective = onRollObjective;
    this.getSystemId = getSystemId;
    this.getSceneOffers = getSceneOffers;
    this.onOpenOffer = onOpenOffer;
    this.offersOpen = false;
    this.isGM = isGM;
    this.getSetting = getSetting;
    this.getStageId = getStageId;
    this.getQuestItem = getQuestItem;
    this.getOwnedActorIds = getOwnedActorIds;
    this.getActors = getActors;
    this.getUsers = getUsers;
    this.isPlayerId = isPlayerId;
    this.onOpenManager = onOpenManager;
    this.onOpenQuestLog = onOpenQuestLog;
    this.onUseItem = onUseItem;
    this.onUpdateObjective = onUpdateObjective;
    this.gmFilter = 'all';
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
    const actors = this.getActors?.() ?? [];
    const users = this.getUsers?.() ?? [];
    const viewer = {
      userId: globalThis.Loom?.user?.id ?? '',
      isGM: gm,
      actors,
      users,
      groupActorType: state?.groupActorType || '',
      isPlayerId: this.isPlayerId
    };
    const stageId = this.getStageId?.();
    const sceneLinks = state?.sceneQuests?.[stageId] ?? {};
    const visibleQuests = (state?.quests || []).filter((q) => {
      if (!gm && !isQuestVisibleToViewer(q, viewer)) return false;
      if (!isQuestTracked(q.id)) return false;
      const status = viewerQuest(q, viewer).status || 'active';
      return status === 'active' || (status === 'completed' && q.showWhenCompleted);
    }).sort((a, b) => Number(Object.hasOwn(sceneLinks, b.id)) - Number(Object.hasOwn(sceneLinks, a.id)));

    const offers = this.getSceneOffers?.(state, stageId) ?? [];
    const offersHtml = offers.length ? `
      <details class="la-scene-offers" ${this.offersOpen ? 'open' : ''}>
        <summary>${t('Tracker.SceneOffers', { n: offers.length })}</summary>
        <ul>${offers.map((q) => `<li><button type="button" class="la-scene-offer" data-open-offer="${q.id}">${escapeHtml(q.title)}</button></li>`).join('')}</ul>
      </details>` : '';

    if (!visibleQuests.length) {
      body.innerHTML = `<div class="la-tracker-empty">${t('Tracker.Empty')}</div>${offersHtml}`;
      return;
    }

    const entries = visibleQuests.map((rawQuest) => {
      const q = viewerQuest(rawQuest, viewer);
      return {
        q,
        audience: questAudience(q, viewer),
        members: effectiveParticipantIds(q, viewer)
      };
    });

    let filterHtml = '';
    let filteredEntries = entries;
    if (gm) {
      const actorIdSet = new Set(entries.flatMap((entry) => entry.audience.actorIds));
      const filterOpts = [
        { value: 'all', label: t('Tracker.FilterAll') },
        ...(entries.some((entry) => entry.audience.isParty) ? [{ value: 'party', label: t('Tracker.FilterParty') }] : []),
        ...actors.filter((a) => actorIdSet.has(a.id)).map((a) => ({ value: `actor:${a.id}`, label: a.name }))
      ];
      if (!filterOpts.some((opt) => opt.value === this.gmFilter)) this.gmFilter = 'all';
      filterHtml = `<select class="la-tracker-filter" data-tracker-filter aria-label="Filter quests">${filterOpts.map((opt) => `<option value="${escapeHtml(opt.value)}" ${this.gmFilter === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}</select>`;

      if (this.gmFilter === 'party') {
        filteredEntries = entries.filter((entry) => entry.audience.isParty);
      } else if (this.gmFilter.startsWith('actor:')) {
        const actorId = this.gmFilter.slice(6);
        filteredEntries = entries.filter((entry) => entry.audience.actorIds.includes(actorId));
      }
    }

    body.innerHTML = offersHtml + filterHtml + filteredEntries
      .map(({ q, audience, members }) => {
        const isInScene = Object.hasOwn(sceneLinks, q.id);
        const objectives = sceneLinks[q.id] ?? [];
        const reqs = (q.requirements || []).filter((r) => gm || !r.hidden)
          .sort((a, b) => Number(objectives.includes(b.id)) - Number(objectives.includes(a.id)));
        const reqList = reqs
          .map((r) => {
            const { done, target, current } = objectiveProgress(q, r, members);
            const secretTag = (r.hidden && gm ? ` (${t('Objective.Hidden')})` : '') + (r.optional ? ` <span class="la-req-bonus">${t('Objective.Bonus')}</span>` : '');
            const failed = Boolean(r.failed);
            const countText = groupModes.has(r.mode) ? ` (${t('Objective.CharacterCount', { current, target })})` : target > 1 ? ` (${current}/${target})` : '';
            const icon = itemModes.has(r.mode) ? this._itemIcon(q, r, current, stageId, members) : '';
            const systemId = questSystemId(this.getSystemId?.());
            const canRoll = q.status === 'active' && !done && rollModes.has(r.mode) && Boolean(systemId)
              && r.checks?.some((check) => check.systemId === systemId)
              && objectiveAvailableInScene(state?.sceneQuests, stageId, q.id, r.id);
            const rollBtn = canRoll
              ? `<button type="button" class="la-tracker-obj-btn la-tracker-roll" data-tracker-roll data-qid="${escapeHtml(q.id)}" data-rid="${escapeHtml(r.id)}" title="${escapeHtml(t('QuestLog.RollTest'))}" aria-label="${escapeHtml(t('QuestLog.RollTest'))}"><i class="fa-solid fa-dice"></i></button>` : '';
            const objActions = gm && q.status !== 'completed' ? `
              <span class="la-tracker-obj-actions">
                ${groupModes.has(r.mode) ? '' : `
                  <button type="button" class="la-tracker-obj-btn" data-tracker-req="remove" data-qid="${escapeHtml(q.id)}" data-rid="${escapeHtml(r.id)}">−</button>
                  <button type="button" class="la-tracker-obj-btn" data-tracker-req="add" data-qid="${escapeHtml(q.id)}" data-rid="${escapeHtml(r.id)}">+</button>
                `}
                <button type="button" class="la-tracker-obj-btn" data-tracker-req="toggle" data-qid="${escapeHtml(q.id)}" data-rid="${escapeHtml(r.id)}">✓</button>
              </span>` : '';
            return `
              <li class="la-req-item ${done && !failed ? 'is-done' : ''} ${failed ? 'is-failed' : ''} ${objectives.includes(r.id) ? 'is-in-scene' : ''}">
                <span class="la-req-box" role="img" aria-label="${failed ? t('Objective.Failed') : done ? t('Objective.Done') : t('Objective.Pending')}"></span>
                ${icon}
                <span class="la-req-text">${escapeHtml(r.label)}${countText}${secretTag}${failed ? ` ✗ ${t('Objective.Failed')}` : ''}</span>
                ${objActions}
                ${rollBtn}
              </li>
            `;
          })
          .join('');

        return `
          <div class="la-quest-card ${isInScene ? 'is-in-scene' : ''}" data-open-quest="${q.id}" data-category="${escapeHtml(q.category || 'main')}" data-status="${escapeHtml(q.status || 'active')}">
            <div class="la-quest-card-head">
              <span class="la-quest-name" title="${escapeHtml(q.title)}">${escapeHtml(q.title)}</span>
              ${q.status === 'completed' ? `<span class="la-tracker-status">${t('Status.completed')}</span>` : ''}
              ${isInScene ? `<span class="la-tracker-scene">${t('Tracker.FromScene')}</span>` : ''}
              ${q.deadline ? `<span class="la-tracker-deadline" title="${escapeHtml(q.deadline)}"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> ${escapeHtml(q.deadline)}</span>` : ''}
              ${gm && audience.badge ? `<span class="la-tracker-audience" title="${escapeHtml(audience.tooltip || audience.badge)}">${escapeHtml(audience.badge)}</span>` : ''}
            </div>
            ${reqs.length ? `<ul class="la-req-list">${reqList}</ul>` : ''}
          </div>
        `;
      })
      .join('');
  }

  /** Ícone do item de missão na linha do objetivo; "use-item" fica clicável só para quem tem o item. */
  _itemIcon(quest, req, current, stageId, members = []) {
    const item = this.getQuestItem?.(req.itemKey);
    if (!item) return '';
    const img = item.imgUrl || item.img || 'icons/svg/item-bag.svg';
    const usesItem = req.mode === 'use-item';
    const usable = this._canUse(quest, req, stageId, members);
    const attrs = usable ? 'data-use-item role="button" tabindex="0"' : '';
    return `<span class="la-req-icon ${usesItem ? 'is-use' : ''} ${usesItem && !usable ? 'is-dim' : ''}" data-tip-quest="${escapeHtml(quest.id)}" data-tip-req="${escapeHtml(req.id)}" ${attrs}><img src="${escapeHtml(img)}" alt=""><b class="la-req-count">${current}</b></span>`;
  }

  _canUse(quest, req, stageId, members = null) {
    if (req.mode !== 'use-item') return false;
    const resolved = Array.isArray(members) ? members : effectiveParticipantIds(quest, {
      actors: this.getActors?.() ?? [],
      groupActorType: this.lastState?.groupActorType || '',
      isPlayerId: this.isPlayerId
    });
    let owned = this.getOwnedActorIds?.() ?? [];
    if (!this.isGM() && resolved.length) owned = owned.filter((id) => resolved.includes(id));
    return Boolean(holderFor(req.holders, owned))
      && !objectiveProgress(quest, req, resolved).done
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

    el.addEventListener('change', (ev) => {
      const select = ev.target.closest('[data-tracker-filter]');
      if (!select) return;
      this.gmFilter = select.value || 'all';
      if (this.lastState) this.render(this.lastState);
    });

    el.addEventListener('click', (ev) => {
      const rollBtn = ev.target.closest('[data-tracker-roll]');
      if (rollBtn) {
        ev.stopPropagation();
        this.onRollObjective?.(rollBtn.dataset.qid, rollBtn.dataset.rid);
        return;
      }
      const reqBtn = ev.target.closest('[data-tracker-req]');
      if (reqBtn) {
        ev.stopPropagation();
        this.onUpdateObjective?.(reqBtn.dataset.qid, reqBtn.dataset.rid, reqBtn.dataset.trackerReq);
        return;
      }
      const icon = ev.target.closest('[data-use-item]');
      if (icon) {
        const { quest, req } = this._findObjective(icon);
        if (quest && req) this.onUseItem?.(quest, req);
        return;
      }
      const offer = ev.target.closest('[data-open-offer]');
      if (offer) {
        this.onOpenOffer?.(offer.dataset.openOffer);
        return;
      }
      const card = ev.target.closest('[data-open-quest]');
      if (card) {
        this.onOpenQuestLog?.(card.dataset.openQuest);
      }
    });

    // "toggle" não sobe na árvore: captura no pai para lembrar se a lista de cena ficou aberta.
    el.addEventListener('toggle', (ev) => {
      if (ev.target.classList?.contains('la-scene-offers')) this.offersOpen = ev.target.open;
    }, true);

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
