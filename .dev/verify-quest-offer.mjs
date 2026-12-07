import assert from 'node:assert/strict';
import { AchievementStore } from '../scripts/store.js';
import { addAcceptedBy } from '../scripts/quest-rules.js';
import { achievementRecipients, questActorIds } from '../scripts/recipients.js';
import { npcQuestMarkers, questStateFor, isQuestReady, sceneOfferQuests } from '../scripts/quest-markers.js';
import { makeQuestOffer, readQuestOffer, readQuestTurnIn, makeQuestAcceptRequest } from '../scripts/quest-acceptance.js';

const isPlayerId = (id) => id !== 'gm';
const actors = [
  { id: 'A', name: 'Aragorn', ownership: { U1: 3 } },
  { id: 'B', name: 'Boromir', ownership: { U1: 3, U2: 3 } },
  { id: 'C', name: 'Cirion', ownership: { U2: 3 } },
  { id: 'NPC', name: 'Gandalf', ownership: { default: 0 } }
];
const objective = (id, mode, extra = {}) => ({ id, label: id, mode, current: 0, target: 1, ...extra });

// 1. acceptedBy: uma entrada por personagem, sem duplicar; sem personagem, uma por jogador
let list = addAcceptedBy(undefined, { actorId: 'A', userId: 'U1' });
list = addAcceptedBy(list, { actorId: 'A', userId: 'U1' });
list = addAcceptedBy(list, { actorId: 'C', userId: 'U2' });
list = addAcceptedBy(list, { actorId: '', userId: 'U3' });
list = addAcceptedBy(list, { actorId: '', userId: 'U3' });
list = addAcceptedBy(list, {});
assert.deepEqual(list, [{ actorId: 'A', userId: 'U1' }, { actorId: 'C', userId: 'U2' }, { actorId: '', userId: 'U3' }]);

// 2. Destinatários da conquista: contribuintes → quem aceitou → participantes do mestre → mundo todo
const base = { id: 'q', status: 'completed', actorIds: ['B'], requirements: [] };
const contributed = { ...base, actorIds: ['B', 'C'], requirements: [objective('r', 'actors', { contributors: ['C'] })], acceptedBy: [{ actorId: 'A', userId: 'U1' }] };
const accepted = { ...base, acceptedBy: [{ actorId: 'A', userId: 'U1' }, { actorId: '', userId: 'U3' }] };
const onlyParticipants = { ...base, acceptedBy: [] };
const none = { id: 'z', status: 'completed', actorIds: [], requirements: [], acceptedBy: [] };
assert.deepEqual(questActorIds(contributed), ['C'], 'quem fez progresso vem primeiro');
assert.deepEqual(questActorIds(accepted), ['A'], 'depois quem aceitou (sem personagem não entra)');
assert.deepEqual(questActorIds(onlyParticipants), ['B'], 'depois os participantes do mestre');
assert.deepEqual(questActorIds(none), []);
assert.equal(achievementRecipients('character', [none], { getActors: () => actors, isPlayerId }), null, 'sem nada = mundo todo');
assert.deepEqual(achievementRecipients('character', [accepted, onlyParticipants], { getActors: () => actors, isPlayerId }), []);
assert.deepEqual(achievementRecipients('character', [accepted], { getActors: () => actors, isPlayerId }), ['A']);
// jogador: dono do personagem que aceitou (U1 é dono de A)
assert.deepEqual(achievementRecipients('player', [accepted], { getActors: () => actors, isPlayerId }), ['U1']);

// 3. Estado da missão por cliente
const open = { id: 'o', status: 'available', giverActorId: 'NPC', actorIds: [], requirements: [objective('x', 'counter')] };
const restricted = { ...open, id: 'r', actorIds: ['C'] };
assert.equal(questStateFor(open, { userId: 'U1', actors }), 'available', 'sem participantes, qualquer jogador pega');
assert.equal(questStateFor(restricted, { userId: 'U1', actors }), null, 'jogador sem o personagem não vê');
assert.equal(questStateFor(restricted, { userId: 'U2', actors }), 'available', 'dono de C pega');
assert.equal(questStateFor(restricted, { userId: 'gm', isGM: true, actors }), 'available', 'mestre vê todas as disponíveis');

const running = { ...open, id: 'run', status: 'active', acceptedBy: [{ actorId: 'A', userId: 'U1' }], requirements: [objective('x', 'counter', { current: 0 })] };
assert.equal(questStateFor(running, { userId: 'U1', actors }), 'progress');
assert.equal(questStateFor(running, { userId: 'U2', actors }), null, 'outro jogador não vê o andamento');
const done = { ...running, requirements: [objective('x', 'counter', { current: 1 })] };
assert.equal(isQuestReady(done), true);
assert.equal(questStateFor(done, { userId: 'U1', actors }), 'ready');
assert.equal(isQuestReady({ ...done, status: 'completed' }), false);

