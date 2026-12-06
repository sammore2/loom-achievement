import assert from 'node:assert/strict';
import { AchievementStore, normalizeState } from '../scripts/store.js';
import { achievementRecipients, isUnlockedFor, sceneRecipientOptions } from '../scripts/recipients.js';
import { achievementSheetHtml } from '../scripts/sheet-tab.js';

const isPlayerId = (id) => id !== 'gm';
const actors = [
  { id: 'A', name: 'Aragorn', ownership: { U1: 3, gm: 3, default: 0 } },
  { id: 'B', name: 'Boromir', ownership: JSON.stringify({ U1: 3 }) },
  { id: 'C', name: 'Cirion', ownership: { U2: 3 } }
];

// 1. Migração: questId antigo vira questIds; scope padrão é player; entrada sem listas vale para todos
const legacy = normalizeState({
  achievements: [{ id: 'old', link: { type: 'quest', questId: 'q1' } }],
  unlocked: { old: { unlockedAt: 1, source: 'manual' } }
});
assert.deepEqual(legacy.achievements[0].link.questIds, ['q1']);
assert.equal(legacy.achievements[0].link.questId, undefined);
assert.equal(legacy.achievements[0].scope, 'player');
assert.equal(isUnlockedFor(legacy.unlocked.old, 'player', 'U9'), true, 'entrada antiga vale para o mundo todo');
assert.equal(isUnlockedFor(legacy.unlocked.old, 'character', 'A'), true);
const requirementLegacy = normalizeState({ achievements: [{ id: 'r', link: { type: 'requirement', questId: 'q', reqId: 'o' } }] });
assert.deepEqual(requirementLegacy.achievements[0].link.questIds, ['q']);
assert.equal(requirementLegacy.achievements[0].link.reqId, 'o');

// 2. Automático com várias missões, scope player: participou de TODAS (dono dos personagens)
let persisted = null;
const api = { async get() { return {}; }, async put(url, body) { persisted = body.value; } };
const fired = [];
const store = new AchievementStore({
  api, getWorldId: () => 'w', isGM: () => true, getActors: () => actors, isPlayerId,
  onTrigger: (ach) => fired.push(ach.id)
});
const mission = (id, status, mode, contributors) => ({
  id, status, requirements: [{ id: `${id}-o`, mode, contributors, current: 0, target: 1 }]
});
store.state.quests.push(mission('q1', 'completed', 'actors', ['A']), mission('q2', 'active', 'actors', ['B']));
store.state.achievements.push(
  { id: 'team', scope: 'player', link: { type: 'quest', questIds: ['q1', 'q2'] } },
  { id: 'team-char', scope: 'character', link: { type: 'quest', questIds: ['q1', 'q2'] } }
);
assert.deepEqual(await store.checkAutoTriggersForQuest(store.state.quests[0]), [], 'q2 ainda não concluída');
store.state.quests[1].status = 'completed';
await store.checkAutoTriggersForQuest(store.state.quests[1]);
assert.deepEqual(fired, ['team'], 'libera quando todas estão concluídas');
const teamEntry = store.state.unlocked.team;
assert.deepEqual(teamEntry.userIds.map((item) => item.id), ['U1'], 'U1 fez as duas missões com personagens diferentes');
assert.equal(isUnlockedFor(teamEntry, 'player', 'U1'), true);
assert.equal(isUnlockedFor(teamEntry, 'player', 'U2'), false);
assert.equal(store.state.unlocked['team-char'], undefined, 'personagens em comum: nenhum (A e B são diferentes)');

// Mesmo personagem nas duas missões: vale para o personagem
const same = [{ id: 'q1', status: 'completed', requirements: [{ id: 'x', mode: 'actors', contributors: ['A'], target: 1 }] },
  { id: 'q2', status: 'completed', requirements: [{ id: 'y', mode: 'actors', contributors: ['A', 'C'], target: 1 }] }];
assert.deepEqual(achievementRecipients('character', same, { getActors: () => actors, isPlayerId }), ['A']);
assert.deepEqual(achievementRecipients('player', same, { getActors: () => actors, isPlayerId }), ['U1']);
// Sem participantes registrados em nenhuma missão: mundo todo (null)
assert.equal(achievementRecipients('player', [{ id: 'z', requirements: [] }], { getActors: () => actors, isPlayerId }), null);

// 3. Manual: adiciona pessoas à lista; lista vazia volta a valer para o mundo todo
store.state.achievements.push({ id: 'manual', scope: 'character', link: { type: 'manual', questIds: [] } });
await store.triggerAchievement('manual', { recipients: ['A'] });
assert.deepEqual(store.state.unlocked.manual.actorIds.map((item) => item.id), ['A']);
await store.triggerAchievement('manual', { recipients: ['B'] });
assert.deepEqual(store.state.unlocked.manual.actorIds.map((item) => item.id), ['A', 'B'], 'segundo desbloqueio adiciona à lista');
assert.equal(isUnlockedFor(store.state.unlocked.manual, 'character', 'C'), false);
await store.triggerAchievement('manual', { recipients: [] });
assert.equal(store.state.unlocked.manual.actorIds, undefined, 'lista vazia = mundo todo');
assert.equal(isUnlockedFor(store.state.unlocked.manual, 'character', 'C'), true);
assert.ok(persisted?.unlocked?.manual, 'estado salvo');

// 4. Escolha da cena: personagens, ou jogadores donos deles
const scene = { actors, sceneActorIds: ['A', 'B', 'C'], isPlayerId };
assert.deepEqual(sceneRecipientOptions('character', scene).map((o) => o.id), ['A', 'B', 'C']);
assert.deepEqual(sceneRecipientOptions('player', scene).map((o) => o.id), ['U1', 'U2']);
assert.deepEqual(sceneRecipientOptions('player', { ...scene, sceneActorIds: ['C'] }).map((o) => o.id), ['U2']);

// 5. Aba da ficha: personagem e jogador dono; sem dono jogador, só a seção do personagem
const state = {
  achievements: [
    { id: 'p1', title: 'Herói <b>', scope: 'player' },
    { id: 'c1', title: 'Espadachim', scope: 'character' }
  ],
  unlocked: {
    p1: { userIds: [{ id: 'U1', unlockedAt: 1700000000000 }] },
    c1: { actorIds: [{ id: 'A', unlockedAt: 1700000000000 }] }
  }
};
const sheetA = achievementSheetHtml(state, actors[0], isPlayerId);
assert.match(sheetA, /Espadachim/);
assert.match(sheetA, /Herói &lt;b&gt;/, 'texto escapado');
assert.doesNotMatch(sheetA, /<b>/);
const sheetC = achievementSheetHtml(state, actors[2], isPlayerId);
assert.doesNotMatch(sheetC, /Espadachim|Herói/);
const npc = achievementSheetHtml(state, { id: 'N', ownership: { gm: 3 } }, isPlayerId);
assert.equal((npc.match(/<h3>/g) ?? []).length, 1, 'sem jogador dono, a seção do jogador some');
assert.equal((sheetA.match(/<h3>/g) ?? []).length, 2);
assert.equal(achievementSheetHtml(state, null, isPlayerId), '');

console.log('Recipients, migration and sheet checks passed');
