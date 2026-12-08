import assert from 'node:assert/strict';
import { AchievementStore, normalizeState } from '../scripts/store.js';
import { chainOf, arcRows, prereqsMet, isChainStep, normalizeArcs, migrateArcs, moveQuestInArcs, nextStepId } from '../scripts/quest-chain.js';
import { npcQuestMarkers, questStateFor } from '../scripts/quest-markers.js';
import { rollOutcome } from '../scripts/quest-rules.js';

const api = { async get() { return {}; }, async put() { return { ok: true }; }, async post() {} };
const actors = [{ id: 'a', name: 'Aria', ownership: { playerA: 3 } }];
const rollObjective = (id, extra = {}) => ({
  id, label: id, mode: 'roll', current: 0, target: 1,
  roll: { mode: 'd20', label: 'Investigation', threshold: 15, systemId: 'srd5e' }, ...extra
});
const event = (id, total, label = 'Investigation', userId = 'playerA') => ({
  id, userId, formula: '1d20 + 2', roll: { total, meta: { label: `Skill Check: ${label}` } }
});
const context = { stageId: 'forest', systemId: 'srd5e', actor: actors[0], gmId: 'gm' };
const quest = (id, extra = {}) => ({ id, title: `Quest ${id}`, status: 'hidden', requirements: [], ...extra });
const arc = (id, questIds, extra = {}) => ({ id, title: id, questIds, nextMode: 'offer', ...extra });

// 1. chainOf: arco linear, etapa atual, título do arco, arco de uma missão só
{
  const quests = [
    quest('A', { status: 'completed' }),
    quest('B', { status: 'active' }),
    quest('C', { status: 'hidden' })
  ];
  const arcs = [arc('ato', ['A', 'B', 'C'], { title: 'O Anel' })];
  const chain = chainOf(quests, 'B', arcs);
  assert.equal(chain.rootId, 'ato');
  assert.equal(chain.title, 'O Anel');
  assert.deepEqual(chain.steps.map((s) => [s.quest.id, s.state]), [['A', 'done'], ['B', 'current'], ['C', 'locked']]);
  assert.equal(chain.index, 1);
  assert.equal(chain.total, 3);
  assert.equal(chainOf(quests, 'C', arcs).index, 1);
  assert.equal(chainOf([quest('solo')], 'solo', []), null, 'missão fora de arco não tem arco');
  assert.equal(chainOf([quest('s')], 's', [arc('um', ['s'])]).total, 1, 'arco com uma missão também é arco');
}

// 2. desvio por falha: entra logo depois da etapa falhada e o resto do arco fica travado; desvio não tomado fica fora
{
  const quests = [
    quest('A', { status: 'failed', nextOnFailQuestId: 'F' }),
    quest('B', { status: 'hidden' }),
    quest('F', { status: 'active' })
  ];
  const arcs = [arc('x', ['A', 'B'])];
  const chain = chainOf(quests, 'F', arcs);
  assert.deepEqual(chain.steps.map((s) => [s.quest.id, s.state]), [['A', 'failed'], ['F', 'current'], ['B', 'locked']]);
  assert.equal(chainOf(quests, 'B', arcs).containsQuest, true, 'a etapa seguinte aparece travada');
  assert.equal(nextStepId(quests[0], 'completed', arcs), 'B');
  assert.equal(nextStepId(quests[0], 'failed', arcs), 'F');

  const notTaken = [quest('A', { status: 'active', nextOnFailQuestId: 'F' }), quest('F', { status: 'hidden' })];
  assert.equal(chainOf(notTaken, 'F', [arc('y', ['A'])]).containsQuest, false, 'desvio que não foi tomado não entra no caminho');

  const finished = chainOf([quest('X', { status: 'completed' }), quest('Y', { status: 'completed' })], 'X', [arc('z', ['X', 'Y'])]);
  assert.equal(finished.index, 1, 'sem etapa atual, o selo fica na última');
}

