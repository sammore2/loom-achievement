export const QUEST_ACCEPT_SCOPE = 'loom-achievement';

export function questOfferId(quest) {
  return quest.offerId || quest.id;
}

export function makeQuestAcceptRequest(quest, actorId) {
  return { questId: quest.id, offerId: questOfferId(quest), actorId: actorId || '' };
}

export function readQuestAcceptRequest(message, worldId) {
  if (!message?.userId || message.worldId !== worldId) return null;
  let flags = message.flags;
  if (typeof flags === 'string') {
    try { flags = JSON.parse(flags); } catch { return null; }
  }
  const request = flags?.[QUEST_ACCEPT_SCOPE]?.acceptQuest;
  if (typeof request?.questId !== 'string' || typeof request.offerId !== 'string') return null;
  return { questId: request.questId, offerId: request.offerId,
    actorId: typeof request.actorId === 'string' ? request.actorId : '', userId: message.userId };
}

/** Mestre envia a missão a personagens: cada jogador dono de um deles recebe a janela da missão. */
export function makeQuestOffer(quest, actorIds) {
  return { questId: quest.id, offerId: questOfferId(quest), actorIds: [...new Set(actorIds)] };
}

export function readQuestOffer(message, worldId) {
  const offer = readFlag(message, worldId, 'offerQuest');
  if (!offer || typeof offer.questId !== 'string' || typeof offer.offerId !== 'string' || !Array.isArray(offer.actorIds)) return null;
  return { questId: offer.questId, offerId: offer.offerId, actorIds: offer.actorIds.filter((id) => typeof id === 'string') };
}

/** Jogador pede a entrega (missão pronta); o mestre confere e conclui. */
export function makeQuestTurnIn(quest, actorId) {
  return { questId: quest.id, actorId: actorId || '' };
}

export function readQuestTurnIn(message, worldId) {
  const turnIn = readFlag(message, worldId, 'turnInQuest');
  return typeof turnIn?.questId === 'string'
    ? { questId: turnIn.questId, actorId: typeof turnIn.actorId === 'string' ? turnIn.actorId : '', userId: message.userId }
    : null;
}

function readFlag(message, worldId, key) {
  if (!message?.userId || message.worldId !== worldId) return null;
  let flags = message.flags;
  if (typeof flags === 'string') {
    try { flags = JSON.parse(flags); } catch { return null; }
  }
  return flags?.[QUEST_ACCEPT_SCOPE]?.[key] ?? null;
}
