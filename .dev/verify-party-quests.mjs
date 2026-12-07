import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerStrings } from '../scripts/i18n.js';
import {
  effectiveParticipantIds, extractGroupMemberIds, isQuestVisibleToViewer, questAudience, resolvePartyActorIds, viewerQuest
} from '../scripts/recipients.js';
import { questStateFor } from '../scripts/quest-markers.js';
import { AchievementStore } from '../scripts/store.js';

registerStrings('en', JSON.parse(readFileSync('./lang/en.json', 'utf8')));

const isPlayerId = (id) => id !== 'gm';

const actors = [
  { id: 'A1', name: 'Alice', type: 'character', ownership: { U1: 3 } },
  { id: 'A2', name: 'Bruno', type: 'character', ownership: { U2: 3 } },
  { id: 'A3', name: 'Carla', type: 'character', ownership: { U3: 3 } },
  { id: 'NPC1', name: 'Barman', type: 'npc', ownership: { default: 0 } },
  {
    id: 'G1',
    name: 'A Sociedade',
    type: 'coterie',
    ownership: { default: 0 },
    data: JSON.stringify({ roster: [{ memberId: 'A1' }, { id: 'A2' }], patron: 'NPC1' })
  }
];
// Ciclo no objeto para testar proteção contra loop infinito
const cyclic = { ref: null, nested: { list: ['A2', 'A3'] } };
cyclic.ref = cyclic;
const groupCyclic = { id: 'G2', name: 'Ciclo', type: 'crew', data: cyclic, system: { extra: 'NPC1' } };

const users = [
  { id: 'gm', name: 'Mestre', role: 4 },
  { id: 'U1', name: 'Ana', role: 1 },
  { id: 'U2', name: 'Beto', role: 1 },
  { id: 'U3', name: 'Cris', role: 1 }
];

// 1. extractGroupMemberIds: campos arbitrários, JSON string, systemData, Actor. UUID, ciclo e inclusão de PCs do GM / NPCs
assert.deepEqual(extractGroupMemberIds(actors[4], actors, isPlayerId), ['A1', 'A2', 'NPC1']);
assert.deepEqual(extractGroupMemberIds(groupCyclic, [...actors, groupCyclic], isPlayerId).sort(), ['A2', 'A3', 'NPC1']);
const groupSystemData = {
  id: 'G3',
  name: 'O Dossiê Stoker',
  type: 'group',
  systemData: { members: ['Actor.A1', { uuid: 'Actor.A3' }], extra: 'NPC1' }
};
assert.deepEqual(extractGroupMemberIds(groupSystemData, [...actors, groupSystemData], isPlayerId), ['A1', 'A3', 'NPC1']);
assert.deepEqual(resolvePartyActorIds([...actors, groupSystemData], { groupActorId: 'G3', groupActorType: 'group', isPlayerId }), ['A1', 'A3', 'NPC1']);

// 2. resolvePartyActorIds: groupActorId, groupActorType, e fallback por donos
assert.deepEqual(resolvePartyActorIds(actors, { groupActorId: 'G1', groupActorType: 'coterie', isPlayerId }), ['A1', 'A2', 'NPC1']);
assert.deepEqual(resolvePartyActorIds(actors, { groupActorType: 'coterie', isPlayerId }), ['A1', 'A2', 'NPC1']);
assert.deepEqual(resolvePartyActorIds(actors, { groupActorType: 'missingType', isPlayerId }), ['A1', 'A2', 'A3']);

// 3. isQuestVisibleToViewer: grupo, ficha de grupo, individual e legada aberta
const partyQuest = { id: 'qp', status: 'active', isParty: true, actorIds: [], requirements: [] };
const groupSheetQuest = { id: 'qg', status: 'active', isParty: true, groupActorId: 'G1', actorIds: [], requirements: [] };
const soloQuest = { id: 'qs', status: 'active', actorIds: ['A1'], requirements: [] };
const legacyQuest = { id: 'ql', status: 'active', actorIds: [], requirements: [] };

assert.equal(isQuestVisibleToViewer(partyQuest, { userId: 'U3', actors, isPlayerId }), true);
assert.equal(isQuestVisibleToViewer(groupSheetQuest, { userId: 'U1', actors, groupActorType: 'coterie', isPlayerId }), true);
assert.equal(isQuestVisibleToViewer(groupSheetQuest, { userId: 'U3', actors, groupActorType: 'coterie', isPlayerId }), false);
assert.equal(isQuestVisibleToViewer(soloQuest, { userId: 'U1', actors, isPlayerId }), true);
assert.equal(isQuestVisibleToViewer(soloQuest, { userId: 'U2', actors, isPlayerId }), false);
assert.equal(isQuestVisibleToViewer(soloQuest, { userId: 'gm', isGM: true, actors, isPlayerId }), true);
assert.equal(isQuestVisibleToViewer(legacyQuest, { userId: 'U2', actors, isPlayerId }), true);