// 3. ciclo na migração não trava e cada missão entra uma vez; ciclo sem raiz não vira arco
{
  const raw = [
    { id: 'R', title: 'R', nextQuestId: 'A' },
    { id: 'A', title: 'A', nextQuestId: 'B' },
    { id: 'B', title: 'B', nextQuestId: 'A' },
    { id: 'P', title: 'P', nextQuestId: 'Q' },
    { id: 'Q', title: 'Q', nextQuestId: 'P' }
  ];
  const state = normalizeState({ quests: raw });
  assert.deepEqual(state.arcs.map((a) => a.questIds), [['R', 'A', 'B']]);
}

// 4. arcRows: arco vira uma linha (etapa atual); "concluídas" mostra a última do arco
{
  const quests = [
    quest('A', { status: 'completed' }),
    quest('B', { status: 'active' }),
    quest('C', { status: 'available' }),
    quest('S', { status: 'active' })
  ];
  const arcs = [arc('ato', ['A', 'B', 'C'])];
  const rows = arcRows(quests, quests, arcs);
  assert.deepEqual(rows.map((row) => row.quest.id), ['B', 'S']);
  assert.equal(rows[0].chain.index + 1, 2);
  assert.deepEqual(rows[0].members, ['A', 'B', 'C']);
  const done = arcRows(quests.filter((q) => q.status === 'completed'), quests, arcs);
  assert.deepEqual(done.map((row) => row.quest.id), ['A']);
}

// 5. pré-requisito: jogador não vê a oferta; o mestre vê; sem a missão pré-requisito não trava
{
  const quests = [quest('pre', { status: 'active' }), quest('next', { status: 'available', prereqQuestIds: ['pre'], giverActorId: 'a' })];
  const player = { userId: 'playerA', actors, quests, isGM: false, isPlayerId: () => true };
  assert.equal(prereqsMet(quests[1], quests), false);
  assert.equal(questStateFor(quests[1], player), null);
  assert.equal(questStateFor(quests[1], { ...player, isGM: true }), 'available');
  quests[0].status = 'completed';
  assert.equal(questStateFor(quests[1], player), 'available');
  assert.equal(prereqsMet({ prereqQuestIds: ['gone'] }, quests), true);
}

// 6. marcador: missão pronta vai para o NPC de entrega; sem ele, para o dador
{
  const q = { id: 'job', title: 'Job', status: 'active', giverActorId: 'npc1', turnInActorId: 'npc2',
    acceptedBy: [{ actorId: 'a', userId: 'playerA' }],
    requirements: [{ id: 'r', mode: 'counter', current: 0, target: 1 }] };
  const viewer = { userId: 'playerA', actors, quests: [q], isGM: false, isPlayerId: () => true };
  assert.deepEqual([...npcQuestMarkers([q], viewer).keys()], ['npc1']);
  q.requirements[0].current = 1;
  assert.deepEqual([...npcQuestMarkers([q], viewer).keys()], ['npc2']);
  assert.equal(npcQuestMarkers([q], viewer).get('npc2').glyph, '?');
  delete q.turnInActorId;
  assert.deepEqual([...npcQuestMarkers([q], viewer).keys()], ['npc1']);
}

// 7. onFail: "retry" ignora a falha; "continue" resolve o objetivo; "failQuest" conta como falha
{
  const objective = rollObjective('o');
  assert.equal(rollOutcome(objective, event('1', 6), 'srd5e', 'q'), 'fail');
  assert.equal(rollOutcome(objective, event('2', 20), 'srd5e', 'q'), 'success');
  assert.equal(rollOutcome(objective, { ...event('3', 6), formula: '1d8' }, 'srd5e', 'q'), null);
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests.push(quest('keep', { status: 'active', autoComplete: true, requirements: [rollObjective('retry')] }));
  await store.recordRoll(event('r1', 6), context);
  assert.equal(store.state.quests[0].requirements[0].failed, undefined);
  assert.equal(store.state.quests[0].status, 'active');
}

