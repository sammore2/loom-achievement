import { t } from './i18n.js';
import { BaseWindow, showConfirm, showToast, windowManager } from '/_loom/sdk/index.js';
import { buildBannerElement, escapeHtml, renderIconHtml } from './banner.js';
import { clearStartItemGrants, uid } from './store.js';
import {
  achievementQuestIds,
  achievementScope,
  effectiveParticipantIds,
  matchCandidates,
  questAudience,
  recipientCandidates,
  resolvePartyActorIds
} from './recipients.js';
import { actorCandidates, chipFieldHtml, chipValue, handleChipClick, handleChipInput } from './chip-field.js';
import { isQuestItem, questItemKey } from './quest-items.js';
import { clampReputation, factionRange, isDotScale, readLinkedValue } from './quest-reputation.js';
import { arcOf, chainOf } from './quest-chain.js';
import { reputationMeterHtml, reputationProgressHtml, tierHtml } from './sheet-tab.js';
import { droppedRewardReference, hasPendingQuestItems, resolveRewardItem, rewardRecipients } from './quest-rewards.js';
import {
  groupModes, itemModes, OBJECTIVE_MODES, objectiveProgress, resetQuestProgress, rollModes, wholeGroupModes
} from './quest-rules.js';
import { checkTraits, QUEST_SYSTEMS, questSystemId } from './quest-system-rolls.js';
import {
  DEFAULT_THEMES,
  FONT_OPTIONS,
  getQuestBackgroundUrl,
  ICON_SHAPE_OPTIONS,
  POSITION_OPTIONS,
  QUEST_APPEARANCES,
  resolveQuestAppearance,
  resolveTheme,
  TEMPLATE_OPTIONS
} from './themes.js';

export const MANAGER_WINDOW_ID = 'loom-achievement-manager';
export const EDITOR_WINDOW_ID = 'loom-achievement-editor';

const boundToggleBodies = new WeakSet();

const MANAGER_TABS = [
  ['live', 'Manager.Tab.live', 'bolt'],
  ['quests', 'Manager.Tab.quests', 'scroll'],
  ['achievements', 'Manager.Tab.achievements', 'trophy'],
  ['themes', 'Manager.Tab.themes', 'palette'],
  ['factions', 'Manager.Tab.factions', 'flag'],
  ['appearance', 'Manager.Tab.appearance', 'paintbrush']
];

