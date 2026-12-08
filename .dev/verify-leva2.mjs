import assert from 'node:assert/strict';
import { AchievementStore, isStartGrantFor, normalizeState } from '../scripts/store.js';
import {
  applyReputationDeltas, clampReputation, formatDelta, normalizeDeltas, normalizeFactions, normalizeReputation,
  pruneReputation, reputationChanges, reputationLevel, setReputationValues, factionRange, isDotScale, reputationLabel
} from '../scripts/quest-reputation.js';
import { isQuestReady } from '../scripts/quest-markers.js';
import { requiredObjectives } from '../scripts/quest-rules.js';
import { makeRewardChoice, makeQuestAbandon, readQuestAbandon, readRewardChoice } from '../scripts/quest-acceptance.js';

// Mock da API: a ficha do personagem começa vazia; itens de recompensa vêm de /items/<ref>.
function makeApi() {
  const posted = [];
  return {
    posted,
    async get(path) {
      if (path.startsWith('/items/')) return { name: 'Anel de Prata', type: 'loom-achievement.questItem', data: {} };
      if (path.startsWith('/actors/')) return [];
      return {};
    },
    async put() { return { ok: true }; },
    async post(route, body) { posted.push({ route, body }); return {}; }
  };
}

const actors = [
  { id: 'a', name: 'Aria', type: 'character', ownership: { u1: 3 } },
  { id: 'b', name: 'Bran', type: 'character', ownership: { u2: 3 } }
];

function makeStore(state, api = makeApi()) {
  const store = new AchievementStore({
    api,
    getWorldId: () => 'w',
    isGM: () => true,
    getActors: () => actors,
    isPlayerId: () => true
  });
  store.state = normalizeState(state);
  return store;
}

const camarilla = { id: 'cam', name: 'Camarilla', icon: 'fa-solid fa-crown', color: '#aa0000' };

// 1. Reputação: limites, níveis fixos e normalização
{
  assert.equal(clampReputation(250), 100);
  assert.equal(clampReputation(-300), -100);
  assert.equal(clampReputation('abc'), 0);
  assert.equal(reputationLevel(-60), 'hostile');
  assert.equal(reputationLevel(-59), 'unfriendly');
  assert.equal(reputationLevel(-20), 'unfriendly');
  assert.equal(reputationLevel(-19), 'neutral');
  assert.equal(reputationLevel(19), 'neutral');
  assert.equal(reputationLevel(20), 'friendly');
  assert.equal(reputationLevel(60), 'honored');
  assert.equal(reputationLevel(89), 'honored');
  assert.equal(reputationLevel(90), 'exalted');
  assert.equal(formatDelta(10), '+10');
  assert.equal(formatDelta(-5), '-5');
  assert.deepEqual(normalizeFactions([{ id: 'x', name: 'X' }, { name: 'sem id' }, null]).map((f) => f.id), ['x']);
  assert.deepEqual(normalizeReputation({ a: { cam: '30', bad: 'nope' }, b: 'lixo', c: null }), { a: { cam: 30 } });
  assert.deepEqual(normalizeDeltas([{ factionId: 'cam', amount: 0 }, { factionId: 'cam', amount: -15 }]), [{ factionId: 'cam', amount: -15 }]);
}

// 2. Reputação: somar só facções que existem; apagar facção tira do estado; mudanças para o banner
{
  const before = { a: { cam: 10 } };
  const after = applyReputationDeltas(before, ['a', 'b'], [{ factionId: 'cam', amount: 10 }, { factionId: 'ghost', amount: 5 }], [{ id: 'cam' }]).reputation;
  assert.deepEqual(after, { a: { cam: 20 }, b: { cam: 10 } });
  assert.deepEqual(before, { a: { cam: 10 } }, 'não muda o original');
  assert.deepEqual(pruneReputation(after, [{ id: 'cam' }]), { a: { cam: 20 }, b: { cam: 10 } });
  assert.deepEqual(pruneReputation(after, []), { a: {}, b: {} });
  assert.deepEqual(reputationChanges(before, after), [{ actorId: 'a', factionId: 'cam', delta: 10 }, { actorId: 'b', factionId: 'cam', delta: 10 }]);
  assert.deepEqual(setReputationValues({}, 'a', { cam: 500 }), { a: { cam: 100 } });
  // Escala própria por facção (Status da Camarilla 0..5).
  const status = { id: 'st', min: 0, max: 5 };
  assert.deepEqual(setReputationValues({}, 'a', { st: 9 }, [status]), { a: { st: 5 } });
  assert.deepEqual(applyReputationDeltas({}, ['a'], [{ factionId: 'st', amount: -2 }], [status]).reputation, { a: { st: 0 } });
  assert.deepEqual(pruneReputation({ a: { st: 40 } }, [status]), { a: { st: 5 } });
  assert.equal(isDotScale(status), true);
  assert.equal(isDotScale({}), false);
  assert.equal(reputationLabel(3, status, (k) => k), '3/5');
  assert.equal(reputationLabel(30, {}, (k) => k), 'Reputation.Level.friendly (30)');
  assert.deepEqual(factionRange({ min: 5, max: 1 }), { min: -100, max: 100 }, 'escala inválida volta ao padrão');
}

