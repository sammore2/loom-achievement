import assert from 'node:assert/strict';
import { AchievementStore } from '../scripts/store.js';

const api = { async get() { return {}; }, async put() { return { ok: true }; } };
const fired = [];
const store = new AchievementStore({ api, getWorldId: () => 'w', isGM: () => true, onTrigger: (a) => fired.push(a.id) });
store.state.quests.push({ id: 'q', status: 'active', autoComplete: true, requirements: [
  { id: 'r1', current: 0, target: 1 }, { id: 'r2', current: 0, target: 1 }] });
store.state.achievements.push(
  { id: 'onReq', link: { type: 'requirement', questIds: ['q'], reqId: 'r1' } },
  { id: 'onQuest', link: { type: 'quest', questIds: ['q'] } });

// Mestre já tinha testado com "Exibir" (desbloqueio manual / legado sem source)
await store.triggerAchievement('onReq');
store.state.unlocked.onQuest = { unlockedAt: 1 };
fired.length = 0;

await store.updateObjective('q', 'r1', 'add');
assert.deepEqual(fired, ['onReq'], 'manual anterior não bloqueia o automático do requisito');
await store.updateObjective('q', 'r1', 'add');
assert.deepEqual(fired, ['onReq'], 'não repete enquanto o objetivo segue completo');
await store.updateObjective('q', 'r2', 'add');
assert.deepEqual(fired, ['onReq', 'onQuest'], 'completar a quest dispara a conquista da quest');
assert.equal(store.state.quests[0].status, 'completed');

// desmarcar o objetivo reabre a conquista do requisito
store.state.quests[0].status = 'active';
await store.updateObjective('q', 'r1', 'remove');
assert.equal(store.state.unlocked.onReq, undefined);
assert.equal(store.state.unlocked.onQuest, undefined);
await store.updateObjective('q', 'r1', 'add');
assert.deepEqual(fired.slice(2), ['onReq', 'onQuest']);

// manual depois de auto não habilita repetição
await store.triggerAchievement('onReq');
assert.equal(store.state.unlocked.onReq.source, 'auto');
console.log('Auto-trigger checks passed');