// 8. onFail "continue": a falha conta como resolvida e a missão conclui; "failQuest" falha e segue o desvio do arco
{
  const advanced = [];
  const store = new AchievementStore({
    api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors,
    onQuestAdvanced: (next, info) => advanced.push([next.id, info.actorIds])
  });
  store.state.quests.push(
    quest('cont', { status: 'active', autoComplete: true, acceptedBy: [{ actorId: 'a', userId: 'playerA' }],
      requirements: [rollObjective('c', { onFail: 'continue', roll: { mode: 'd20', label: 'Stealth', threshold: 15, systemId: 'srd5e' } })] }),
    quest('fail', { status: 'active', acceptedBy: [{ actorId: 'a', userId: 'playerA' }], nextOnFailQuestId: 'after',
      requirements: [rollObjective('f', { onFail: 'failQuest' })] }),
    quest('after', { status: 'hidden', acceptedBy: [] })
  );
  store.state.arcs = [arc('arcF', ['fail'], { nextMode: 'offer' })];
  await store.recordRoll(event('c1', 5, 'Stealth'), context);
  const cont = store.state.quests[0];
  assert.equal(cont.requirements[0].failed, true);
  assert.equal(cont.status, 'completed', 'objetivo falhado resolve a missão');

  await store.recordRoll(event('f1', 3), context);
  assert.equal(store.state.quests[1].status, 'failed');
  const after = store.state.quests[2];
  assert.equal(after.status, 'available', 'modo do arco offer: a etapa fica disponível');
  assert.deepEqual(advanced, [['after', ['a']]], 'quem aceitou a anterior recebe a janela');
}

// 9. avanço auto (mesmo grupo), npc (sem janela) e só em etapa oculta/disponível; o modo é o do arco
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  const accepted = [{ actorId: 'a', userId: 'playerA' }];
  store.state.quests.push(
    quest('one', { status: 'active', autoComplete: true, acceptedBy: accepted, actorIds: ['a'],
      requirements: [{ id: 'x', mode: 'counter', current: 0, target: 1 }] }),
    quest('two', { status: 'hidden', requirements: [] }),
    quest('three', { status: 'active', requirements: [] })
  );
  store.state.arcs = [arc('auto-arc', ['one', 'two', 'three'], { nextMode: 'auto' })];
  await store.updateObjective('one', 'x', 'add');
  const two = store.state.quests[1];
  assert.equal(store.state.quests[0].status, 'completed');
  assert.equal(two.status, 'active');
  assert.deepEqual(two.acceptedBy, accepted);
  assert.deepEqual(two.actorIds, ['a']);

  await store.completeQuest('two');
  assert.equal(store.state.quests[2].status, 'active', 'etapa já ativa não é reaberta');
}
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests.push(quest('npc', { status: 'active', requirements: [] }), quest('nxt', { status: 'hidden', requirements: [] }));
  store.state.arcs = [arc('npc-arc', ['npc', 'nxt'], { nextMode: 'npc' })];
  await store.completeQuest('npc');
  assert.equal(store.state.quests[1].status, 'available');
  assert.equal(store.state.quests[1].acceptedBy.length, 0);
}

// 10. failQuest (botão do mestre) segue o desvio de falha
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests.push(quest('boss', { status: 'active', nextOnFailQuestId: 'retreat', requirements: [] }),
    quest('retreat', { status: 'hidden', requirements: [] }));
  store.state.arcs = [arc('boss-arc', ['boss'])];
  assert.equal(await store.failQuest('boss'), true);
  assert.equal(store.state.quests[0].status, 'failed');
  assert.equal(store.state.quests[1].status, 'available');
  assert.equal(await store.failQuest('boss'), false);
}