function foldText(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function folderNames(items) {
  const folders = [...new Set(items.map((item) => (item.folder || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const hasUngrouped = items.some((item) => !(item.folder || '').trim());
  return { folders, hasUngrouped };
}

function normalizeFolderFilter(current, folders, hasUngrouped) {
  if (current === 'all') return 'all';
  if (current === '__none__') return folders.length && hasUngrouped ? '__none__' : 'all';
  return folders.includes(current) ? current : 'all';
}

function renderFolderOptions(folders, hasUngrouped, selected) {
  return [
    `<option value="all" ${selected === 'all' ? 'selected' : ''}>${escapeHtml(t('Catalog.AllFolders'))}</option>`,
    ...folders.map((f) => `<option value="${escapeHtml(f)}" ${selected === f ? 'selected' : ''}>${escapeHtml(f)}</option>`),
    ...(folders.length && hasUngrouped
      ? [`<option value="__none__" ${selected === '__none__' ? 'selected' : ''}>${escapeHtml(t('Catalog.Ungrouped'))}</option>`]
      : [])
  ].join('');
}

function matchesFolder(item, filter) {
  if (filter === 'all') return true;
  const folder = (item.folder || '').trim();
  return filter === '__none__' ? !folder : folder === filter;
}

function renderGroupedCatalog(allItems, filteredItems, { prefix, gridClass, collapsedFolders, renderCard }) {
  if (!filteredItems.length) return `<p class="la-editor-empty">${t('Catalog.Empty')}</p>`;
  const hasFolders = allItems.some((item) => (item.folder || '').trim());
  if (!hasFolders) return `<div class="${gridClass}">${filteredItems.map(renderCard).join('')}</div>`;

  const groups = new Map();
  for (const item of filteredItems) {
    const folder = (item.folder || '').trim();
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(item);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => {
    if (!a && b) return 1;
    if (a && !b) return -1;
    return a.localeCompare(b);
  });
  return ordered.map(([folder, items]) => {
    const key = `${prefix}:${folder}`;
    const openAttr = collapsedFolders.has(key) ? '' : 'open';
    return `
      <details class="la-folder-group" data-folder-key="${escapeHtml(key)}" ${openAttr}>
        <summary><span>${escapeHtml(folder || t('Catalog.Ungrouped'))}</span><small>${items.length}</small></summary>
        <div class="${gridClass}">${items.map(renderCard).join('')}</div>
      </details>
    `;
  }).join('');
}

function createDefaultQuest() {
  return {
    id: uid('q'),
    title: t('Live.NewQuest'),
    category: 'main',
    status: 'active',
    autoComplete: true,
    showWhenCompleted: false,
    description: '',
    requirements: [{ id: uid('req'), label: t('QuestLog.FirstObjective'), current: 0, target: 1, hidden: false }]
  };
}

function createDefaultAchievement() {
  return {
    id: uid('ach'),
    title: t('Live.NewAchievement'),
    kicker: '',
    description: t('Achievement.DefaultDescription'),
    icon: 'fa-solid fa-trophy',
    points: 10,
    folder: '',
    themeId: '',
    soundUrl: '',
    scope: 'player',
    link: { type: 'manual', questIds: [], reqId: '' }
  };
}

function rerenderManager() {
  globalThis.Loom?.windowManager?.get?.(MANAGER_WINDOW_ID)?.rerender?.();
}

export async function openItemEditor(kind, itemId) {
  const wm = globalThis.Loom?.windowManager ?? windowManager;
  if (!wm?.open) return null;
  const opened = await wm.open(EDITOR_WINDOW_ID, ItemEditorWindow);
  const win = wm.get?.(EDITOR_WINDOW_ID) ?? opened;
  if (win) {
    win.kind = kind;
    win.itemId = itemId;
    win.editorDirty = false;
    win.rerender();
    const focusEditor = () => {
      win.bringToFront?.();
      wm.bringToFront?.(EDITOR_WINDOW_ID);
      wm.focus?.(EDITOR_WINDOW_ID);
    };
    focusEditor();
    globalThis.requestAnimationFrame?.(focusEditor);
  }
  return win;
}

/** Prévia do ícone da facção enquanto o mestre digita (ainda sem salvar). */
function paintFactionPreview(row) {
  const preview = row?.querySelector('.la-fac-preview');
  if (!preview) return;
  preview.innerHTML = renderIconHtml(row.querySelector('[data-fac-field="icon"]').value.trim() || 'fa-solid fa-flag');
  preview.style.color = row.querySelector('[data-fac-field="color"]').value;
}

async function pickMedia(type) {
  const Picker = globalThis.Loom?.applications?.apps?.FilePicker?.implementation;
  if (!Picker) {
    showToast(t('Manager.NoFilePicker'), 'warning');
    return null;
  }
  const picker = new Picker({
    type,
    current: '/public',
    title: type === 'audio' ? t('Manager.PickAudio') : t('Manager.PickImage')
  });
  return picker.browse();
}

function selectOptions(entries, selected) {
  const values = Array.isArray(selected) ? selected : [selected];
  return entries.map(([id, label]) => `<option value="${escapeHtml(id)}" ${values.includes(id) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

const QUEST_CHAIN_FIELDS = new Set(['nextOnFailQuestId', 'prereqQuestIds']);

class BaseManagerWindow extends BaseWindow {
  _partyCtx(state = this.ctx.store?.state) {
    return {
      actors: this.ctx.getActors?.() ?? [],
      users: this.ctx.getUsers?.() ?? [],
      groupActorType: state?.groupActorType || '',
      isPlayerId: this.ctx.isPlayerId
    };
  }

  _chipCandidates(target) {
    const field = target?.closest?.('[data-chip-field]')?.dataset.chipField;
    if (QUEST_CHAIN_FIELDS.has(field)) return this._questCandidates();
    const excludeType = field === 'rewardActorIds' ? '' : (this.ctx.store?.state.groupActorType || '');
    return actorCandidates(this.ctx.getActors?.() ?? [], { excludeType });
  }

  /** Outras missões para os campos de sequência (a própria fica de fora). */
  _questCandidates() {
    return (this.ctx.store?.state.quests ?? [])
      .filter((quest) => quest.id !== this.selectedQuestId)
      .map((quest) => ({ id: quest.id, label: quest.title, hint: '', online: false }));
  }

  // Só o botão de fechar: o menu ⋮ e o minimizar não servem nesta janela.
  _getHeaderControls() {
    return [];
  }

  _postRender() {
    super._postRender();
    if (this.element) {
      this.element.dataset.laTheme = 'gothic';
      const close = this.element.querySelector('.loom-window-close');
      close?.setAttribute('aria-label', t('Reputation.Close'));
      close?.setAttribute('title', t('Reputation.Close'));
    }
    this._renderContent();
  }

  rerender({ fromSync = false } = {}) {
    if (fromSync && this.editorDirty) return;
    this._renderContent();
  }

  _getBodyEl() {
    return this.element?.querySelector('.loom-window-body') || this.bodyElement || this.element;
  }

  /**
   * Para quem mandar: busca por nome (vazia, mostra quem está online), "Todos online" e os escolhidos como etiquetas.
   * Devolve { ids, names } (os nomes vão no banner), ou null se o mestre cancelar ou não escolher ninguém.
   */
  async _pickRecipients(scope, { title, fire, groupActorId = '', includeAllCharacters = false } = {}) {
    const ctx = this.ctx;
    const actors = ctx.getActors?.() ?? [];
    const groupActorType = ctx.store.state.groupActorType || '';
    const baseCandidates = recipientCandidates(scope, { actors, users: ctx.getUsers?.() ?? [], isPlayerId: ctx.isPlayerId });
    const candidates = scope === 'character' && includeAllCharacters
      ? [
          ...baseCandidates,
          ...actors
            .filter((a) => a?.id && (!groupActorType || a.type !== groupActorType) && !baseCandidates.some((c) => c.id === a.id))
            .map((a) => ({ id: a.id, label: a.name, hint: a.type || '', online: false }))
        ]
      : baseCandidates;
    const partyIds = scope === 'character'
      ? resolvePartyActorIds(actors, { groupActorType, groupActorId, isPlayerId: ctx.isPlayerId })
      : [];
    const Dialog = globalThis.Loom?.LoomDialog;
    if (!Dialog?.wait) return null;
    const picked = new Set();
    const root = document.createElement('div');
    root.className = 'la-pick';
    root.innerHTML = `
      <div class="la-pick-chips"></div>
      <div class="la-input-row">
        <input class="la-input" type="search" placeholder="${escapeHtml(t(scope === 'character' ? 'Recipients.SearchCharacter' : 'Recipients.SearchPlayer'))}">
        <button type="button" class="la-btn is-sm" data-pick-online>${escapeHtml(t('Recipients.AllOnline'))}</button>
        ${partyIds.length ? `<button type="button" class="la-btn is-sm" data-pick-party>${escapeHtml(t('Recipients.Party'))}</button>` : ''}
      </div>
      <div class="la-pick-list"></div>`;
    const input = root.querySelector('input');
    const draw = () => {
      root.querySelector('.la-pick-chips').innerHTML = candidates.filter((c) => picked.has(c.id)).map((c) => `
        <span class="la-pick-chip">${escapeHtml(c.label)} <button type="button" data-unpick="${escapeHtml(c.id)}" aria-label="${escapeHtml(t('Recipients.Remove'))}">×</button></span>`).join('');
      const found = matchCandidates(candidates, input.value);
      root.querySelector('.la-pick-list').innerHTML = found.length
        ? `${input.value.trim() ? '' : `<small>${escapeHtml(t('Recipients.OnlineNow'))}</small>`}${found.map((c) => `
          <button type="button" class="la-pick-row ${picked.has(c.id) ? 'is-picked' : ''}" data-pick="${escapeHtml(c.id)}">
            <span class="la-pick-dot ${c.online ? 'is-online' : ''}"></span><strong>${escapeHtml(c.label)}</strong>
            ${c.hint ? `<small>${escapeHtml(c.hint)}</small>` : ''}
          </button>`).join('')}`
        : `<small>${escapeHtml(t(input.value.trim() ? 'Recipients.NoMatch' : 'Recipients.NoneOnline'))}</small>`;
    };
    root.addEventListener('click', (event) => {
      const pick = event.target.closest('[data-pick]')?.dataset.pick;
      const unpick = event.target.closest('[data-unpick]')?.dataset.unpick;
      if (pick) picked.has(pick) ? picked.delete(pick) : picked.add(pick);
      else if (unpick) picked.delete(unpick);
      else if (event.target.closest('[data-pick-online]')) candidates.filter((c) => c.online).forEach((c) => picked.add(c.id));
      else if (event.target.closest('[data-pick-party]')) partyIds.forEach((id) => picked.add(id));
      else return;
      draw();
    });
    input.addEventListener('input', draw);
    draw();
    const result = await Dialog.wait({
      window: { title: title ?? t('Recipients.Title') },
      content: root,
      buttons: [
        { action: 'cancel', label: t('Recipients.Cancel'), callback: () => null },
        { action: 'fire', label: fire ?? t('Recipients.Fire'), default: true, callback: () => [...picked] }
      ]
    });
    if (Array.isArray(result) && !result.length) showToast(t('Recipients.NonePicked'), 'warning');
    if (!Array.isArray(result) || !result.length) return null;
    return { ids: result, names: candidates.filter((c) => picked.has(c.id)).map((c) => c.label).join(', ') };
  }
}

export class AchievementManagerWindow extends BaseManagerWindow {
  static context = null;

  constructor(options = {}) {
    super({
      id: MANAGER_WINDOW_ID,
      title: t('Manager.Title'),
      width: 890,
      height: 550,
      showFooter: false,
      allowOverflow: true,
      overflowMargin: 14,
      classes: ['la-manager-window'],
      ...options
    });
    this.activeTab = 'live';
    this.liveFilter = 'all';
    this.questSearch = '';
    this.questStatusFilter = 'all';
    this.achSearch = '';
    this.achTriggerFilter = 'all';
    this.achFolderFilter = 'all';
    this.collapsedFolders = new Set();
    this.selectedThemeId = null;
  }

  get ctx() {
    return AchievementManagerWindow.context;
  }

  bodyTemplate() {
    return '';
  }

  _postRender() {
    super._postRender();
    const body = this._getBodyEl();
    if (body && !boundToggleBodies.has(body)) {
      boundToggleBodies.add(body);
      body.addEventListener('toggle', (ev) => {
        const details = ev.target?.closest?.('.la-folder-group');
        const key = details?.dataset?.folderKey;
        if (!key) return;
        if (details.open) this.collapsedFolders.delete(key);
        else this.collapsedFolders.add(key);
      }, true);
    }
  }

  _renderContent() {
    const body = this._getBodyEl();
    const store = this.ctx?.store;
    if (!body || !store) return;

    const state = store.state;
    this.editorDirty = false;
    if (!this.selectedThemeId && state.themes.length) {
      this.selectedThemeId = state.activeThemeId || state.themes[0].id;
    }

    body.innerHTML = `
      <div class="la-manager">
        <nav class="la-manager-nav" aria-label="${t('Manager.Title')}">
          ${MANAGER_TABS.map(([id, label, icon]) => `
            <button type="button" class="la-manager-tab" data-tab="${id}" aria-current="${this.activeTab === id}">
              <i class="fa-solid fa-${icon}" aria-hidden="true"></i><span>${t(label)}</span>
            </button>`).join('')}
        </nav>
        <div class="la-tab-panel">
          ${this._renderActiveTab(state)}
        </div>
      </div>
    `;

    this._bindEvents(body);
  }

  _renderActiveTab(state) {
    if (this.activeTab === 'live') return this._renderLiveTab(state);
    if (this.activeTab === 'quests') return this._renderQuestsTab(state);
    if (this.activeTab === 'achievements') return this._renderAchievementsTab(state);
    if (this.activeTab === 'appearance') return this._renderAppearanceTab(state);
    if (this.activeTab === 'factions') return this._renderFactionsTab(state);
    return this._renderThemesTab(state);
  }

  /** Aba "Facções": lista à esquerda; a facção escolhida abre a sua ficha à direita. Reputação por personagem embaixo. */
  _renderFactionsTab(state) {
    const factions = state.factions ?? [];
    const actors = (this.ctx.getActors?.() ?? []).filter((actor) => actor?.id && (!state.groupActorType || actor.type !== state.groupActorType));
    const selected = factions.find((faction) => faction.id === this.factionId) ?? factions[0] ?? null;
    this.factionId = selected?.id ?? null;
    const list = factions.map((faction) => {
      const { min, max } = factionRange(faction);
      return `
        <button type="button" class="la-fac-item${faction.id === selected?.id ? ' is-active' : ''}" data-fac-select="${escapeHtml(faction.id)}">
          <span class="la-fac-preview" style="color:${escapeHtml(faction.color || '#8a6d3b')}" aria-hidden="true">${renderIconHtml(faction.icon || 'fa-solid fa-flag')}</span>
          <span class="la-fac-item-text"><strong>${escapeHtml(faction.name || t('Factions.NewName'))}</strong>
            <small>${min}–${max}${faction.link?.itemName ? ` · <i class="fa-solid fa-link" aria-hidden="true"></i> ${escapeHtml(faction.link.itemName)}` : ''}</small></span>
        </button>`;
    }).join('');
    return `
      <div class="la-factions">
        <div class="la-fac-layout">
          <aside class="la-fac-list">
            <button type="button" class="la-btn is-sm" data-fac-action="add">+ ${t('Factions.Add')}</button>
            ${list || `<p class="la-editor-empty">${t('Factions.Empty')}</p>`}
          </aside>
          ${selected ? this._renderFactionSheet(selected) : `<p class="la-check-note">${t('Factions.Hint')}</p>`}
        </div>
        ${factions.length ? this._renderReputationEditor(state, factions, actors) : ''}
      </div>`;
  }

  /** Ficha da facção: nome, ícone, cor, escala e o item da ficha do personagem (arrastado do compêndio ou de uma ficha). */
  _renderFactionSheet(faction) {
    const { min, max } = factionRange(faction);
    return `
      <section class="la-fac-sheet" data-fac-row data-fac-id="${escapeHtml(faction.id)}">
        <div class="la-fac-sheet-head">
          <span class="la-fac-preview is-big" style="color:${escapeHtml(faction.color || '#8a6d3b')}" aria-hidden="true">${renderIconHtml(faction.icon || 'fa-solid fa-flag')}</span>
          <input class="la-input" data-fac-field="name" value="${escapeHtml(faction.name)}" placeholder="${escapeHtml(t('Factions.Name'))}" aria-label="${escapeHtml(t('Factions.Name'))}" />
        </div>
        <div class="la-fac-sheet-grid">
          <label class="la-field">${t('Factions.Icon')}
            <div class="la-fac-icon">
              <input class="la-input" data-fac-field="icon" value="${escapeHtml(faction.icon)}" />
              <button type="button" class="la-btn is-sm" data-fac-pick title="${escapeHtml(t('Manager.PickImage'))}" aria-label="${escapeHtml(t('Manager.PickImage'))}"><i class="fa-solid fa-image" aria-hidden="true"></i></button>
            </div>
          </label>
          <label class="la-field">${t('Factions.Color')}
            <input type="color" data-fac-field="color" value="${escapeHtml(faction.color || '#8a6d3b')}" />
          </label>
          <div class="la-field">${t('Factions.Scale')}
            <div class="la-fac-range" title="${escapeHtml(t('Factions.RangeHint'))}">
              <input class="la-input" type="number" data-fac-field="min" value="${min}" aria-label="${escapeHtml(t('Factions.Min'))}" />
              <span aria-hidden="true">–</span>
              <input class="la-input" type="number" data-fac-field="max" value="${max}" aria-label="${escapeHtml(t('Factions.Max'))}" />
            </div>
          </div>
        </div>
        <label class="la-field">${t('Factions.PointsPerLevel')}
          <input class="la-input" type="number" min="0" data-fac-field="pointsPerLevel" value="${faction.pointsPerLevel || ''}" placeholder="${escapeHtml(t('Factions.PointsPerLevelOff'))}" />
          <small class="la-check-note">${t('Factions.PointsPerLevelHint')}</small>
        </label>
        <div class="la-fac-sheet-grid is-two">
          ${this._factionLinkHtml(faction, 'link', t('Factions.LinkItem'))}
          ${this._factionNegativesHtml(faction)}
        </div>
        <small class="la-check-note">${t('Factions.LinkHint')}</small>
        <div class="la-input-row" style="justify-content:space-between;">
          <div class="la-input-row">
            <button type="button" class="la-btn is-sm is-danger" data-fac-action="del" data-fac-id="${escapeHtml(faction.id)}">${t('Factions.Remove')}</button>
            <button type="button" class="la-btn is-sm" data-fac-action="reset" data-fac-id="${escapeHtml(faction.id)}">${t('Factions.Reset')}</button>
          </div>
          <button type="button" class="la-btn is-sm is-primary" data-fac-action="save">${t('Manager.SaveChanges')}</button>
        </div>
      </section>`;
  }

  /** Item positivo da facção: etiqueta com × ou área para soltar. */
  _factionLinkHtml(faction, key, label) {
    const link = faction[key];
    return `
      <div class="la-field">${label}
        ${link ? `
          <div class="la-fac-link-chip">
            <i class="fa-solid fa-link" aria-hidden="true"></i>
            <strong>${escapeHtml(link.itemName)}</strong>${link.itemType ? `<small>${escapeHtml(link.itemType)}</small>` : ''}
            <button type="button" class="la-btn is-sm" data-fac-unlink="${key}" aria-label="${escapeHtml(t('Factions.Unlink'))}" title="${escapeHtml(t('Factions.Unlink'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
          </div>` : `
          <div class="la-reward-drop" data-fac-item-drop="${key}">
            <i class="fa-solid fa-link" aria-hidden="true"></i> ${t('Factions.LinkDrop')}
          </div>`}
      </div>`;
  }

  /** Defeitos por nível (-1, -2...): uma etiqueta por nível, na ordem, e sempre a área para soltar o próximo. */
  _factionNegativesHtml(faction) {
    const chips = (faction.negatives ?? []).map((link, index) => `
      <div class="la-fac-link-chip">
        <span class="la-fac-tier">-${index + 1}</span>
        <strong>${escapeHtml(link.itemName)}</strong>${link.itemType ? `<small>${escapeHtml(link.itemType)}</small>` : ''}
        <button type="button" class="la-btn is-sm" data-fac-unlink="negatives:${index}" aria-label="${escapeHtml(t('Factions.Unlink'))}" title="${escapeHtml(t('Factions.Unlink'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>`).join('');
    return `
      <div class="la-field">${t('Factions.LinkNegative')}
        <div class="la-fac-negatives">${chips}</div>
        <div class="la-reward-drop" data-fac-item-drop="negatives">
          <i class="fa-solid fa-plus" aria-hidden="true"></i> ${t('Factions.LinkNegativeDrop', { level: (faction.negatives?.length ?? 0) + 1 })}
        </div>
      </div>`;
  }

  /**
   * Reputação na mão sem listar todo mundo: busca por nome; só o personagem escolhido aparece, e o × fecha.
   */
  _renderReputationEditor(state, factions, actors) {
    const picked = actors.find((actor) => actor.id === this.repActorId);
    const card = picked ? `
      <div class="la-rep-card">
        <div class="la-input-row" style="justify-content:space-between;">
          <strong>${escapeHtml(picked.name)}</strong>
          <button type="button" class="la-btn is-sm" data-rep-close aria-label="${escapeHtml(t('Reputation.Close'))}" title="${escapeHtml(t('Reputation.Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
        ${factions.map((faction) => {
          const value = clampReputation(state.reputation?.[picked.id]?.[faction.id] ?? 0, faction);
          const { min, max } = factionRange(faction);
          return `
            <div class="la-rep-edit-row">
              <span class="la-fac-preview" style="color:${escapeHtml(faction.color || '#8a6d3b')}" aria-hidden="true">${renderIconHtml(faction.icon || 'fa-solid fa-flag')}</span>
              <span>${escapeHtml(faction.name)}${tierHtml(faction, value)}</span>
              <div>${reputationMeterHtml(value, faction)}${reputationProgressHtml(state, picked.id, faction)}</div>
              <input class="la-input" type="number" min="${min}" max="${max}" step="${isDotScale(faction) ? 1 : 5}" data-rep-set data-rep-actor="${escapeHtml(picked.id)}" data-rep-faction="${escapeHtml(faction.id)}" value="${value}" aria-label="${escapeHtml(faction.name)}" />
            </div>`;
        }).join('')}
      </div>` : '';
    return `
      <h3 class="la-ql-parchment-section">${t('Factions.Reputation')}</h3>
      <div class="la-rep-picker">
        <input class="la-input" type="search" data-rep-search autocomplete="off" placeholder="${escapeHtml(t('Recipients.SearchCharacter'))}" />
        <div class="la-chip-results" data-rep-results></div>
      </div>
      ${card}`;
  }

  /** Grava a facção aberta (com o que foi digitado); as outras ficam como estão. `patch` muda campos sem passar pela tela (ex.: link). */
  async _handleFactionAction(btn, body, patch = null) {
    const store = this.ctx.store;
    if (!store.isGM()) return;
    const action = btn?.dataset.facAction ?? 'save';
    const sheet = body.querySelector('[data-fac-row]');
    const field = (name) => sheet?.querySelector(`[data-fac-field="${name}"]`)?.value;
    let factions = (store.state.factions ?? []).map((faction) => faction.id !== sheet?.dataset.facId ? faction : {
      ...faction,
      name: field('name').trim(),
      icon: field('icon').trim(),
      color: field('color'),
      min: Number(field('min')),
      max: Number(field('max')),
      pointsPerLevel: Number(field('pointsPerLevel')) || 0,
      ...(patch ?? {})
    });
    if (action === 'add') {
      const created = { id: uid('fac'), name: t('Factions.NewName'), icon: 'fa-solid fa-flag', color: '#8a6d3b', min: -100, max: 100 };
      factions = [...factions, created];
      this.factionId = created.id;
    }
    if (action === 'reset') {
      if (await showConfirm(t('Factions.Reset'), t('Factions.ResetConfirm'))) await store.resetFactionReputation(btn.dataset.facId);
      return;
    }
    if (action === 'del') {
      if (!await showConfirm(t('Factions.Remove'), t('Factions.RemoveConfirm'))) return;
      factions = factions.filter((faction) => faction.id !== btn.dataset.facId);
      this.factionId = null;
    }
    await store.saveFactions(factions);
    if (action === 'save' && !patch) showToast(t('QuestEditor.Saved'), 'success');
  }

  /**
   * Item solto na ficha da facção vira o modelo daquele lado (`key`): o addon cria a cópia "Nome (Facção)" na ficha de
   * quem ganha reputação. Precisa de um campo numérico, onde o nível é escrito.
   */
  async _linkDroppedItem(body, reference, key) {
    const item = await resolveRewardItem(this.ctx.store.api, reference);
    if (!readLinkedValue(item, { itemName: item.name })) throw new Error(t('Factions.LinkNoValue', { name: item.name }));
    const itemType = String(item.type || '').split('.').pop();
    const link = { itemName: item.name, itemType, field: '', source: reference };
    const current = (this.ctx.store.state.factions ?? []).find((faction) => faction.id === this.factionId);
    await this._handleFactionAction(null, body, key === 'negatives' ? { negatives: [...(current?.negatives ?? []), link] } : { [key]: link });
  }

  _renderAppearanceTab(state) {
    const current = state.questAppearance;
    const custom = state.questCustomAppearances.find((style) => style.id === current);
    const base = resolveQuestAppearance(custom?.base ?? current);
    const presets = Object.entries(QUEST_APPEARANCES).map(([id, label]) => ({ id, label, base: id }));
    const styles = state.questCustomAppearances.map((style) => ({
      id: style.id, label: style.name, base: resolveQuestAppearance(style.base)
    }));
    return `
      <div class="la-quest-appearance-picker">
        ${[...presets, ...styles].map(({ id, label, base }) => `
          <button type="button" class="la-quest-appearance-option" data-quest-appearance="${escapeHtml(id)}"
            data-la-quest-appearance="${base}" aria-pressed="${id === current}">
            <span class="la-quest-appearance-swatch" aria-hidden="true"></span>
            ${escapeHtml(label)}
          </button>
        `).join('')}
      </div>
      <form class="la-form-grid la-custom-appearance-form" data-custom-appearance-form>
        <label class="la-field">${t('Appearance.Form.Name')}
          <input class="la-input" name="name" required maxlength="60" value="${escapeHtml(custom?.name)}" placeholder="${t('Appearance.Form.NamePlaceholder')}" />
        </label>
        <label class="la-field">${t('Appearance.Form.Base')}
          <select class="la-select" name="base">
            ${presets.map(({ id, label }) => `<option value="${id}" ${id === base ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </label>
        <label class="la-field is-full">${t('Appearance.Form.Background')}
          <span class="la-input-row">
            <input class="la-input" name="background" value="${escapeHtml(custom?.background)}" placeholder="${t('Appearance.Form.BackgroundPlaceholder')}" />
            <button class="la-btn" type="button" data-pick-quest-background>${t('Manager.PickFile')}</button>
          </span>
        </label>
        <label class="la-field">${t('Appearance.Form.Accent')}
          <input class="la-input" name="accent" value="${escapeHtml(custom?.accent)}" pattern="#[0-9a-fA-F]{6}" placeholder="#b38c61" />
        </label>
        <div class="la-input-row">
          ${custom ? `<button type="submit" class="la-btn is-primary" value="update">${t('Manager.SaveChanges')}</button>` : ''}
          <button type="submit" class="la-btn ${custom ? '' : 'is-primary'}" value="create">${t('Appearance.Form.SaveAsNew')}</button>
        </div>
      </form>
    `;
  }

  async _saveQuestAppearance(next, styles = this.ctx.store.state.questCustomAppearances) {
    const store = this.ctx.store;
    if (!store.isGM() || this.savingAppearance) return;
    const state = store.state;
    const previous = state.questAppearance;
    const previousStyles = state.questCustomAppearances;
    this.savingAppearance = true;
    try {
      state.questAppearance = next;
      state.questCustomAppearances = styles;
      await store.saveState();
      this._renderContent();
    } catch (error) {
      state.questAppearance = previous;
      state.questCustomAppearances = previousStyles;
      showToast(t('Appearance.SaveFailed'), 'error');
      console.error('[loom-achievement] Falha ao salvar aparência:', error);
    } finally {
      this.savingAppearance = false;
    }
  }

  _renderLiveTab(state) {
    const partyCtx = this._partyCtx(state);
    const { actors, groupActorType } = partyCtx;
    const allEntries = state.quests
      .map((q) => {
        const members = effectiveParticipantIds(q, partyCtx);
        const live = q.status === 'active' || q.status === 'hidden'
          || (q.status === 'completed' && hasPendingQuestItems(q, state.itemGrants, members));
        return live ? { q, members, audience: questAudience(q, partyCtx) } : null;
      })
      .filter(Boolean);

    const actorIdSet = new Set(allEntries.flatMap((entry) => entry.audience.actorIds));
    const filterOpts = [
      { value: 'all', label: t('Tracker.FilterAll') },
      ...(allEntries.some((entry) => entry.audience.isParty) ? [{ value: 'party', label: t('Tracker.FilterParty') }] : []),
      ...actors.filter((a) => actorIdSet.has(a.id)).map((a) => ({ value: `actor:${a.id}`, label: a.name }))
    ];
    if (!filterOpts.some((opt) => opt.value === this.liveFilter)) this.liveFilter = 'all';

    let entries = allEntries;
    if (this.liveFilter === 'party') {
      entries = allEntries.filter((entry) => entry.audience.isParty);
    } else if (this.liveFilter.startsWith('actor:')) {
      const actorId = this.liveFilter.slice(6);
      entries = allEntries.filter((entry) => entry.audience.actorIds.includes(actorId));
    }

    const questsHtml = entries.length
      ? entries
          .map(({ q, members, audience }) => {
            const reqs = (q.requirements || [])
              .map((r) => {
                const { done, current, target, contributors } = objectiveProgress(q, r, members);
                const group = groupModes.has(r.mode);
                return `
                  <div class="la-input-row la-quest-live-objective" style="justify-content: space-between; font-size: 12px;">
                    <span style="${done ? 'text-decoration:line-through;color:#86efac;' : ''}">
                      <i class="fa-solid ${done ? 'fa-square-check' : 'fa-square'}" style="margin-right:5px;"></i>${escapeHtml(r.label)} (${current}/${target})${group ? ` ${t('Live.Characters')}` : ''}
                      ${group && contributors.length ? `<small class="la-objective-contributors">${escapeHtml(contributors.map((id) => actors.find((actor) => actor.id === id)?.name ?? id).join(', '))}</small>` : ''}
                    </span>
                    <div class="la-input-row">
                      ${group ? `
                        <select class="la-select" data-quest-contributor aria-label="${t('Live.ContributorLabel')}"><option value="">${t('Live.Character')}</option>
                          ${selectOptions(actors.filter((actor) => (!groupActorType || actor.type !== groupActorType) && (!members.length || members.includes(actor.id))).map((actor) => [actor.id, actor.name]))}
                        </select>
                      ` : ''}
                      <button type="button" class="la-btn is-sm" data-live="req-dec" data-qid="${q.id}" data-rid="${r.id}" title="${t('Live.RemoveProgress')}">−</button>
                      <button type="button" class="la-btn is-sm" data-live="req-inc" data-qid="${q.id}" data-rid="${r.id}" title="${t('Live.AddProgress')}">+</button>
                      <button type="button" class="la-btn is-sm" data-live="req-done" data-qid="${q.id}" data-rid="${r.id}" title="${t('Live.ToggleDone')}"><i class="fa-solid fa-check"></i></button>
                      <button type="button" class="la-btn is-sm" data-live="req-vis" data-qid="${q.id}" data-rid="${r.id}" title="${t('Live.ToggleVisibility')}"><i class="fa-solid ${r.hidden ? 'fa-eye-slash' : 'fa-eye'}"></i></button>
                    </div>
                  </div>
                `;
              })
              .join('');

            return `
              <div class="la-card">
                <div class="la-input-row" style="justify-content: space-between;">
                  <div>
                    <strong>${escapeHtml(q.title)} ${q.status === 'hidden' ? `(${t('Live.HiddenQuest')})` : ''}</strong>
                    ${audience.isParty ? `<div style="font-size:11px;opacity:.8;" title="${escapeHtml(audience.tooltip || audience.badge)}">${escapeHtml(audience.badge)}${audience.tooltip ? ` — ${escapeHtml(audience.tooltip)}` : ''}</div>` : ''}
                    ${q.acceptedBy?.length ? `<div style="font-size:11px;opacity:.7;">${t('Live.AcceptedBy', { names: escapeHtml(this._acceptedByNames(q)) })}</div>` : (!audience.isParty && audience.tooltip ? `<div style="font-size:11px;opacity:.7;">${t('Party.Audience', { names: escapeHtml(audience.tooltip) })}</div>` : '')}
                  </div>
                  <div class="la-input-row">
                    ${q.status !== 'completed' ? `<button type="button" class="la-btn is-sm" data-live="quest-toggle-vis" data-qid="${q.id}">${q.status === 'hidden' ? t('Live.Reveal') : t('Live.Hide')}</button>` : ''}
                    ${q.status === 'active' ? `<button type="button" class="la-btn is-sm" data-live="quest-revoke" data-qid="${q.id}">${t('Live.Revoke')}</button>` : ''}
                    ${q.status === 'completed' && !rewardRecipients(q, members).length
                      ? `<button type="button" class="la-btn is-sm is-primary" data-live="quest-recipients" data-qid="${q.id}">${t('Live.SetRecipients')}</button>`
                      : `<button type="button" class="la-btn is-sm is-primary" data-live="quest-complete" data-qid="${q.id}">${q.status === 'completed' ? t('Live.ResumeDelivery') : t('Live.Complete')}</button>`}
                  </div>
                </div>
                ${q.status === 'completed' ? `<small>${t('Live.PendingItems')}</small>` : reqs || `<span style="opacity:.6;font-size:11px;">${t('Live.NoRequirements')}</span>`}
              </div>
            `;
          })
          .join('')
      : `
        <div class="la-live-empty">
          <h3>${t('Live.NoQuestsTitle')}</h3>
          <p>${t('Live.NoQuestsText')}</p>
          <button type="button" class="la-btn is-primary" data-q-action="new"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${t('Live.NewQuest')}</button>
        </div>`;

    const achsHtml = state.achievements.length
      ? state.achievements
          .map((a) => {
            const unlocked = Boolean(state.unlocked?.[a.id]);
            return `
              <div class="la-card">
                <div class="la-input-row" style="justify-content: space-between;">
                  <div>
                    <strong>${escapeHtml(a.title)}</strong>
                    <div style="font-size:11px;opacity:.7;">${escapeHtml(a.description || '')}</div>
                  </div>
                  <div class="la-input-row">
                    <button type="button" class="la-btn is-sm" data-live="ach-preview" data-aid="${a.id}">${t('Live.Preview')}</button>
                    <button type="button" class="la-btn is-sm is-primary" data-live="ach-fire" data-aid="${a.id}">
                      ${unlocked ? t('Live.ShowAgain') : t('Live.Show')}
                    </button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')
      : `
        <div class="la-live-empty">
          <h3>${t('Live.NoAchievementsTitle')}</h3>
          <p>${t('Live.NoAchievementsText')}</p>
          <button type="button" class="la-btn is-primary" data-a-action="new"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${t('Live.NewAchievement')}</button>
        </div>`;

    return `
      <div class="la-live-grid">
        <section class="la-live-panel la-live-panel--quests">
          <header class="la-live-panel-heading">
            <i class="fa-solid fa-scroll" aria-hidden="true"></i>
            <h2>${t('Live.QuestsHeading')}</h2>
            <select class="la-select" data-live-filter aria-label="${escapeHtml(t('Live.QuestsHeading'))}" style="margin-left:auto;width:auto;max-width:170px;padding:4px 8px;">
              ${filterOpts.map((opt) => `<option value="${escapeHtml(opt.value)}" ${this.liveFilter === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
            </select>
          </header>
          <div class="la-live-panel-content">${questsHtml}</div>
        </section>
        <section class="la-live-panel la-live-panel--achievements">
          <header class="la-live-panel-heading">
            <i class="fa-solid fa-trophy" aria-hidden="true"></i>
            <h2>${t('Live.AchievementsHeading')}</h2>
          </header>
          <div class="la-live-panel-content">
            ${state.achievements.length ? `
              <input type="text" class="la-input" id="la-live-target" aria-label="${t('Live.TargetLabel')}" placeholder="${t('Live.TargetPlaceholder')}" />
            ` : ''}
            ${achsHtml}
          </div>
        </section>
      </div>
    `;
  }

  _renderQuestsTab(state) {
    const partyCtx = this._partyCtx(state);
    const { actors, groupActorType } = partyCtx;
    const rawSystemTypes = globalThis.Loom?.system?.actorTypes;
    const systemTypes = Array.isArray(rawSystemTypes)
      ? rawSystemTypes.map((entry) => (typeof entry === 'string' ? entry : entry?.id ?? entry?.type ?? '')).filter(Boolean)
      : (rawSystemTypes && typeof rawSystemTypes === 'object' ? Object.keys(rawSystemTypes) : []);
    const actorTypes = [...new Set([
      ...systemTypes,
      ...actors.map((actor) => actor.type).filter(Boolean),
      ...(groupActorType ? [groupActorType] : [])
    ])];

    const statuses = ['available', 'active', 'hidden', 'completed', 'failed'];

    return `
      <div style="display:flex;flex-direction:column;gap:8px;height:100%;min-height:0;">
        <div class="la-card" style="padding:7px 10px;gap:4px;">
          <div class="la-input-row" style="justify-content:space-between;flex-wrap:wrap;">
            <label style="font-size:12px;font-weight:600;">${t('QuestEditor.GroupType')}</label>
            <select class="la-select" data-world-group-type style="width:auto;min-width:200px;">
              <option value="" ${!groupActorType ? 'selected' : ''}>${escapeHtml(t('QuestEditor.GroupTypeNone'))}</option>
              ${actorTypes.map((type) => `<option value="${escapeHtml(type)}" ${groupActorType === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('')}
            </select>
          </div>
          <small style="opacity:.72;font-size:11px;">${t('QuestEditor.GroupTypeHint')}</small>
        </div>
        <div class="la-catalog-toolbar">
          <input class="la-input la-catalog-search" type="search" data-catalog-search="quests" value="${escapeHtml(this.questSearch)}" placeholder="${t('Catalog.SearchQuests')}">
          <select class="la-select" data-catalog-status>
            <option value="all" ${this.questStatusFilter === 'all' ? 'selected' : ''}>${t('Catalog.AllStatuses')}</option>
            ${statuses.map((st) => `<option value="${st}" ${this.questStatusFilter === st ? 'selected' : ''}>${escapeHtml(t(`Status.${st}`))}</option>`).join('')}
          </select>
          <button type="button" class="la-btn is-sm" data-arc-action="new"><i class="fa-solid fa-diagram-project" aria-hidden="true"></i> ${t('Arcs.New')}</button>
          <button type="button" class="la-btn is-primary" data-q-action="new"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${t('Live.NewQuest')}</button>
        </div>
        <div class="la-catalog-body">${this._renderQuestsCatalog(state)}</div>
      </div>
    `;
  }

  /** Grava a lista de arcos; erro vira aviso (o store já desfaz). */
  async _commitArcs(arcs) {
    try {
      await this.ctx.store.saveArcs(arcs);
    } catch (error) {
      showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error');
    }
  }

  /**
   * Catálogo de missões agrupado pelo arco: um bloco por arco (na ordem do arco) e, por último, "Sem arco".
   * Filtro de status/busca esconde os cartões que não batem e os blocos que ficam vazios.
   */
  _renderQuestsCatalog(state) {
    const partyCtx = this._partyCtx(state);
    const term = foldText(this.questSearch.trim());
    const filtering = this.questStatusFilter !== 'all' || Boolean(term);
    const shown = new Set(state.quests.filter((q) => {
      if (this.questStatusFilter !== 'all' && (q.status || 'active') !== this.questStatusFilter) return false;
      if (!term) return true;
      return foldText(q.title).includes(term) || foldText(q.description).includes(term);
    }).map((q) => q.id));
    if (!state.quests.length) return `<p class="la-editor-empty">${t('Catalog.Empty')}</p>`;

    const byId = new Map(state.quests.map((q) => [q.id, q]));
    const renderCard = (q) => {
        const icon = (q.icon || '').trim();
        const isImg = /\.(png|jpe?g|webp|gif|svg)$/i.test(icon) || icon.includes('/');
        const iconHtml = isImg
          ? `<img src="${escapeHtml(icon)}" alt="">`
          : `<i class="${escapeHtml(icon || 'fa-solid fa-scroll')}" aria-hidden="true"></i>`;
        const audience = questAudience(q, partyCtx);
        const members = effectiveParticipantIds(q, partyCtx);
        const reqs = q.requirements || [];
        const totalCount = reqs.length;
        const doneCount = reqs.filter((r) => objectiveProgress(q, r, members).done).length;
        const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : (q.status === 'completed' ? 100 : 0);
        const gold = Number(q.rewards?.gold || 0);
        const xp = Number(q.rewards?.xp || 0);
        const itemCount = q.rewards?.items?.length || 0;
        const rewardBits = [
          gold > 0 ? `<span title="${escapeHtml(t('QuestEditor.Gold'))}"><i class="fa-solid fa-coins" aria-hidden="true"></i> ${gold}</span>` : '',
          xp > 0 ? `<span title="XP"><i class="fa-solid fa-star" aria-hidden="true"></i> ${xp}</span>` : '',
          itemCount > 0 ? `<span title="${escapeHtml(t('Reward.Item'))}"><i class="fa-solid fa-box-open" aria-hidden="true"></i> ${itemCount}</span>` : ''
        ].filter(Boolean).join('');

        return `
          <button type="button" class="la-quest-catalog-card" draggable="true" data-quest-order="${escapeHtml(q.id)}" data-open-quest-editor="${escapeHtml(q.id)}" data-category="${escapeHtml(q.category || 'main')}" data-status="${escapeHtml(q.status || 'active')}">
            <div class="la-qcard-head">
              <div class="la-qcard-icon">${iconHtml}</div>
              <div class="la-qcard-head-main">
                <div class="la-qcard-title">${escapeHtml(q.title)}</div>
                <div class="la-qcard-badges">
                  <span class="la-quest-badge">${escapeHtml(t(`Status.${q.status || 'active'}`))}</span>
                  ${audience.badge ? `<span class="la-tracker-audience" title="${escapeHtml(audience.tooltip || audience.badge)}">${escapeHtml(audience.badge)}</span>` : ''}
                </div>
              </div>
            </div>
            ${q.description ? `<p class="la-qcard-desc">${escapeHtml(q.description)}</p>` : ''}
            <div class="la-qcard-foot">
              <div class="la-qcard-meta">
                <span>${escapeHtml(t('Catalog.ObjectivesCount', { done: doneCount, total: totalCount }))}</span>
                ${rewardBits ? `<span class="la-qcard-rewards">${rewardBits}</span>` : ''}
              </div>
              <div class="la-qcard-bar"><span style="width: ${pct}%;"></span></div>
            </div>
          </button>
        `;
    };
    const arcs = state.arcs ?? [];
    const inArc = new Set(arcs.flatMap((arc) => arc.questIds));
    const cardsOf = (ids) => ids.map((id) => byId.get(id)).filter((q) => q && shown.has(q.id));
    const modes = [
      ['offer', t('QuestEditor.NextModeOffer')], ['auto', t('QuestEditor.NextModeAuto')],
      ['npc', t('QuestEditor.NextModeNpc')], ['group', t('QuestEditor.NextModeGroup')]
    ];
    // `arc` null = "Sem arco". data-arc-group é onde a missão cai ao ser solta; o cabeçalho só existe nos arcos.
    const block = (arc, quests) => {
      const key = `arc:${arc?.id ?? ''}`;
      const open = this.collapsedFolders.has(key) ? '' : 'open';
      const head = arc ? `
          <div class="la-arc-head" data-arc-id="${escapeHtml(arc.id)}">
            <input class="la-input" data-arc-field="title" value="${escapeHtml(arc.title)}" placeholder="${escapeHtml(t('Arcs.TitlePlaceholder'))}" aria-label="${escapeHtml(t('Arcs.Title'))}" />
            <select class="la-select" data-arc-field="nextMode" aria-label="${escapeHtml(t('Arcs.Mode'))}">${selectOptions(modes, arc.nextMode)}</select>
            <small>${arc.questIds.length}</small>
            <button type="button" class="la-btn is-sm is-danger" data-arc-action="delete" data-arc-id="${escapeHtml(arc.id)}">${t('Arcs.Delete')}</button>
          </div>` : '';
      return `
        <details class="la-folder-group la-arc-group" data-folder-key="${escapeHtml(key)}" data-arc-group="${escapeHtml(arc?.id ?? '')}" ${open}>
          <summary><span>${escapeHtml(arc ? (arc.title || t('Arcs.NewTitle')) : t('Arcs.NoArc'))}</span><small>${quests.length}</small></summary>
          ${head}
          <div class="la-quest-grid">${quests.map(renderCard).join('')}</div>
          ${quests.length || !arc ? '' : `<p class="la-check-note la-arc-empty">${t('Arcs.Empty')}</p>`}
        </details>`;
    };
    const blocks = arcs.map((arc) => {
      const quests = cardsOf(arc.questIds);
      return filtering && !quests.length ? '' : block(arc, quests);
    });
    const loose = cardsOf(state.quests.filter((q) => !inArc.has(q.id)).map((q) => q.id));
    if (!filtering || loose.length) blocks.push(block(null, loose));
    return blocks.join('') || `<p class="la-editor-empty">${t('Catalog.Empty')}</p>`;
  }

  _renderAchievementsTab(state) {
    const { folders, hasUngrouped } = folderNames(state.achievements);
    this.achFolderFilter = normalizeFolderFilter(this.achFolderFilter, folders, hasUngrouped);
    return `
      <div style="display:flex;flex-direction:column;gap:8px;height:100%;min-height:0;">
        <div class="la-catalog-toolbar">
          <input class="la-input la-catalog-search" type="search" data-catalog-search="achievements" value="${escapeHtml(this.achSearch)}" placeholder="${t('Catalog.SearchAchievements')}">
          <select class="la-select" data-catalog-trigger>
            <option value="all" ${this.achTriggerFilter === 'all' ? 'selected' : ''}>${t('Catalog.AllTriggers')}</option>
            <option value="manual" ${this.achTriggerFilter === 'manual' ? 'selected' : ''}>${t('Catalog.Manual')}</option>
            <option value="auto" ${this.achTriggerFilter === 'auto' ? 'selected' : ''}>${t('Catalog.Auto')}</option>
            <option value="unlocked" ${this.achTriggerFilter === 'unlocked' ? 'selected' : ''}>${t('Catalog.Unlocked')}</option>
          </select>
          <select class="la-select" data-catalog-folder="achievements">
            ${renderFolderOptions(folders, hasUngrouped, this.achFolderFilter)}
          </select>
          <button type="button" class="la-btn is-primary" data-a-action="new"><i class="fa-solid fa-plus" aria-hidden="true"></i> ${t('Live.NewAchievement')}</button>
        </div>
        <div class="la-catalog-body">${this._renderAchievementsCatalog(state)}</div>
      </div>
    `;
  }

  _renderAchievementsCatalog(state) {
    const term = foldText(this.achSearch.trim());
    const filtered = state.achievements.filter((a) => {
      const linkType = a.link?.type || 'manual';
      if (this.achTriggerFilter === 'manual' && linkType !== 'manual') return false;
      if (this.achTriggerFilter === 'auto' && linkType === 'manual') return false;
      if (this.achTriggerFilter === 'unlocked' && !state.unlocked?.[a.id]) return false;
      if (!matchesFolder(a, this.achFolderFilter)) return false;
      if (!term) return true;
      return foldText(a.title).includes(term)
        || foldText(a.kicker).includes(term)
        || foldText(a.description).includes(term)
        || foldText(a.folder).includes(term);
    });

    return renderGroupedCatalog(state.achievements, filtered, {
      prefix: 'a',
      gridClass: 'la-ach-grid',
      collapsedFolders: this.collapsedFolders,
      renderCard: (a) => {
        const unlocked = Boolean(state.unlocked?.[a.id]);
        const theme = resolveTheme(state.themes, a.themeId, state.activeThemeId);
        const bannerHtml = buildBannerElement(a, theme, unlocked ? t('Catalog.Unlocked') : '').outerHTML;
        const scopeKey = achievementScope(a) === 'character' ? 'Achievement.ScopeCharacter' : 'Achievement.ScopePlayer';
        const triggerKey = a.link?.type && a.link.type !== 'manual' ? 'Catalog.Auto' : 'Catalog.Manual';
        return `
          <button type="button" class="la-ach-catalog-card" data-open-ach-editor="${escapeHtml(a.id)}">
            <div class="la-ach-card-banner">${bannerHtml}</div>
            <div class="la-ach-card-meta">
              <span class="la-ach-pill">${escapeHtml(t(scopeKey))}</span>
              <span class="la-ach-pill">${escapeHtml(t(triggerKey))}</span>
              ${unlocked ? `<span class="la-ach-pill is-unlocked">${escapeHtml(t('Catalog.Unlocked'))}</span>` : ''}
            </div>
          </button>
        `;
      }
    });
  }

  _renderThemesTab(state) {
    const theme = resolveTheme(state.themes, this.selectedThemeId, state.activeThemeId);
    const listHtml = state.themes
      .map(
        (th) => `
        <button type="button" class="la-list-item ${th.id === theme.id ? 'is-selected' : ''}" data-select-theme="${th.id}">
          <span>${escapeHtml(th.name)}</span>
          ${th.id === state.activeThemeId ? `<span class="la-quest-badge">${t('Theme.Default.Badge')}</span>` : ''}
        </button>
      `
      )
      .join('');

    const previewSample = {
      title: t('Theme.Sample.Title'),
      description: t('Theme.Sample.Description'),
      icon: 'fa-solid fa-trophy',
      points: 25
    };
    const previewHtml = buildBannerElement(previewSample, theme).outerHTML;

    return `
      <div class="la-split">
        <div class="la-sidebar-list">
          <button type="button" class="la-btn is-primary" data-t-action="new">+ ${t('Theme.New')}</button>
          ${listHtml}
        </div>
        <div class="la-editor-pane">
          <div class="la-preview-box" id="la-theme-preview">${previewHtml}</div>
          <div class="la-form-grid">
            <div class="la-field">
              <label>${t('Theme.Name')}</label>
              <input class="la-input" data-t-field="name" value="${escapeHtml(theme.name)}" />
            </div>
            <div class="la-field">
              <label>${t('Theme.Kicker')}</label>
              <input class="la-input" data-t-field="kicker" value="${escapeHtml(theme.kicker || '')}" />
            </div>
            <div class="la-field">
              <label>${t('Theme.TemplateLabel')}</label>
              <select class="la-select" data-t-field="template">
                ${TEMPLATE_OPTIONS.map((o) => `<option value="${o.id}" ${theme.template === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
              </select>
            </div>
            <div class="la-field">
              <label>${t('Theme.ShapeLabel')}</label>
              <select class="la-select" data-t-field="iconShape">
                ${ICON_SHAPE_OPTIONS.map((o) => `<option value="${o.id}" ${theme.iconShape === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
              </select>
            </div>
            <div class="la-field">
              <label>${t('Theme.PositionLabel')}</label>
              <select class="la-select" data-t-field="position">
                ${POSITION_OPTIONS.map((o) => `<option value="${o.id}" ${theme.position === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
              </select>
            </div>
            <div class="la-field">
              <label>${t('Theme.FontLabel')}</label>
              <select class="la-select" data-t-field="font">
                ${FONT_OPTIONS.map((o) => `<option value="${escapeHtml(o.id)}" ${theme.font === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
              </select>
            </div>
            <div class="la-field">
              <label>${t('Theme.Duration')}</label>
              <input class="la-input" type="number" min="1800" step="200" data-t-field="durationMs" value="${Number(theme.durationMs || 5000)}" />
            </div>
            <div class="la-field">
              <label>${t('Theme.Audio')}</label>
              <div class="la-input-row">
                <input class="la-input" data-t-field="soundUrl" value="${escapeHtml(theme.soundUrl || '')}" />
                <button type="button" class="la-btn is-sm" data-t-action="pick-audio"><i class="fa-solid fa-volume-high"></i></button>
              </div>
            </div>
            <div class="la-field is-full">
              <label>${t('Theme.Palette')}</label>
              <div class="la-input-row">
                <input type="color" data-t-field="bg" value="${escapeHtml(theme.bg || '#1c1610')}" title="${t('Theme.Color.bg')}" />
                <input type="color" data-t-field="bgSecondary" value="${escapeHtml(theme.bgSecondary || '#362712')}" title="${t('Theme.Color.bgSecondary')}" />
                <input type="color" data-t-field="border" value="${escapeHtml(theme.border || '#e5b84b')}" title="${t('Theme.Color.border')}" />
                <input type="color" data-t-field="accent" value="${escapeHtml(theme.accent || '#fbbf24')}" title="${t('Theme.Color.accent')}" />
                <input type="color" data-t-field="text" value="${escapeHtml(theme.text || '#fef3c7')}" title="${t('Theme.Color.text')}" />
                <input type="color" data-t-field="subtext" value="${escapeHtml(theme.subtext || '#e7e5e4')}" title="${t('Theme.Color.subtext')}" />
              </div>
            </div>
            <div class="la-field is-full">
              <label>${t('Theme.CustomCss')}</label>
              <textarea class="la-textarea" rows="2" data-t-field="customCss" placeholder="${t('Theme.CustomCssPlaceholder')}">${escapeHtml(theme.customCss || '')}</textarea>
            </div>
          </div>
          <div class="la-input-row" style="justify-content:space-between;margin-top:8px;">
            <div class="la-input-row">
              <button type="button" class="la-btn is-danger" data-t-action="delete">${t('Manager.Delete')}</button>
              <button type="button" class="la-btn" data-t-action="set-default">${t('Theme.SetDefault')}</button>
              <button type="button" class="la-btn" data-t-action="export">${t('Theme.Export')}</button>
            </div>
            <div class="la-input-row">
              <button type="button" class="la-btn" data-t-action="test">${t('Theme.Test')}</button>
              <button type="button" class="la-btn is-primary" data-t-action="save">${t('Theme.Save')}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  _bindEvents(body) {
    const store = this.ctx.store;
    const state = store.state;

    // Arrastar um card de missão: solto sobre outro card, entra no arco dele, antes dele; solto no bloco de um arco,
    // vai para o fim. Solto em "Sem arco", sai do arco (e a ordem entre as soltas usa reorderQuest).
    const orderCard = (target) => target?.closest?.('[data-quest-order]');
    const arcZone = (target) => target?.closest?.('[data-arc-group]');
    body.ondragstart = (ev) => {
      const card = orderCard(ev.target);
      if (!card || !store.isGM()) return;
      this.draggingQuestId = card.dataset.questOrder;
      ev.dataTransfer?.setData('text/plain', this.draggingQuestId);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
      card.classList.add('is-dragging');
    };
    body.ondragover = (ev) => {
      const facDrop = ev.target.closest?.('[data-fac-item-drop]');
      if (facDrop) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        facDrop.classList.add('is-drag-over');
        return;
      }
      if (!this.draggingQuestId) return;
      const card = orderCard(ev.target);
      const zone = card ? null : arcZone(ev.target);
      if (!card && !zone) return;
      ev.preventDefault();
      body.querySelectorAll('.is-drop-before, .is-drag-over').forEach((el) => {
        if (el !== card && el !== zone) el.classList.remove('is-drop-before', 'is-drag-over');
      });
      if (card) card.classList.add('is-drop-before');
      else zone.classList.add('is-drag-over');
    };
    body.ondragend = () => {
      this.draggingQuestId = null;
      body.querySelectorAll('.is-dragging, .is-drop-before, .is-drag-over').forEach((el) => el.classList.remove('is-dragging', 'is-drop-before', 'is-drag-over'));
    };
    body.ondrop = async (ev) => {
      const facDrop = ev.target.closest?.('[data-fac-item-drop]');
      if (facDrop) {
        ev.preventDefault();
        facDrop.classList.remove('is-drag-over');
        if (!store.isGM()) return;
        const reference = droppedRewardReference(ev.dataTransfer);
        if (!reference) return showToast(t('Manager.Msg.DropItem'), 'warning');
        try {
          await this._linkDroppedItem(body, reference, facDrop.dataset.facItemDrop || 'link');
        } catch (error) {
          showToast(error.message || t('Manager.Msg.DropFailed'), 'error');
        }
        return;
      }
      const id = this.draggingQuestId;
      const card = orderCard(ev.target);
      const zone = card ? card.closest('[data-arc-group]') : arcZone(ev.target);
      body.ondragend();
      if (!id || !(card || zone)) return;
      ev.preventDefault();
      const arcId = zone?.dataset.arcGroup || null;
      const beforeId = card?.dataset.questOrder ?? null;
      if (beforeId === id) return;
      try {
        if (arcId) await store.moveQuestToArc(id, arcId, beforeId);
        else {
          if (arcOf(store.state.arcs, id)) await store.moveQuestToArc(id, null);
          if (beforeId) await store.reorderQuest(id, beforeId);
        }
      } catch (error) {
        showToast(error.message || String(error), 'error');
      }
      this._renderContent();
      rerenderManager();
    };


    body.onclick = async (ev) => {
      // Arcos: novo, e apagar (só o agrupamento; as missões vão para "Sem arco"). Título e modo gravam no change.
      const arcAction = ev.target.closest('[data-arc-action]');
      if (arcAction && store.isGM()) {
        const arcs = store.state.arcs;
        const next = arcAction.dataset.arcAction === 'new'
          ? [...arcs, { id: uid('arc'), title: t('Arcs.NewTitle'), questIds: [], nextMode: 'group' }]
          : arcs.filter((arc) => arc.id !== arcAction.dataset.arcId);
        await this._commitArcs(next);
        return;
      }
      const facSelect = ev.target.closest('[data-fac-select]');
      if (facSelect) {
        this.factionId = facSelect.dataset.facSelect;
        this._renderContent();
        return;
      }
      const unlink = ev.target.closest('[data-fac-unlink]');
      if (unlink) {
        try {
          const [key, index] = unlink.dataset.facUnlink.split(':');
          const current = (store.state.factions ?? []).find((faction) => faction.id === this.factionId);
          await this._handleFactionAction(null, body, index === undefined ? { [key]: null }
            : { negatives: (current?.negatives ?? []).filter((_, i) => i !== Number(index)) });
        } catch (error) {
          showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error');
        }
        return;
      }
      const facPick = ev.target.closest('[data-fac-pick]');
      if (facPick && store.isGM()) {
        const row = facPick.closest('[data-fac-row]');
        const asset = await pickMedia('image');
        if (asset && row?.isConnected) {
          row.querySelector('[data-fac-field="icon"]').value = asset;
          paintFactionPreview(row);
        }
        return;
      }
      if (ev.target.closest('[data-rep-close]')) {
        this.repActorId = null;
        this._renderContent();
        return;
      }
      const repPick = ev.target.closest('[data-rep-pick]');
      if (repPick) {
        this.repActorId = repPick.dataset.repPick;
        this._renderContent();
        return;
      }
      const facBtn = ev.target.closest('[data-fac-action]');
      if (facBtn) {
        try {
          await this._handleFactionAction(facBtn, body);
        } catch (error) {
          showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error');
        }
        return;
      }
      if (ev.target.closest('[data-pick-quest-background]') && store.isGM()) {
        const field = body.querySelector('[data-custom-appearance-form] [name="background"]');
        const asset = await pickMedia('image');
        if (asset && field?.isConnected) field.value = asset;
        return;
      }
      const appearance = ev.target.closest('[data-quest-appearance]');
      if (appearance) {
        const next = appearance.dataset.questAppearance;
        if (next !== store.state.questAppearance) await this._saveQuestAppearance(next);
        return;
      }

      const tabBtn = ev.target.closest('[data-tab]');
      if (tabBtn) {
        this.activeTab = tabBtn.dataset.tab;
        this._renderContent();
        return;
      }

      const selT = ev.target.closest('[data-select-theme]');
      if (selT) {
        this.selectedThemeId = selT.dataset.selectTheme;
        this._renderContent();
        return;
      }

      const openQ = ev.target.closest('[data-open-quest-editor]');
      if (openQ) {
        await openItemEditor('quest', openQ.dataset.openQuestEditor);
        return;
      }

      const openA = ev.target.closest('[data-open-ach-editor]');
      if (openA) {
        await openItemEditor('achievement', openA.dataset.openAchEditor);
        return;
      }

      const liveBtn = ev.target.closest('[data-live]');
      if (liveBtn) {
        try {
          await this._handleLiveAction(liveBtn, body);
        } catch (error) {
          showToast(error.message || t('Manager.Msg.QuestUpdateFailed'), 'error');
        }
        return;
      }

      if (ev.target.closest('[data-q-action="new"]')) {
        if (!store.isGM()) return;
        try {
          const nq = createDefaultQuest();
          store.state.quests.push(nq);
          await store.saveState();
          this._renderContent();
          await openItemEditor('quest', nq.id);
        } catch (error) {
          showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error');
        }
        return;
      }

      if (ev.target.closest('[data-a-action="new"]')) {
        if (!store.isGM()) return;
        try {
          const na = createDefaultAchievement();
          store.state.achievements.push(na);
          await store.saveState();
          this._renderContent();
          await openItemEditor('achievement', na.id);
        } catch (error) {
          showToast(error.message || t('Manager.Msg.AchievementUpdateFailed'), 'error');
        }
        return;
      }

      const tBtn = ev.target.closest('[data-t-action]');
      if (tBtn) {
        await this._handleThemeAction(tBtn, body);
      }
    };

    body.onsubmit = async (ev) => {
      if (!ev.target.matches('[data-custom-appearance-form]')) return;
      ev.preventDefault();
      if (!store.isGM()) return;
      const fields = new FormData(ev.target);
      const name = fields.get('name').trim();
      const background = fields.get('background').trim();
      if (!name) return showToast(t('Appearance.Msg.NeedName'), 'warning');
      if (background && !getQuestBackgroundUrl(background)) {
        return showToast(t('Appearance.Msg.BadImage'), 'warning');
      }
      const state = store.state;
      const editing = ev.submitter?.value === 'update'
        ? state.questCustomAppearances.find((style) => style.id === state.questAppearance)
        : null;
      const id = editing?.id ?? uid('quest-style');
      const style = { id, name, background, base: resolveQuestAppearance(fields.get('base')), accent: fields.get('accent').trim() };
      const styles = editing
        ? state.questCustomAppearances.map((entry) => entry.id === id ? style : entry)
        : [...state.questCustomAppearances, style];
      await this._saveQuestAppearance(id, styles);
    };

    const onFactionInput = (ev) => {
      const iconField = ev.target.closest?.('[data-fac-field="icon"], [data-fac-field="color"]');
      if (iconField) { paintFactionPreview(iconField.closest('[data-fac-row]')); return true; }
      const search = ev.target.closest?.('[data-rep-search]');
      if (!search) return false;
      const results = body.querySelector('[data-rep-results]');
      const state = store.state;
      const actors = (this.ctx.getActors?.() ?? []).filter((actor) => actor?.id && (!state.groupActorType || actor.type !== state.groupActorType));
      const found = search.value.trim() ? matchCandidates(actorCandidates(actors), search.value).slice(0, 8) : [];
      results.innerHTML = found.map((c) => `<button type="button" class="la-pick-row" data-rep-pick="${escapeHtml(c.id)}"><strong>${escapeHtml(c.label)}</strong></button>`).join('')
        || (search.value.trim() ? `<small>${escapeHtml(t('Recipients.NoMatch'))}</small>` : '');
      return true;
    };

    body.oninput = (ev) => {
      if (onFactionInput(ev)) return;
      if (ev.target.matches('[data-catalog-search]')) {
        const which = ev.target.dataset.catalogSearch;
        const catalogBody = body.querySelector('.la-catalog-body');
        if (which === 'quests') {
          this.questSearch = ev.target.value;
          if (catalogBody) catalogBody.innerHTML = this._renderQuestsCatalog(store.state);
        } else if (which === 'achievements') {
          this.achSearch = ev.target.value;
          if (catalogBody) catalogBody.innerHTML = this._renderAchievementsCatalog(store.state);
        }
        return;
      }
      if (this.activeTab === 'appearance') this.editorDirty = true;
      if (this.activeTab !== 'themes') return;
      const field = ev.target.closest('[data-t-field]');
      if (!field) return;
      const theme = resolveTheme(state.themes, this.selectedThemeId, state.activeThemeId);
      const key = field.dataset.tField;
      theme[key] = field.type === 'number' ? Number(field.value) : field.value;
      const previewBox = body.querySelector('#la-theme-preview');
      if (previewBox) {
        previewBox.innerHTML = buildBannerElement(
          { title: t('Theme.Sample.Title'), description: t('Theme.Sample.Description'), icon: 'fa-solid fa-trophy', points: 25 },
          theme
        ).outerHTML;
      }
    };

    body.onchange = async (ev) => {
      // Arcos: título e modo gravam no change.
      const arcField = ev.target.closest?.('[data-arc-field]');
      if (arcField) {
        if (store.isGM()) {
          const arcId = arcField.closest('[data-arc-id]').dataset.arcId;
          const field = arcField.dataset.arcField;
          const value = field === 'title' ? arcField.value.trim() : arcField.value;
          await this._commitArcs(store.state.arcs.map((arc) => (arc.id === arcId ? { ...arc, [field]: value } : arc)));
        }
        return;
      }
      // Reputação na mão: cada número da aba Facções grava na hora (valor limitado a -100..100 pelo store).
      const repInput = ev.target.closest?.('[data-rep-set]');
      if (repInput) {
        if (store.isGM()) {
          store.setReputation(repInput.dataset.repActor, { [repInput.dataset.repFaction]: Number(repInput.value) || 0 })
            .catch((error) => showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error'));
        }
        return;
      }
      if (ev.target.matches('[data-live-filter]')) {
        this.liveFilter = ev.target.value || 'all';
        this._renderContent();
        return;
      }
      if (ev.target.matches('[data-catalog-status]')) {
        this.questStatusFilter = ev.target.value || 'all';
        const catalogBody = body.querySelector('.la-catalog-body');
        if (catalogBody) catalogBody.innerHTML = this._renderQuestsCatalog(store.state);
        return;
      }
      if (ev.target.matches('[data-catalog-trigger]')) {
        this.achTriggerFilter = ev.target.value || 'all';
        const catalogBody = body.querySelector('.la-catalog-body');
        if (catalogBody) catalogBody.innerHTML = this._renderAchievementsCatalog(store.state);
        return;
      }
      if (ev.target.matches('[data-catalog-folder]')) {
        const which = ev.target.dataset.catalogFolder;
        const catalogBody = body.querySelector('.la-catalog-body');
        if (which === 'achievements') {
          this.achFolderFilter = ev.target.value || 'all';
          if (catalogBody) catalogBody.innerHTML = this._renderAchievementsCatalog(store.state);
        }
        return;
      }
      if (ev.target.matches('[data-world-group-type]')) {
        if (!store.isGM()) return;
        const previous = store.state.groupActorType || '';
        store.state.groupActorType = ev.target.value;
        try {
          await store.saveState();
        } catch (error) {
          store.state.groupActorType = previous;
          this._renderContent();
          showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error');
          return;
        }
        this._renderContent();
        globalThis.Loom?.windowManager?.get?.(EDITOR_WINDOW_ID)?.rerender?.({ fromSync: true });
      }
    };
  }

  async _handleLiveAction(btn, body) {
    const store = this.ctx.store;
    if (!store.isGM()) return;
    const action = btn.dataset.live;
    const q = store.state.quests.find((x) => x.id === btn.dataset.qid);

    if (action.startsWith('req-') && q) {
      const r = q.requirements?.find((x) => x.id === btn.dataset.rid);
      if (!r) return;
      const operation = { 'req-inc': 'add', 'req-dec': 'remove', 'req-done': 'toggle', 'req-vis': 'visibility' }[action];
      const actorId = btn.closest('.la-quest-live-objective')?.querySelector('[data-quest-contributor]')?.value;
      if (groupModes.has(r.mode) && ['add', 'remove'].includes(operation) && !actorId) {
        return showToast(t('Live.Msg.PickCharacter'), 'warning');
      }
      await store.updateObjective(q.id, r.id, operation, actorId);
      this._renderContent();
      return;
    }

    if (action === 'quest-toggle-vis' && q) {
      q.status = q.status === 'hidden' ? 'active' : 'hidden';
      await store.saveState();
      this._renderContent();
      return;
    }

    if (action === 'quest-revoke' && q) {
      const ok = await showConfirm(t('Live.Revoke'), t('Live.RevokeConfirm', { title: q.title }));
      if (!ok) return;
      await store.revokeQuest(q.id);
      showToast(t('Live.Msg.Revoked'), 'info');
      this._renderContent();
      return;
    }

    if (action === 'quest-recipients' && q) {
      const edWin = await openItemEditor('quest', q.id);
      const field = edWin?.element?.querySelector('[data-chip-field="rewardActorIds"] [data-chip-search]')
        ?? edWin?.element?.querySelector('[data-chip-field="rewardActorIds"]');
      field?.scrollIntoView({ block: 'center' });
      field?.focus();
      return;
    }

    if (action === 'quest-complete' && q) {
      btn.disabled = true;
      try {
        const delivered = await store.completeQuest(q.id);
        const members = effectiveParticipantIds(q, this._partyCtx(store.state));
        const message = delivered ? t('Live.Msg.CompletedDelivered', { n: delivered })
          : hasPendingQuestItems(q, store.state.itemGrants, members) ? t('Live.Msg.CompletedPickRecipients') : t('Live.Msg.Completed');
        showToast(message, 'success');
      } finally {
        if (btn.isConnected) btn.disabled = false;
        this._renderContent();
      }
      return;
    }

    const targetLabel = body.querySelector('#la-live-target')?.value?.trim() || '';
    if (action === 'ach-preview') {
      await store.triggerAchievement(btn.dataset.aid, { targetLabel, previewOnly: true });
    } else if (action === 'ach-fire') {
      const ach = store.state.achievements.find((x) => x.id === btn.dataset.aid);
      const picked = ach ? await this._pickRecipients(achievementScope(ach)) : null;
      if (!picked) return;
      await store.triggerAchievement(btn.dataset.aid, { targetLabel: targetLabel || picked.names, previewOnly: false, recipients: picked.ids });
      showToast(t('Live.Msg.Fired'), 'success');
      this._renderContent();
    }
  }

  _acceptedByNames(quest) {
    const actors = this.ctx.getActors?.() ?? [];
    const users = this.ctx.getUsers?.() ?? [];
    return quest.acceptedBy.map((entry) => actors.find((a) => a.id === entry.actorId)?.name
      ?? users.find((u) => u.id === entry.userId)?.name ?? '').filter(Boolean).join(', ');
  }

  async _handleThemeAction(btn, body) {
    const store = this.ctx.store;
    const action = btn.dataset.tAction;

    if (action === 'new') {
      const nt = { ...structuredClone(DEFAULT_THEMES[0]), id: uid('theme'), name: t('Theme.New') };
      store.state.themes.push(nt);
      this.selectedThemeId = nt.id;
      await store.saveState();
      this._renderContent();
      return;
    }

    const theme = resolveTheme(store.state.themes, this.selectedThemeId, store.state.activeThemeId);
    body.querySelectorAll('[data-t-field]').forEach((el) => {
      const k = el.dataset.tField;
      theme[k] = el.type === 'number' ? Number(el.value) : el.value;
    });

    if (action === 'pick-audio') {
      const p = await pickMedia('audio');
      if (p) {
        theme.soundUrl = p;
        this._renderContent();
      }
    } else if (action === 'set-default') {
      store.state.activeThemeId = theme.id;
      await store.saveState();
      showToast(t('Theme.DefaultSet', { name: theme.name }), 'success');
      this._renderContent();
    } else if (action === 'save') {
      await store.saveState();
      showToast(t('Theme.Saved'), 'success');
      this._renderContent();
    } else if (action === 'export') {
      navigator.clipboard?.writeText(JSON.stringify(theme, null, 2)).catch(() => {});
      showToast(t('Theme.Copied'), 'success');
    } else if (action === 'test') {
      this.ctx.bannerQueue.enqueue(
        {
          id: 'preview',
          title: t('Theme.Sample.Title'),
          description: t('Theme.Sample.TestDescription'),
          icon: 'fa-solid fa-trophy',
          points: 25,
          themeId: theme.id
        },
        store.state
      );
    } else if (action === 'delete') {
      if (store.state.themes.length <= 1) {
        showToast(t('Theme.KeepOne'), 'warning');
        return;
      }
      store.state.themes = store.state.themes.filter((x) => x.id !== theme.id);
      if (store.state.activeThemeId === theme.id) {
        store.state.activeThemeId = store.state.themes[0].id;
      }
      this.selectedThemeId = store.state.themes[0].id;
      await store.saveState();
      this._renderContent();
    }
  }
}

export class ItemEditorWindow extends BaseManagerWindow {
  static context = null;

  constructor(options = {}) {
    super({
      id: EDITOR_WINDOW_ID,
      title: t('Catalog.EditQuest'),
      width: Math.min(760, window.innerWidth - 40),
      height: Math.min(640, window.innerHeight - 40),
      showFooter: false,
      allowOverflow: true,
      overflowMargin: 20,
      classes: ['la-manager-window', 'la-editor-window'],
      ...options
    });
    this.kind = 'quest';
    this.itemId = null;
    this.editorDirty = false;
  }

  get ctx() {
    return ItemEditorWindow.context ?? AchievementManagerWindow.context;
  }

  get selectedQuestId() {
    return this.kind === 'quest' ? this.itemId : null;
  }

  set selectedQuestId(id) {
    if (this.kind === 'quest') this.itemId = id;
  }

  get selectedAchId() {
    return this.kind === 'achievement' ? this.itemId : null;
  }

  set selectedAchId(id) {
    if (this.kind === 'achievement') this.itemId = id;
  }

  bodyTemplate() {
    return '<div class="la-manager la-editor-shell"></div>';
  }

  _getBodyEl() {
    return this.element?.querySelector('.la-editor-shell') || super._getBodyEl();
  }

  _renderContent() {
    const body = this._getBodyEl();
    const store = this.ctx?.store;
    if (!body || !store) return;

    const state = store.state;
    this.editorDirty = false;
    const isAch = this.kind === 'achievement';
    const baseTitle = t(isAch ? 'Catalog.EditAchievement' : 'Catalog.EditQuest');
    const item = isAch
      ? state.achievements.find((a) => a.id === this.itemId) || null
      : state.quests.find((q) => q.id === this.itemId) || null;
    const titleEl = this.element?.querySelector('.loom-window-title');
    if (titleEl) titleEl.textContent = baseTitle;

    const innerHtml = isAch ? this._renderAchForm(state, item) : this._renderQuestForm(state, item);
    body.innerHTML = `<div class="la-editor-pane la-editor-modal-pane">${innerHtml}</div>`;
    this._bindEvents(body);
  }

  /** Editor da missão, só leitura: "Arco: Ato 1 · etapa 2/5", "Arco: Ato 1" (só agrupar) ou "Fora de arco". */
  _arcInfoText(quest) {
    const { quests, arcs } = this.ctx.store.state;
    const chain = chainOf(quests, quest.id, arcs);
    if (!chain) return t('QuestEditor.NoArc');
    return chain.group
      ? t('QuestEditor.ArcOnly', { title: chain.title })
      : t('QuestEditor.ArcPosition', { title: chain.title, index: chain.index + 1, total: chain.total });
  }

  _renderQuestForm(state, quest) {
    if (!quest) return `<div class="la-card">${t('QuestEditor.SelectOrCreate')}</div>`;

    const partyCtx = this._partyCtx(state);
    const { actors, groupActorType } = partyCtx;
    const nonGroupCandidates = actorCandidates(actors, { excludeType: groupActorType });
    const giverCandidates = [...nonGroupCandidates];
    if (quest.giverActorId && !giverCandidates.some((c) => c.id === quest.giverActorId)) {
      giverCandidates.push({ id: quest.giverActorId, label: quest.giverName || t('QuestEditor.ActorUnavailable'), hint: '', online: false });
    }
    const turnInCandidates = [...nonGroupCandidates];
    if (quest.turnInActorId && !turnInCandidates.some((c) => c.id === quest.turnInActorId)) {
      turnInCandidates.push({ id: quest.turnInActorId, label: quest.turnInName || t('QuestEditor.ActorUnavailable'), hint: '', online: false });
    }
    const questCandidates = this._questCandidates();
    const groupActors = groupActorType ? actors.filter((actor) => actor.type === groupActorType) : [];
    const groupSheetOptions = [
      ['', t('QuestEditor.GroupSheetAuto')],
      ...groupActors.map((actor) => [actor.id, actor.name]),
      ...(quest.groupActorId && !groupActors.some((actor) => actor.id === quest.groupActorId)
        ? [[quest.groupActorId, actors.find((a) => a.id === quest.groupActorId)?.name || t('QuestEditor.ActorUnavailable')]]
        : [])
    ];
    const questMembers = effectiveParticipantIds(quest, partyCtx);
    const partyMode = Boolean(quest.isParty || quest.groupActorId);
    const arcId = arcOf(state.arcs ?? [], quest.id)?.id ?? '';
    const tab = this.questTab || 'general';
    const tabBtn = (key, icon) => `<button type="button" class="la-q-tabs-btn ${tab === key ? 'is-active' : ''}" data-q-tab-btn="${key}"><i class="fa-solid ${icon}" aria-hidden="true"></i> ${t(`QuestEditor.Tab.${key}`)}</button>`;

    return `
      <nav class="la-q-tabs" role="tablist">
        ${tabBtn('general', 'fa-scroll')}${tabBtn('objectives', 'fa-list-check')}${tabBtn('sequence', 'fa-diagram-project')}${tabBtn('rewards', 'fa-gift')}
      </nav>
      <div class="la-q-tab" data-q-tab="general" ${tab === 'general' ? '' : 'hidden'}>
      <div class="la-form-grid">
        <div class="la-field">
          <label>${t('QuestEditor.Title')}</label>
          <input class="la-input" data-q-field="title" value="${escapeHtml(quest.title)}" />
        </div>
        <div class="la-field">
          <label>${t('QuestEditor.Arc')}</label>
          <select class="la-select" data-q-arc>
            <option value="" ${arcId ? '' : 'selected'}>${escapeHtml(t('Arcs.NoArc'))}</option>
            ${(state.arcs ?? []).map((arc) => `<option value="${escapeHtml(arc.id)}" ${arc.id === arcId ? 'selected' : ''}>${escapeHtml(arc.title || arc.id)}</option>`).join('')}
          </select>
        </div>
        <div class="la-field">
          <label>${t('QuestEditor.Category')}</label>
          <select class="la-select" data-q-field="category">
            <option value="main" ${quest.category === 'main' ? 'selected' : ''}>${t('QuestEditor.CategoryMain')}</option>
            <option value="side" ${quest.category === 'side' ? 'selected' : ''}>${t('QuestEditor.CategorySide')}</option>
            <option value="personal" ${quest.category === 'personal' ? 'selected' : ''}>${t('QuestEditor.CategoryPersonal')}</option>
          </select>
        </div>
        <div class="la-field">
          <label>${t('QuestEditor.Status')}</label>
          <select class="la-select" data-q-field="status">
            <option value="available" ${quest.status === 'available' ? 'selected' : ''}>${t('Status.available')}</option>
            <option value="active" ${quest.status === 'active' ? 'selected' : ''}>${t('Status.active')}</option>
            <option value="hidden" ${quest.status === 'hidden' ? 'selected' : ''}>${t('QuestEditor.StatusHidden')}</option>
            <option value="completed" ${quest.status === 'completed' ? 'selected' : ''}>${t('Status.completed')}</option>
            <option value="failed" ${quest.status === 'failed' ? 'selected' : ''}>${t('Status.failed')}</option>
          </select>
        </div>
        <div class="la-field">
          <label>${t('QuestEditor.Icon')}</label>
          <div class="la-input-row">
            <input class="la-input" data-q-field="icon" value="${escapeHtml(quest.icon || 'fa-solid fa-scroll')}" />
            <button type="button" class="la-btn is-sm" data-q-action="pick-icon"><i class="fa-solid fa-folder-open"></i></button>
          </div>
        </div>
        <div class="la-field">
          <label>${t('QuestEditor.Display')}</label>
          <label style="display:flex;align-items:center;gap:6px;text-transform:none;font-weight:400;color:#e2e8f0;padding-top:6px;">
            <input type="checkbox" data-q-field="showWhenCompleted" ${quest.showWhenCompleted ? 'checked' : ''} />
            ${t('QuestEditor.KeepTracked')}
          </label>
          <small>${t('QuestEditor.KeepTrackedHint')}</small>
        </div>
        <div class="la-field is-full">
          <label>${t('QuestEditor.Description')}</label>
          <textarea class="la-textarea" rows="2" data-q-field="description">${escapeHtml(quest.description || '')}</textarea>
        </div>
        <div class="la-field is-full">${t('QuestEditor.Giver')}
          ${chipFieldHtml({ field: 'giverActorId', ids: quest.giverActorId ? [quest.giverActorId] : [], candidates: giverCandidates, multi: false, placeholder: t('QuestEditor.SearchNpc') })}
          <small>${t('QuestEditor.NoGiver')}</small>
        </div>
        <label class="la-quest-checkbox is-full">
          <input type="checkbox" data-q-field="isParty" ${partyMode ? 'checked' : ''}> ${t('QuestEditor.IsParty')}
        </label>
        <label class="la-quest-checkbox is-full" title="${escapeHtml(t('QuestEditor.PerActorHint'))}">
          <input type="checkbox" data-q-field="perActor" ${quest.perActor ? 'checked' : ''}> ${t('QuestEditor.PerActor')}
        </label>
        ${groupActors.length || quest.groupActorId ? `
          <div class="la-field is-full" data-q-party-only ${partyMode ? '' : 'hidden'}>
            <label>${t('QuestEditor.GroupSheet')}</label>
            <select class="la-select" data-q-field="groupActorId">
              ${selectOptions(groupSheetOptions, quest.groupActorId || '')}
            </select>
          </div>
        ` : ''}
        <div class="la-field" data-q-individual-only ${partyMode ? 'hidden' : ''}>${t('QuestEditor.Participants')}
          ${chipFieldHtml({ field: 'actorIds', ids: quest.actorIds ?? [], candidates: nonGroupCandidates, placeholder: t('Recipients.SearchCharacter') })}
          <small>${t('QuestEditor.ParticipantsHint')}</small>
        </div>
        <div class="la-field">${t('QuestEditor.Recipients')}
          ${chipFieldHtml({ field: 'rewardActorIds', ids: quest.rewardActorIds ?? [], candidates: actorCandidates(actors), placeholder: t('Recipients.SearchCharacter') })}
          <small>${t('QuestEditor.RecipientsHint')}</small>
        </div>
        <label class="la-quest-checkbox is-full">
          <input type="checkbox" data-q-field="autoComplete" ${quest.autoComplete ? 'checked' : ''}> ${t('QuestEditor.AutoComplete')}
        </label>
      </div>
      </div>
      <div class="la-q-tab" data-q-tab="sequence" ${tab === 'sequence' ? '' : 'hidden'}>
      <div class="la-input-row" style="justify-content:space-between;margin-top:6px;">
        <strong>${t('QuestEditor.Sequence')}</strong>
        <small>${t('QuestEditor.SequenceHint')}</small>
      </div>
      <div class="la-form-grid">
        <div class="la-field">${t('QuestEditor.Arc')}
          <span class="la-check-note">${escapeHtml(this._arcInfoText(quest))}</span>
        </div>
        <div class="la-field">${t('QuestEditor.NextQuestOnFail')}
          ${chipFieldHtml({ field: 'nextOnFailQuestId', ids: quest.nextOnFailQuestId ? [quest.nextOnFailQuestId] : [], candidates: questCandidates, multi: false, placeholder: t('QuestEditor.SearchQuest') })}
        </div>
        <div class="la-field">${t('QuestEditor.Prereqs')}
          ${chipFieldHtml({ field: 'prereqQuestIds', ids: quest.prereqQuestIds ?? [], candidates: questCandidates, placeholder: t('QuestEditor.SearchQuest') })}
          <small>${t('QuestEditor.PrereqsHint')}</small>
        </div>
        <div class="la-field">${t('QuestEditor.Deadline')}
          <input class="la-input" data-q-field="deadline" value="${escapeHtml(quest.deadline || '')}" placeholder="${escapeHtml(t('QuestEditor.DeadlineHint'))}" />
        </div>
        <div class="la-field">${t('QuestEditor.TurnIn')}
          ${chipFieldHtml({ field: 'turnInActorId', ids: quest.turnInActorId ? [quest.turnInActorId] : [], candidates: turnInCandidates, multi: false, placeholder: t('QuestEditor.SearchNpc') })}
          <small>${t('QuestEditor.TurnInHint')}</small>
        </div>
        <div class="la-field is-full">${t('QuestEditor.CompletionText')}
          <textarea class="la-textarea" rows="2" data-q-field="completionText">${escapeHtml(quest.completionText || '')}</textarea>
        </div>
      </div>
      <div class="la-form-grid">
        ${this._renderDeltaList(state, quest.reputation, 'reputation', t('QuestEditor.Reputation'), t('QuestEditor.ReputationHint'))}
        ${this._renderDeltaList(state, quest.reputationOnFail, 'reputationOnFail', t('QuestEditor.ReputationOnFail'), '')}
      </div>
      </div>
      <div class="la-q-tab" data-q-tab="rewards" ${tab === 'rewards' ? '' : 'hidden'}>
      <div class="la-input-row" style="justify-content:space-between;margin-top:6px;">
        <strong>${t('QuestEditor.RewardChoices')}</strong>
        <small>${t('QuestEditor.RewardChoicesHint')}</small>
      </div>
      <div class="la-reward-drop" data-quest-choice-drop>
        <i class="fa-solid fa-gift" aria-hidden="true"></i>
        ${t('QuestEditor.RewardChoiceDrop')}
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${(quest.rewardChoices || []).map((it, idx) => this._renderChoiceRow(it, idx)).join('')}
      </div>
      </div>
      <div class="la-q-tab" data-q-tab="objectives" ${tab === 'objectives' ? '' : 'hidden'}>
      <div class="la-input-row" style="justify-content:space-between;margin-top:6px;">
        <strong>${t('QuestEditor.Objectives')}</strong>
        <div class="la-input-row">
          ${quest.status === 'active' && quest.requirements?.some((objective) => objectiveProgress(quest, objective, questMembers).current > 0)
            ? `<button type="button" class="la-btn is-sm" data-q-action="reset-progress">${t('QuestEditor.ResetProgress')}</button>` : ''}
          <button type="button" class="la-btn is-sm" data-q-action="add-req">+ ${t('QuestEditor.AddObjective')}</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${(quest.requirements || [])
          .map(
            (r, idx) => `
            <div class="la-req-editor-row" data-req-idx="${idx}">
              <input class="la-input" data-req-field="label" value="${escapeHtml(r.label)}" placeholder="${t('QuestEditor.ObjectivePlaceholder')}" />
              <input class="la-input" type="number" min="0" data-req-field="current" value="${Number(r.current || 0)}" title="${t('QuestEditor.Current')}" />
              <input class="la-input" type="number" min="1" data-req-field="target" value="${Number(r.target || 1)}" title="${t('QuestEditor.Target')}" />
              <label style="font-size:11px;display:flex;align-items:center;gap:3px;">
                <input type="checkbox" data-req-field="hidden" ${r.hidden ? 'checked' : ''} /> ${t('Objective.Hidden')}
              </label>
              <label style="font-size:11px;display:flex;align-items:center;gap:3px;" title="${escapeHtml(t('QuestEditor.OptionalHint'))}">
                <input type="checkbox" data-req-field="optional" ${r.optional ? 'checked' : ''} /> ${t('Objective.Bonus')}
              </label>
              <button type="button" class="la-btn is-sm is-danger" data-q-action="del-req" data-req-idx="${idx}"><i class="fa-solid fa-xmark"></i></button>
              <div class="la-quest-rule-fields">
                <label class="la-field">${t('QuestEditor.ObjectiveType')}
                  <select class="la-select" data-req-field="mode">${selectOptions(Object.entries(OBJECTIVE_MODES), r.mode ?? 'counter')}</select>
                </label>
                <div class="la-quest-roll-fields" ${rollModes.has(r.mode) ? '' : 'hidden'}>
                  ${r.checks?.length > 1 ? `<p class="la-check-note">${t('QuestEditor.AnyCheck')}</p>` : ''}
                  ${r.checks?.length ? r.checks.map((check) => this._renderRollCheck(check)).join('')
                    : r.roll?.label ? `<p class="la-check-note">${t('QuestEditor.LegacyCheck', { label: escapeHtml(r.roll.label) })}</p>`
                      : `<p class="la-check-note">${t('QuestEditor.NeedCheck')}</p>`}
                  <button type="button" class="la-btn is-sm" data-q-action="add-check" data-req-idx="${idx}">+ ${t('QuestEditor.AddCheck')}</button>
                  <label class="la-field">${t('QuestEditor.OnFail')}
                    <select class="la-select" data-req-field="onFail">${selectOptions([
                      ['retry', t('QuestEditor.OnFailRetry')], ['continue', t('QuestEditor.OnFailContinue')], ['failQuest', t('QuestEditor.OnFailQuest')]
                    ], r.onFail || 'retry')}</select>
                    <small>${t('QuestEditor.OnFailHint')}</small>
                  </label>
                </div>
                <div class="la-quest-item-fields" ${itemModes.has(r.mode) ? '' : 'hidden'}>
                  ${this._renderQuestItemPicker(r)}
                </div>
              </div>
            </div>
          `
          )
          .join('')}
      </div>
      </div>
      <div class="la-q-tab" data-q-tab="rewards" ${tab === 'rewards' ? '' : 'hidden'}>
      <div class="la-input-row" style="justify-content:space-between;margin-top:6px;">
        <strong>${t('QuestEditor.StartItems')}</strong>
        <small>${t('QuestEditor.StartItemsHint')}</small>
      </div>
      <div class="la-reward-drop" data-quest-start-item-drop>
        <i class="fa-solid fa-gift" aria-hidden="true"></i>
        ${t('QuestEditor.StartItemDrop')}
      </div>
      <div class="la-reward-search">
        <input class="la-input" type="search" data-start-item-search aria-label="${t('QuestEditor.StartItems')}" placeholder="${t('QuestEditor.StartItemSearchPlaceholder')}">
        <div class="la-reward-results" data-start-item-results hidden></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${(quest.startItems || []).map((it, idx) => this._renderQuestItemRow(it, idx, true)).join('')}
      </div>
      <div class="la-input-row" style="justify-content:space-between;margin-top:6px;">
        <strong>${t('QuestEditor.Rewards')}</strong>
      </div>
      <div class="la-reward-drop" data-quest-reward-drop>
        <i class="fa-solid fa-box-open" aria-hidden="true"></i>
        ${t('QuestEditor.RewardDrop')}
      </div>
      <div class="la-reward-search">
        <input class="la-input" type="search" data-reward-search aria-label="${t('QuestEditor.RewardSearchLabel')}" placeholder="${t('QuestEditor.RewardSearchPlaceholder')}">
        <div class="la-reward-results" data-reward-results hidden></div>
      </div>
      <div class="la-form-grid">
        <div class="la-field">
          <label>${t('QuestEditor.Gold')}</label>
          <input class="la-input" type="number" min="0" data-q-reward="gold" value="${Number(quest.rewards?.gold || 0)}" />
        </div>
        <div class="la-field">
          <label>XP</label>
          <input class="la-input" type="number" min="0" data-q-reward="xp" value="${Number(quest.rewards?.xp || 0)}" />
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${(quest.rewards?.items || []).map((it, idx) => this._renderQuestItemRow(it, idx, false)).join('')}
      </div>
      </div>
      <div class="la-input-row la-q-footer">
        <button type="button" class="la-btn is-danger" data-q-action="delete">${t('QuestEditor.Delete')}</button>
        <div class="la-input-row">
          ${quest.status === 'available' ? `
            <button type="button" class="la-btn is-sm" data-q-action="send" title="${t('QuestEditor.SendHint')}">${t('QuestEditor.Send')}</button>
            <button type="button" class="la-btn is-sm" data-q-action="assign" title="${t('QuestEditor.AssignHint')}">${t('QuestEditor.Assign')}</button>` : ''}
          <button type="button" class="la-btn is-primary" data-q-action="save">${t('Manager.SaveChanges')}</button>
        </div>
      </div>
    `;
  }

  _renderAchForm(state, ach) {
    if (!ach) return `<p class="la-editor-empty">${t('Achievement.SelectOrCreate')}</p>`;

    const link = ach.link || { type: 'manual', questIds: [], reqId: '' };
    const linkQuestIds = achievementQuestIds(link);
    const linkedQuest = state.quests.find((q) => q.id === linkQuestIds[0]);
    const { folders } = folderNames(state.achievements);
    const previewHtml = buildBannerElement(ach, resolveTheme(state.themes, ach.themeId, state.activeThemeId)).outerHTML;

    return `
      <div class="la-preview-box">${previewHtml}</div>
      <div class="la-form-grid">
        <div class="la-field">
          <label>${t('Achievement.Title')}</label>
          <input class="la-input" data-a-field="title" value="${escapeHtml(ach.title)}" />
        </div>
        <div class="la-field">
          <label>${t('Catalog.Folder')}</label>
          <input class="la-input" data-a-field="folder" list="la-ach-folders" value="${escapeHtml(ach.folder || '')}" placeholder="${t('Catalog.FolderPlaceholder')}" />
          <datalist id="la-ach-folders">
            ${folders.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}
          </datalist>
        </div>
        <div class="la-field">
          <label>${t('Achievement.Kicker')}</label>
          <input class="la-input" data-a-field="kicker" value="${escapeHtml(ach.kicker || '')}" placeholder="${t('Achievement.InheritTheme')}" />
        </div>
        <div class="la-field">
          <label>${t('Achievement.Icon')}</label>
          <div class="la-input-row">
            <input class="la-input" data-a-field="icon" value="${escapeHtml(ach.icon || 'fa-solid fa-trophy')}" />
            <button type="button" class="la-btn is-sm" data-a-action="pick-icon"><i class="fa-solid fa-folder-open"></i></button>
          </div>
        </div>
        <div class="la-field">
          <label>${t('Achievement.PointsLabel')}</label>
          <input class="la-input" type="number" min="0" data-a-field="points" value="${Number(ach.points || 10)}" />
        </div>
        <div class="la-field">
          <label>${t('Achievement.Theme')}</label>
          <select class="la-select" data-a-field="themeId">
            <option value="">${t('Achievement.TableDefault')}</option>
            ${state.themes.map((th) => `<option value="${th.id}" ${ach.themeId === th.id ? 'selected' : ''}>${escapeHtml(th.name)}</option>`).join('')}
          </select>
        </div>
        <div class="la-field">
          <label>${t('Achievement.Audio')}</label>
          <div class="la-input-row">
            <input class="la-input" data-a-field="soundUrl" value="${escapeHtml(ach.soundUrl || '')}" placeholder="${t('Achievement.InheritTheme')}" />
            <button type="button" class="la-btn is-sm" data-a-action="pick-audio"><i class="fa-solid fa-volume-high"></i></button>
          </div>
        </div>
        <div class="la-field is-full">
          <label>${t('QuestLog.Description')}</label>
          <textarea class="la-textarea" rows="2" data-a-field="description">${escapeHtml(ach.description || '')}</textarea>
        </div>
        <div class="la-field">
          <label>${t('Achievement.Scope')}</label>
          <select class="la-select" data-a-field="scope">
            <option value="player" ${achievementScope(ach) === 'player' ? 'selected' : ''}>${t('Achievement.ScopePlayer')}</option>
            <option value="character" ${achievementScope(ach) === 'character' ? 'selected' : ''}>${t('Achievement.ScopeCharacter')}</option>
          </select>
        </div>
        <div class="la-field">
          <label>${t('Achievement.Trigger')}</label>
          <select class="la-select" data-a-field="linkType">
            <option value="manual" ${link.type === 'manual' ? 'selected' : ''}>${t('Achievement.TriggerManual')}</option>
            <option value="quest" ${link.type === 'quest' ? 'selected' : ''}>${t('Achievement.TriggerQuest')}</option>
            <option value="requirement" ${link.type === 'requirement' ? 'selected' : ''}>${t('Achievement.TriggerObjective')}</option>
          </select>
        </div>
        ${
          link.type !== 'manual'
            ? `
          <div class="la-field">
            <label>${t('Achievement.LinkedQuest')}</label>
            <select class="la-select" data-a-field="linkQuestIds" ${link.type === 'quest' ? 'multiple size="5"' : ''}>
              ${link.type === 'quest' ? '' : `<option value="">-- ${t('Check.Select')} --</option>`}
              ${state.quests.map((q) => `<option value="${q.id}" ${linkQuestIds.includes(q.id) ? 'selected' : ''}>${escapeHtml(q.title)}</option>`).join('')}
            </select>
            ${link.type === 'quest' ? `<small style="opacity:.7;">${t('Achievement.LinkedQuestsHint')}</small>` : ''}
          </div>
        `
            : ''
        }
        ${
          link.type === 'requirement' && linkedQuest
            ? `
          <div class="la-field is-full">
            <label>${t('Achievement.LinkedObjective')}</label>
            <select class="la-select" data-a-field="linkReqId">
              <option value="">-- ${t('Check.Select')} --</option>
              ${(linkedQuest.requirements || []).map((r) => `<option value="${r.id}" ${link.reqId === r.id ? 'selected' : ''}>${escapeHtml(r.label)}</option>`).join('')}
            </select>
          </div>
        `
            : ''
        }
      </div>
      <div class="la-input-row" style="justify-content:space-between;margin-top:10px;">
        <button type="button" class="la-btn is-danger" data-a-action="delete">${t('Manager.Delete')}</button>
        <div class="la-input-row">
          <button type="button" class="la-btn" data-a-action="preview">${t('Achievement.Preview')}</button>
          <button type="button" class="la-btn" data-a-action="fire">${t('Achievement.Fire')}</button>
          <button type="button" class="la-btn is-primary" data-a-action="save">${t('Manager.Save')}</button>
        </div>
      </div>
    `;
  }

  _rewardIcon(icon) {
    return icon ? `<img class="la-reward-icon" src="${escapeHtml(icon)}" alt="">`
      : '<i class="fa-solid fa-box-open la-reward-icon" aria-hidden="true"></i>';
  }

  /** Lista de reputação (`reputation` ou `reputationOnFail`): facção + quantidade, com +/− livres. */
  _renderDeltaList(state, list = [], key, label, hint) {
    const factions = state.factions ?? [];
    if (!factions.length) return `<div class="la-field">${label}<small>${t('QuestEditor.NoFactions')}</small></div>`;
    return `
      <div class="la-field">${label}
        ${(list ?? []).map((delta, idx) => `
          <div class="la-input-row la-rep-row-edit" data-rep-list="${key}" data-rep-idx="${idx}">
            <select class="la-select" data-rep-field="factionId">${selectOptions(factions.map((f) => [f.id, f.name]), delta.factionId)}</select>
            <input class="la-input" type="number" min="-100" max="100" data-rep-field="amount" value="${Number(delta.amount) || 0}" />
            <button type="button" class="la-btn is-sm is-danger" data-q-action="del-rep" data-rep-list="${key}" data-rep-idx="${idx}" aria-label="${escapeHtml(t('QuestEditor.RemoveReward'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
          </div>`).join('')}
        <button type="button" class="la-btn is-sm" data-q-action="add-rep" data-rep-list="${key}">+ ${t('QuestEditor.AddReputation')}</button>
        ${hint ? `<small>${escapeHtml(hint)}</small>` : ''}
      </div>`;
  }

  /** Item de escolha de recompensa: só ícone, nome e remover (a quantidade é sempre 1). */
  _renderChoiceRow(it, idx) {
    return `
      <div class="la-reward-editor-row la-input-row" data-choice-idx="${idx}">
        ${this._rewardIcon(it.icon)}
        <div class="la-reward-name"><strong>${escapeHtml(it.name || t('QuestEditor.UnlinkedItem'))}</strong></div>
        <button type="button" class="la-btn is-sm is-danger" data-q-action="del-choice" data-choice-idx="${idx}" aria-label="${escapeHtml(t('QuestEditor.RemoveReward'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>`;
  }

  _renderQuestItemRow(it, idx, isStart = false) {
    const cls = isStart ? 'la-reward-editor-row la-start-item-editor-row la-input-row' : 'la-reward-editor-row la-input-row';
    const idxAttr = isStart ? `data-start-item-idx="${idx}"` : `data-reward-idx="${idx}"`;
    const fieldAttr = isStart ? 'data-si-field="quantity"' : 'data-rw-field="quantity"';
    const action = isStart ? 'del-start-item' : 'del-reward';
    const fallbackName = isStart ? t('QuestEditor.LegacyReward') : t('QuestEditor.UnlinkedItem');
    return `
      <div class="${cls}" ${idxAttr}>
        ${this._rewardIcon(it.icon)}
        <div class="la-reward-name">
          <strong>${escapeHtml(it.name || fallbackName)}</strong>
          ${!isStart && !it.source ? `<small>${t('QuestEditor.LegacyReward')}</small>` : ''}
        </div>
        <label class="la-field">${t('QuestEditor.Qty')}
          <input class="la-input" type="number" min="1" max="99" ${fieldAttr} aria-label="${t('QuestEditor.QtyLabel')}" value="${Number(it.quantity || 1)}">
        </label>
        <button type="button" class="la-btn is-sm is-danger" data-q-action="${action}" ${idxAttr} aria-label="${t('QuestEditor.RemoveReward')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>`;
  }

  _searchTableItems(input, resultsSelector, actionName) {
    const results = input.closest('.la-reward-search').querySelector(resultsSelector);
    const term = foldText(input.value.trim());
    results.hidden = !term;
    if (!term) return;
    const items = (this.ctx.getItems?.() ?? [])
      .filter((item) => !item.actorId && foldText(item.name).includes(term)).slice(0, 8);
    results.innerHTML = items.length ? items.map((item) => `
      <button class="la-list-item" type="button" data-q-action="${actionName}" data-item-id="${escapeHtml(item.id)}">
        ${this._rewardIcon(item.imgUrl ?? item.img ?? item.icon)}
        <span>${escapeHtml(item.name)}</span>
      </button>`).join('') : `<small>${t('QuestEditor.NoItemFound')}</small>`;
  }

  _renderQuestItemPicker(objective) {
    const items = (this.ctx.getItems?.() ?? []).filter(isQuestItem)
      .map((item) => [questItemKey(item), item.name])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    if (!items.length) return `<p class="la-check-note">${t('QuestEditor.NoQuestItems')}</p>`;
    const known = items.some(([key]) => key === objective.itemKey);
    return `
      <label class="la-field">${t('QuestEditor.QuestItem')}
        <select class="la-select" data-req-field="itemKey">
          <option value="">${t('QuestEditor.PickQuestItem')}</option>
          ${!known && objective.itemKey ? `<option value="${escapeHtml(objective.itemKey)}" selected>${t('QuestEditor.MissingQuestItem')}</option>` : ''}
          ${items.map(([key, name]) => `<option value="${escapeHtml(key)}" ${key === objective.itemKey ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}
        </select>
      </label>
      <p class="la-check-note">${t(objective.mode === 'use-item' ? 'QuestEditor.UseItemHint' : 'QuestEditor.QuestItemHint')}</p>`;
  }

  _renderRollCheck(check) {
    const isVampire = check.systemId === 'wod5e';
    const traits = checkTraits(check.systemId, check.kind);
    const traitOptions = (selected) => isVampire
      ? [['attributes', t('Check.Attributes')], ['skills', t('Check.Skills')]].map(([category, label]) =>
        `<optgroup label="${label}">${selectOptions(traits.filter(([id]) => id.startsWith(`${category}.`)), selected)}</optgroup>`).join('')
      : selectOptions(traits, selected);
    return `
      <div class="la-roll-check" data-roll-check="${escapeHtml(check.id)}">
        <label class="la-field">${t('Check.System')}
          <select class="la-select" data-roll-field="systemId">${selectOptions(Object.entries(QUEST_SYSTEMS), check.systemId)}</select>
        </label>
        ${isVampire ? '' : `
          <label class="la-field">${t('Check.Kind')}
            <select class="la-select" data-roll-field="kind">${selectOptions([['skill', t('Check.Skill')], ['ability', t('Check.Ability')]], check.kind)}</select>
          </label>`}
        <label class="la-field">${isVampire ? t('Check.FirstTrait') : check.kind === 'ability' ? t('Check.Ability') : t('Check.Skill')}
          <select class="la-select" data-roll-field="trait"><option value="">${t('Check.Select')}</option>${traitOptions(check.trait)}</select>
        </label>
        ${isVampire ? `
          <label class="la-field">${t('Check.SecondTrait')}
            <select class="la-select" data-roll-field="extraTrait"><option value="">${t('Check.Optional')}</option>${traitOptions(check.extraTrait)}</select>
          </label>` : ''}
        <label class="la-field">${isVampire ? t('Check.Difficulty') : t('Check.DC')}
          <input class="la-input" type="number" min="1" step="1" data-roll-field="threshold" value="${Number(check.threshold) || (isVampire ? 3 : 15)}">
        </label>
        <button type="button" class="la-btn is-sm is-danger" data-q-action="del-check" aria-label="${t('Check.Remove')}">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>`;
  }

  _readRollCheck(row) {
    const field = (name) => row.querySelector(`[data-roll-field="${name}"]`)?.value ?? '';
    return {
      id: row.dataset.rollCheck,
      systemId: field('systemId'),
      kind: field('kind') || 'pool',
      trait: field('trait'),
      extraTrait: field('extraTrait'),
      threshold: Number(field('threshold'))
    };
  }

  _bindEvents(body) {
    const store = this.ctx.store;
    const state = store.state;

    const dropZone = (target) => target.closest('[data-quest-reward-drop], [data-quest-start-item-drop], [data-quest-choice-drop]');

    body.ondragover = (ev) => {
      const zone = dropZone(ev.target);
      if (!zone || !store.isGM()) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      zone.classList.add('is-drag-over');
    };
    body.ondragleave = (ev) => {
      const zone = dropZone(ev.target);
      if (zone && !zone.contains(ev.relatedTarget)) zone.classList.remove('is-drag-over');
    };
    body.ondrop = async (ev) => {
      const zone = dropZone(ev.target);
      if (!zone || !store.isGM()) return;
      ev.preventDefault();
      ev.stopPropagation();
      zone.classList.remove('is-drag-over');
      const reference = droppedRewardReference(ev.dataTransfer);
      if (!reference) return showToast(t('Manager.Msg.DropItem'), 'warning');
      const listKey = zone.hasAttribute('data-quest-start-item-drop') ? 'startItems'
        : zone.hasAttribute('data-quest-choice-drop') ? 'rewardChoices' : 'rewards';
      try {
        await this._appendQuestItem(body, reference, listKey);
      } catch (error) {
        showToast(error.message || t('Manager.Msg.DropFailed'), 'error');
      }
    };

    body.onclick = async (ev) => {
      if (handleChipClick(ev, () => this._chipCandidates(ev.target))) {
        this.editorDirty = true;
        return;
      }
      const tabBtn = ev.target.closest('[data-q-tab-btn]');
      if (tabBtn) {
        // Só alterna a visibilidade: os campos das outras abas continuam no DOM e são salvos juntos.
        this.questTab = tabBtn.dataset.qTabBtn;
        body.querySelectorAll('[data-q-tab-btn]').forEach((b) => b.classList.toggle('is-active', b === tabBtn));
        body.querySelectorAll('[data-q-tab]').forEach((panel) => { panel.hidden = panel.dataset.qTab !== this.questTab; });
        return;
      }
      const qBtn = ev.target.closest('[data-q-action]');
      if (qBtn) {
        try {
          await this._handleQuestAction(qBtn, body);
        } catch (error) {
          showToast(error.message || t('Manager.Msg.QuestSaveFailed'), 'error');
        }
        return;
      }
      const aBtn = ev.target.closest('[data-a-action]');
      if (aBtn) {
        try {
          await this._handleAchAction(aBtn, body);
        } catch (error) {
          showToast(error.message || t('Manager.Msg.AchievementUpdateFailed'), 'error');
        }
      }
    };

    body.oninput = (ev) => {
      if (handleChipInput(ev, () => this._chipCandidates(ev.target))) return;
      if (ev.target.matches('[data-reward-search]')) {
        this._searchTableItems(ev.target, '[data-reward-results]', 'use-reward-item');
        return;
      }
      if (ev.target.matches('[data-start-item-search]')) {
        this._searchTableItems(ev.target, '[data-start-item-results]', 'use-start-item');
        return;
      }
      this.editorDirty = true;
      if (this.kind === 'achievement' && ev.target.closest('[data-a-field]')) {
        this._refreshAchPreview(body, state);
      }
    };

    body.onchange = (ev) => {
      if (ev.target.closest('[data-q-field], [data-q-arc], [data-req-field], [data-q-reward], [data-rw-field], [data-si-field], [data-a-field]')) {
        this.editorDirty = true;
      }
      if (ev.target.matches('[data-q-field="isParty"]')) {
        const checked = ev.target.checked;
        const partyEl = body.querySelector('[data-q-party-only]');
        if (partyEl) partyEl.hidden = !checked;
        const indEl = body.querySelector('[data-q-individual-only]');
        if (indEl) indEl.hidden = checked;
        if (!checked) {
          const groupSel = body.querySelector('[data-q-field="groupActorId"]');
          if (groupSel) groupSel.value = '';
        }
      }
      if (ev.target.matches('[data-roll-field="systemId"], [data-roll-field="kind"]')) {
        const row = ev.target.closest('[data-roll-check]');
        const check = this._readRollCheck(row);
        const switchedSystem = ev.target.dataset.rollField === 'systemId';
        row.outerHTML = this._renderRollCheck({
          ...check,
          kind: check.systemId === 'wod5e' ? 'pool' : switchedSystem ? 'skill' : check.kind,
          trait: '', extraTrait: '',
          threshold: switchedSystem ? check.systemId === 'wod5e' ? 3 : 15 : check.threshold
        });
        this.editorDirty = true;
      }
      if (ev.target.matches('[data-req-field="mode"]')) {
        const row = ev.target.closest('.la-req-editor-row');
        row.querySelector('.la-quest-roll-fields').hidden = !rollModes.has(ev.target.value);
        row.querySelector('.la-quest-item-fields').hidden = !itemModes.has(ev.target.value);
      }
      if (this.kind === 'achievement') {
        const field = ev.target.closest('[data-a-field]');
        if (field && ['linkType', 'linkQuestId', 'linkQuestIds'].includes(field.dataset.aField)) {
          this._syncAchFromDom(body);
          this._renderContent();
          this.editorDirty = true;
        } else if (field) {
          this._refreshAchPreview(body, state);
        }
      }
    };
  }

  _refreshAchPreview(body, state) {
    const previewBox = body.querySelector('.la-preview-box');
    const saved = state.achievements.find((x) => x.id === this.selectedAchId);
    if (!previewBox || !saved) return;
    const draft = this._readAchFields(body, structuredClone(saved));
    previewBox.innerHTML = buildBannerElement(
      draft,
      resolveTheme(state.themes, draft.themeId, state.activeThemeId)
    ).outerHTML;
  }

  _readAchFields(body, ach) {
    ach.link = ach.link || { type: 'manual', questId: '', reqId: '' };
    body.querySelectorAll('[data-a-field]').forEach((el) => {
      const k = el.dataset.aField;
      if (k === 'linkType') ach.link.type = el.value;
      else if (k === 'linkQuestIds') ach.link.questIds = [...el.selectedOptions].map((option) => option.value).filter(Boolean);
      else if (k === 'linkReqId') ach.link.reqId = el.value;
      else ach[k] = el.type === 'number' ? Number(el.value) : el.value;
    });
    return ach;
  }

  _rerenderPreservingScroll(body, dirty = true) {
    const scrollTop = body.querySelector('.la-editor-pane')?.scrollTop ?? 0;
    this._renderContent();
    const pane = body.querySelector('.la-editor-pane');
    if (pane) pane.scrollTop = scrollTop;
    this.editorDirty = dirty;
  }

  _syncQuestFromDom(body) {
    const saved = this.ctx.store.state.quests.find((x) => x.id === this.selectedQuestId);
    if (!saved) return null;
    const q = structuredClone(saved);
    body.querySelectorAll('[data-q-field]').forEach((el) => {
      const k = el.dataset.qField;
      q[k] = el.multiple ? [...el.selectedOptions].map((option) => option.value)
        : el.type === 'checkbox' ? el.checked : el.value;
    });
    if (!q.isParty) q.groupActorId = '';
    body.querySelectorAll('[data-chip-field]').forEach((el) => {
      q[el.dataset.chipField] = chipValue(el);
    });
    const giverActor = (this.ctx.getActors?.() ?? []).find((actor) => actor.id === q.giverActorId);
    q.giverName = q.giverActorId ? (giverActor?.name ?? (q.giverActorId === saved.giverActorId ? saved.giverName : '')) : '';
    const turnInActor = (this.ctx.getActors?.() ?? []).find((actor) => actor.id === q.turnInActorId);
    q.turnInName = q.turnInActorId ? (turnInActor?.name ?? (q.turnInActorId === saved.turnInActorId ? saved.turnInName : '')) : '';
    body.querySelectorAll('.la-req-editor-row').forEach((row) => {
      const idx = Number(row.dataset.reqIdx);
      const req = q.requirements?.[idx];
      if (!req) return;
      row.querySelectorAll('[data-req-field]').forEach((el) => {
        const k = el.dataset.reqField;
        req[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
      });
      if (saved.requirements?.[idx]?.mode && saved.requirements[idx].mode !== req.mode) {
        req.contributors = [];
        req.manualComplete = false;
      }
      if (rollModes.has(req.mode)) {
        req.checks = [...row.querySelectorAll('[data-roll-check]')].map((check) => this._readRollCheck(check));
      }
    });
    for (const key of ['reputation', 'reputationOnFail']) {
      q[key] = [...body.querySelectorAll(`.la-rep-row-edit[data-rep-list="${key}"]`)].map((row) => ({
        factionId: row.querySelector('[data-rep-field="factionId"]').value,
        amount: Number(row.querySelector('[data-rep-field="amount"]').value) || 0
      })).filter((delta) => delta.factionId && delta.amount);
    }
    body.querySelectorAll('[data-q-reward]').forEach((el) => {
      q.rewards = q.rewards || { gold: 0, xp: 0, items: [] };
      q.rewards[el.dataset.qReward] = Number(el.value || 0);
    });
    [
      ['.la-reward-editor-row[data-reward-idx]', 'rewardIdx', q.rewards?.items, '[data-rw-field="quantity"]', 'reward'],
      ['.la-start-item-editor-row', 'startItemIdx', q.startItems, '[data-si-field="quantity"]', 'start']
    ].forEach(([sel, idxKey, list, qtySel, idPrefix]) => {
      body.querySelectorAll(sel).forEach((row) => {
        const it = list?.[Number(row.dataset[idxKey])];
        if (!it) return;
        it.quantity = Number(row.querySelector(qtySel).value);
        if (it.source) it.id ??= uid(idPrefix);
      });
    });
    return q;
  }

  async _appendQuestItem(body, reference, listKey = 'rewards', selectedItem = null, questId = this.selectedQuestId) {
    const item = selectedItem ?? await resolveRewardItem(this.ctx.store.api, reference);
    if (!body.isConnected || this.kind !== 'quest' || this.selectedQuestId !== questId) return;
    const quest = this._syncQuestFromDom(body);
    if (!quest) return;
    let list;
    let idPrefix;
    if (listKey === 'startItems') {
      quest.startItems ??= [];
      list = quest.startItems;
      idPrefix = 'start';
    } else if (listKey === 'rewardChoices') {
      quest.rewardChoices ??= [];
      list = quest.rewardChoices;
      idPrefix = 'choice';
    } else {
      quest.rewards ??= { gold: 0, xp: 0 };
      quest.rewards.items ??= [];
      list = quest.rewards.items;
      idPrefix = 'reward';
    }
    list.push({
      id: uid(idPrefix), source: reference, name: item.name, icon: item.imgUrl ?? item.img ?? item.icon ?? '', quantity: 1
    });
    const quests = this.ctx.store.state.quests;
    const index = quests.findIndex((entry) => entry.id === questId);
    if (index < 0) return;
    quests[index] = quest;
    this._rerenderPreservingScroll(body, true);
    return true;
  }

  async _handleQuestAction(btn, body) {
    const store = this.ctx.store;
    if (!store.isGM()) return;
    const action = btn.dataset.qAction;

    if (action === 'use-reward-item' || action === 'use-start-item') {
      await this._appendQuestItem(body, btn.dataset.itemId, action === 'use-start-item' ? 'startItems' : 'rewards');
      return;
    }

    if (action === 'send' || action === 'assign') {
      await this._offerQuest(action, body);
      return;
    }

    const q = this._syncQuestFromDom(body);
    if (!q) return;
    const index = store.state.quests.findIndex((quest) => quest.id === q.id);
    const original = store.state.quests[index];
    if (!['save', 'delete', 'reset-progress'].includes(action)) store.state.quests[index] = q;

    if (action === 'add-rep') {
      q[btn.dataset.repList] = [...(q[btn.dataset.repList] ?? []), { factionId: store.state.factions[0]?.id ?? '', amount: 10 }];
      this._rerenderPreservingScroll(body, true);
      return;
    }
    if (action === 'del-rep') {
      q[btn.dataset.repList].splice(Number(btn.dataset.repIdx), 1);
      this._rerenderPreservingScroll(body, true);
      return;
    }
    if (action === 'del-choice') {
      q.rewardChoices.splice(Number(btn.dataset.choiceIdx), 1);
      this._rerenderPreservingScroll(body, true);
      return;
    }

    if (action === 'pick-icon') {
      const p = await pickMedia('image');
      if (p) {
        q.icon = p;
        this._rerenderPreservingScroll(body, true);
      }
    } else if (action === 'del-reward') {
      q.rewards?.items?.splice(Number(btn.dataset.rewardIdx), 1);
      this._rerenderPreservingScroll(body, true);
    } else if (action === 'del-start-item') {
      q.startItems?.splice(Number(btn.dataset.startItemIdx), 1);
      this._rerenderPreservingScroll(body, true);
    } else if (action === 'add-check' || action === 'del-check') {
      const req = q.requirements?.[Number(btn.closest('[data-req-idx]')?.dataset.reqIdx)];
      if (!req) return;
      req.checks ??= [];
      if (action === 'add-check') {
        const systemId = questSystemId(this.ctx.getSystemId?.()) || 'srd5e';
        req.checks.push({
          id: uid('check'), systemId, kind: systemId === 'wod5e' ? 'pool' : 'skill',
          trait: '', extraTrait: '', threshold: systemId === 'wod5e' ? 3 : 15
        });
        delete req.roll;
      } else {
        const id = btn.closest('[data-roll-check]')?.dataset.rollCheck;
        req.checks = req.checks.filter((check) => check.id !== id);
      }
      this._rerenderPreservingScroll(body, true);
    } else if (action === 'add-req') {
      q.requirements = q.requirements || [];
      q.requirements.push({ id: uid('req'), label: t('QuestEditor.NewObjective'), current: 0, target: 1, hidden: false });
      this._rerenderPreservingScroll(body, true);
    } else if (action === 'del-req') {
      q.requirements.splice(Number(btn.dataset.reqIdx), 1);
      this._rerenderPreservingScroll(body, true);
    } else if (action === 'reset-progress') {
      if (original.status !== 'active') return;
      const confirmed = await showConfirm(t('QuestEditor.ResetProgress'), t('QuestEditor.ResetConfirm'));
      if (!confirmed) return;
      const current = store.state.quests.find((quest) => quest.id === q.id);
      if (!current || current.status !== 'active') return;
      const previousObjectives = structuredClone(current.requirements);
      const previousUnlocked = { ...store.state.unlocked };
      resetQuestProgress(current);
      store.relockAutoAchievements(current);
      try {
        await store.saveState();
      } catch (error) {
        current.requirements = previousObjectives;
        store.state.unlocked = previousUnlocked;
        throw error;
      }
      if (this.kind === 'quest' && this.selectedQuestId === q.id) {
        this.editorDirty = false;
        this._renderContent();
      }
      rerenderManager();
    } else if (action === 'save') {
      const members = effectiveParticipantIds(q, this._partyCtx(store.state));
      for (const objective of q.requirements ?? []) {
        if ((wholeGroupModes.has(objective.mode) && !members.length)
          || (groupModes.has(objective.mode) && !wholeGroupModes.has(objective.mode)
            && members.length && objectiveProgress(q, objective, members).target > members.length)) {
          throw new Error(t('QuestEditor.Error.NotEnoughParticipants'));
        }
        if (itemModes.has(objective.mode) && !objective.itemKey) throw new Error(t('QuestEditor.Error.NeedQuestItem'));
        if (rollModes.has(objective.mode)) {
          const checks = objective.checks ?? [];
          if (!checks.length && !objective.roll?.label) throw new Error(t('QuestEditor.Error.NeedCheck'));
          if (checks.some((check) => !questSystemId(check.systemId) || !check.trait || check.trait === check.extraTrait
            || !Number.isInteger(check.threshold) || check.threshold < 1)) {
            throw new Error(t('QuestEditor.Error.BadCheck'));
          }
        }
      }
      const resolveItemList = async (items, originalItems) => {
        for (const entry of (items ?? []).filter((x) => x.source)) {
          if (!Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 99) {
            throw new Error(t('QuestEditor.Error.BadQuantity'));
          }
          if (!originalItems?.some((item) => item.id === entry.id && item.source === entry.source && item.name)) {
            const item = await resolveRewardItem(store.api, entry.source);
            entry.name = item.name;
            entry.icon = item.imgUrl ?? item.img ?? entry.icon;
          }
        }
      };
      if ([q.nextOnFailQuestId, ...(q.prereqQuestIds ?? [])].includes(q.id)) {
        throw new Error(t('QuestEditor.Error.SelfChain'));
      }
      await resolveItemList(q.rewards?.items, original.rewards?.items);
      await resolveItemList(q.startItems, original.startItems);
      if (original.status === 'completed' && q.status === 'active') resetQuestProgress(q);
      if (q.status === 'available' && original.status !== 'available') {
        q.offerId = uid('offer');
        q.acceptedBy = [];
        q.actorStates = {};
        resetQuestProgress(q);
        store.state.itemGrants = clearStartItemGrants(store.state.itemGrants, q.id);
      }
      const complete = q.status === 'completed' || (q.status === 'active' && q.autoComplete
        && q.requirements?.length && q.requirements.every((objective) => objectiveProgress(q, objective, members).done));
      if (q.status === 'completed' && original.status !== 'completed') q.status = original.status;
      store.state.quests[index] = q;
      store.relockAutoAchievements(q);
      await store.saveState();
      // Aba Geral: arco escolhido. Mudou → entra no fim do arco novo (saveState já gravou a missão).
      const arcChoice = body.querySelector('[data-q-arc]')?.value ?? '';
      if (arcChoice !== (arcOf(store.state.arcs, q.id)?.id ?? '')) await store.moveQuestToArc(q.id, arcChoice || null);
      if (complete) await store.completeQuest(q.id);
      else await store.checkAutoTriggersForQuest(q);
      if (q.status === 'failed' && original.status !== 'failed') await store.advanceQuestChain(q.id, 'failed');
      if (q.status === 'active' && q.startItems?.length) {
        await store.deliverQuestStartItems(q.id).catch((error) => console.error('[loom-achievement] Falha ao entregar itens iniciais:', error));
      }
      showToast(t('QuestEditor.Saved'), 'success');
      this.editorDirty = false;
      this._renderContent();
      rerenderManager();
    } else if (action === 'delete') {
      const ok = await showConfirm(t('QuestEditor.Delete'), t('QuestEditor.DeleteConfirm', { title: q.title }));
      if (!ok) return;
      store.state.quests = store.state.quests.filter((x) => x.id !== q.id);
      await store.saveState();
      this.editorDirty = false;
      this.close?.();
      rerenderManager();
    }
  }

  /** Enviar (cada jogador dono do personagem recebe a janela) ou Atribuir (aceita direto), para personagens escolhidos. */
  async _offerQuest(action, body = null) {
    const store = this.ctx.store;
    const quest = store.state.quests.find((entry) => entry.id === this.selectedQuestId);
    if (quest?.status !== 'available') {
      showToast(t('QuestEditor.OfferNeedsAvailable'), 'warning');
      return;
    }
    const isPartyEl = body?.querySelector('[data-q-field="isParty"]');
    const groupActorId = isPartyEl
      ? (isPartyEl.checked ? (body.querySelector('[data-q-field="groupActorId"]')?.value || '') : '')
      : (quest.groupActorId || '');
    const send = action === 'send';
    const picked = await this._pickRecipients('character', {
      title: t(send ? 'QuestEditor.SendTitle' : 'QuestEditor.AssignTitle'),
      fire: t(send ? 'QuestEditor.SendFire' : 'QuestEditor.AssignFire'),
      groupActorId,
      includeAllCharacters: true
    });
    if (!picked) return;
    if (send) {
      await this.ctx.sendQuestOffer(quest, picked.ids);
      showToast(t('QuestEditor.Sent', { n: picked.ids.length }), 'success');
      return;
    }
    const assigned = await store.assignQuest(quest.id, picked.ids);
    showToast(assigned ? t('QuestEditor.Assigned', { n: assigned }) : t('QuestEditor.AssignNone'), assigned ? 'success' : 'warning');
    this.editorDirty = false;
    this._renderContent();
    rerenderManager();
  }

  _syncAchFromDom(body) {
    const ach = this.ctx.store.state.achievements.find((x) => x.id === this.selectedAchId);
    if (!ach) return null;
    return this._readAchFields(body, ach);
  }

  async _handleAchAction(btn, body) {
    const store = this.ctx.store;
    if (!store.isGM()) return;
    const action = btn.dataset.aAction;
    const ach = this._syncAchFromDom(body);
    if (!ach) return;

    if (action === 'pick-icon') {
      const p = await pickMedia('image');
      if (p) {
        ach.icon = p;
        this._rerenderPreservingScroll(body, true);
      }
    } else if (action === 'pick-audio') {
      const p = await pickMedia('audio');
      if (p) {
        ach.soundUrl = p;
        this._rerenderPreservingScroll(body, true);
      }
    } else if (action === 'save') {
      ach.folder = (ach.folder || '').trim();
      const link = ach.link;
      const linkedQuests = link.type !== 'manual'
        ? achievementQuestIds(link).map((id) => store.state.quests.find((quest) => quest.id === id)).filter(Boolean)
        : [];
      if (link.type !== 'manual' && !linkedQuests.length) throw new Error(t('Achievement.Error.NeedQuest'));
      if (link.type === 'requirement' && !linkedQuests[0]?.requirements?.some((objective) => objective.id === link.reqId)) {
        throw new Error(t('Achievement.Error.NeedObjective'));
      }
      await store.saveState();
      for (const quest of linkedQuests) await store.checkAutoTriggersForQuest(quest);
      showToast(t('Achievement.Saved'), 'success');
      this.editorDirty = false;
      this._renderContent();
      rerenderManager();
    } else if (action === 'preview') {
      await store.triggerAchievement(ach.id, { previewOnly: true });
    } else if (action === 'fire') {
      const picked = await this._pickRecipients(achievementScope(ach));
      if (!picked) return;
      ach.folder = (ach.folder || '').trim();
      await store.saveState();
      await store.triggerAchievement(ach.id, { targetLabel: picked.names, previewOnly: false, recipients: picked.ids });
      showToast(t('Live.Msg.Fired'), 'success');
      this.editorDirty = false;
      this._renderContent();
      rerenderManager();
    } else if (action === 'delete') {
      const ok = await showConfirm(t('Achievement.Delete'), t('Achievement.DeleteConfirm', { title: ach.title }));
      if (!ok) return;
      store.state.achievements = store.state.achievements.filter((x) => x.id !== ach.id);
      await store.saveState();
      this.editorDirty = false;
      this.close?.();
      rerenderManager();
    }
  }
}