// 3. Objetivo bônus: fora da conclusão, fora do "pronta para entregar"
{
  const quest = {
    id: 'q1', status: 'active', autoComplete: true,
    requirements: [{ id: 'r1', mode: 'counter', current: 1, target: 1 }, { id: 'r2', mode: 'counter', current: 0, target: 1, optional: true }]
  };
  assert.deepEqual(requiredObjectives(quest).map((r) => r.id), ['r1']);
  assert.equal(isQuestReady(quest), true, 'bônus por fazer não impede a entrega');
}

// 4. Conclusão automática: o bônus não é forçado a ficar feito; a recompensa de reputação vai para quem concluiu
{
  const store = makeStore({
    factions: [camarilla],
    quests: [{
      id: 'q1', title: 'Caçada', status: 'active', autoComplete: true, actorIds: ['a'],
      acceptedBy: [{ actorId: 'a', userId: 'u1' }],
      reputation: [{ factionId: 'cam', amount: 10 }],
      requirements: [
        { id: 'r1', label: 'Matar', mode: 'counter', current: 0, target: 1 },
        { id: 'r2', label: 'Bônus', mode: 'counter', current: 0, target: 1, optional: true }
      ]
    }]
  });
  await store.updateObjective('q1', 'r1', 'add');
  const quest = store.state.quests[0];
  assert.equal(quest.status, 'completed');
  assert.equal(quest.requirements[1].current, 0, 'bônus não é forçado a ficar feito');
  assert.equal(store.state.reputation.a.cam, 10);
  assert.equal(store.state.reputation.b, undefined, 'quem não aceitou não ganha');
}

// 5. Falha: reputationOnFail; facção apagada não conta
{
  const store = makeStore({
    factions: [camarilla],
    quests: [{
      id: 'q2', title: 'Roubo', status: 'active', actorIds: ['a'],
      acceptedBy: [{ actorId: 'a', userId: 'u1' }],
      reputationOnFail: [{ factionId: 'cam', amount: -20 }, { factionId: 'ghost', amount: -5 }],
      requirements: [{ id: 'r1', mode: 'counter', current: 0, target: 1 }]
    }]
  });
  assert.equal(await store.failQuest('q2'), true);
  assert.equal(store.state.quests[0].status, 'failed');
  assert.equal(store.state.reputation.a.cam, -20);
  assert.equal(store.state.reputation.a.ghost, undefined);
}

// 6. Ajuste na mão e apagar facção (saveFactions limpa a reputação dela)
{
  const store = makeStore({ factions: [camarilla], reputation: { a: { cam: 30 } }, quests: [] });
  await store.setReputation('a', { cam: 150, ghost: 5 });
  assert.deepEqual(store.state.reputation, { a: { cam: 100 } });
  await store.saveFactions([]);
  assert.deepEqual(store.state.factions, []);
  assert.deepEqual(store.state.reputation, { a: {} });
}