// 11. perActor: falha de objetivo com "failQuest" falha a missão e segue o desvio
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests.push(quest('pa', { status: 'active', perActor: true, acceptedBy: [{ actorId: 'a', userId: 'playerA' }],
    nextOnFailQuestId: 'pb', requirements: [rollObjective('p', { onFail: 'failQuest' })] }),
  quest('pb', { status: 'hidden', requirements: [] }));
  store.state.arcs = [arc('pa-arc', ['pa'])];
  await store.recordRoll(event('pa1', 2), context);
  assert.equal(store.state.quests[0].status, 'failed');
  assert.equal(store.state.quests[1].status, 'available');
}

// 12. objetivo falhado não dispara conquista de objetivo; missão antiga sem arco fica sem campos de cadeia
{
  const fired = [];
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', onTrigger: (a) => fired.push(a.id) });
  store.state.quests.push({ id: 'q', status: 'active', autoComplete: false, requirements: [{ id: 'r', current: 0, target: 1, failed: true, onFail: 'continue' }] });
  store.state.achievements.push({ id: 'onReq', link: { type: 'requirement', questIds: ['q'], reqId: 'r' } });
  await store.checkAutoTriggersForQuest(store.state.quests[0]);
  assert.deepEqual(fired, []);

  const state = normalizeState({ quests: [{ id: 'old', status: 'active' }] });
  assert.deepEqual(state.arcs, []);
  assert.equal(state.quests[0].prereqQuestIds.length, 0);
  assert.equal('nextQuestId' in state.quests[0], false);
  assert.equal('nextMode' in state.quests[0], false);
  assert.equal(isChainStep(state.quests[0], state.quests, state.arcs), false);
}

// 13. migração do mundo antigo: cada cadeia vira um arco, com título e modo da raiz; sem campos antigos na missão
{
  const state = normalizeState({ quests: [
    { id: 'A', title: 'A', nextQuestId: 'B', arcTitle: 'Ato 1', nextMode: 'auto' },
    { id: 'B', title: 'B' },
    { id: 'C', title: 'Quest C', nextQuestId: 'D', nextMode: 'npc' },
    { id: 'D', title: 'D' },
    { id: 'E', title: 'E', nextQuestId: 'gone' }
  ] });
  assert.deepEqual(state.arcs.map((a) => [a.title, a.questIds, a.nextMode]), [
    ['Ato 1', ['A', 'B'], 'auto'],
    ['Quest C', ['C', 'D'], 'npc']
  ]);
  assert.equal('arcTitle' in state.quests[0], false);
  const again = normalizeState({ arcs: [], quests: [{ id: 'A', title: 'A', nextQuestId: 'B' }, { id: 'B', title: 'B' }] });
  assert.deepEqual(again.arcs, [], 'com `arcs` presente, não migra de novo');
  assert.equal(migrateArcs([{ id: 'A', title: 'A', nextQuestId: 'B' }, { id: 'B', title: 'B' }], () => 'arc_x')[0].id, 'arc_x');
}

// 14. uma missão em dois arcos: vale o primeiro; id que não existe sai; arco repetido some; modo inválido vira offer
{
  const quests = [quest('A'), quest('B'), quest('C')];
  const arcs = normalizeArcs([
    arc('x', ['A', 'B', 'ghost']),
    arc('y', ['B', 'C']),
    arc('x', ['C']),
    { id: 'z', title: 'z', questIds: [], nextMode: 'zzz' }
  ], quests);
  assert.deepEqual(arcs.map((a) => [a.id, a.questIds]), [['x', ['A', 'B']], ['y', ['C']], ['z', []]]);
  assert.equal(arcs[2].nextMode, 'offer');
}

