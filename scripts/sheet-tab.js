import { buildBannerElement, escapeHtml } from './banner.js';
import { t } from './i18n.js';
import { isQuestItem, itemData, itemQuantity, questItemKey } from './quest-items.js';
import { actorCanContribute, objectiveAvailableInScene, objectiveProgress } from './quest-rules.js';
import { achievementScope, effectiveParticipantIds, ownerPlayerIds, recipientsKey } from './recipients.js';
import { resolveTheme } from './themes.js';

/** Conquistas recebidas, mais recentes primeiro: [{ ach, at }]. */
function earned(state, scope, personIds) {
  return state.achievements
    .filter((ach) => achievementScope(ach) === scope)
    .flatMap((ach) => {
      const item = (state.unlocked?.[ach.id]?.[recipientsKey(scope)] ?? []).find((entry) => personIds.includes(entry.id));
      return item ? [{ ach, at: Number(item.unlockedAt) || 0 }] : [];
    })
    .sort((a, b) => b.at - a.at);
}

/** Cada conquista no banner do próprio tema, com a data no lugar do "desbloqueada". */
function section(state, title, items) {
  const el = document.createElement('section');
  el.className = 'la-sheet-section';
  el.innerHTML = `<h3 class="la-sheet-title">${escapeHtml(title)} <small>${items.length}</small></h3>`;
  if (!items.length) {
    el.insertAdjacentHTML('beforeend', `<p class="la-sheet-empty">${escapeHtml(t('Sheet.None'))}</p>`);
    return el;
  }
  const grid = document.createElement('div');
  grid.className = 'la-sheet-grid';
  for (const { ach, at } of items) {
    const theme = resolveTheme(state.themes, ach.themeId, state.activeThemeId);
    grid.appendChild(buildBannerElement(ach, theme, at ? new Date(at).toLocaleDateString() : ''));
  }
  el.appendChild(grid);
  return el;
}

/** Aba "Conquistas" da ficha: resumo, depois as do personagem e as do jogador dono dele. `sheetEntries` é a parte sem DOM. */
export function sheetEntries(state, actor, isPlayerId) {
  if (!actor?.id) return null;
  const owners = ownerPlayerIds(actor, isPlayerId);
  return { owners, mine: earned(state, 'character', [actor.id]), player: owners.length ? earned(state, 'player', owners) : [] };
}

export function renderAchievementSheet(container, state, actor, isPlayerId) {
  const entries = sheetEntries(state, actor, isPlayerId);
  if (!entries) return;
  const { owners, mine, player } = entries;
  const points = [...mine, ...player].reduce((sum, { ach }) => sum + (Number(ach.points) || 0), 0);
  container.classList.add('la-sheet-achievements');
  container.innerHTML = `
    <div class="la-sheet-summary">
      <i class="fa-solid fa-trophy"></i>
      <span><strong>${mine.length + player.length}</strong> ${escapeHtml(t('Sheet.Count'))}</span>
      ${points ? `<span><strong>${points}</strong> ${escapeHtml(t('Sheet.Points'))}</span>` : ''}
    </div>`;
  container.appendChild(section(state, t('Sheet.Character'), mine));
  if (owners.length) container.appendChild(section(state, t('Sheet.Player'), player));
}

