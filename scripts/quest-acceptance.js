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