// 15. saveArcs: grava, tira missão apagada da lista e desfaz em caso de erro
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests = [quest('A'), quest('B')];
  await store.saveArcs([arc('x', ['A', 'B', 'ghost'])]);
  assert.deepEqual(store.state.arcs[0].questIds, ['A', 'B']);
  store.state.quests = [quest('A')];
  await store.saveArcs([arc('x', ['A', 'B'])]);
  assert.deepEqual(store.state.arcs[0].questIds, ['A'], 'missão apagada sai do arco');

  const failing = { ...api, put: async () => { throw new Error('offline'); } };
  const broken = new AchievementStore({ api: failing, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  broken.state.quests = [quest('A')];
  broken.state.arcs = [arc('x', ['A'])];
  await assert.rejects(broken.saveArcs([arc('x', [])]), /offline/);
  assert.deepEqual(broken.state.arcs, [arc('x', ['A'])], 'rollback após falha');
}

// 16. arco "só agrupar": concluir não avança; estados reais (sem travado/atual); não é etapa (sem banner)
{
  const quests = [quest('A', { status: 'completed' }), quest('B', { status: 'hidden' }), quest('C', { status: 'active' })];
  const arcs = [arc('pasta', ['A', 'B', 'C'], { nextMode: 'group', title: 'Ato 1' })];
  assert.equal(nextStepId(quests[0], 'completed', arcs), '');
  const chain = chainOf(quests, 'C', arcs);
  assert.equal(chain.group, true);
  assert.deepEqual(chain.steps.map((s) => [s.quest.id, s.state]), [['A', 'completed'], ['B', 'hidden'], ['C', 'active']]);
  assert.equal(isChainStep(quests[2], quests, arcs), false);
  assert.equal(isChainStep(quests[2], quests, [arc('seq', ['C'])]), true);

  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests = structuredClone(quests);
  store.state.arcs = structuredClone(arcs);
  assert.equal(await store.advanceQuestChain('A', 'completed'), null);
  assert.equal(store.state.quests[1].status, 'hidden', 'concluir em arco "só agrupar" não libera a próxima');
  assert.deepEqual(normalizeArcs([{ id: 'g', title: 'g', questIds: [], nextMode: 'group' }], [])[0].nextMode, 'group');
}

// 17. arco "só agrupar" com desvio por falha: o desvio ainda vale, como oferta
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests = [quest('A', { status: 'failed', nextOnFailQuestId: 'F' }), quest('F', { status: 'hidden' })];
  store.state.arcs = [arc('pasta', ['A'], { nextMode: 'group' })];
  await store.advanceQuestChain('A', 'failed');
  assert.equal(store.state.quests[1].status, 'available');
}

// 18. migração pasta→arco: uma pasta vira arco "só agrupar", em ordem; sem pasta, nada; `folder` sai da missão
{
  const state = normalizeState({ quests: [
    { id: 'A', title: 'A', folder: 'Ato 1' },
    { id: 'C', title: 'C', folder: 'Coterie' },
    { id: 'B', title: 'B', folder: ' Ato 1 ' },
    { id: 'D', title: 'D' }
  ] });
  assert.deepEqual(state.arcs.map((a) => [a.id, a.title, a.nextMode, a.questIds]), [
    ['arc-folder-ato-1', 'Ato 1', 'group', ['A', 'B']],
    ['arc-folder-coterie', 'Coterie', 'group', ['C']]
  ]);
  assert.equal(state.quests.some((q) => 'folder' in q), false, 'missão normalizada não tem mais folder');
}

// 19. missão já em arco ignora a pasta; pasta completa um arco que já existe com o mesmo id
{
  const state = normalizeState({
    arcs: [{ id: 'x', title: 'x', questIds: ['A'], nextMode: 'offer' }, { id: 'arc-folder-ato-1', title: 'Ato 1', questIds: ['Z'], nextMode: 'group' }],
    quests: [{ id: 'A', folder: 'Ato 1' }, { id: 'B', folder: 'Ato 1' }, { id: 'Z' }]
  });
  assert.deepEqual(state.arcs.map((a) => [a.id, a.questIds]), [['x', ['A']], ['arc-folder-ato-1', ['Z', 'B']]]);
}

