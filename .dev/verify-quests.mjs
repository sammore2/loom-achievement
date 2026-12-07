import assert from 'node:assert/strict';
import { AchievementStore, moveQuest } from '../scripts/store.js';
import { matchesQuestRoll, objectiveProgress } from '../scripts/quest-rules.js';
import { droppedRewardReference, hasPendingQuestItems, pickLibraryReward, resolveRewardItem } from '../scripts/quest-rewards.js';
import { rollQuestCheck } from '../scripts/quest-system-rolls.js';

const sword = { id: 'sword', name: 'Espada da Fronteira', type: 'weapon', imgUrl: '/sword.webp', data: { quantity: 30, damage: '1d8' } };
const inventories = { a: [], b: [] };
let failDelivery = true;
let savedState;
const api = {
  async get(path) {
    if (path === '/items/sword') return sword;
    if (path === '/compendium/browse/sources?type=Item') return [{ sourceId: 'srd5e/armas', name: 'Armas' }];
    if (path === '/compendium/browse/sources/srd5e%2Farmas/entries') return { entries: [{ id: 'sword', name: sword.name }] };
    if (path === '/compendium/sources/srd5e%2Farmas/entries-sheet/sword') return sword;
    const actorId = /^\/actors\/(.+)\/items$/.exec(path)?.[1];
    assert.ok(actorId, path);
    return structuredClone(inventories[actorId]);
  },
  async post(path, data) {
    const actorId = /^\/actors\/(.+)\/items$/.exec(path)?.[1];
    assert.ok(actorId, path);
    inventories[actorId].push(structuredClone(data));
    if (actorId === 'b' && failDelivery) {
      failDelivery = false;
      throw new Error('Connection dropped after inventory committed');
    }
  },
  async put(_path, payload) { if (payload.value) savedState = structuredClone(payload.value); }
};
const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'world' });
const quest = {
  id: 'mission', status: 'active', autoComplete: true, actorIds: ['a', 'b'], rewardActorIds: ['a', 'b'],
  requirements: [{ id: 'tracks', label: 'Encontrar o rastro', target: 2, mode: 'allRoll',
    roll: { mode: 'd20', label: 'Investigation', threshold: 15, systemId: 'srd5e' } }],
  rewards: { items: [{ id: 'reward', source: 'sword', quantity: 2 }] }
};
store.state.quests.push(quest);
await store.setSceneQuests('forest', { mission: ['tracks'] });
const objective = quest.requirements[0];
const participants = {
  a: { id: 'a', ownership: { playerA: 3 } },
  b: { id: 'b', ownership: '{"playerB":3}' }
};
const event = (id, userId, total, label = 'Skill Check: Investigation') => ({
  id, userId, formula: '1d20 + 2', roll: { total, meta: { label } }
});
const context = (actorId, stageId = 'forest') => ({
  actor: participants[actorId], stageId, systemId: 'srd5e', gmId: 'gm'
});
await store.recordRoll(event('1', 'playerA', 20), context('a', 'tavern'));
await store.recordRoll(event('2', 'playerA', 14), context('a'));
await store.recordRoll(event('3', 'playerA', 20, 'Skill Check: Stealth'), context('a'));
await store.recordRoll(event('4', 'playerB', 20), context('a'));
assert.equal(objectiveProgress(quest, objective).current, 0);
await store.recordRoll(event('5', 'playerA', 15), context('a'));
await store.recordRoll(event('6', 'playerA', 18), context('a'));
assert.equal(objectiveProgress(quest, objective).current, 1);
await assert.rejects(store.recordRoll(event('7', 'playerB', 17), context('b')), /Connection dropped/);
assert.equal(quest.status, 'completed');
assert.equal(objectiveProgress(quest, objective).current, 2);
assert.equal(savedState.itemGrants.length, 2);
assert.equal(hasPendingQuestItems(quest, savedState.itemGrants), true);
assert.equal(await store.completeQuest(quest.id), 1);
assert.equal(await store.completeQuest(quest.id), 0);
assert.equal(hasPendingQuestItems(quest, savedState.itemGrants), false);
assert.deepEqual([inventories.a.length, inventories.b.length], [2, 2]);
assert.ok([...inventories.a, ...inventories.b].every((item) => item.data.quantity === 1 && item.data.damage === '1d8'));

const manual = { id: 'manual', status: 'active', actorIds: ['a', 'b'],
  requirements: [{ id: 'rescue', mode: 'actors', target: 2 }] };