// 4. Marcadores por NPC: prioridade ready > available > progress; sem NPC não entra
const quests = [
  { ...open, id: 'a1', title: 'Caça' },
  { ...running, id: 'a2', title: 'Ronda', giverActorId: 'NPC' },
  { ...done, id: 'a3', title: 'Entrega', giverActorId: 'NPC' },
  { ...open, id: 'a4', title: 'Sem dono', giverActorId: '' }
];
const markers = npcQuestMarkers(quests, { userId: 'U1', actors });
const npc = markers.get('NPC');
assert.equal(npc.state, 'ready');
assert.equal(npc.glyph, '?');
assert.equal(npc.color, '#ffd200');
assert.equal(npc.entries.length, 3);
assert.equal(npc.title, 'Caça, Ronda, Entrega');
assert.equal(markers.size, 1);
const onlyAvail = npcQuestMarkers([{ ...open, id: 'b' }], { userId: 'U1', actors }).get('NPC');
assert.deepEqual([onlyAvail.glyph, onlyAvail.color], ['!', '#ffd200']);
const onlyProgress = npcQuestMarkers([running], { userId: 'U1', actors }).get('NPC');
assert.deepEqual([onlyProgress.glyph, onlyProgress.color], ['?', '#9a9a9a']);
assert.equal(npcQuestMarkers([running], { userId: 'U2', actors }).size, 0, 'marcador é por cliente');

// 5. Mensagens de envio e entrega
const offerMessage = { userId: 'GM', worldId: 'w', flags: { 'loom-achievement': { offerQuest: makeQuestOffer({ id: 'q9', offerId: 'off9' }, ['A', 'A', 'B']) } } };
assert.deepEqual(readQuestOffer(offerMessage, 'w'), { questId: 'q9', offerId: 'off9', actorIds: ['A', 'B'] });
assert.equal(readQuestOffer(offerMessage, 'other-world'), null);
assert.equal(readQuestOffer({ ...offerMessage, flags: '{bad json' }, 'w'), null);
const turnIn = { userId: 'U1', worldId: 'w', flags: JSON.stringify({ 'loom-achievement': { turnInQuest: { questId: 'q9', actorId: 'A' } } }) };
assert.deepEqual(readQuestTurnIn(turnIn, 'w'), { questId: 'q9', actorId: 'A', userId: 'U1' });
assert.equal(makeQuestAcceptRequest({ id: 'q9' }, undefined).actorId, '');

// 6. Store: aceite grava acceptedBy; atribuição força o aceite sem prompt
const saved = [];
const api = { async get() { return {}; }, async put(url, body) { saved.push(body.value); return {}; } };
const store = new AchievementStore({
  api, getWorldId: () => 'w', isGM: () => true, getActors: () => actors, isPlayerId,
  onTrigger: () => {}
});
store.state.quests.push({ id: 'qa', title: 'A', status: 'available', offerId: 'off-a', actorIds: ['A', 'B'], requirements: [] });
assert.equal(await store.acceptQuest({ questId: 'qa', offerId: 'off-a', actorId: 'B', userId: 'U1' }, { actor: actors[1], gmId: 'gm' }), true);
assert.deepEqual(store.state.quests[0].acceptedBy, [{ actorId: 'B', userId: 'U1' }]);
assert.equal(store.state.quests[0].status, 'active');
store.state.quests.push({ id: 'qb', title: 'B', status: 'available', actorIds: ['C'], requirements: [] });
assert.equal(await store.assignQuest('qb', ['A', 'C']), 1, 'só quem é participante');
assert.deepEqual(store.state.quests[1].acceptedBy, [{ actorId: 'C', userId: 'U2' }]);
assert.equal(store.state.quests[1].status, 'active');
assert.equal(await store.assignQuest('qb', ['C']), 0, 'já ativa: nada a atribuir');

// 7. Ofertas da cena: só missões ligadas à cena, disponíveis para este jogador, sem NPC dador
const sceneQuests = [
  { ...open, id: 's1', giverActorId: '' },
  { ...open, id: 's2', giverActorId: 'NPC' },
  { ...open, id: 's3', giverActorId: '', actorIds: ['C'] },
  { ...running, id: 's4', giverActorId: '' },
  { ...open, id: 's5', giverActorId: '' }
];
const links = { s1: ['x'], s2: ['x'], s3: ['x'], s4: ['x'] };
assert.deepEqual(sceneOfferQuests(sceneQuests, links, { userId: 'U1', actors }).map((q) => q.id), ['s1'],
  'sem NPC dador, disponível, ligada à cena e pegável pelo jogador');
assert.deepEqual(sceneOfferQuests(sceneQuests, links, { userId: 'U2', actors }).map((q) => q.id), ['s1', 's3']);
assert.deepEqual(sceneOfferQuests(sceneQuests, {}, { userId: 'U1', actors }), []);

console.log('verify-quest-offer: ok');
