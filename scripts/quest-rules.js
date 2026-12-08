import { labels } from './i18n.js';
import { checkTag, rollCheckTag } from './quest-system-rolls.js';

export const ROLL_MODES = labels({
  d20: 'RollMode.d20',
  vtm: 'RollMode.vtm'
});

export const OBJECTIVE_MODES = labels({
  counter: 'ObjectiveMode.counter',
  roll: 'ObjectiveMode.roll',
  actors: 'ObjectiveMode.actors',
  groupRoll: 'ObjectiveMode.groupRoll',
  allActors: 'ObjectiveMode.allActors',
  allRoll: 'ObjectiveMode.allRoll',
  item: 'ObjectiveMode.item',
  'use-item': 'ObjectiveMode.useItem'
});

export const groupModes = new Set(['actors', 'groupRoll', 'allActors', 'allRoll']);
/** "item" conta pelos inventários; "use-item" conta os cliques de uso. */
export const itemModes = new Set(['item', 'use-item']);
export const rollModes = new Set(['roll', 'groupRoll', 'allRoll']);
export const wholeGroupModes = new Set(['allActors', 'allRoll']);

/** Objetivos que contam para concluir; bônus (`optional`) ficam de fora. */
export function requiredObjectives(quest) {
  return (quest?.requirements ?? []).filter((objective) => !objective.optional);
}

export function participantIds(quest) {
  return Array.isArray(quest.actorIds) ? [...new Set(quest.actorIds)] : [];
}

export function resetQuestProgress(quest) {
  for (const objective of quest.requirements ?? []) {
    objective.current = 0;
    objective.contributors = [];
    objective.manualComplete = false;
    objective.rollIds = [];
    objective.failed = false;
  }
}

/** Rolagem de objetivo que falhou ("continue"/"failQuest") conta como resolvida; "retry" (padrão) só espera o sucesso. */
export function failsOnRoll(objective) {
  return objective.onFail === 'continue' || objective.onFail === 'failQuest';
}

export function objectiveProgress(quest, objective, resolvedActors = null) {
  const distinct = groupModes.has(objective.mode);
  const actors = Array.isArray(resolvedActors) ? resolvedActors : participantIds(quest);
  const target = wholeGroupModes.has(objective.mode)
    ? Math.max(1, actors.length)
    : Math.max(1, Math.trunc(Number(objective.target) || 1));
  const contributors = Array.isArray(objective.contributors)
    ? [...new Set(objective.contributors)].filter((id) => !actors.length || actors.includes(id))
    : [];
  const current = distinct
    ? (objective.manualComplete ? target : contributors.length)
    : Math.max(0, Number(objective.current) || 0);
  const failed = Boolean(objective.failed);
  return { current, target, contributors, failed, done: current >= target || failed };
}

function key(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s*\+\s*/g, ' + ').replace(/\s+/g, ' ').toLowerCase();
}

/** 'success' / 'fail' quando a rolagem é um teste deste objetivo; null quando não é (outro teste, outro sistema). */
export function rollOutcome(objective, event, systemId, questId) {
  if (!rollModes.has(objective.mode)) return null;
  const tag = rollCheckTag(event.roll?.meta);
  if (objective.checks?.length) {
    if (!tag) return null;
    for (const check of objective.checks) {
      if (tag !== checkTag(questId, objective.id, check.id)) continue;
      const outcome = meetsRollResult({ ...check, mode: check.systemId === 'wod5e' ? 'vtm' : 'd20' }, event, systemId, true);
      if (outcome) return outcome;
    }
    return null;
  }
  if (tag) return null;
  return meetsRollResult(objective.roll, event, systemId);
}

export function matchesQuestRoll(objective, event, systemId, questId) {
  return rollOutcome(objective, event, systemId, questId) === 'success';
}

function meetsRollResult(check, event, systemId, tagged = false) {
  const threshold = Number(check?.threshold);
  if ((!tagged && !check?.label) || !Number.isInteger(threshold) || threshold < 1 || !event.roll) return null;
  if (check.systemId && key(systemId) !== key(check.systemId)) return null;

  const { roll } = event;
  const expected = key(check.label);
  if (check.mode === 'vtm') {
    const dice = roll.meta?.diceData;
    if (!roll.meta?.wod5e || !['vampire', 'vampire5e', 'vtm'].includes(key(dice?.system))) return null;
    if (!tagged && (key(dice.title) !== expected || roll.meta.noWillpowerReroll)) return null;
    const results = [dice.basicDice, dice.advancedDice].filter(Boolean).flatMap((pool) => pool.results ?? []);
    const faces = results.filter((die) => !die.discarded && die.active !== false).map((die) => Number(die.result));
    if (!faces.length || faces.some((face) => !Number.isInteger(face) || face < 1 || face > 10)) return null;
    const successes = faces.filter((face) => face >= 6).length;
    const criticals = faces.filter((face) => face === 10).length;
    return successes + 2 * Math.floor(criticals / 2) >= threshold ? 'success' : 'fail';
  }
  if (check.mode !== 'd20' || roll.meta?.wod5e || !/^(?:1d20|2d20k[hl]1)(?:\s|[+-]|$)/i.test(event.formula ?? roll.formula ?? '')) return null;
  const label = key(roll.meta?.label ?? roll.meta?.title);
  const skill = key(roll.meta?.srd5eSkillKey);
  const shortLabel = label.replace(/^(?:skill check|ability check|saving throw|teste de pericia|teste de atributo|teste de resistencia):\s*/u, '');
  if (!(tagged || label === expected || shortLabel === expected || skill === expected) || typeof roll.total !== 'number') return null;
  return roll.total >= threshold ? 'success' : 'fail';
}

export function objectiveAvailableInScene(sceneQuests, stageId, questId, objectiveId) {
  const related = Object.values(sceneQuests ?? {}).some((links) => links?.[questId]?.includes(objectiveId));
  return !related || Boolean(sceneQuests?.[stageId]?.[questId]?.includes(objectiveId));
}

export function actorCanContribute(actor, userId, gmId) {
  if (!actor || !userId) return false;
  if (userId === gmId) return true;
  if (typeof actor.testUserPermission === 'function') return actor.testUserPermission(userId, 3);
  let ownership = actor.ownership;
  if (typeof ownership === 'string') {
    try {
      ownership = JSON.parse(ownership);
    } catch {
      return false;
    }
  }
  return Number(ownership?.[userId] ?? ownership?.default ?? 0) >= 3;
}


/**
 * Quem aceitou a missão: uma entrada por personagem; sem personagem, uma por jogador.
 * Aceitar de novo pelo mesmo personagem troca a entrada (não duplica).
 */
export function addAcceptedBy(list, { actorId = '', userId = '' } = {}) {
  const current = Array.isArray(list) ? list : [];
  if (!actorId && !userId) return current;
  const kept = current.filter((entry) => (actorId ? entry.actorId !== actorId : entry.actorId || entry.userId !== userId));
  return [...kept, { actorId, userId }];
}