/** Aba "Itens de Missão" nas fichas de qualquer sistema via Loom.sheets.addTab. */
export async function renderQuestItemsSheet(container, {
  actor,
  state,
  readInventory,
  isGM,
  deleteQuestItem,
  onUseItem,
  getStageId,
  userId = ''
} = {}) {
  if (!container || !actor?.id || typeof readInventory !== 'function') return;
  container.classList.add('la-sheet-qi');
  container.innerHTML = `<p class="la-sheet-empty">${escapeHtml(t('Sheet.QuestItemLoading'))}</p>`;

  const paint = async () => {
    let items = [];
    try {
      items = (await readInventory(actor.id)).filter((item) => isQuestItem(item));
    } catch {
      items = [];
    }
    if (!container.isConnected) return;

    const gm = Boolean(isGM?.());
    const stageId = getStageId?.();
    const quests = state?.quests ?? [];
    const actors = globalThis.Loom?.actors?.contents ?? [];
    const groupActorType = state?.groupActorType || '';

    const listHtml = items.length
      ? `<div class="la-sheet-qi-list">${items.map((item) => {
        const key = questItemKey(item);
        const qty = itemQuantity(item);
        const img = item.imgUrl || item.img || 'icons/svg/item-bag.svg';
        const desc = itemData(item).description || '';
        const related = quests.filter((q) => (gm || q.status !== 'hidden') && (
          (q.requirements ?? []).some((r) => r.itemKey === key)
          || (q.startItems ?? []).some((s) => s.source === key)
        ));
        const usableQuest = quests.find((q) => {
          if (q.status !== 'active') return false;
          const members = effectiveParticipantIds(q, { actors, groupActorType });
          if (!gm && (!actorCanContribute(actor, userId) || (members.length && !members.includes(actor.id)))) return false;
          return (q.requirements ?? []).some((r) => r.mode === 'use-item' && r.itemKey === key
            && !objectiveProgress(q, r, members).done
            && objectiveAvailableInScene(state?.sceneQuests, stageId, q.id, r.id));
        });
        const usableObj = usableQuest?.requirements?.find((r) => r.mode === 'use-item' && r.itemKey === key
          && !objectiveProgress(usableQuest, r, effectiveParticipantIds(usableQuest, { actors, groupActorType })).done
          && objectiveAvailableInScene(state?.sceneQuests, stageId, usableQuest.id, r.id));
        return `
          <div class="la-sheet-qi-card">
            <img class="la-sheet-qi-img" src="${escapeHtml(img)}" alt="">
            <div class="la-sheet-qi-body">
              <div class="la-sheet-qi-head">
                <strong>${escapeHtml(item.name)}</strong>
                ${qty > 1 ? `<span class="la-sheet-qi-qty">×${qty}</span>` : ''}
              </div>
              ${desc ? `<p class="la-sheet-qi-desc">${escapeHtml(desc)}</p>` : ''}
              ${related.length ? `<small class="la-sheet-qi-quests">${escapeHtml(t('Sheet.QuestItemUsedIn', { titles: related.map((q) => q.title).join(', ') }))}</small>` : ''}
            </div>
            <div class="la-sheet-qi-actions">
              ${usableQuest && usableObj ? `<button type="button" class="la-btn is-sm is-primary" data-sheet-use-quest="${escapeHtml(usableQuest.id)}" data-sheet-use-obj="${escapeHtml(usableObj.id)}">${escapeHtml(t('Sheet.QuestItemUse'))}</button>` : ''}
              ${gm ? `<button type="button" class="la-btn is-sm is-danger" data-sheet-remove-item="${escapeHtml(item.id)}" title="${escapeHtml(t('Sheet.QuestItemRemove'))}"><i class="fa-solid fa-xmark"></i></button>` : ''}
            </div>
          </div>`;
      }).join('')}</div>`
      : `<p class="la-sheet-empty">${escapeHtml(t('Sheet.QuestItemsEmpty'))}</p>`;

    container.innerHTML = `
      <div class="la-sheet-summary">
        <i class="fa-solid fa-scroll"></i>
        <span><strong>${items.length}</strong> ${escapeHtml(t('Sheet.QuestItemsTab'))}</span>
      </div>
      ${listHtml}`;

    container.onclick = async (ev) => {
      const useBtn = ev.target.closest('[data-sheet-use-quest]');
      if (useBtn) {
        const quest = quests.find((q) => q.id === useBtn.dataset.sheetUseQuest);
        const obj = quest?.requirements?.find((r) => r.id === useBtn.dataset.sheetUseObj);
        if (!quest || !obj || !onUseItem) return;
        useBtn.disabled = true;
        try {
          await onUseItem(quest, obj, actor.id);
          await paint();
        } finally {
          if (useBtn.isConnected) useBtn.disabled = false;
        }
        return;
      }
      const delBtn = ev.target.closest('[data-sheet-remove-item]');
      if (delBtn && gm && deleteQuestItem) {
        const item = items.find((entry) => entry.id === delBtn.dataset.sheetRemoveItem);
        if (!item) return;
        delBtn.disabled = true;
        try {
          await deleteQuestItem(actor.id, item, null);
          await paint();
        } finally {
          if (delBtn.isConnected) delBtn.disabled = false;
        }
      }
    };
  };

  await paint();
}
