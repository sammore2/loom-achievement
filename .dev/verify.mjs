import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_THEMES, resolveTheme } from '../scripts/themes.js';
import { AchievementStore, createDefaultState, isRequirementDone } from '../scripts/store.js';
import { makeQuestAcceptRequest, readQuestAcceptRequest, QUEST_ACCEPT_SCOPE } from '../scripts/quest-acceptance.js';

// 1. Validate JSON manifests
const addon = JSON.parse(readFileSync('./addon.json', 'utf8'));
assert.equal(addon.name, 'loom-achievement');
assert.equal(addon.engine, 'loom');
assert.equal(addon.type, 'addon');
const flatKeys = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) =>
  v && typeof v === 'object' ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`]);
const langs = Object.fromEntries(addon.languages.map(({ lang, path }) => [lang, JSON.parse(readFileSync(`./${path}`, 'utf8'))]));
assert.ok(langs.en && langs['pt-BR'], 'addon declara en e pt-BR');
assert.equal(langs['pt-BR'].LOOM_ACH.Tracker.Title, 'Quest Tracker');
assert.deepEqual(flatKeys(langs['pt-BR']).sort(), flatKeys(langs.en).sort(), 'pt-BR e en têm as mesmas chaves');

// 2. Theme resolution
assert.equal(DEFAULT_THEMES.length >= 4, true);
assert.equal(resolveTheme(DEFAULT_THEMES, 'gothic-crimson', 'fantasy-classic').id, 'gothic-crimson');
assert.equal(resolveTheme(DEFAULT_THEMES, 'missing', 'gothic-crimson').id, 'gothic-crimson');

// 3. Store + auto-trigger logic
const puts = [];
const fired = [];
const mockApi = {
  async get() { return { data: {} }; },
  async put(url, body) { puts.push({ url, body }); return { data: {} }; }
};

const store = new AchievementStore({
  api: mockApi,
  getWorldId: () => 'world-1',
  isGM: () => true,
  onStateChange: () => {},
  onTrigger: (ach, payload) => fired.push({ ach, payload })
});

const quest = {
  id: 'q1',
  title: 'Infiltrar o Elísio',
  status: 'active',
  requirements: [{ id: 'r1', label: 'Falar com o Xerife', current: 1, target: 1 }]
};
store.state.quests.push(quest);
store.state.achievements.push({
  id: 'a1',
  title: 'Primeira Audiência',
  link: { type: 'requirement', questIds: ['q1'], reqId: 'r1' }
});

assert.equal(isRequirementDone(quest.requirements[0]), true);
const triggered = await store.checkAutoTriggersForQuest(quest, 'r1');
assert.equal(triggered.length, 1);
assert.equal(fired.length, 1);
assert.equal(fired[0].ach.id, 'a1');
assert.ok(store.state.unlocked['a1']);
assert.equal(puts.length, 1);
assert.equal(puts[0].body.value.bannerEvents[0].id, fired[0].payload.id);

let persisted = createDefaultState();
const observed = [];
let fail = false;
const api = {
  async get() { return { state: structuredClone(persisted) }; },
  async put(url, body) {
    assert.match(url, /\/state$/);
    if (fail) throw new Error('save failed');
    persisted = structuredClone(body.value);
  }
};
const gm = new AchievementStore({ api, getWorldId: () => 'world-1', isGM: () => true });
const player = new AchievementStore({
  api, getWorldId: () => 'world-1', isGM: () => false,
  onTrigger: (achievement) => observed.push(achievement.id)
});
gm.state.quests.push(structuredClone(quest));
gm.state.achievements.push({ id: 'on-finish', link: { type: 'quest', questIds: ['q1'] } });
await gm.saveState();
await player.load();
assert.deepEqual(await gm.checkAutoTriggersForQuest(gm.state.quests[0], 'r1'), []);
assert.equal(gm.state.unlocked['on-finish'], undefined);
gm.state.quests[0].status = 'completed';
fail = true;
await assert.rejects(gm.checkAutoTriggersForQuest(gm.state.quests[0]), /save failed/);
assert.equal(gm.state.unlocked['on-finish'], undefined);
assert.equal(gm.state.bannerEvents.length, 0);
fail = false;
await gm.completeQuest('q1');
await player._poll();
await player._poll();
assert.deepEqual(observed, ['on-finish']);
const offer = { id: 'offered', status: 'available', offerId: 'new-offer', actorIds: ['actor-1'], requirements: [{ id: 'r2', current: 0, target: 1 }] };
gm.state.quests.push(offer);
const message = {
  userId: 'player-1', worldId: 'world-1',
  flags: JSON.stringify({ [QUEST_ACCEPT_SCOPE]: { acceptQuest: makeQuestAcceptRequest(offer, 'actor-1') } })
};
assert.equal(readQuestAcceptRequest(message, 'wrong-world'), null);
const request = readQuestAcceptRequest(message, 'world-1');
assert.equal(await player.acceptQuest(request), false);
assert.equal(await gm.acceptQuest(request, { actor: { id: 'actor-1', ownership: { 'other-player': 3 } } }), false);
const actor = { id: 'actor-1', ownership: { 'player-1': 3 } };
assert.equal(await gm.acceptQuest({ ...request, offerId: 'old-offer' }, { actor }), false);
assert.equal(offer.status, 'available');
assert.equal(await gm.acceptQuest(request, { actor }), true);
assert.equal(await gm.acceptQuest(request, { actor }), false);
await player._poll();
assert.equal(player.state.quests.find((entry) => entry.id === offer.id).status, 'active');

console.log('ALL CHECKS PASSED');
