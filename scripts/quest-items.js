import { escapeHtml } from './banner.js';
import { t } from './i18n.js';
import { itemModes } from './quest-rules.js';
import { questStateFor } from './quest-markers.js';

/** Tipo declarado em addon.json ("itemTypes": ["questItem"]); o Loom grava com o prefixo do addon. */
export const QUEST_ITEM_TYPE = 'loom-achievement.questItem';

export function itemData(item) {
  const raw = item?.data ?? item?.system ?? item?.systemData;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) ?? {}; } catch { return {}; }
  }
  return raw && typeof raw === 'object' ? raw : {};
}

export function isQuestItem(item) {
  return item?.type === QUEST_ITEM_TYPE;
}

/**
 * Chave que liga as cópias de um mesmo item de missão. Fica nos dados do item, então
 * acompanha a cópia quando ele é arrastado para a ficha de um personagem.
 */
export function questItemKey(item) {
  return String(itemData(item).questKey || item?.id || '');
}

export function itemQuantity(item) {
  const quantity = itemData(item).quantity;
  const value = typeof quantity === 'object' ? quantity?.value : quantity;
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 1;
}

/** Quantas unidades do item de missão `key` existem nos inventários. */
export function countQuestItems(inventories, key) {
  let total = 0;
  for (const items of inventories) {
    for (const item of items ?? []) {
      if (isQuestItem(item) && questItemKey(item) === key) total += itemQuantity(item);
    }
  }
  return total;
}

/** Quem da lista tem o item `key`, com a quantidade: [{ id, name, quantity }]. Só entra quem tem. */
export function questItemHolders(actors, inventories, key) {
  return actors
    .map((actor, index) => ({ id: actor.id, name: actor.name || '', quantity: countQuestItems([inventories[index] ?? []], key) }))
    .filter((holder) => holder.quantity > 0);
}

/** Primeiro dono (ids em `ownedActorIds`) que tem o item, ou null. */
export function holderFor(holders, ownedActorIds) {
  return (holders ?? []).find((holder) => ownedActorIds.includes(holder.id)) ?? null;
}

/**
 * Operação para gastar 1 unidade do item `key` de um inventário: { item, quantity } onde
 * quantity null remove a ficha inteira; null se não há o item.
 */
export function planConsumeOne(items, key) {
  const item = (items ?? []).find((entry) => isQuestItem(entry) && questItemKey(entry) === key);
  if (!item) return null;
  const quantity = itemQuantity(item);
  return { item, quantity: quantity <= 1 ? null : quantity - 1 };
}

export const QUEST_USE_SCOPE = 'loom-achievement.use';

/** Pedido de uso de um jogador ao mestre: vai pelo chat, como o aceite de missão. */
export function readQuestUseRequest(message, worldId) {
  if (!message?.userId || message.worldId !== worldId) return null;
  let flags = message.flags;
  if (typeof flags === 'string') {
    try { flags = JSON.parse(flags); } catch { return null; }
  }
  const request = flags?.[QUEST_USE_SCOPE]?.useItem;
  if (typeof request?.questId !== 'string' || typeof request.objectiveId !== 'string' || typeof request.actorId !== 'string') return null;
  return { questId: request.questId, objectiveId: request.objectiveId, actorId: request.actorId,
    stageId: typeof request.stageId === 'string' ? request.stageId : '', userId: message.userId };
}

