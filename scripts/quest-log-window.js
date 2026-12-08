import { options, t } from './i18n.js';
import { BaseWindow, showConfirm, showToast } from '/_loom/sdk/index.js';
import { escapeHtml } from './banner.js';
import { uid } from './store.js';
import { achievementQuestIds, acceptedActorIds, actorQuestView, effectiveParticipantIds, isQuestVisibleToViewer, questAudience, viewerQuest } from './recipients.js';
import { actorCanContribute, groupModes, objectiveAvailableInScene, objectiveProgress } from './quest-rules.js';
import { checkLabel, questSystemId, rollQuestCheck } from './quest-system-rolls.js';
import { applyQuestAppearance } from './themes.js';
import { arcRows, pendingPrereqs, prereqsMet } from './quest-chain.js';
import { formatDelta } from './quest-reputation.js';
import { reputationBarsHtml } from './sheet-tab.js';

export const QUEST_LOG_WINDOW_ID = 'loom-achievement-questlog';

const ORNAMENT_FLOURISH_SVG = `
  <svg class="la-ornament-flourish" viewBox="0 0 260 16" fill="none" aria-hidden="true">
    <path d="M5 8h99c11 0 14-6 20-3l6 4 6-4c6-3 9 3 20 3h99M106 8c10 0 15 1 24 6 9-5 14-6 24-6" stroke="currentColor" stroke-width="1.15"/>
    <path d="m0 8 7-3 4 3-4 3ZM260 8l-7-3-4 3 4 3Z" fill="currentColor"/>
  </svg>
`;
const UNTRACKED_STORAGE_KEY = 'loom-achievement.untrackedQuests';

const CATEGORY_GROUPS = options([
  ['main', 'Category.main'],
  ['side', 'Category.side'],
  ['personal', 'Category.personal']
]);

const FILTER_ICONS = { active: 'fa-fire', available: 'fa-thumbtack', completed: 'fa-check', all: 'fa-book-open', scene: 'fa-map-location-dot', reputation: 'fa-handshake' };
const QUEST_FILTERS = options(Object.keys(FILTER_ICONS).map((id) => [id, `QuestLog.Filter.${id}`]))
  .map((filter) => ({ get id() { return filter.id; }, get label() { return filter.label; }, icon: FILTER_ICONS[filter.id] }));

