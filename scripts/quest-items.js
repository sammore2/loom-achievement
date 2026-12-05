import { escapeHtml } from './banner.js';
import { t } from './i18n.js';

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

function itemQuantity(item) {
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

/** Ficha do item de missão. Criada sob demanda porque a classe base só existe dentro do Loom. */
export function registerQuestItemSheet({ sheets, LoomItemSheet, api, getQuests, isGM }) {
  if (!sheets?.catalog || typeof LoomItemSheet !== 'function') return;

  class QuestItemSheet extends LoomItemSheet {
    bodyTemplate() {
      const item = this.document;
      if (!item) return `<p class="la-qi-empty">${t('QuestItem.Loading')}</p>`;
      const data = itemData(item);
      const editable = this.isEditable;
      const quests = getQuests().filter((quest) => quest.requirements?.some((objective) =>
        objective.mode === 'item' && objective.itemKey === questItemKey(item)));
      const disabled = editable ? '' : 'disabled';
      return `
        <div class="la-qi-sheet">
          <header class="la-qi-head">
            <img class="la-qi-img" src="${escapeHtml(item.imgUrl || item.img || 'icons/svg/item-bag.svg')}" alt="" data-action="editImage">
            <div class="la-qi-title">
              <input class="la-input la-qi-name" data-qi-field="name" value="${escapeHtml(item.name)}" ${disabled} aria-label="${escapeHtml(t('QuestItem.Name'))}">
              <span class="la-qi-badge"><i class="fa-solid fa-scroll" aria-hidden="true"></i> ${t('QuestItem.Badge')}</span>
            </div>
          </header>
          <div class="la-qi-row">
            <label class="la-field">${t('QuestItem.Quantity')}
              <input class="la-input" type="number" min="1" max="999" data-qi-field="quantity" value="${itemQuantity(item)}" ${disabled}>
            </label>
            <label class="la-qi-check">
              <input type="checkbox" data-qi-field="consumeOnComplete" ${data.consumeOnComplete ? 'checked' : ''} ${disabled}>
              ${t('QuestItem.Consume')}
            </label>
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
    const members = Array.isArray(quest.actorIds) && quest.actorIds.length ? new Set(quest.actorIds) : null;
    return getActors().filter((actor) => (members ? members.has(actor.id) : actor.type !== 'npc' && hasPlayerOwner(actor)));
  };

  async function sync() {
    if (!isGM()) return;
    const quests = store.state.quests.filter((quest) => quest.status === 'active'
      && quest.requirements?.some((objective) => objective.mode === 'item' && objective.itemKey));
    if (!quests.length) return;
    const cache = new Map();
    const inventoryOf = async (actorId) => {
      if (!cache.has(actorId)) cache.set(actorId, Promise.resolve(readInventory(actorId)).catch(() => []));
      return cache.get(actorId);
    };
    const updates = [];
    for (const quest of quests) {
      const inventories = await Promise.all(actorsFor(quest).map((actor) => inventoryOf(actor.id)));
      for (const objective of quest.requirements) {
        if (objective.mode !== 'item' || !objective.itemKey) continue;
        const target = Math.max(1, Math.trunc(Number(objective.target) || 1));
        const current = Math.min(target, countQuestItems(inventories, objective.itemKey));
        if (current !== (Number(objective.current) || 0)) updates.push([quest.id, objective.id, current]);
      }
    }
    for (const [questId, objectiveId, current] of updates) {
      await store.setItemObjectiveProgress(questId, objectiveId, current);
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

function hasPlayerOwner(actor) {
  let ownership = actor?.ownership;
  if (typeof ownership === 'string') {
    try { ownership = JSON.parse(ownership); } catch { return false; }
  }
  return Object.entries(ownership ?? {}).some(([userId, level]) => userId !== 'default' && Number(level) >= 3);
}

/** Remove das fichas os itens entregues, até a quantidade de cada objetivo. */
export async function consumeQuestItems({ quest, getActors, readInventory, deleteItem, isConsumable }) {
  const members = Array.isArray(quest.actorIds) && quest.actorIds.length ? quest.actorIds : getActors().filter(hasPlayerOwner).map((actor) => actor.id);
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
