import { t } from './i18n.js';
import { groupModes, objectiveProgress, participantIds } from './quest-rules.js';

/** Conquistas antigas (sem `scope`) valem para o jogador. */
export function achievementScope(ach) {
  return ach?.scope === 'character' ? 'character' : 'player';
}

/** Missões ligadas: `questIds`, ou o `questId` antigo como lista de um. */
export function achievementQuestIds(link) {
  if (Array.isArray(link?.questIds)) return link.questIds.filter((id) => typeof id === 'string' && id);
  return link?.questId ? [link.questId] : [];
}

/** Lista de quem recebeu: `actorIds` (personagem) ou `userIds` (jogador). */
export function recipientsKey(scope) {
  return scope === 'character' ? 'actorIds' : 'userIds';
}

function ownershipOf(actor) {
  let ownership = actor?.ownership;
  if (typeof ownership === 'string') {
    try {
      ownership = JSON.parse(ownership);
    } catch {
      return {};
    }
  }
  return ownership && typeof ownership === 'object' ? ownership : {};
}

/** Donos do personagem que são jogadores (nível de dono, sem GM). */
export function ownerPlayerIds(actor, isPlayerId = () => true) {
  return Object.entries(ownershipOf(actor))
    .filter(([id, level]) => id !== 'default' && Number(level) >= 3 && isPlayerId(id))
    .map(([id]) => id);
}

/** Quem fez progresso na missão; sem registro, os personagens atribuídos a ela. */
export function questActorIds(quest) {
  const contributed = (quest.requirements ?? []).flatMap((r) => (groupModes.has(r.mode) ? objectiveProgress(quest, r).contributors : []));
  return [...new Set(contributed.length ? contributed : participantIds(quest))];
}

/**
 * Quem participou de TODAS as missões (personagem, ou jogador dono dos personagens).
 * Devolve null quando nenhuma missão tem participantes registrados: vale para o mundo todo.
 */
export function achievementRecipients(scope, quests, { getActors, isPlayerId } = {}) {
  const actors = getActors?.() ?? [];
  const sets = quests.filter((quest) => questActorIds(quest).length).map((quest) => {
    const actorIds = questActorIds(quest);
    if (scope === 'character') return actorIds;
    return [...new Set(actorIds.flatMap((id) => ownerPlayerIds(actors.find((a) => a.id === id), isPlayerId)))];
  });
  if (!sets.length) return null;
  return sets.reduce((all, ids) => all.filter((id) => ids.includes(id)));
}

/** Desbloqueio vale para esta pessoa? Entrada sem listas (antiga) vale para todos. */
export function isUnlockedFor(entry, scope, personId) {
  if (!entry) return false;
  if (!entry.userIds && !entry.actorIds) return true;
  const list = entry[recipientsKey(scope)];
  return Array.isArray(list) && list.some((item) => item.id === personId);
}

/** Nova entrada de desbloqueio; sem `people` (ou com entrada antiga) vale para o mundo todo. */
export function unlockEntry(prev, { at, targetLabel, source, scope, people }) {
  const entry = { unlockedAt: at, targetLabel, source: prev?.source === 'auto' ? 'auto' : source };
  if (!people?.length || (prev && !prev.userIds && !prev.actorIds)) return entry;
  const key = recipientsKey(scope);
  const kept = (prev?.[key] ?? []).filter((item) => !people.includes(item.id));
  return { ...entry, [key]: [...kept, ...people.map((id) => ({ id, unlockedAt: at }))] };
}

/** Quem aparece na lista do mestre ao liberar: personagens ou jogadores da cena atual. */
export function sceneRecipientOptions(scope, { actors = [], sceneActorIds = [], isPlayerId } = {}) {
  const inScene = actors.filter((actor) => sceneActorIds.includes(actor.id));
  if (scope === 'character') return inScene.map((actor) => ({ id: actor.id, label: actor.name }));
  const byPlayer = new Map();
  for (const actor of inScene) {
    for (const id of ownerPlayerIds(actor, isPlayerId)) byPlayer.set(id, [...(byPlayer.get(id) ?? []), actor.name]);
  }
  return [...byPlayer].map(([id, names]) => ({ id, label: t('Recipients.PlayerOf', { names: names.join(', ') }) }));
}