export function getUntrackedSet() {
  try {
    const arr = JSON.parse(localStorage.getItem(UNTRACKED_STORAGE_KEY) || '[]');
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function isQuestTracked(questId) {
  return !getUntrackedSet().has(questId);
}

export function toggleQuestTracked(questId) {
  const set = getUntrackedSet();
  if (set.has(questId)) set.delete(questId);
  else set.add(questId);
  try {
    localStorage.setItem(UNTRACKED_STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage errors
  }
  return !set.has(questId);
}

export class QuestLogWindow extends BaseWindow {
  static context = null;

  constructor(options = {}) {
    const overflowMargin = window.innerWidth > 850 && window.innerHeight > 490 ? 68 : 12;
    super({
      id: QUEST_LOG_WINDOW_ID,
      title: t('QuestLog.Title'),
      width: Math.min(920, window.innerWidth - 2 * overflowMargin),
      height: Math.min(630, window.innerHeight - 2 * overflowMargin),
      showFooter: false,
      allowOverflow: true,
      overflowMargin,
      classes: ['la-questlog-window'],
      ...options
    });
    this.filterStatus = 'active';
    this.selectedQuestId = null;
    this.collapsedGroups = new Set();
    this.pendingAcceptances = new Set();
    this.repActorId = null;
  }

  get ctx() {
    return QuestLogWindow.context;
  }

  set detailQuestId(id) {
    this.selectedQuestId = id;
    const quest = this.ctx?.store.state.quests.find((quest) => quest.id === id);
    if (quest && this.filterStatus !== 'all') this.filterStatus = quest.status || 'active';
  }

  // Só o botão de fechar: o menu ⋮ e o minimizar não servem nesta janela.
  _getHeaderControls() {
    return [];
  }

  bodyTemplate() {
    return '';
  }

  _postRender() {
    super._postRender();
    if (this.element) {
      this.element.dataset.laTheme = 'gothic';
      const close = this.element.querySelector('.loom-window-close');
      close?.setAttribute('aria-label', t('QuestLog.Close'));
      close?.setAttribute('title', t('QuestLog.Close'));
    }
    this._renderContent();
  }

  rerender() {
    this._renderContent();
  }

  _getBodyEl() {
    return this.element?.querySelector('.loom-window-body') || this.bodyElement || this.element;
  }

  _viewer(state) {
    return {
      userId: globalThis.Loom?.user?.id ?? '',
      isGM: this.ctx.isGM(),
      actors: this.ctx.getActors?.() ?? [],
      users: this.ctx.getUsers?.() ?? [],
      groupActorType: state?.groupActorType || '',
      isPlayerId: this.ctx.isPlayerId
    };
  }

  _renderContent() {
    const body = this._getBodyEl();
    const store = this.ctx?.store;
    if (!body || !store) return;

    applyQuestAppearance(this.element, store.state);
    const gm = this.ctx.isGM();
    const viewer = this._viewer(store.state);
    const sceneLinks = store.state.sceneQuests?.[this.ctx.getStageId?.()] ?? {};
    const quests = store.state.quests || [];
    // Jogador não vê oferta com pré-requisito pendente (o mestre vê, com cadeado).
    const allQuests = quests.filter((q) => gm || (isQuestVisibleToViewer(q, viewer) && (q.status !== 'available' || prereqsMet(q, quests))));
    for (const questId of this.pendingAcceptances) {
      const accepted = allQuests.find((q) => q.id === questId && q.status === 'active');
      if (!accepted) continue;
      this.pendingAcceptances.delete(questId);
      if (!isQuestTracked(questId)) toggleQuestTracked(questId);
      if (this.selectedQuestId === questId && this.filterStatus === 'available') this.filterStatus = 'active';
      this.ctx.onTrackChange?.();
    }
    const filtered = this.filterStatus === 'all'
      ? allQuests
      : this.filterStatus === 'scene'
        ? allQuests.filter((q) => Object.hasOwn(sceneLinks, q.id))
        : allQuests.filter((q) => (q.status || 'active') === this.filterStatus);

    const rows = arcRows(filtered, quests, store.state.arcs);
    const selectable = (row) => row.members.includes(this.selectedQuestId)
      || Boolean(row.chain?.steps.some((step) => step.quest.id === this.selectedQuestId && allQuests.includes(step.quest)));
    if (!rows.some(selectable)) {
      this.selectedQuestId = rows[0]?.quest.id ?? null;
    }

    const selected = allQuests.find((q) => q.id === this.selectedQuestId) || null;
    const previousShell = body.querySelector('.la-questlog-shell');
    const leftScroll = previousShell?.dataset.filter === this.filterStatus
      ? previousShell.querySelector('.la-ql-left')?.scrollTop ?? 0
      : 0;
    const rightScroll = previousShell?.dataset.quest === (selected?.id ?? '')
      ? previousShell.querySelector('.la-ql-right')?.scrollTop ?? 0
      : 0;

    const reputationMode = this.filterStatus === 'reputation';
    const treeHtml = this._renderLeftTree(rows, quests, gm);
    const detailHtml = selected
      ? this._renderRightParchment(selected, store.state, gm, sceneLinks[selected.id] ?? [])
      : `<p class="la-ql-empty">${t('QuestLog.NoneSelected')}</p>`;
    const abandonHtml = selected?.status === 'active' ? this._abandonButtons(selected, viewer) : '';

    const tracked = selected ? isQuestTracked(selected.id) : false;

    body.innerHTML = `
      <div class="la-questlog-shell" data-filter="${this.filterStatus}" data-quest="${escapeHtml(selected?.id ?? '')}">
        <nav class="la-ql-rail" aria-label="${t('QuestLog.FiltersLabel')}">
          ${QUEST_FILTERS.map(({ id, label, icon }) => `
            <button type="button" class="la-ql-tab" data-ql-filter="${id}" title="${label}"
              aria-label="${label}" aria-pressed="${this.filterStatus === id}">
              <i class="fa-solid ${icon}" aria-hidden="true"></i>
            </button>`).join('')}
        </nav>

        ${reputationMode ? `
        <div class="la-ql-panes la-ql-panes-rep">
          <div class="la-ql-rep" role="region" aria-label="${t('QuestLog.Filter.reputation')}">${this._renderReputation(store.state, gm, viewer)}</div>
        </div>` : `
        <div class="la-ql-panes">
          <div class="la-ql-index">
            <div class="la-ql-left" role="region" aria-label="${t('QuestLog.ListLabel')}" tabindex="0">${treeHtml}</div>
            ${selected || gm ? `
              <div class="la-ql-footer">
                ${selected?.status === 'available' && this.ctx.acceptQuest ? `
                  <button type="button" class="la-ql-footer-btn" data-ql-accept="${escapeHtml(selected.id)}"
                    ${this.pendingAcceptances.has(selected.id) ? 'disabled' : ''}>
                    ${this.pendingAcceptances.has(selected.id) ? t('QuestLog.AcceptSent') : t('QuestLog.Accept')}
                  </button>
                ` : ''}
                ${selected ? `
                  <button type="button" class="la-ql-footer-btn" data-ql-track="${escapeHtml(selected.id)}">${tracked ? t('QuestLog.Untrack') : t('QuestLog.Track')}</button>
                ` : ''}
                ${abandonHtml}
                ${gm && selected ? `
                  <button type="button" class="la-ql-footer-btn is-secondary" data-ql-edit="${escapeHtml(selected.id)}"><i class="fa-solid fa-pen"></i> ${t('QuestLog.Edit')}</button>
                ` : ''}
                ${gm && selected?.status === 'active' ? `
                  <button type="button" class="la-ql-footer-btn is-secondary" data-ql-fail="${escapeHtml(selected.id)}"><i class="fa-solid fa-skull"></i> ${t('QuestLog.Fail')}</button>
                ` : ''}
                ${gm ? `
                  <button type="button" class="la-ql-footer-btn is-secondary" data-ql-action="add"><i class="fa-solid fa-plus"></i> ${t('QuestLog.NewQuest')}</button>
                  <button type="button" class="la-ql-footer-btn is-secondary" data-ql-action="manager"><i class="fa-solid fa-trophy"></i> ${t('QuestLog.GMPanel')}</button>
                ` : ''}
              </div>
            ` : ''}
          </div>
          <div class="la-ql-right" role="region" aria-label="${t('QuestLog.DetailsLabel')}" tabindex="0">${detailHtml}</div>
        </div>`}
      </div>
    `;

    if (!reputationMode) {
      body.querySelector('.la-ql-left').scrollTop = leftScroll;
      body.querySelector('.la-ql-right').scrollTop = rightScroll;
    }
    this._bindEvents(body);
  }

  /** Aba "Reputação": uma barra por facção. Jogador vê todos os seus personagens; o mestre escolhe um. */
  _renderReputation(state, gm, viewer) {
    const factions = state.factions ?? [];
    if (!factions.length) return `<p class="la-ql-empty">${t('Reputation.None')}</p>`;
    const candidates = viewer.actors.filter((actor) => (!viewer.groupActorType || actor.type !== viewer.groupActorType)
      && (gm || actorCanContribute(actor, viewer.userId)));
    if (!candidates.length) return `<p class="la-ql-empty">${t('Reputation.NoCharacter')}</p>`;
    const picked = candidates.find((actor) => actor.id === this.repActorId) ?? candidates[0];
    this.repActorId = picked.id;
    const shown = gm ? [picked] : candidates;
    const picker = gm
      ? `<label class="la-field">${t('Reputation.Character')}
          <input class="la-input" type="search" list="la-ql-rep-actors" data-ql-rep-actor value="${escapeHtml(picked.name)}" placeholder="${t('Reputation.Character')}" autocomplete="off">
          <datalist id="la-ql-rep-actors">${candidates.map((actor) => `<option value="${escapeHtml(actor.name)}"></option>`).join('')}</datalist>
        </label>`
      : '';
    const sections = shown.map((actor) => `
      <section class="la-rep-actor">
        ${gm ? '' : `<h3 class="la-ql-parchment-section">${escapeHtml(actor.name)}</h3>`}
        ${reputationBarsHtml(state, actor.id)}
      </section>`).join('');
    return `<h2 class="la-ql-parchment-title">${t('Reputation.Title')}</h2>${picker}${sections}`;
  }

  /** Botões "Abandonar" por personagem que aceitou a missão: o próprio jogador, ou qualquer um para o mestre. */
  _abandonButtons(quest, viewer) {
    return (quest.acceptedBy ?? [])
      .filter((entry) => entry.actorId && (this.ctx.isGM()
        || viewer.actors.some((actor) => actor.id === entry.actorId && actorCanContribute(actor, viewer.userId))))
      .map((entry) => {
        const name = viewer.actors.find((actor) => actor.id === entry.actorId)?.name ?? entry.actorId;
        return `<button type="button" class="la-ql-footer-btn is-secondary" data-ql-abandon="${escapeHtml(quest.id)}" data-actor="${escapeHtml(entry.actorId)}"><i class="fa-solid fa-door-open"></i> ${t('QuestLog.AbandonFor', { name: escapeHtml(name) })}</button>`;
      })
      .join('');
  }

  /** Lista da esquerda: `rows` = arcRows (um arco vira uma linha, com o selo "n/total"). */
  _renderLeftTree(rows, quests, gm) {
    if (!rows.length) {
      return `<p class="la-ql-empty">${t('QuestLog.EmptyFilter')}</p>`;
    }

    return CATEGORY_GROUPS.map((grp) => {
      const items = rows.filter((row) => (row.quest.category || 'main') === grp.id);
      if (!items.length) return '';
      const collapsed = this.collapsedGroups.has(grp.id);

      const html = collapsed
        ? ''
        : items
            .map(({ quest: q, chain, members }) => {
              if (chain) return this._renderArcTree(chain, gm);
              const selected = members.includes(this.selectedQuestId);
              const tracked = isQuestTracked(q.id);
              const locked = gm && pendingPrereqs(q, quests).length > 0;
              const mark = locked
                ? `<i class="fa-solid fa-lock" aria-label="${escapeHtml(t('Chain.Locked'))}"></i>`
                : q.status === 'completed'
                  ? '<i class="fa-solid fa-check"></i>'
                  : tracked
                    ? '<i class="fa-solid fa-circle" style="font-size:6px;"></i>'
                    : '';
              return `
                <button type="button" class="la-ql-tree-item" data-ql-select="${q.id}" aria-current="${selected}">
                  <i class="fa-solid fa-scroll la-ql-scroll-icon" aria-hidden="true"></i>
                  <span class="la-ql-tree-title">${escapeHtml(q.title)}</span>
                  <span class="la-ql-tree-mark" aria-hidden="true">${mark}</span>
                </button>
              `;
            })
            .join('');

      return `
        <div>
          <button type="button" class="la-ql-group-head" data-ql-group="${grp.id}" aria-expanded="${!collapsed}">
            <span>${grp.label}</span>
            <i class="fa-solid ${collapsed ? 'fa-chevron-right' : 'fa-chevron-down'}" aria-hidden="true"></i>
          </button>
          ${html}
        </div>
      `;
    }).join('');
  }

  /** Bloco "Arco: <título>" com a trilha: ✓ feitas, ✗ falhadas, ● atual, 🔒 futuras ("???" para o jogador). */
  /**
   * Arco na lista: cabeçalho "Ato 1  2/5" que abre e fecha, com as etapas embaixo (✓ feitas, ✗ falhadas, ● atual,
   * 🔒 futuras). Jogador vê "???" nas etapas futuras ou ocultas e não pode abri-las.
   */
  _renderArcTree(chain, gm) {
    this.collapsedArcs ??= new Set();
    const collapsed = this.collapsedArcs.has(chain.rootId);
    const steps = collapsed ? '' : chain.steps.map(({ quest, state }) => {
      if (chain.group) {
        // Só agrupar: pasta comum, sem etapa, cadeado nem "???".
        const icon = { completed: 'fa-check', failed: 'fa-xmark' }[quest.status] ?? 'fa-scroll';
        return `<button type="button" class="la-ql-tree-item la-arc-step" data-ql-select="${escapeHtml(quest.id)}"
            aria-current="${quest.id === this.selectedQuestId}"><i class="fa-solid ${icon} la-arc-icon" aria-hidden="true"></i><span class="la-ql-tree-title">${escapeHtml(quest.title)}</span></button>`;
      }
      const hidden = !gm && (state === 'locked' || quest.status === 'hidden');
      const name = hidden ? t('Chain.Unknown') : quest.title;
      const icon = { done: 'fa-check', failed: 'fa-xmark', current: 'fa-circle-dot', locked: 'fa-lock' }[state];
      const label = `${t(`Chain.State.${state}`)}: ${name}`;
      const inner = `<i class="fa-solid ${icon} la-arc-icon" aria-hidden="true"></i><span class="la-ql-tree-title">${escapeHtml(name)}</span>`;
      return hidden
        ? `<div class="la-ql-tree-item la-arc-step is-${state}" aria-label="${escapeHtml(label)}">${inner}</div>`
        : `<button type="button" class="la-ql-tree-item la-arc-step is-${state}" data-ql-select="${escapeHtml(quest.id)}"
            aria-current="${quest.id === this.selectedQuestId}" aria-label="${escapeHtml(label)}">${inner}</button>`;
    }).join('');
    return `
      <div class="la-arc-tree">
        <button type="button" class="la-ql-tree-item la-arc-head" data-ql-arc="${escapeHtml(chain.rootId)}" aria-expanded="${!collapsed}">
          <i class="fa-solid ${collapsed ? 'fa-chevron-right' : 'fa-chevron-down'} la-ql-scroll-icon" aria-hidden="true"></i>
          <span class="la-ql-tree-title">${escapeHtml(chain.title)}</span>
          ${chain.group ? '' : `<span class="la-ql-arc-badge">${chain.index + 1}/${chain.total}</span>`}
        </button>
        ${steps ? `<div class="la-arc-steps">${steps}</div>` : ''}
      </div>`;
  }

  _renderRightParchment(q, state, gm, sceneObjectives) {
    q = viewerQuest(q, this._viewer(state));
    const viewer = this._viewer(state);
    const quests = state.quests || [];
    const blocked = gm ? pendingPrereqs(q, quests) : [];
    const requiresHtml = blocked.length
      ? `<p class="la-quest-audience">${t('Chain.Requires', { names: escapeHtml(blocked.map((entry) => entry.title).join(', ')) })}</p>`
      : '';
    const members = effectiveParticipantIds(q, viewer);
    const audience = gm ? questAudience(q, viewer) : null;
    const audienceText = audience && (audience.tooltip || audience.badge);
    const reqs = (q.requirements || []).filter((r) => gm || !r.hidden)
      .sort((a, b) => Number(sceneObjectives.includes(b.id)) - Number(sceneObjectives.includes(a.id)));
    const reqsHtml = reqs.length
      ? reqs
          .map((r) => {
            const { done, target, current } = objectiveProgress(q, r, members);
            const group = groupModes.has(r.mode);
            const gmControls = gm
              ? `
                <span class="la-ql-obj-controls">
                  ${group ? '' : `
                    <button type="button" class="la-btn is-sm" data-ql-req="remove" data-qid="${q.id}" data-rid="${r.id}">-1</button>
                    <button type="button" class="la-btn is-sm" data-ql-req="add" data-qid="${q.id}" data-rid="${r.id}">+1</button>
                  `}
                  <button type="button" class="la-btn is-sm" data-ql-req="toggle" data-qid="${q.id}" data-rid="${r.id}"><i class="fa-solid ${done ? 'fa-rotate-left' : 'fa-check'}"></i></button>
                </span>
              `
              : '';
            const systemId = questSystemId(this.ctx.getSystemId?.());
            const hasNativeCheck = q.status === 'active' && !done && Boolean(systemId)
              && r.checks?.some((check) => check.systemId === systemId)
              && objectiveAvailableInScene(state.sceneQuests, this.ctx.getStageId?.(), q.id, r.id);
            const failed = Boolean(r.failed);
            return `
              <li class="la-ql-obj-row ${done && !failed ? 'is-done' : ''} ${failed ? 'is-failed' : ''} ${sceneObjectives.includes(r.id) ? 'is-in-scene' : ''} ${r.optional ? 'is-optional' : ''}">
                <span class="la-req-box" role="img" aria-label="${failed ? t('Objective.Failed') : done ? t('Objective.Done') : t('Objective.Pending')}"></span>
                <span class="la-ql-obj-text">${escapeHtml(r.label)} ${group ? `(${t('Objective.CharacterCount', { current, target })})` : target > 1 ? `(${current}/${target})` : ''}${failed ? ` <span class="la-ql-obj-failed">✗ ${t('Objective.Failed')}</span>` : ''}${r.optional ? ` <span class="la-ql-bonus-badge">${t('Objective.Bonus')}</span>` : ''}</span>
                ${gmControls}
                ${hasNativeCheck ? `<button type="button" class="la-ql-footer-btn is-secondary la-ql-roll-check"
                  data-ql-roll="${escapeHtml(r.id)}" data-qid="${escapeHtml(q.id)}"><i class="fa-solid fa-dice" aria-hidden="true"></i> ${t('QuestLog.RollTest')}</button>` : ''}
              </li>
            `;
          })
          .join('')
      : `<li class="la-ql-empty">${t('QuestLog.NoObjectives')}</li>`;

    const linkedAchs = (state.achievements || []).filter((a) => achievementQuestIds(a.link).includes(q.id));
    const rw = q.rewards || {};
    const rewardItems = Array.isArray(rw.items) ? rw.items : [];
    const repChips = (q.reputation ?? []).map((delta) => `<span class="la-ql-reward-chip"><i class="fa-solid fa-handshake"></i> ${escapeHtml(formatDelta(delta.amount))} ${escapeHtml(state.factions?.find((faction) => faction.id === delta.factionId)?.name ?? delta.factionId)}</span>`).join('');
    const hasRewards = linkedAchs.length || rewardItems.length || Number(rw.gold) > 0 || Number(rw.xp) > 0 || repChips;
    // Escolha de recompensa: o jogador escolhe pelo botão; o mestre só vê quem falta.
    const choiceItems = q.rewardChoices ?? [];
    const pending = q.rewardChoicePending ?? [];
    const ownPending = pending.filter((id) => viewer.actors.some((actor) => actor.id === id && actorCanContribute(actor, viewer.userId)));
    const choicesHtml = !choiceItems.length || !pending.length ? ''
      : gm
        ? `<h3 class="la-ql-parchment-section">${t('Reward.Choose')}</h3><p class="la-quest-audience">${t('Reward.Pending', { names: escapeHtml(pending.map((id) => viewer.actors.find((actor) => actor.id === id)?.name ?? id).join(', ')) })}</p>`
        : ownPending.length
          ? `<h3 class="la-ql-parchment-section">${t('Reward.Choose')}</h3>
            <div class="la-ql-rewards">${choiceItems.map((item, index) => `<button type="button" class="la-ql-reward-chip is-choice" data-ql-choose="${index}" data-qid="${escapeHtml(q.id)}" data-actor="${escapeHtml(ownPending[0])}">${item.icon ? `<img src="${escapeHtml(item.icon)}" alt="" style="width:18px;height:18px;object-fit:cover;border-radius:3px;" />` : '<i class="fa-solid fa-gift"></i>'} ${escapeHtml(item.name || item.id)}</button>`).join('')}</div>`
          : '';
    const rewardsHtml = hasRewards
      ? `
        <h3 class="la-ql-parchment-section">${t('QuestLog.Rewards')}</h3>
        <div class="la-ql-rewards">
          ${Number(rw.gold) > 0 ? `<span class="la-ql-reward-chip"><i class="fa-solid fa-coins"></i> ${t('QuestLog.Gold', { n: Number(rw.gold) })}</span>` : ''}
          ${Number(rw.xp) > 0 ? `<span class="la-ql-reward-chip"><i class="fa-solid fa-star"></i> ${Number(rw.xp)} XP</span>` : ''}
          ${rewardItems.map((it) => `<span class="la-ql-reward-chip">${it.icon ? `<img src="${escapeHtml(it.icon)}" alt="" style="width:18px;height:18px;object-fit:cover;border-radius:3px;" />` : '<i class="fa-solid fa-box-open"></i>'} ${Number(it.quantity) > 1 ? `${Number(it.quantity)}× ` : ''}${escapeHtml(it.name)}</span>`).join('')}
          ${repChips}
          ${linkedAchs.map((a) => `<span class="la-ql-reward-chip"><i class="fa-solid fa-trophy"></i> ${escapeHtml(a.title)}</span>`).join('')}
        </div>
      `
      : '';

    return `
      <h2 class="la-ql-parchment-title">${escapeHtml(q.title)}</h2>
      ${ORNAMENT_FLOURISH_SVG}
      ${q.giverName ? `<p class="la-quest-giver">${t('QuestLog.OfferedBy', { name: `<strong>${escapeHtml(q.giverName)}</strong>` })}</p>` : ''}
      ${audienceText ? `<p class="la-quest-audience">${t('Party.Audience', { names: escapeHtml(audienceText) })}</p>` : ''}
      ${requiresHtml}
      ${q.deadline ? `<p class="la-ql-deadline"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i> ${t('QuestLog.Deadline')}: ${escapeHtml(q.deadline)}</p>` : ''}
      <h3 class="la-ql-parchment-section">${t('QuestLog.Objectives')}</h3>
      <ul class="la-ql-obj-list">${reqsHtml}</ul>
      ${
        q.description
          ? `
        <h3 class="la-ql-parchment-section">${t('QuestLog.Description')}</h3>
        <div class="la-ql-parchment-text">${escapeHtml(q.description)}</div>
      `
          : ''
      }
      ${q.status === 'completed' && q.completionText
        ? `<h3 class="la-ql-parchment-section">${t('QuestLog.Conclusion')}</h3><div class="la-ql-parchment-text">${escapeHtml(q.completionText)}</div>`
        : ''}
      ${choicesHtml}
      ${rewardsHtml}
    `;
  }

  _bindEvents(body) {
    const store = this.ctx.store;

    body.onchange = (ev) => {
      const picker = ev.target.closest?.('[data-ql-rep-actor]');
      if (!picker) return;
      // Busca por nome (datalist): nome que não casa com ninguém mantém o personagem atual.
      const query = picker.value.trim().toLowerCase();
      const actor = this._viewer(store.state).actors.find((entry) => entry.name.toLowerCase() === query);
      if (actor) this.repActorId = actor.id;
      this._renderContent();
    };

    body.onclick = async (ev) => {
      const filterBtn = ev.target.closest('[data-ql-filter]');
      if (filterBtn) {
        this.filterStatus = filterBtn.dataset.qlFilter;
        this._renderContent();
        return;
      }

      const arcBtn = ev.target.closest('[data-ql-arc]');
      if (arcBtn) {
        this.collapsedArcs ??= new Set();
        const id = arcBtn.dataset.qlArc;
        if (this.collapsedArcs.has(id)) this.collapsedArcs.delete(id);
        else this.collapsedArcs.add(id);
        this._renderContent();
        return;
      }

      const grpBtn = ev.target.closest('[data-ql-group]');
      if (grpBtn) {
        const gid = grpBtn.dataset.qlGroup;
        if (this.collapsedGroups.has(gid)) this.collapsedGroups.delete(gid);
        else this.collapsedGroups.add(gid);
        this._renderContent();
        return;
      }

      const selBtn = ev.target.closest('[data-ql-select]');
      if (selBtn) {
        this.selectedQuestId = selBtn.dataset.qlSelect;
        this._renderContent();
        return;
      }

      const trackBtn = ev.target.closest('[data-ql-track]');
      if (trackBtn) {
        toggleQuestTracked(trackBtn.dataset.qlTrack);
        this.ctx.onTrackChange?.();
        this._renderContent();
        return;
      }

      const acceptBtn = ev.target.closest('[data-ql-accept]');
      if (acceptBtn) {
        const quest = store.state.quests.find((entry) => entry.id === acceptBtn.dataset.qlAccept && entry.status === 'available');
        if (!quest || this.pendingAcceptances.has(quest.id)) return;
        this.pendingAcceptances.add(quest.id);
        acceptBtn.disabled = true;
        acceptBtn.textContent = t('QuestLog.Sending');
        try {
          const accepted = await this.ctx.acceptQuest(quest);
          if (accepted === null) {
            this.pendingAcceptances.delete(quest.id);
            this._renderContent();
          } else if (accepted) this._renderContent();
          else if (acceptBtn.isConnected) {
            acceptBtn.textContent = t('QuestLog.AcceptSent');
            showToast(t('QuestLog.AcceptSentToast'), 'info');
          }
        } catch (error) {
          this.pendingAcceptances.delete(quest.id);
          this._renderContent();
          showToast(error.message || t('QuestLog.AcceptFailed'), 'warning');
        }
        return;
      }

      const rollBtn = ev.target.closest('[data-ql-roll]');
      if (rollBtn) {
        rollBtn.disabled = true;
        try {
          await this._rollObjective(rollBtn.dataset.qid, rollBtn.dataset.qlRoll);
        } catch (error) {
          showToast(error.message || t('QuestLog.RollFailed'), 'error');
        } finally {
          if (rollBtn.isConnected) rollBtn.disabled = false;
        }
        return;
      }

      const abandonBtn = ev.target.closest('[data-ql-abandon]');
      if (abandonBtn) {
        const quest = store.state.quests.find((entry) => entry.id === abandonBtn.dataset.qlAbandon);
        const name = this._viewer(store.state).actors.find((actor) => actor.id === abandonBtn.dataset.actor)?.name ?? '';
        if (!quest || !await showConfirm(t('QuestLog.Abandon'), t('QuestLog.AbandonConfirm', { name, title: quest.title }))) return;
        try {
          await this.ctx.abandonQuest(quest.id, abandonBtn.dataset.actor);
        } catch (error) {
          showToast(error.message || t('QuestLog.AbandonFailed'), 'error');
        }
        this._renderContent();
        return;
      }

      const chooseBtn = ev.target.closest('[data-ql-choose]');
      if (chooseBtn) {
        chooseBtn.disabled = true;
        try {
          await this.ctx.chooseReward(chooseBtn.dataset.qid, Number(chooseBtn.dataset.qlChoose), chooseBtn.dataset.actor);
          showToast(t('Reward.Sent'), 'info');
        } catch (error) {
          showToast(error.message || t('Reward.Failed'), 'error');
        }
        this._renderContent();
        return;
      }

      const reqBtn = ev.target.closest('[data-ql-req]');
      if (reqBtn) {
        if (!this.ctx.isGM()) return;
        try {
          await store.updateObjective(reqBtn.dataset.qid, reqBtn.dataset.rid, reqBtn.dataset.qlReq);
        } catch (error) {
          showToast(error.message || t('QuestLog.ObjectiveFailed'), 'error');
        }
        this._renderContent();
        return;
      }

      const failBtn = ev.target.closest('[data-ql-fail]');
      if (failBtn) {
        if (!this.ctx.isGM()) return;
        const quest = store.state.quests.find((entry) => entry.id === failBtn.dataset.qlFail);
        if (!quest || !await showConfirm(t('QuestLog.Fail'), t('QuestLog.FailConfirm', { title: quest.title }))) return;
        try {
          await store.failQuest(quest.id);
        } catch (error) {
          showToast(error.message || t('QuestLog.FailFailed'), 'error');
        }
        this._renderContent();
        return;
      }

      const editBtn = ev.target.closest('[data-ql-edit]');
      if (editBtn) {
        this.ctx.openManager('quests', editBtn.dataset.qlEdit);
        return;
      }

      const actBtn = ev.target.closest('[data-ql-action]');
      if (actBtn) {
        const act = actBtn.dataset.qlAction;
        if (act === 'manager') {
          this.ctx.openManager('live');
        } else if (act === 'add') {
          const nq = {
            id: uid('q'),
            title: t('QuestLog.NewQuest'),
            category: 'main',
            status: 'active',
            autoComplete: true,
            showWhenCompleted: false,
            description: '',
            requirements: [{ id: uid('req'), label: t('QuestLog.FirstObjective'), current: 0, target: 1, hidden: false }]
          };
          store.state.quests.push(nq);
          await store.saveState();
          this.ctx.openManager('quests', nq.id);
        }
      }
    };
  }

  async _pickEligibleActor(title, subtitle, eligible) {
    const Dialog = globalThis.Loom?.LoomDialog;
    if (!Dialog?.wait) {
      return globalThis.Loom?.showSelectDialog?.(
        title,
        subtitle,
        eligible.map((entry) => ({ value: entry.id, label: entry.name }))
      ) ?? null;
    }
    const fold = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    let selectedId = eligible[0]?.id ?? null;
    const root = document.createElement('div');
    root.className = 'la-pick';
    root.innerHTML = `
      ${subtitle ? `<p style="margin:0 0 4px;">${escapeHtml(subtitle)}</p>` : ''}
      <input class="la-input" type="search" placeholder="${escapeHtml(t('QuestLog.SearchActor'))}">
      <div class="la-pick-list"></div>`;
    const input = root.querySelector('input');
    const list = root.querySelector('.la-pick-list');
    const draw = () => {
      const q = fold(input.value).trim();
      const filtered = q ? eligible.filter((a) => fold(a.name).includes(q)) : eligible;
      if (!filtered.some((a) => a.id === selectedId)) selectedId = filtered[0]?.id ?? null;
      list.innerHTML = filtered.length
        ? filtered.map((a) => `
          <button type="button" class="la-pick-row ${a.id === selectedId ? 'is-picked' : ''}" data-pick-actor="${escapeHtml(a.id)}">
            <strong>${escapeHtml(a.name)}</strong>
          </button>`).join('')
        : `<small>${escapeHtml(t('Recipients.NoMatch'))}</small>`;
    };
    list.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-pick-actor]');
      if (!btn) return;
      selectedId = btn.dataset.pickActor;
      draw();
    });
    input.addEventListener('input', draw);
    draw();
    const result = await Dialog.wait({
      window: { title },
      content: root,
      buttons: [
        { action: 'cancel', label: t('Recipients.Cancel'), callback: () => null },
        { action: 'confirm', label: t('Recipients.Fire') === 'Enviar' ? 'Confirmar' : 'Confirm', default: true, callback: () => selectedId }
      ]
    });
    return result || null;
  }

  /** Rola o teste de um objetivo sem precisar do Diário aberto (usado pelo ícone de dado do Tracker). */
  static rollObjective(questId, objectiveId) {
    return QuestLogWindow.prototype._rollObjective.call(Object.create(QuestLogWindow.prototype), questId, objectiveId);
  }

  async _rollObjective(questId, objectiveId) {
    const state = this.ctx.store.state;
    const quest = state.quests.find((entry) => entry.id === questId && entry.status === 'active');
    const objective = quest?.requirements?.find((entry) => entry.id === objectiveId);
    const viewer = this._viewer(state);
    const members = quest ? effectiveParticipantIds(quest, viewer) : [];
    if (!objective || (objective.hidden && !this.ctx.isGM()) || (!quest.perActor && objectiveProgress(quest, objective, members).done)
      || !objectiveAvailableInScene(state.sceneQuests, this.ctx.getStageId?.(), questId, objectiveId)) return;
    const engine = globalThis.Loom;
    const systemId = questSystemId(this.ctx.getSystemId?.());
    const checks = objective.checks?.filter((check) => check.systemId === systemId) ?? [];
    const eligible = viewer.actors.filter((actor) => (!viewer.groupActorType || actor.type !== viewer.groupActorType)
      && (!members.length || members.includes(actor.id))
      && (!quest.perActor || (acceptedActorIds(quest).includes(actor.id) && !quest.actorStates?.[actor.id]?.completed
        && !objectiveProgress(actorQuestView(quest, actor.id), objective, members).done))
      && (this.ctx.isGM() || actorCanContribute(actor, engine?.user?.id))
      && (systemId !== 'wod5e' || (actor.derivedData?.gamesystem ?? actor.system?.gamesystem ?? actor.systemData?.gamesystem) === 'vampire'));
    if (!checks.length) return;
    if (!eligible.length) throw new Error(t('QuestLog.NoEligible'));
    const choose = engine?.showSelectDialog;
    if (!choose && checks.length > 1) throw new Error(t('QuestLog.NoSelector'));
    const checkId = checks.length === 1 ? checks[0].id
      : await choose(t('QuestLog.ChooseTest'), objective.label, checks.map((entry) => ({ value: entry.id, label: checkLabel(entry) })));
    const check = checks.find((entry) => entry.id === checkId);
    if (!check) return;
    const actorId = eligible.length === 1 ? eligible[0].id
      : await this._pickEligibleActor(t('QuestLog.ChooseActor'), checkLabel(check), eligible);
    const actor = eligible.find((entry) => entry.id === actorId);
    if (actor) await rollQuestCheck(quest, objective, check, actor);
  }
}
