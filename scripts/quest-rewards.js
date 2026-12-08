import { t } from './i18n.js';
import { participantIds } from './quest-rules.js';

export async function resolveRewardItem(api, reference) {
  if (!reference) throw new Error(t('Reward.Error.NoReference'));
  const selected = /^Library:(source|world)\/([^/]+)\/([^/]+)$/.exec(reference);
  if (selected) {
    const [, kind, packId, itemId] = selected;
    return readLibraryItem(api, kind, decodeURIComponent(packId), decodeURIComponent(itemId));
  }
  if (!reference.startsWith('Compendium.')) {
    const item = await api.get(`/items/${encodeURIComponent(reference)}`);
    if (!item?.name || !item.type) throw new Error(t('Reward.Error.ItemUnavailable'));
    return item;
  }

  const result = await api.get(`/compendium/resolve-uuid?uuid=${encodeURIComponent(reference)}`);
  if (!result?.entry?.id || String(result.pack?.type).toLowerCase() !== 'item') {
    throw new Error(t('Reward.Error.NotLibraryItem'));
  }
  return readLibraryItem(api, result.kind, result.pack.id, result.entry.id);
}

async function readLibraryItem(api, kind, packId, itemId) {
  const route = kind === 'source'
    ? `/compendium/sources/${encodeURIComponent(packId)}/entries-sheet`
    : `/compendium/${encodeURIComponent(packId)}/entries`;
  const item = await api.get(`${route}/${encodeURIComponent(itemId)}`);
  if (!item?.name || !item.type || item.data === undefined) {
    throw new Error(t('Reward.Error.EntryNoItemData'));
  }
  return item;
}

export function isLibraryReward(reference) {
  return typeof reference === 'string' && /^(?:Compendium\.|Library:)/.test(reference);
}

export function droppedRewardReference(dataTransfer) {
  let entry;
  try {
    entry = JSON.parse(dataTransfer?.getData('text/plain') || 'null');
  } catch {
    return null;
  }
  if (String(entry?.type).toLowerCase() !== 'item') return null;
  const id = entry.id || entry.entryId;
  if (typeof id !== 'string' || !id) return null;
  if (typeof entry.sourceId === 'string' && entry.sourceId) {
    return `Library:source/${encodeURIComponent(entry.sourceId)}/${encodeURIComponent(id)}`;
  }
  const prefix = 'Compendium.';
  if (typeof entry.uuid === 'string' && entry.uuid.startsWith(prefix)) {
    const pack = entry.uuid.endsWith(`.${id}`) ? entry.uuid.slice(prefix.length, -id.length - 1) : '';
    return pack ? `Library:world/${encodeURIComponent(pack)}/${encodeURIComponent(id)}` : entry.uuid;
  }
  return id;
}

export async function pickLibraryReward(api, packs, choose) {
  const sources = await api.get('/compendium/browse/sources?type=Item');
  const available = [
    ...(sources ?? []).map((pack) => ({ id: pack.sourceId, name: pack.name, kind: 'source' })),
    ...packs.filter((pack) => String(pack.type).toLowerCase() === 'item')
      .map((pack) => ({ id: pack.id, name: pack.name, kind: 'world' }))
  ];
  if (!available.length) throw new Error(t('Reward.Error.NoCollections'));
  const packIndex = await choose(t('Reward.Library'), t('Reward.Collection'), available.map((pack, index) => ({
    value: String(index), label: pack.name
  })));
  if (packIndex === null) return null;
  const pack = available[Number(packIndex)];
  if (!pack) return null;
  const packId = encodeURIComponent(pack.id);
  const data = await api.get(pack.kind === 'source' ? `/compendium/browse/sources/${packId}/entries` : `/compendium/${packId}`);
  if (!data?.entries?.length) throw new Error(t('Reward.Error.EmptyCollection'));
  const itemId = await choose(t('Reward.Item'), pack.name, data.entries.map((item) => ({ value: item.id, label: item.name })));
  return itemId ? `Library:${pack.kind}/${packId}/${encodeURIComponent(itemId)}` : null;
}