// 4. questStateFor + AchievementStore.acceptQuest para grupo inteiro
const store = new AchievementStore({
  api: { get: async () => ({ data: {} }), put: async () => ({ data: {} }) },
  getWorldId: () => 'w1',
  isGM: () => true,
  getActors: () => actors,
  isPlayerId
});
store.state.groupActorType = 'coterie';
const qOffer = {
  id: 'q1',
  title: 'Missão da Coterie',
  status: 'available',
  isParty: true,
  actorIds: [],
  requirements: [{ id: 'r1', label: 'Todos prontos', mode: 'allActors', current: 0, target: 1, contributors: [] }]
};
store.state.quests = [qOffer];

assert.deepEqual(effectiveParticipantIds(qOffer, { actors, groupActorType: 'coterie', isPlayerId }), ['A1', 'A2', 'NPC1']);
assert.equal(questStateFor(qOffer, { userId: 'U2', actors, groupActorType: 'coterie', isPlayerId }), 'available');

const accepted = await store.acceptQuest({ questId: 'q1', offerId: 'q1', userId: 'U1' }, { actor: actors[0], gmId: 'gm' });
assert.equal(accepted, true);
assert.equal(qOffer.status, 'active');
assert.deepEqual(qOffer.acceptedBy.map((e) => e.actorId), ['A1', 'A2', 'NPC1']);

// Mesmo antes de concluir, U2 (que não clicou aceitar) vê 'progress'; ao cumprir todos do grupo, U2 vê 'ready'
assert.equal(questStateFor(qOffer, { userId: 'U2', actors, groupActorType: 'coterie', isPlayerId }), 'progress');
await store.updateObjective('q1', 'r1', 'add', 'A1');
assert.equal(questStateFor(qOffer, { userId: 'U2', actors, groupActorType: 'coterie', isPlayerId }), 'progress');
await store.updateObjective('q1', 'r1', 'add', 'A2');
await store.updateObjective('q1', 'r1', 'add', 'NPC1');
assert.equal(questStateFor(qOffer, { userId: 'U2', actors, groupActorType: 'coterie', isPlayerId }), 'ready');

// 5. questAudience: badge e tooltip
assert.deepEqual(questAudience(partyQuest, { actors, users, groupActorType: 'coterie', isPlayerId }), {
  isParty: true,
  badge: 'Party',
  tooltip: 'Alice, Bruno, Barman',
  actorIds: ['A1', 'A2', 'NPC1']
});
assert.deepEqual(questAudience(groupSheetQuest, { actors, users, groupActorType: 'coterie', isPlayerId }), {
  isParty: true,
  badge: 'A Sociedade',
  tooltip: 'Alice, Bruno, Barman',
  actorIds: ['A1', 'A2', 'NPC1']
});
assert.deepEqual(questAudience(soloQuest, { actors, users, isPlayerId }), {
  isParty: false,
  badge: 'Alice',
  tooltip: 'Alice',
  actorIds: ['A1']
});
assert.deepEqual(questAudience({ id: 'qm', actorIds: ['A1', 'A2', 'A3'] }, { actors, users, isPlayerId }), {
  isParty: false,
  badge: 'Alice +2',
  tooltip: 'Alice, Bruno, Carla',
  actorIds: ['A1', 'A2', 'A3']
});

// 6. startItems: entregar ao aceitar / atribuir sem duplicar e preservando questKey
const postedItems = [];
const actorInventories = { A1: [], A2: [] };
const startApi = {
  async get(url) {
    if (url.startsWith('/items/')) {
      const id = decodeURIComponent(url.slice('/items/'.length));
      if (id === 'qi1') return { id: 'qi1', name: 'Carta Selada', type: 'loom-achievement.questItem', imgUrl: '/carta.png', data: { quantity: 1 } };
    }
    const match = /^\/actors\/([^/]+)\/items$/.exec(url);
    if (match) return actorInventories[decodeURIComponent(match[1])] ?? [];
    return { data: {} };
  },
  async put() { return { data: {} }; },
  async post(url, body) {
    const match = /^\/actors\/([^/]+)\/items$/.exec(url);
    const actorId = match ? decodeURIComponent(match[1]) : '';
    postedItems.push({ actorId, body });
    actorInventories[actorId]?.push({ id: `copy_${postedItems.length}`, ...body });
    return { id: `copy_${postedItems.length}` };
  }
};
const startStore = new AchievementStore({
  api: startApi,
  getWorldId: () => 'w1',
  isGM: () => true,
  getActors: () => actors,
  isPlayerId
});
startStore.state.groupActorType = 'coterie';
const qStartParty = {
  id: 'qstart',
  title: 'Convite da Corte',
  status: 'available',
  isParty: true,
  actorIds: [],
  startItems: [{ id: 'si1', source: 'qi1', name: 'Carta Selada', quantity: 1 }],
  requirements: []
};
const qStartSolo = {
  id: 'qsolo',
  title: 'Chave Secreta',
  status: 'available',
  actorIds: ['A2'],
  startItems: [{ id: 'si2', source: 'qi1', name: 'Carta Selada', quantity: 2 }],
  requirements: []
};
startStore.state.quests = [qStartParty, qStartSolo];