/** Ficha do item de missão. Criada sob demanda porque a classe base só existe dentro do Loom. */
export function registerQuestItemSheet({ sheets, LoomItemSheet, api, getQuests, isGM, getViewer = () => ({}), onOpenQuest }) {
  if (!sheets?.catalog || typeof LoomItemSheet !== 'function') return;

  class QuestItemSheet extends LoomItemSheet {
    bodyTemplate() {
      const item = this.document;
      if (!item) return `<p class="la-qi-empty">${t('QuestItem.Loading')}</p>`;
      const data = itemData(item);
      const editable = this.isEditable;
      const quests = getQuests().filter((quest) => quest.requirements?.some((objective) =>
        itemModes.has(objective.mode) && objective.itemKey === questItemKey(item)));
      const disabled = editable ? '' : 'disabled';
      // Item que inicia missão: a faixa só aparece para o jogador enquanto a missão está disponível para ele.
      const startQuest = data.startsQuestId ? getQuests().find((quest) => quest.id === data.startsQuestId) : null;
      const showStart = Boolean(startQuest) && !isGM() && questStateFor(startQuest, getViewer()) === 'available';
      const questOptions = getQuests().map((quest) => `<option value="${escapeHtml(quest.id)}" ${quest.id === data.startsQuestId ? 'selected' : ''}>${escapeHtml(quest.title)}</option>`).join('');
      return `
        <div class="la-qi-sheet">
          <header class="la-qi-head">
            <img class="la-qi-img" src="${escapeHtml(item.imgUrl || item.img || 'icons/svg/item-bag.svg')}" alt="" data-action="editImage">
            <div class="la-qi-title">
              <input class="la-input la-qi-name" data-qi-field="name" value="${escapeHtml(item.name)}" ${disabled} aria-label="${escapeHtml(t('QuestItem.Name'))}">
              <span class="la-qi-badge"><i class="fa-solid fa-scroll" aria-hidden="true"></i> ${t('QuestItem.Badge')}</span>
            </div>
          </header>
          ${showStart ? `<div class="la-qi-start"><span>${t('QuestItem.StartsQuest')}: <strong>${escapeHtml(startQuest.title)}</strong></span><button type="button" class="la-btn" data-qi-start="${escapeHtml(startQuest.id)}">${t('QuestItem.Read')}</button></div>` : ''}
          <div class="la-qi-row">
            <label class="la-field">${t('QuestItem.Quantity')}
              <input class="la-input" type="number" min="1" max="999" data-qi-field="quantity" value="${itemQuantity(item)}" ${disabled}>
            </label>
            <label class="la-qi-check">
              <input type="checkbox" data-qi-field="consumeOnComplete" ${data.consumeOnComplete ? 'checked' : ''} ${disabled}>
              ${t('QuestItem.Consume')}
            </label>
            ${isGM() ? `<label class="la-field">${t('QuestItem.StartsQuestField')}
              <select class="la-input" data-qi-field="startsQuestId" ${disabled}><option value="">${t('QuestItem.NoStartsQuest')}</option>${questOptions}</select>
            </label>` : ''}
          </div>
          <label class="la-field">${t('QuestItem.Description')}
            <textarea class="la-input la-qi-desc" rows="6" data-qi-field="description" ${disabled}>${escapeHtml(data.description || '')}</textarea>
          </label>
          <section class="la-qi-quests">
            <h4>${t('QuestItem.UsedBy')}</h4>
            ${quests.length
              ? `<ul>${quests.map((quest) => `<li>${escapeHtml(quest.title)}</li>`).join('')}</ul>`
              : `<p>${t('QuestItem.NotUsed')}</p>`}
          </section>
        </div>`;
    }

    onRender() {
      const body = this.element?.querySelector('.loom-window-body');
      if (!body || body.dataset.laQiWired) return;
      body.dataset.laQiWired = '1';
      body.addEventListener('change', (event) => {
        const field = event.target.closest('[data-qi-field]');
        if (field && this.isEditable) this._saveField(field).catch((error) => console.error('[loom-achievement] Falha ao salvar item de missão:', error));
      });
      body.addEventListener('click', (event) => {
        const button = event.target.closest('[data-qi-start]');
        if (button) onOpenQuest?.(getQuests().find((quest) => quest.id === button.dataset.qiStart));
      });
    }

    async mount() {
      await super.mount();
      // Garante a chave nas cópias novas: sem ela, uma cópia arrastada para a ficha
      // de um personagem não seria reconhecida como o mesmo item.
      const item = this.document;
      if (item?.id && !itemData(item).questKey && !item.actorId && isGM()) {
        await api.put(`/items/${encodeURIComponent(item.id)}`, { data: { ...itemData(item), questKey: item.id } }).catch(() => {});
      }
    }

    async _saveField(field) {
      const item = this.document;
      if (!item?.id) return;
      const key = field.dataset.qiField;
      if (key === 'name') {
        const name = field.value.trim();
        if (name) await api.put(`/items/${encodeURIComponent(item.id)}`, { name });
        return;
      }
      const value = field.type === 'checkbox' ? field.checked
        : field.type === 'number' ? Math.min(999, Math.max(1, Math.trunc(Number(field.value) || 1)))
          : field.value;
      await api.put(`/items/${encodeURIComponent(item.id)}`, { data: { ...itemData(item), [key]: value } });
    }
  }

  sheets.catalog('item', QUEST_ITEM_TYPE, QuestItemSheet);
}

/**
 * Atualiza os objetivos "Possuir item" a partir dos inventários (só o mestre grava).
 * `readInventory(actorId)` devolve os itens da ficha do ator.
 */