// 7. Escolha de recompensa: pendente na conclusão, entrega só o escolhido, sem entregar duas vezes
{
  const api = makeApi();
  const store = makeStore({
    quests: [{
      id: 'q3', title: 'Ferreiro', status: 'active', autoComplete: true,
      acceptedBy: [{ actorId: 'a', userId: 'u1' }],
      rewardChoices: [{ source: 'itemX', id: 'choice1', name: 'Anel de Prata' }],
      requirements: [{ id: 'r1', mode: 'counter', current: 0, target: 1 }]
    }]
  }, api);
  await store.updateObjective('q3', 'r1', 'add');
  assert.deepEqual(store.state.quests[0].rewardChoicePending, ['a']);
  assert.equal(await store.chooseReward({ questId: 'q3', actorId: 'a', index: 0 }), true);
  assert.equal(api.posted.length, 1);
  assert.ok(api.posted[0].body.data.loomAchievementGrant.includes('choice'));
  assert.deepEqual(store.state.quests[0].rewardChoicePending, []);
  assert.equal(await store.chooseReward({ questId: 'q3', actorId: 'a', index: 0 }), false, 'a segunda escolha não faz nada');
  assert.equal(api.posted.length, 1, 'não entrega duas vezes');
}

// 8. Desistir: volta a Disponível quando ninguém mais aceitou; senão só sai quem desistiu
{
  const store = makeStore({
    quests: [{
      id: 'q4', title: 'Trilha', status: 'active', actorIds: ['a', 'b'],
      acceptedBy: [{ actorId: 'a', userId: 'u1' }, { actorId: 'b', userId: 'u2' }],
      itemGrants: [],
      requirements: [{ id: 'r1', mode: 'counter', current: 1, target: 3 }]
    }],
    itemGrants: [JSON.stringify(['start', 'q4', 'ref', 'a', 0]), JSON.stringify(['start', 'q4', 'ref', 'b', 0])]
  });
  assert.equal(await store.abandonQuest('q4', 'a'), 'left');
  assert.equal(store.state.quests[0].status, 'active');
  assert.equal(store.state.itemGrants.length, 1, 'recibo de início só de quem desistiu');
  assert.equal(await store.abandonQuest('q4', 'b'), 'reset');
  const quest = store.state.quests[0];
  assert.equal(quest.status, 'available');
  assert.deepEqual(quest.acceptedBy, []);
  assert.equal(quest.requirements[0].current, 0, 'progresso zerado');
  assert.deepEqual(store.state.itemGrants, []);
  assert.equal(await store.abandonQuest('q4', 'b'), null, 'quem não aceitou não desiste');
}

// 9. Recibo de item inicial por personagem
{
  assert.equal(isStartGrantFor(JSON.stringify(['start', 'q', 'r', 'a', 0]), 'q', 'a'), true);
  assert.equal(isStartGrantFor(JSON.stringify(['start', 'q', 'r', 'a', 0]), 'q', 'b'), false);
  assert.equal(isStartGrantFor('não é json', 'q', 'a'), false);
}

// 10. Pedidos pelo chat: só valem com o worldId certo e com os campos
{
  const quest = { id: 'q5' };
  const msg = (flags, worldId = 'w') => ({ userId: 'u1', worldId, flags: { 'loom-achievement': flags } });
  assert.deepEqual(readRewardChoice(msg({ chooseReward: makeRewardChoice(quest, 'a', 1) }), 'w'),
    { questId: 'q5', actorId: 'a', index: 1, userId: 'u1' });
  assert.equal(readRewardChoice(msg({ chooseReward: makeRewardChoice(quest, 'a', 1) }), 'outro'), null);
  assert.equal(readRewardChoice(msg({ chooseReward: { questId: 'q5', actorId: 'a', index: '1' } }), 'w'), null);
  assert.deepEqual(readQuestAbandon(msg({ abandonQuest: makeQuestAbandon(quest, 'a') }), 'w'),
    { questId: 'q5', actorId: 'a', userId: 'u1' });
  assert.equal(readQuestAbandon(msg({ abandonQuest: { questId: 'q5', actorId: '' } }), 'w'), null);
}

// 11. Retrocompatibilidade: missão antiga ganha os campos novos vazios; estado antigo ganha facções vazias
{
  const state = normalizeState({ quests: [{ id: 'old', title: 'Antiga', status: 'active' }] });
  const quest = state.quests[0];
  assert.deepEqual(quest.reputation, []);
  assert.deepEqual(quest.reputationOnFail, []);
  assert.deepEqual(quest.rewardChoices, []);
  assert.deepEqual(quest.rewardChoicePending, []);
  assert.equal(quest.deadline, '');
  assert.deepEqual(state.factions, []);
  assert.deepEqual(state.reputation, {});
  assert.equal(quest.status, 'active', 'missão antiga continua ativa');
}

console.log('verify-leva2: ok');