await startStore.acceptQuest({ questId: 'qstart', offerId: 'qstart', userId: 'U1' }, { actor: actors[0], gmId: 'gm' });
assert.equal(postedItems.length, 3, 'todos os membros do grupo (incluindo NPC/GM) recebem o item inicial');
assert.deepEqual(postedItems.map((p) => p.actorId).sort(), ['A1', 'A2', 'NPC1']);
assert.equal(postedItems[0].body.data.questKey, 'qi1', 'preserva questKey no Quest Item entregue');
assert.equal(startStore.state.itemGrants.length, 3);

// Reexecutar entrega não duplica
const dupCount = await startStore._deliverStartItems(qStartParty, ['A1', 'A2', 'NPC1']);
assert.equal(dupCount, 0);

// assignQuest também entrega startItems
await startStore.assignQuest('qsolo', ['A2']);
assert.equal(postedItems.filter((p) => p.actorId === 'A2').length, 3, '1 do grupo + 2 da solo');

// 7. deliverQuestStartItems ao salvar quest ativa + useQuestItem com GM override
const qDirect = {
  id: 'qdirect',
  title: 'Ativada Direto',
  status: 'active',
  actorIds: ['A1'],
  startItems: [{ id: 'si3', source: 'qi1', name: 'Carta Selada', quantity: 1 }],
  requirements: [{ id: 'u1', label: 'Usar carta', mode: 'use-item', itemKey: 'qi1', current: 0, target: 2 }]
};
startStore.state.quests.push(qDirect);
const deliveredDirect = await startStore.deliverQuestStartItems('qdirect');
assert.equal(deliveredDirect, 1);
assert.equal(await startStore.deliverQuestStartItems('qdirect'), 0, 'idempotente ao salvar de novo');

// Jogador não-participante é bloqueado, mas GM pode usar item em nome de NPC/personagem
assert.equal(await startStore.useQuestItem({ questId: 'qdirect', objectiveId: 'u1', stageId: '' }, { actor: actors[3], userId: 'U2' }), false);
assert.equal(await startStore.useQuestItem({ questId: 'qdirect', objectiveId: 'u1', stageId: '' }, { actor: actors[3], userId: 'gm', gmId: 'gm' }), true);
assert.equal(qDirect.requirements[0].current, 1);

// 8. revokeQuest retira a missão dos jogadores e limpa start grants para reentrega
await startStore.revokeQuest('qdirect');
assert.equal(qDirect.status, 'available');
assert.deepEqual(qDirect.acceptedBy, []);
assert.equal(qDirect.requirements[0].current, 0);
assert.equal(startStore.state.itemGrants.some((g) => g.includes('"qdirect"')), false);
actorInventories.A1 = [];
assert.equal(await startStore.deliverQuestStartItems('qdirect'), 1, 'pode reentregar startItems após retirar e limpar ficha');

// 9. perActor: quem cumpre conclui só para si; os demais seguem em andamento
const qPer = {
  id: 'qper', title: 'Individual', status: 'available', perActor: true, autoComplete: true, actorIds: ['A1', 'A2'],
  requirements: [{ id: 'pu', label: 'Usar', mode: 'use-item', itemKey: 'qi1', current: 0, target: 1 }]
};
startStore.state.quests.push(qPer);
assert.equal(await startStore.assignQuest('qper', ['A1', 'A2']), 2);
assert.equal(await startStore.useQuestItem({ questId: 'qper', objectiveId: 'pu', stageId: '' }, { actor: actors[0], userId: 'U1' }), true);
assert.equal(qPer.actorStates.A1.completed, true);
assert.equal(qPer.status, 'active', 'A2 ainda n\u00e3o concluiu');
assert.equal(qPer.requirements[0].current, 0, 'progresso global n\u00e3o muda');
assert.equal(viewerQuest(qPer, { userId: 'U1', actors }).status, 'completed');
assert.equal(viewerQuest(qPer, { userId: 'U2', actors }).status, 'active');
assert.equal(await startStore.useQuestItem({ questId: 'qper', objectiveId: 'pu', stageId: '' }, { actor: actors[1], userId: 'U2' }), true);
assert.equal(qPer.status, 'completed', 'todos conclu\u00edram');

console.log('Party quests checks passed');