// 20. idempotência: normalizar de novo (com a saída salva) dá o mesmo resultado
{
  const raw = { quests: [{ id: 'A', title: 'A', folder: 'Ato 1' }, { id: 'B', title: 'B', folder: 'Ato 1' }, { id: 'C', title: 'C', nextQuestId: 'D' }, { id: 'D', title: 'D' }] };
  const once = normalizeState(raw);
  const twice = normalizeState(JSON.parse(JSON.stringify(once)));
  assert.deepEqual(twice.arcs, once.arcs);
  assert.deepEqual(twice.quests, once.quests);
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(raw))).arcs, once.arcs, 'rodar de novo com o mesmo mundo antigo não duplica');
}

// 21. moveQuestToArc (pura): reordenar, mover entre arcos, pôr no fim, tirar do arco
{
  const arcs = [arc('x', ['A', 'B']), arc('y', ['C'])];
  assert.deepEqual(moveQuestInArcs(arcs, 'C', 'x', 'A')[0].questIds, ['C', 'A', 'B'], 'entre arcos, antes de uma missão');
  assert.deepEqual(moveQuestInArcs(arcs, 'B', 'x', 'A').map((a) => a.questIds), [['B', 'A'], ['C']], 'reordena dentro do arco');
  assert.deepEqual(moveQuestInArcs(arcs, 'A', 'y').map((a) => a.questIds), [['B'], ['C', 'A']], 'sem beforeId, vai para o fim do arco');
  assert.deepEqual(moveQuestInArcs(arcs, 'B', null).map((a) => a.questIds), [['A'], ['C']], 'arcId null tira do arco');
  assert.deepEqual(moveQuestInArcs(arcs, 'A', 'x', 'A'), arcs, 'soltar sobre si mesma não muda nada');
}

// 23. Diário: arco "só agrupar" vira UMA linha, só com as missões visíveis, na ordem do arco
{
  const quests = [quest('A', { status: 'active' }), quest('B', { status: 'completed' }), quest('C', { status: 'active' })];
  const arcs = [arc('pasta', ['A', 'B', 'C'], { nextMode: 'group' })];
  const rows = arcRows(quests.filter((q) => q.id !== 'B'), quests, arcs);
  assert.deepEqual(rows.map((row) => row.quest.id), ['A']);
  assert.deepEqual(rows[0].chain.steps.map((s) => s.quest.id), ['A', 'C']);
  assert.equal(rows[0].chain.group, true);
}

// 22. saveMoveQuestToArc: grava, desfaz em caso de erro
{
  const store = new AchievementStore({ api, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  store.state.quests = [quest('A'), quest('B'), quest('C')];
  store.state.arcs = [arc('x', ['A', 'B']), arc('y', ['C'])];
  await store.moveQuestToArc('A', 'y', 'C');
  assert.deepEqual(store.state.arcs.map((a) => a.questIds), [['B'], ['A', 'C']]);
  await store.moveQuestToArc('C', null);
  assert.deepEqual(store.state.arcs.map((a) => a.questIds), [['B'], ['A']]);

  const failing = { ...api, put: async () => { throw new Error('offline'); } };
  const broken = new AchievementStore({ api: failing, isGM: () => true, getWorldId: () => 'w', getActors: () => actors });
  broken.state.quests = [quest('A'), quest('B')];
  broken.state.arcs = [arc('x', ['A', 'B'])];
  await assert.rejects(broken.moveQuestToArc('A', null), /offline/);
  assert.deepEqual(broken.state.arcs, [arc('x', ['A', 'B'])], 'rollback após falha');
}

console.log('Chain: arcs (sequence, fail branch, arc mode, cycles, one arc per quest), migration, advance auto/offer/npc, prerequisites, turn-in marker, onFail and failQuest, group arcs, folder migration, moveQuestToArc passed.');
