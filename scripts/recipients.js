import { t } from './i18n.js';
import { actorCanContribute, groupModes, objectiveProgress, participantIds } from './quest-rules.js';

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

/** Personagens que aceitaram a missão (`acceptedBy`), sem entradas sem personagem. */
export function acceptedActorIds(quest) {
  return [...new Set((quest.acceptedBy ?? []).map((entry) => entry.actorId).filter(Boolean))];
}

/**
 * Quem recebe pela missão, em ordem: quem fez progresso → quem aceitou → participantes
 * definidos pelo mestre. Vazio = vale para o mundo todo (ver achievementRecipients).
 */
export function questActorIds(quest, partyCtx = null) {
  const contributed = (quest.requirements ?? []).flatMap((r) => (groupModes.has(r.mode) ? objectiveProgress(quest, r).contributors : []));
  if (contributed.length) return [...new Set(contributed)];
  const accepted = acceptedActorIds(quest);
  if (accepted.length) return accepted;
  return partyCtx ? effectiveParticipantIds(quest, partyCtx) : participantIds(quest);
}

/**
 * Quem participou de TODAS as missões (personagem, ou jogador dono dos personagens).
 * Devolve null quando nenhuma missão tem participantes registrados: vale para o mundo todo.
 */
export function achievementRecipients(scope, quests, { getActors, isPlayerId, groupActorType = '' } = {}) {
  const actors = getActors?.() ?? [];
  const partyCtx = { actors, groupActorType, isPlayerId };
  const sets = quests.filter((quest) => questActorIds(quest, partyCtx).length).map((quest) => {
    const actorIds = questActorIds(quest, partyCtx);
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

/**
 * Quem pode receber ao liberar: jogadores (escopo "jogador") ou personagens de jogadores (escopo "personagem").
 * `hint` são os personagens do jogador, ou os donos do personagem; `online` vem do `user.active` do Loom.
 */
export function recipientCandidates(scope, { actors = [], users = [], isPlayerId = () => true } = {}) {
  const players = users.filter((user) => user?.id && isPlayerId(user.id));
  const nameOf = (id) => players.find((user) => user.id === id)?.name ?? '';
  const isOnline = (id) => Boolean(players.find((user) => user.id === id)?.active);
  const owned = actors.map((actor) => ({ actor, owners: ownerPlayerIds(actor, isPlayerId) })).filter((entry) => entry.owners.length);
  if (scope === 'character') {
    return owned.map(({ actor, owners }) => ({
      id: actor.id, label: actor.name, hint: owners.map(nameOf).filter(Boolean).join(', '), online: owners.some(isOnline)
    }));
  }
  return players.map((user) => ({
    id: user.id,
    label: user.name,
    hint: owned.filter((entry) => entry.owners.includes(user.id)).map((entry) => entry.actor.name).join(', '),
    online: isOnline(user.id)
  }));
}

/** Busca pelo nome ou pela dica (personagem/jogador), sem diferenciar acento e maiúscula. */
export function matchCandidates(candidates, query) {
  const fold = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = fold(query).trim();
  return q ? candidates.filter((c) => fold(c.label).includes(q) || fold(c.hint).includes(q)) : candidates.filter((c) => c.online);
}

function parseGroupRoot(raw) {
  if (typeof raw !== 'string') return raw && typeof raw === 'object' ? raw : null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Extrai IDs de atores referenciados dentro de data/system de uma ficha de grupo (agnóstico de sistema). */
export function extractGroupMemberIds(groupActor, actors = [], isPlayerId = () => true) {
  if (!groupActor || !Array.isArray(actors) || !actors.length) return [];
  const actorMap = new Map(actors.filter((a) => a?.id && a.id !== groupActor.id).map((a) => [a.id, a]));
  if (!actorMap.size) return [];

  const found = new Set();
  const seen = new WeakSet();
  const walk = (node, depth) => {
    if (depth > 8 || node == null) return;
    if (typeof node === 'string') {
      const candidate = node.startsWith('Actor.') ? node.slice(6) : node;
      if (actorMap.has(candidate)) found.add(candidate);
      return;
    }
    if (typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    const values = Array.isArray(node) ? node : Object.values(node);
    for (const value of values) walk(value, depth + 1);
  };

  for (const root of [groupActor.systemData, groupActor.system, groupActor.data, groupActor.flags, groupActor.members]) {
    walk(parseGroupRoot(root), 0);
  }

  return [...found];
}

/** Resolve os personagens do grupo por ficha específica, tipo de ficha de grupo, ou donos jogadores. */
export function resolvePartyActorIds(actors = [], { groupActorType = '', groupActorId = '', isPlayerId = () => true } = {}) {
  if (!Array.isArray(actors) || !actors.length) return [];
  if (groupActorId) {
    const groupActor = actors.find((a) => a.id === groupActorId);
    return groupActor ? extractGroupMemberIds(groupActor, actors, isPlayerId) : [];
  }
  if (groupActorType) {
    const extracted = [...new Set(
      actors.filter((a) => a.type === groupActorType).flatMap((g) => extractGroupMemberIds(g, actors, isPlayerId))
    )];
    if (extracted.length) return extracted;
  }
  return actors
    .filter((a) => (!groupActorType || a.type !== groupActorType) && ownerPlayerIds(a, isPlayerId).length > 0)
    .map((a) => a.id);
}

/** Participantes efetivos da missão: membros resolvidos do grupo quando for de grupo, ou actorIds explícitos. */
export function effectiveParticipantIds(quest, { actors = [], groupActorType = '', isPlayerId = () => true } = {}) {
  if (quest?.isParty || quest?.groupActorId) {
    return resolvePartyActorIds(actors, { groupActorType, groupActorId: quest.groupActorId, isPlayerId });
  }
  return participantIds(quest);
}

/** Verifica se a missão deve aparecer para este usuário (GM vê tudo; jogador vê grupo, suas missões ou legadas abertas). */
export function isQuestVisibleToViewer(quest, { userId = '', isGM = false, actors = [], groupActorType = '', isPlayerId = () => true } = {}) {
  if (isGM) return true;
  if (!quest || quest.status === 'hidden') return false;
  const acceptedByUser = Boolean(userId) && (quest.acceptedBy ?? []).some((entry) => entry.userId && entry.userId === userId);
  if (quest.isParty || quest.groupActorId) {
    if (quest.groupActorId) {
      const members = resolvePartyActorIds(actors, { groupActorType, groupActorId: quest.groupActorId, isPlayerId });
      if (members.length) return acceptedByUser || actors.some((a) => members.includes(a.id) && actorCanContribute(a, userId));
    }
    return acceptedByUser || (Boolean(userId) && isPlayerId(userId));
  }
  const members = participantIds(quest);
  if (members.length) {
    return acceptedByUser || actors.some((a) => members.includes(a.id) && actorCanContribute(a, userId));
  }
  return true;
}

/** Resumo curto de audiência ("Grupo", "Ana", "Ana +2") + tooltip completo para GM/Diário. */
/** Missão `perActor`: visão de UM personagem (progresso e status próprios em `actorStates`). Sem `perActor`, devolve a própria missão. */
export function actorQuestView(quest, actorId) {
  if (!quest?.perActor || !actorId) return quest;
  const st = quest.actorStates?.[actorId] ?? {};
  return {
    ...quest,
    status: st.completed ? 'completed' : quest.status,
    requirements: (quest.requirements ?? []).map((r) => ({
      ...r, current: 0, contributors: [], manualComplete: false, rollIds: [], ...(st.objectives?.[r.id] ?? {})
    }))
  };
}

/** O que este cliente enxerga: o GM vê a missão global; jogador, a visão do seu personagem que aceitou (o primeiro pendente). */
export function viewerQuest(quest, { userId = '', isGM = false, actors = [] } = {}) {
  if (!quest?.perActor || isGM) return quest;
  const mine = acceptedActorIds(quest).filter((id) => actors.some((a) => a.id === id && actorCanContribute(a, userId)));
  const pick = mine.find((id) => !quest.actorStates?.[id]?.completed) ?? mine[0];
  return pick ? actorQuestView(quest, pick) : quest;
}

function withProgress(quest, result) {
  if (!quest?.perActor || !result.actorIds.length) return result;
  const done = result.actorIds.filter((id) => quest.actorStates?.[id]?.completed).length;
  return { ...result, badge: `${result.badge} ${done}/${result.actorIds.length}`.trim() };
}

export function questAudience(quest, ctx = {}) {
  return withProgress(quest, baseAudience(quest, ctx));
}

function baseAudience(quest, { actors = [], users = [], groupActorType = '', isPlayerId = () => true } = {}) {
  if (quest?.groupActorId || quest?.isParty) {
    const actorIds = effectiveParticipantIds(quest, { actors, groupActorType, isPlayerId });
    const names = actorIds.map((id) => actors.find((a) => a.id === id)?.name).filter(Boolean);
    const groupActor = quest.groupActorId ? actors.find((a) => a.id === quest.groupActorId) : null;
    return {
      isParty: true,
      badge: groupActor?.name || t('Party.Group'),
      tooltip: names.join(', '),
      actorIds
    };
  }
  const accepted = quest?.acceptedBy ?? [];
  const acceptedIds = [...new Set(accepted.map((entry) => entry.actorId).filter(Boolean))];
  const ids = acceptedIds.length ? acceptedIds : participantIds(quest);
  const rawNames = accepted.length
    ? accepted.map((entry) => actors.find((a) => a.id === entry.actorId)?.name
      ?? users.find((u) => u.id === entry.userId)?.name).filter(Boolean)
    : ids.map((id) => actors.find((a) => a.id === id)?.name).filter(Boolean);
  const names = [...new Set(rawNames)];
  const badge = !names.length ? '' : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
  return {
    isParty: false,
    badge,
    tooltip: names.join(', '),
    actorIds: ids
  };
}
