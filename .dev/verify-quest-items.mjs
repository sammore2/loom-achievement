import assert from 'node:assert/strict';
import { AchievementStore, createDefaultState } from '../scripts/store.js';
import { QUEST_ITEM_TYPE, consumeQuestItems, countQuestItems, createQuestItemTracker, questItemKey } from '../scripts/quest-items.js';

const key = 'world-item-1';
const item = (id, quantity, extra = {}) => ({ id, type: QUEST_ITEM_TYPE, data: { questKey: key, quantity, ...extra } });

// Contagem: só itens do tipo, da mesma chave, somando quantidades; dados em string também valem.
assert.equal(countQuestItems([[item('a', 2), { id: 'b', type: 'equipment', data: { questKey: key, quantity: 5 } }],
  [{ id: 'c', type: QUEST_ITEM_TYPE, data: JSON.stringify({ questKey: key }) }, item('d', 1, { questKey: 'other' })]], key), 3);
assert.equal(questItemKey({ id: 'x', type: QUEST_ITEM_TYPE, data: {} }), 'x');

// Sincronização com o store real.
let persisted = createDefaultState();
const api = {
  async get() { return { state: structuredClone(persisted) }; },
  async put(_url, body) { persisted = structuredClone(body.state); }
};
const fired = [];
const store = new AchievementStore({ api, getWorldId: () => 'w', isGM: () => true, onTrigger: (ach) => fired.push(ach.id) });
store.state.quests.push({
  id: 'q', title: 'Relíquia', status: 'active', actorIds: ['pc1', 'pc2'], autoComplete: false,
  requirements: [{ id: 'o', label: 'Trazer 3 relíquias', mode: 'item', itemKey: key, target: 3, current: 0 }]
});
store.state.achievements.push({ id: 'ach', scope: 'character', link: { type: 'requirement', questIds: ['q'], reqId: 'o' } });

const inventories = { pc1: [item('i1', 1)], pc2: [item('i2', 1)], npc: [item('i3', 9)] };
const tracker = createQuestItemTracker({
  store, isGM: () => true,
  getActors: () => [{ id: 'pc1' }, { id: 'pc2' }, { id: 'npc' }],
  readInventory: async (id) => inventories[id] ?? []
});
await tracker.sync();
assert.equal(store.state.quests[0].requirements[0].current, 2, 'conta só participantes');
assert.deepEqual(fired, []);

inventories.pc2.push(item('i4', 1));
await tracker.sync();
assert.equal(store.state.quests[0].requirements[0].current, 3);
assert.deepEqual(fired, ['ach'], 'achievement do objetivo dispara');

inventories.pc2.pop();
await tracker.sync();
assert.equal(store.state.quests[0].requirements[0].current, 2, 'perder o item volta o progresso');
assert.equal(store.state.unlocked.ach, undefined, 'achievement automático é retravado');

// Consumo ao concluir: remove até a meta, reduzindo pilhas quando preciso.
const removed = [];
const bag = { pc1: [item('s1', 2)], pc2: [item('s2', 4)] };
await consumeQuestItems({
  quest: store.state.quests[0],
  getActors: () => [],
  readInventory: async (id) => bag[id] ?? [],
  isConsumable: (k) => k === key,
  deleteItem: async (actorId, entry, quantity) => removed.push([actorId, entry.id, quantity])
});
assert.deepEqual(removed, [['pc1', 's1', null], ['pc2', 's2', 3]]);

// Item dado a todos no início: sai da ficha de cada membro (quem aceitou também), mesmo sem objetivo.
const given = (id, questId, actorId) => ({ id, type: QUEST_ITEM_TYPE, data: { questKey: 'map', loomAchievementGrant: JSON.stringify(['start', questId, 'r1', actorId, 0]) } });
const groupBag = { pc1: [given('g1', 'qg', 'pc1')], pc3: [given('g3', 'qg', 'pc3'), given('other', 'qx', 'pc3')] };
const gone = [];
await consumeQuestItems({
  quest: { id: 'qg', actorIds: ['pc1'], acceptedBy: [{ actorId: 'pc3', userId: 'u3' }], requirements: [] },
  getActors: () => [],
  readInventory: async (id) => groupBag[id] ?? [],
  isConsumable: () => false,
  deleteItem: async (actorId, entry) => gone.push([actorId, entry.id])
});
assert.deepEqual(gone, [['pc1', 'g1'], ['pc3', 'g3']], 'só os itens desta missão, de todos do grupo');

console.log('Quest items: count, sync, relock and consume passed');
