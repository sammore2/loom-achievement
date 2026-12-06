import assert from 'node:assert/strict';
import { AchievementStore, createDefaultState } from '../scripts/store.js';
import {
  QUEST_ITEM_TYPE, QUEST_USE_SCOPE, holderFor, planConsumeOne, questItemHolders, readQuestUseRequest
} from '../scripts/quest-items.js';

const key = 'relic-1';
const item = (id, quantity = 1) => ({ id, type: QUEST_ITEM_TYPE, data: { questKey: key, quantity } });

// Consumo de 1 unidade: sem item => null; pilha de 3 => sobra 2; ficha de 1 => remove a ficha (quantity null).
assert.equal(planConsumeOne([{ id: 'x', type: 'equipment', data: { questKey: key } }], key), null, 'item de outro tipo não conta');
assert.equal(planConsumeOne([], key), null, 'sem inventário => null');
assert.equal(planConsumeOne([item('a', 3)], key).quantity, 2, 'pilha de 3 => sobra 2');
assert.equal(planConsumeOne([item('b', 1)], key).quantity, null, 'ficha de 1 => remove');

// Quem tem o item: só entra quem tem; o dono que tem é o escolhido, quem não tem fica de fora.
const actors = [{ id: 'pc1', name: 'Ana' }, { id: 'pc2', name: 'Bento' }, { id: 'pc3', name: 'Cy' }];
const inventories = [[item('i1', 2)], [], [item('i2'), item('i3')]];
const holders = questItemHolders(actors, inventories, key);
assert.deepEqual(holders, [{ id: 'pc1', name: 'Ana', quantity: 2 }, { id: 'pc3', name: 'Cy', quantity: 2 }]);
assert.equal(holderFor(holders, ['pc2']), null, 'sem nenhum personagem com o item => bloqueado');
assert.equal(holderFor(holders, ['pc3', 'pc1']).id, 'pc1', 'primeiro dono que tem o item');

// Pedido do jogador: só vale com a mensagem do mesmo mundo e com a flag do addon.
const message = { userId: 'u1', worldId: 'w', flags: { [QUEST_USE_SCOPE]: { useItem: { questId: 'q', objectiveId: 'o', actorId: 'pc1', stageId: 's1' } } } };
assert.deepEqual(readQuestUseRequest(message, 'w'), { questId: 'q', objectiveId: 'o', actorId: 'pc1', stageId: 's1', userId: 'u1' });
assert.equal(readQuestUseRequest({ ...message, worldId: 'outro' }, 'w'), null, 'outro mundo é ignorado');

// Estado no mestre: contagem, dono, cena e limite.
let persisted = createDefaultState();
let saves = 0;
const api = {
  async get() { return { state: structuredClone(persisted) }; },
  async put(_url, body) { saves += 1; persisted = structuredClone(body.state); }
};
const store = new AchievementStore({ api, getWorldId: () => 'w', isGM: () => true, onTrigger: () => {} });
store.state.quests.push({
  id: 'q', title: 'Relíquia', status: 'active', actorIds: ['pc1', 'pc2'], autoComplete: false,
  requirements: [{ id: 'use', label: 'Ativar a relíquia', mode: 'use-item', itemKey: key, target: 2, current: 0 }]
});
const owner = { id: 'pc1', ownership: { u1: 3 } };
const stranger = { id: 'pc2', ownership: { u2: 3 } };
const objective = () => store.state.quests[0].requirements[0];

// Sem ser dono do personagem: não conta.
assert.equal(await store.useQuestItem({ questId: 'q', objectiveId: 'use', actorId: 'pc2', stageId: '' }, { actor: stranger, userId: 'u1' }), false);
assert.equal(objective().current, 0);

// Cena vinculada: fora da cena certa não conta; na cena certa conta.
store.state.sceneQuests = { s1: { q: ['use'] } };
assert.equal(await store.useQuestItem({ questId: 'q', objectiveId: 'use', actorId: 'pc1', stageId: 's2' }, { actor: owner, userId: 'u1' }), false, 'cena errada');
assert.equal(objective().current, 0);
assert.equal(await store.useQuestItem({ questId: 'q', objectiveId: 'use', actorId: 'pc1', stageId: 's1' }, { actor: owner, userId: 'u1' }), true);
assert.equal(objective().current, 1, 'uso na cena certa soma 1');
assert.equal(await store.useQuestItem({ questId: 'q', objectiveId: 'use', actorId: 'pc1', stageId: 's1' }, { actor: owner, userId: 'u1' }), true);
assert.equal(objective().current, 2);
assert.equal(await store.useQuestItem({ questId: 'q', objectiveId: 'use', actorId: 'pc1', stageId: 's1' }, { actor: owner, userId: 'u1' }), false, 'já concluído não passa do alvo');
assert.equal(objective().current, 2);
store.state.sceneQuests = {};

// Recontagem do tracker: grava os donos sem mexer no progresso de "use-item"; sem mudança não salva de novo.
const before = saves;
await store.setItemObjectiveProgress('q', 'use', { current: 0, holders: [{ id: 'pc1', name: 'Ana', quantity: 1 }] });
assert.equal(saves, before + 1, 'grava os donos');
assert.equal(objective().current, 2, 'use-item não é recontado pelo inventário');
assert.deepEqual(objective().holders, [{ id: 'pc1', name: 'Ana', quantity: 1 }]);
await store.setItemObjectiveProgress('q', 'use', { current: 0, holders: [{ id: 'pc1', name: 'Ana', quantity: 1 }] });
assert.equal(saves, before + 1, 'sem mudança, não salva');

console.log('Use item: holders, consume plan, request, owner, scene and limit passed');