export function createQuestItemTracker({ store, getActors, readInventory, isGM, delay = 400 }) {
  let timer = null;
  let running = Promise.resolve();

  const actorsFor = (quest) => {
    const resolved = store._questMembers?.(quest);
    const ids = Array.isArray(resolved) && resolved.length ? resolved
      : Array.isArray(quest.actorIds) && quest.actorIds.length ? quest.actorIds : [];
    const members = ids.length ? new Set(ids) : null;
    return getActors().filter((actor) => (members ? members.has(actor.id) : actor.type !== 'npc' && hasPlayerOwner(actor)));
  };

  async function sync() {
    if (!isGM()) return;
    const quests = store.state.quests.filter((quest) => quest.status === 'active'
      && quest.requirements?.some((objective) => itemModes.has(objective.mode) && objective.itemKey));
    if (!quests.length) return;
    const cache = new Map();
    const inventoryOf = async (actorId) => {
      if (!cache.has(actorId)) cache.set(actorId, Promise.resolve(readInventory(actorId)).catch(() => []));
      return cache.get(actorId);
    };
    const updates = [];
    for (const quest of quests) {
      const actors = actorsFor(quest);
      const inventories = await Promise.all(actors.map((actor) => inventoryOf(actor.id)));
      for (const objective of quest.requirements) {
        if (!itemModes.has(objective.mode) || !objective.itemKey) continue;
        const target = Math.max(1, Math.trunc(Number(objective.target) || 1));
        const holders = questItemHolders(actors, inventories, objective.itemKey);
        // "use-item" não conta pelo inventário: o progresso vem dos cliques; só os donos são guardados.
        const current = objective.mode === 'item' ? Math.min(target, countQuestItems(inventories, objective.itemKey)) : undefined;
        updates.push([quest.id, objective.id, { current, holders }]);
      }
    }
    for (const [questId, objectiveId, progress] of updates) {
      await store.setItemObjectiveProgress(questId, objectiveId, progress);
    }
  }

  return {
    /** Agenda uma recontagem (eventos de item chegam em rajadas). */
    schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        running = running.then(sync).catch((error) => console.error('[loom-achievement] Falha ao contar itens de missão:', error));
      }, delay);
    },
    sync: () => (running = running.then(sync))
  };
}

export function hasPlayerOwner(actor) {
  let ownership = actor?.ownership;
  if (typeof ownership === 'string') {
    try { ownership = JSON.parse(ownership); } catch { return false; }
  }
  return Object.entries(ownership ?? {}).some(([userId, level]) => userId !== 'default' && Number(level) >= 3);
}

/** Item de missão que esta missão entregou ao começar (itens iniciais, um para cada membro do grupo). */
export function isStartGrantOf(item, questId) {
  try {
    const grant = JSON.parse(itemData(item).loomAchievementGrant || 'null');
    return isQuestItem(item) && Array.isArray(grant) && grant[0] === 'start' && grant[1] === questId;
  } catch {
    return false;
  }
}

/**
 * Ao concluir: os itens de missão que a missão deu a todos saem da ficha de todos; os itens dos
 * objetivos marcados como consumíveis saem até a quantidade de cada objetivo.
 */
export async function consumeQuestItems({ quest, getActors, readInventory, deleteItem, isConsumable }) {
  const assigned = [...new Set([
    ...(Array.isArray(quest.actorIds) ? quest.actorIds : []),
    ...(quest.acceptedBy ?? []).map((entry) => entry.actorId)
  ].filter(Boolean))];
  const members = assigned.length ? assigned : getActors().filter(hasPlayerOwner).map((actor) => actor.id);
  for (const actorId of members) {
    for (const item of await readInventory(actorId)) {
      if (isStartGrantOf(item, quest.id)) await deleteItem(actorId, item, null);
    }
  }
  for (const objective of quest.requirements ?? []) {
    if (objective.mode !== 'item' || !objective.itemKey || !isConsumable(objective.itemKey)) continue;
    let remaining = Math.max(1, Math.trunc(Number(objective.target) || 1));
    for (const actorId of members) {
      if (remaining <= 0) break;
      for (const item of await readInventory(actorId)) {
        if (remaining <= 0) break;
        if (!isQuestItem(item) || questItemKey(item) !== objective.itemKey) continue;
        const quantity = itemQuantity(item);
        if (quantity <= remaining) {
          await deleteItem(actorId, item, null);
          remaining -= quantity;
        } else {
          await deleteItem(actorId, item, quantity - remaining);
          remaining = 0;
        }
      }
    }
  }
}