store.state.quests.push(manual);
await store.updateObjective('manual', 'rescue', 'add', 'a');
await store.updateObjective('manual', 'rescue', 'add', 'a');
assert.equal(objectiveProgress(manual, manual.requirements[0]).current, 1);
await store.updateObjective('manual', 'rescue', 'add', 'b');
assert.equal(objectiveProgress(manual, manual.requirements[0]).done, true);

const vampire = { mode: 'roll', roll: { mode: 'vtm', systemId: 'wod5e', label: 'Sagacidade + Investigação', threshold: 5 } };
const vtmResult = { roll: { total: 50, meta: { wod5e: true, diceData: {
  system: 'vampire', title: 'Sagacidade+Investigação',
  basicDice: { results: [{ result: 10 }, { result: 10 }, { result: 8 }, { result: 9, discarded: true }] },
  advancedDice: { results: [{ result: 2 }] }
} } } };
assert.equal(matchesQuestRoll(vampire, vtmResult, 'wod5e'), true);
assert.equal(matchesQuestRoll({ ...vampire, roll: { ...vampire.roll, threshold: 6 } }, vtmResult, 'wod5e'), false);

const chosen = await pickLibraryReward(api, [], async (_title, _label, choices) => choices[0].value);
assert.equal(chosen, 'Library:source/srd5e%2Farmas/sword');
assert.deepEqual(await resolveRewardItem(api, chosen), sword);
assert.equal(droppedRewardReference({ getData: () => JSON.stringify({
  type: 'Item', id: 'sword', sourceId: 'srd5e/armas', uuid: 'Compendium.srd5e/armas.sword'
}) }), chosen);
const openQuest = {
  id: 'open', status: 'active', autoComplete: true, requirements: [{ id: 'done', mode: 'actors', target: 1 }],
  rewards: { items: [{ id: 'open-reward', source: 'sword', quantity: 1 }] }
};
store.state.quests.push(openQuest);
await store.updateObjective('open', 'done', 'add', 'a');
assert.equal(openQuest.status, 'completed');
assert.equal(hasPendingQuestItems(openQuest, savedState.itemGrants), true);
assert.deepEqual([inventories.a.length, inventories.b.length], [2, 2]);
openQuest.rewardActorIds = ['a'];
assert.equal(await store.completeQuest(openQuest.id), 1);
assert.equal(hasPendingQuestItems(openQuest, savedState.itemGrants), false);
const checks = [
  { id: 'wod', systemId: 'wod5e', kind: 'pool', trait: 'attributes.wits', extraTrait: 'skills.investigation', threshold: 3 },
  { id: 'd20', systemId: 'srd5e', kind: 'skill', trait: 'investigation', threshold: 15 }
];
const structured = { id: 'investigate', mode: 'roll', checks };
let rollData;
globalThis.WOD5E = { api: { RollFromDataset: ({ dataset }) => { rollData = dataset; } } };
await rollQuestCheck({ id: 'mission' }, structured, checks[0], { id: 'a', system: {
  gamesystem: 'vampire', attributes: { wits: { value: 2 } }, skills: { investigation: { value: 3 } }
} });
assert.equal(rollData.valuePaths, 'attributes.wits.value skills.investigation.value');
assert.equal(rollData.difficulty, 3);
vtmResult.roll.meta.diceData.flavor = rollData.flavor;
assert.equal(matchesQuestRoll(structured, vtmResult, 'wod5e', 'mission'), true);
assert.equal(matchesQuestRoll(structured, vtmResult, 'wod5e', 'other-mission'), false);
globalThis.SDR5E = { roll: (opts) => { rollData = opts; } };
await rollQuestCheck({ id: 'mission' }, structured, checks[1], { id: 'a', systemData: {
  skills: { investigation: { total: 5, ability: 'int' } }
} });
assert.equal(rollData.parts[0].value, 5);
const tagged = { formula: '1d20 + 5', roll: { total: 16, meta: rollData.extraMeta } };
assert.equal(matchesQuestRoll(structured, tagged, 'srd5e', 'mission'), true);
assert.equal(matchesQuestRoll(structured, tagged, 'wod5e', 'mission'), false);
assert.equal(matchesQuestRoll(structured, event('4', 'playerA', 20), 'srd5e', 'mission'), false);
const ids = (list) => list.map((q) => q.id).join('');
const abc = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
assert.equal(ids(moveQuest(abc, 'c', 'a')), 'cab');
assert.equal(ids(moveQuest(abc, 'a', 'c')), 'bac');
assert.equal(ids(moveQuest(abc, 'a', null)), 'bca');
assert.equal(moveQuest(abc, 'x', 'a'), abc);
console.log('Quests: scene restriction, d20, Vampire V5, group progress, rewards, retry, and Library passed.');
