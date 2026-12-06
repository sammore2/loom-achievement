import { t } from './i18n.js';
import { BaseWindow, showConfirm, showToast } from '/_loom/sdk/index.js';
import { buildBannerElement, escapeHtml } from './banner.js';
import { uid } from './store.js';
import { achievementQuestIds, achievementScope, sceneRecipientOptions } from './recipients.js';
import { isQuestItem, questItemKey } from './quest-items.js';
import { droppedRewardReference, hasPendingQuestItems, resolveRewardItem, rewardRecipients } from './quest-rewards.js';
import {
  groupModes, itemModes, OBJECTIVE_MODES, objectiveProgress, participantIds, resetQuestProgress, rollModes, wholeGroupModes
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

const MANAGER_TABS = [
  ['live', 'Manager.Tab.live', 'bolt'],
  ['quests', 'Manager.Tab.quests', 'scroll'],
  ['achievements', 'Manager.Tab.achievements', 'trophy'],
  ['themes', 'Manager.Tab.themes', 'palette'],
  ['appearance', 'Manager.Tab.appearance', 'paintbrush']
];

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

export class AchievementManagerWindow extends BaseWindow {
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
    this.selectedQuestId = null;
    this.selectedAchId = null;
    this.selectedThemeId = null;
  }

  get ctx() {
    return AchievementManagerWindow.context;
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
      close?.setAttribute('aria-label', t('Manager.Close'));
      close?.setAttribute('title', t('Manager.Close'));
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

  _renderContent() {
    const body = this._getBodyEl();
    const store = this.ctx?.store;
    if (!body || !store) return;

    const state = store.state;
    this.editorDirty = false;
    if (!this.selectedQuestId && state.quests.length) this.selectedQuestId = state.quests[0].id;
    if (!this.selectedAchId && state.achievements.length) this.selectedAchId = state.achievements[0].id;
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
    return this._renderThemesTab(state);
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
    const quests = state.quests.filter((q) => q.status === 'active' || q.status === 'hidden'
      || (q.status === 'completed' && hasPendingQuestItems(q, state.itemGrants)));
    const actors = this.ctx.getActors?.() ?? [];
    const questsHtml = quests.length
      ? quests
          .map((q) => {
            const reqs = (q.requirements || [])
              .map((r) => {
                const { done, current, target, contributors } = objectiveProgress(q, r);
                const group = groupModes.has(r.mode);
                const members = participantIds(q);
                return `
                  <div class="la-input-row la-quest-live-objective" style="justify-content: space-between; font-size: 12px;">
                    <span style="${done ? 'text-decoration:line-through;color:#86efac;' : ''}">
                      <i class="fa-solid ${done ? 'fa-square-check' : 'fa-square'}" style="margin-right:5px;"></i>${escapeHtml(r.label)} (${current}/${target})${group ? ` ${t('Live.Characters')}` : ''}
                      ${group && contributors.length ? `<small class="la-objective-contributors">${escapeHtml(contributors.map((id) => actors.find((actor) => actor.id === id)?.name ?? id).join(', '))}</small>` : ''}
                    </span>
                    <div class="la-input-row">
                      ${group ? `
                        <select class="la-select" data-quest-contributor aria-label="${t('Live.ContributorLabel')}"><option value="">${t('Live.Character')}</option>
                          ${selectOptions(actors.filter((actor) => actor.type !== 'group' && (!members.length || members.includes(actor.id))).map((actor) => [actor.id, actor.name]))}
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
                  <strong>${escapeHtml(q.title)} ${q.status === 'hidden' ? `(${t('Live.HiddenQuest')})` : ''}</strong>
                  <div class="la-input-row">
                    ${q.status !== 'completed' ? `<button type="button" class="la-btn is-sm" data-live="quest-toggle-vis" data-qid="${q.id}">${q.status === 'hidden' ? t('Live.Reveal') : t('Live.Hide')}</button>` : ''}
                    ${q.status === 'completed' && !rewardRecipients(q).length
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
    const quest = state.quests.find((q) => q.id === this.selectedQuestId) || null;
    const actorOptions = (this.ctx.getActors?.() ?? []).filter((actor) => actor.type !== 'group').map((actor) => [actor.id, actor.name]);
    const listHtml = state.quests
      .map(
        (q) => `
        <button type="button" class="la-list-item ${q.id === quest?.id ? 'is-selected' : ''}" data-select-quest="${q.id}">
          <span>${escapeHtml(q.title)}</span>
          <span class="la-quest-badge">${escapeHtml(t(`Status.${q.status || 'active'}`))}</span>
        </button>
      `
      )
      .join('');

    const editorHtml = quest
      ? `
        <div class="la-form-grid">
          <div class="la-field">
            <label>${t('QuestEditor.Title')}</label>
            <input class="la-input" data-q-field="title" value="${escapeHtml(quest.title)}" />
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
          <label class="la-field is-full">${t('QuestEditor.Giver')}
            <select class="la-select" data-q-field="giverActorId">
              <option value="">${t('QuestEditor.NoGiver')}</option>
              ${selectOptions(actorOptions, quest.giverActorId)}
              ${quest.giverActorId && !actorOptions.some(([id]) => id === quest.giverActorId)
                ? `<option value="${escapeHtml(quest.giverActorId)}" selected>${escapeHtml(quest.giverName || t('QuestEditor.ActorUnavailable'))}</option>` : ''}
            </select>
          </label>
          <label class="la-field">${t('QuestEditor.Participants')}
            <select class="la-select" multiple data-q-field="actorIds" size="5">${selectOptions(actorOptions, quest.actorIds ?? [])}</select>
            <small>${t('QuestEditor.ParticipantsHint')}</small>
          </label>
          <label class="la-field">${t('QuestEditor.Recipients')}
            <select class="la-select" multiple data-q-field="rewardActorIds" size="5">${selectOptions(actorOptions, quest.rewardActorIds ?? [])}</select>
            <small>${t('QuestEditor.RecipientsHint')}</small>
          </label>
          <label class="la-quest-checkbox is-full">
            <input type="checkbox" data-q-field="autoComplete" ${quest.autoComplete ? 'checked' : ''}> ${t('QuestEditor.AutoComplete')}
          </label>
        </div>
        <div class="la-input-row" style="justify-content:space-between;margin-top:6px;">
          <strong>${t('QuestEditor.Objectives')}</strong>
          <div class="la-input-row">
            ${quest.status === 'active' && quest.requirements?.some((objective) => objectiveProgress(quest, objective).current > 0)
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
          ${(quest.rewards?.items || [])
            .map(
              (it, idx) => `
              <div class="la-reward-editor-row la-input-row" data-reward-idx="${idx}">
                ${this._rewardIcon(it.icon)}
                <div class="la-reward-name">
                  <strong>${escapeHtml(it.name || t('QuestEditor.UnlinkedItem'))}</strong>
                  ${it.source ? '' : `<small>${t('QuestEditor.LegacyReward')}</small>`}
                </div>
                <label class="la-field">${t('QuestEditor.Qty')}
                  <input class="la-input" type="number" min="1" max="99" data-rw-field="quantity" aria-label="${t('QuestEditor.QtyLabel')}" value="${Number(it.quantity || 1)}">
                </label>
                <button type="button" class="la-btn is-sm is-danger" data-q-action="del-reward" data-reward-idx="${idx}" aria-label="${t('QuestEditor.RemoveReward')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
              </div>
            `
            )
            .join('')}
        </div>
        <div class="la-input-row" style="justify-content:space-between;margin-top:10px;">
          <button type="button" class="la-btn is-danger" data-q-action="delete">${t('QuestEditor.Delete')}</button>
          <button type="button" class="la-btn is-primary" data-q-action="save">${t('Manager.SaveChanges')}</button>
        </div>
      `
      : `<div class="la-card">${t('QuestEditor.SelectOrCreate')}</div>`;

    return `
      <div class="la-split">
        <div class="la-sidebar-list">
          <button type="button" class="la-btn is-primary" data-q-action="new">+ ${t('QuestLog.NewQuest')}</button>
          ${listHtml}
        </div>
        <div class="la-editor-pane">${editorHtml}</div>
      </div>
    `;
  }

  _rewardIcon(icon) {
    return icon ? `<img class="la-reward-icon" src="${escapeHtml(icon)}" alt="">`
      : '<i class="fa-solid fa-box-open la-reward-icon" aria-hidden="true"></i>';
  }

  _searchRewardItems(field) {
    const results = field.closest('.la-reward-search').querySelector('[data-reward-results]');
    const fold = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const term = fold(field.value.trim());
    results.hidden = !term;
    if (!term) return;
    const items = (this.ctx.getItems?.() ?? [])
      .filter((item) => !item.actorId && fold(item.name).includes(term)).slice(0, 8);
    results.innerHTML = items.length ? items.map((item) => `
      <button class="la-list-item" type="button" data-q-action="use-reward-item" data-item-id="${escapeHtml(item.id)}">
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

  _renderAchievementsTab(state) {
    const ach = state.achievements.find((a) => a.id === this.selectedAchId) || null;
    const listHtml = state.achievements
      .map(
        (a) => `
        <button type="button" class="la-list-item ${a.id === ach?.id ? 'is-selected' : ''}" data-select-ach="${a.id}">
          <span>${escapeHtml(a.title)}</span>
          <span class="la-quest-badge">${t('Achievement.Points', { n: Number(a.points || 0) })}</span>
        </button>
      `
      )
      .join('');

    const link = ach?.link || { type: 'manual', questIds: [], reqId: '' };
    const linkQuestIds = achievementQuestIds(link);
    const linkedQuest = state.quests.find((q) => q.id === linkQuestIds[0]);

    const editorHtml = ach
      ? `
        <div class="la-form-grid">
          <div class="la-field">
            <label>${t('Achievement.Title')}</label>
            <input class="la-input" data-a-field="title" value="${escapeHtml(ach.title)}" />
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
      `
      : `<p class="la-editor-empty">${t('Achievement.SelectOrCreate')}</p>`;

    return `
      <div class="la-split">
        <div class="la-sidebar-list">
          <button type="button" class="la-btn is-primary" data-a-action="new">+ ${t('Live.NewAchievement')}</button>
          ${listHtml}
        </div>
        <div class="la-editor-pane">${editorHtml}</div>
      </div>
    `;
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

    body.ondragover = (ev) => {
      const zone = ev.target.closest('[data-quest-reward-drop]');
      if (!zone || !store.isGM()) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      zone.classList.add('is-drag-over');
    };
    body.ondragleave = (ev) => {
      const zone = ev.target.closest('[data-quest-reward-drop]');
      if (zone && !zone.contains(ev.relatedTarget)) zone.classList.remove('is-drag-over');
    };
    body.ondrop = async (ev) => {
      const zone = ev.target.closest('[data-quest-reward-drop]');
      if (!zone || !store.isGM()) return;
      ev.preventDefault();
      ev.stopPropagation();
      zone.classList.remove('is-drag-over');
      const reference = droppedRewardReference(ev.dataTransfer);
      if (!reference) return showToast(t('Manager.Msg.DropItem'), 'warning');
      try {
        await this._appendReward(body, reference);
      } catch (error) {
        showToast(error.message || t('Manager.Msg.DropFailed'), 'error');
      }
    };

    body.onclick = async (ev) => {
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

      const selQ = ev.target.closest('[data-select-quest]');
      if (selQ) {
        this.selectedQuestId = selQ.dataset.selectQuest;
        this._renderContent();
        return;
      }

      const selA = ev.target.closest('[data-select-ach]');
      if (selA) {
        this.selectedAchId = selA.dataset.selectAch;
        this._renderContent();
        return;
      }

      const selT = ev.target.closest('[data-select-theme]');
      if (selT) {
        this.selectedThemeId = selT.dataset.selectTheme;
        this._renderContent();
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

    body.oninput = (ev) => {
      if (ev.target.matches('[data-reward-search]')) {
        this._searchRewardItems(ev.target);
        return;
      }
      if (['quests', 'appearance'].includes(this.activeTab)) this.editorDirty = true;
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

    body.onchange = (ev) => {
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
      if (this.activeTab === 'achievements') {
        const field = ev.target.closest('[data-a-field]');
        if (field && ['linkType', 'linkQuestId'].includes(field.dataset.aField)) {
          this._syncAchFromDom(body);
          this._renderContent();
        }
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

    if (action === 'quest-recipients' && q) {
      this.selectedQuestId = q.id;
      this.activeTab = 'quests';
      this._renderContent();
      const field = body.querySelector('[data-q-field="rewardActorIds"]');
      field?.scrollIntoView({ block: 'center' });
      field?.focus();
      return;
    }

    if (action === 'quest-complete' && q) {
      btn.disabled = true;
      try {
        const delivered = await store.completeQuest(q.id);
        const message = delivered ? t('Live.Msg.CompletedDelivered', { n: delivered })
          : hasPendingQuestItems(q, store.state.itemGrants) ? t('Live.Msg.CompletedPickRecipients') : t('Live.Msg.Completed');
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
      const recipients = ach ? await this._pickRecipients(ach) : null;
      if (recipients == null) return;
      await store.triggerAchievement(btn.dataset.aid, { targetLabel, previewOnly: false, recipients });
      showToast(t('Live.Msg.Fired'), 'success');
      this._renderContent();
    }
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
    const giver = body.querySelector('[data-q-field="giverActorId"]');
    if (giver) q.giverName = giver.value ? giver.selectedOptions[0]?.textContent : '';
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
    body.querySelectorAll('[data-q-reward]').forEach((el) => {
      q.rewards = q.rewards || { gold: 0, xp: 0, items: [] };
      q.rewards[el.dataset.qReward] = Number(el.value || 0);
    });
    body.querySelectorAll('.la-reward-editor-row').forEach((row) => {
      const idx = Number(row.dataset.rewardIdx);
      const it = q.rewards?.items?.[idx];
      if (!it) return;
      it.quantity = Number(row.querySelector('[data-rw-field="quantity"]').value);
      if (it.source) it.id ??= uid('reward');
    });
    return q;
  }

  async _appendReward(body, reference, selectedItem, questId = this.selectedQuestId) {
    const item = selectedItem ?? await resolveRewardItem(this.ctx.store.api, reference);
    if (!body.isConnected || this.activeTab !== 'quests' || this.selectedQuestId !== questId) return;
    const quest = this._syncQuestFromDom(body);
    if (!quest) return;
    quest.rewards ??= { gold: 0, xp: 0 };
    quest.rewards.items ??= [];
    quest.rewards.items.push({
      id: uid('reward'), source: reference, name: item.name, icon: item.imgUrl ?? item.img ?? item.icon ?? '', quantity: 1
    });
    const quests = this.ctx.store.state.quests;
    const index = quests.findIndex((entry) => entry.id === questId);
    if (index < 0) return;
    const scrollTop = body.querySelector('.la-editor-pane')?.scrollTop ?? 0;
    quests[index] = quest;
    this._renderContent();
    const pane = body.querySelector('.la-editor-pane');
    if (pane) pane.scrollTop = scrollTop;
    this.editorDirty = true;
    return true;
  }

  async _handleQuestAction(btn, body) {
    const store = this.ctx.store;
    if (!store.isGM()) return;
    const action = btn.dataset.qAction;

    if (action === 'use-reward-item') {
      await this._appendReward(body, btn.dataset.itemId);
      return;
    }

    if (action === 'new') {
      const nq = {
        id: uid('q'),
        title: t('Live.NewQuest'),
        category: 'main',
        status: 'active',
        autoComplete: true,
        showWhenCompleted: false,
        description: '',
        requirements: [{ id: uid('req'), label: t('QuestLog.FirstObjective'), current: 0, target: 1, hidden: false }]
      };
      store.state.quests.push(nq);
      this.selectedQuestId = nq.id;
      this.activeTab = 'quests';
      await store.saveState();
      this._renderContent();
      return;
    }

    const q = this._syncQuestFromDom(body);
    if (!q) return;
    const index = store.state.quests.findIndex((quest) => quest.id === q.id);
    const original = store.state.quests[index];
    if (!['save', 'delete', 'reset-progress'].includes(action)) store.state.quests[index] = q;

    if (action === 'pick-icon') {
      const p = await pickMedia('image');
      if (p) {
        q.icon = p;
        this._renderContent();
      }
    } else if (action === 'del-reward') {
      q.rewards?.items?.splice(Number(btn.dataset.rewardIdx), 1);
      this._renderContent();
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
      const scrollTop = body.querySelector('.la-editor-pane')?.scrollTop ?? 0;
      this._renderContent();
      const pane = body.querySelector('.la-editor-pane');
      if (pane) pane.scrollTop = scrollTop;
      this.editorDirty = true;
    } else if (action === 'add-req') {
      q.requirements = q.requirements || [];
      q.requirements.push({ id: uid('req'), label: t('QuestEditor.NewObjective'), current: 0, target: 1, hidden: false });
      this._renderContent();
    } else if (action === 'del-req') {
      q.requirements.splice(Number(btn.dataset.reqIdx), 1);
      this._renderContent();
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
      if (this.activeTab === 'quests' && this.selectedQuestId === q.id) this._renderContent();
    } else if (action === 'save') {
      const members = participantIds(q);
      for (const objective of q.requirements ?? []) {
        if ((wholeGroupModes.has(objective.mode) && !members.length)
          || (groupModes.has(objective.mode) && !wholeGroupModes.has(objective.mode)
            && members.length && objectiveProgress(q, objective).target > members.length)) {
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
      const rewards = (q.rewards?.items ?? []).filter((reward) => reward.source);
      for (const reward of rewards) {
        if (!Number.isInteger(reward.quantity) || reward.quantity < 1 || reward.quantity > 99) {
          throw new Error(t('QuestEditor.Error.BadQuantity'));
        }
        if (!original.rewards?.items?.some((item) => item.id === reward.id && item.source === reward.source && item.name)) {
          const item = await resolveRewardItem(store.api, reward.source);
          reward.name = item.name;
          reward.icon = item.imgUrl ?? item.img ?? reward.icon;
        }
      }
      if (original.status === 'completed' && q.status === 'active') resetQuestProgress(q);
      if (q.status === 'available' && original.status !== 'available') q.offerId = uid('offer');
      const complete = q.status === 'completed' || (q.status === 'active' && q.autoComplete
        && q.requirements?.length && q.requirements.every((objective) => objectiveProgress(q, objective).done));
      if (q.status === 'completed' && original.status !== 'completed') q.status = original.status;
      store.state.quests[index] = q;
      store.relockAutoAchievements(q);
      await store.saveState();
      if (complete) await store.completeQuest(q.id);
      else await store.checkAutoTriggersForQuest(q);
      showToast(t('QuestEditor.Saved'), 'success');
      this._renderContent();
    } else if (action === 'delete') {
      const ok = await showConfirm(t('QuestEditor.Delete'), t('QuestEditor.DeleteConfirm', { title: q.title }));
      if (!ok) return;
      store.state.quests = store.state.quests.filter((x) => x.id !== q.id);
      this.selectedQuestId = store.state.quests[0]?.id || null;
      await store.saveState();
      this._renderContent();
    }
  }

  /**
   * Lista de quem recebe ao liberar (personagens ou jogadores da cena), já marcada.
   * Devolve null se o mestre cancelar; lista vazia = mundo todo.
   */
  async _pickRecipients(ach) {
    const ctx = this.ctx;
    const options = sceneRecipientOptions(achievementScope(ach), {
      actors: ctx.getActors?.() ?? [],
      sceneActorIds: ctx.getSceneActorIds?.() ?? [],
      isPlayerId: ctx.isPlayerId
    });
    const Dialog = globalThis.Loom?.LoomDialog;
    if (!options.length || !Dialog?.wait) return [];
    const list = document.createElement('div');
    list.innerHTML = options.map((option) => `
      <label class="la-input-row"><input type="checkbox" value="${escapeHtml(option.id)}" checked> <span>${escapeHtml(option.label)}</span></label>
    `).join('');
    const result = await Dialog.wait({
      window: { title: t('Recipients.Title') },
      content: list,
      buttons: [
        { action: 'cancel', label: t('Recipients.Cancel'), callback: () => null },
        {
          action: 'fire',
          label: t('Recipients.Fire'),
          default: true,
          callback: () => [...list.querySelectorAll('input:checked')].map((input) => input.value)
        }
      ]
    });
    return Array.isArray(result) ? result : null;
  }

  _syncAchFromDom(body) {
    const ach = this.ctx.store.state.achievements.find((x) => x.id === this.selectedAchId);
    if (!ach) return null;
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

  async _handleAchAction(btn, body) {
    const store = this.ctx.store;
    if (!store.isGM()) return;
    const action = btn.dataset.aAction;

    if (action === 'new') {
      const na = {
        id: uid('ach'),
        title: t('Live.NewAchievement'),
        kicker: '',
        description: t('Achievement.DefaultDescription'),
        icon: 'fa-solid fa-trophy',
        points: 10,
        themeId: '',
        soundUrl: '',
        scope: 'player',
        link: { type: 'manual', questIds: [], reqId: '' }
      };
      store.state.achievements.push(na);
      this.selectedAchId = na.id;
      this.activeTab = 'achievements';
      await store.saveState();
      this._renderContent();
      return;
    }

    const ach = this._syncAchFromDom(body);
    if (!ach) return;

    if (action === 'pick-icon') {
      const p = await pickMedia('image');
      if (p) {
        ach.icon = p;
        this._renderContent();
      }
    } else if (action === 'pick-audio') {
      const p = await pickMedia('audio');
      if (p) {
        ach.soundUrl = p;
        this._renderContent();
      }
    } else if (action === 'save') {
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
      this._renderContent();
    } else if (action === 'preview') {
      await store.triggerAchievement(ach.id, { previewOnly: true });
    } else if (action === 'fire') {
      const recipients = await this._pickRecipients(ach);
      if (recipients == null) return;
      await store.saveState();
      await store.triggerAchievement(ach.id, { previewOnly: false, recipients });
      showToast(t('Live.Msg.Fired'), 'success');
    } else if (action === 'delete') {
      const ok = await showConfirm(t('Achievement.Delete'), t('Achievement.DeleteConfirm', { title: ach.title }));
      if (!ok) return;
      store.state.achievements = store.state.achievements.filter((x) => x.id !== ach.id);
      this.selectedAchId = store.state.achievements[0]?.id || null;
      await store.saveState();
      this._renderContent();
    }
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