function itemData(item) {
  const raw = item.system ?? item.systemData ?? item.data;
  if (typeof raw === 'string') return JSON.parse(raw);
  return raw && typeof raw === 'object' ? raw : {};
}

export function rewardRecipients(quest, resolvedActors = null) {
  const fallback = Array.isArray(resolvedActors) ? resolvedActors : participantIds(quest);
  return quest.rewardActorIds?.length ? [...new Set(quest.rewardActorIds)] : fallback;
}

function rewardQuantity(reward) {
  return Math.min(99, Math.max(1, Math.trunc(Number(reward.quantity) || 1)));
}

function rewardGrantId(quest, reward, actorId, index, prefix = '') {
  return JSON.stringify(prefix ? [prefix, quest.id, reward.id, actorId, index] : [quest.id, reward.id, actorId, index]);
}

export function hasPendingQuestItems(quest, receipt = [], resolvedActors = null) {
  const rewards = (quest.rewards?.items ?? []).filter((item) => item.source && item.id);
  const recipients = rewardRecipients(quest, resolvedActors);
  return rewards.some((reward) => !recipients.length || recipients.some((actorId) =>
    Array.from({ length: rewardQuantity(reward) }, (_, index) => rewardGrantId(quest, reward, actorId, index))
      .some((grant) => !receipt.includes(grant))));
}

async function deliverItemList(api, quest, items, recipients, receipt, saveReceipt, grantPrefix = '') {
  const list = (items ?? []).filter((item) => item.source && item.id);
  if (!list.length || !recipients.length) return 0;
  let delivered = 0;
  const sources = new Map();

  for (const actorId of recipients) {
    const route = `/actors/${encodeURIComponent(actorId)}/items`;
    let inventory;
    for (const reward of list) {
      const quantity = rewardQuantity(reward);
      for (let index = 0; index < quantity; index += 1) {
        const grant = rewardGrantId(quest, reward, actorId, index, grantPrefix);
        if (receipt.includes(grant)) continue;
        inventory ??= await api.get(route);
        if (!Array.isArray(inventory)) throw new Error(t('Reward.Error.Inventory'));
        if (!inventory.some((item) => itemData(item).loomAchievementGrant === grant)) {
          if (!sources.has(reward.source)) sources.set(reward.source, await resolveRewardItem(api, reward.source));
          const source = sources.get(reward.source);
          const data = { ...itemData(source), loomAchievementGrant: grant };
          if ((source.type === 'loom-achievement.questItem' || source.type === 'questItem') && !data.questKey && source.id) {
            data.questKey = source.id;
          }
          if (typeof data.quantity === 'number') data.quantity = 1;
          if (data.quantity && typeof data.quantity === 'object' && 'value' in data.quantity) {
            data.quantity = { ...data.quantity, value: 1 };
          }
          await api.post(route, {
            name: source.name,
            type: source.type,
            imgUrl: source.imgUrl ?? source.img ?? reward.icon ?? '',
            data
          });
          delivered += 1;
        }
        await saveReceipt(grant);
      }
    }
  }
  return delivered;
}

export async function deliverQuestItems(api, quest, receipt, saveReceipt, resolvedActors = null) {
  return deliverItemList(api, quest, quest.rewards?.items, rewardRecipients(quest, resolvedActors), receipt, saveReceipt);
}

export async function deliverStartItems(api, quest, actorIds, receipt, saveReceipt) {
  const recipients = [...new Set((actorIds ?? []).filter(Boolean))];
  return deliverItemList(api, quest, quest.startItems, recipients, receipt, saveReceipt, 'start');
}

/** Escolha de recompensa: entrega só o item escolhido a este personagem (recibo "choice", não duplica). */
export async function deliverRewardChoice(api, quest, choice, actorId, receipt, saveReceipt) {
  return deliverItemList(api, quest, [choice], [actorId], receipt, saveReceipt, 'choice');
}
