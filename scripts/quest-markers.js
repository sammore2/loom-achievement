import { actorCanContribute, objectiveProgress } from './quest-rules.js';
import { acceptedActorIds, effectiveParticipantIds, isQuestVisibleToViewer, viewerQuest } from './recipients.js';

// Chave do marcador de NPC no engine (Loom.markers.set(chave, actorId, marcador)).
export const QUEST_MARKER_KEY = 'loom-achievement.quest';

const STYLES = {
  available: { glyph: '!', color: '#ffd200' },
  progress: { glyph: '?', color: '#9a9a9a' },
  ready: { glyph: '?', color: '#ffd200' }
};
// Quando um NPC tem várias missões, o marcador mostra o estado mais urgente.
const PRIORITY = ['ready', 'available', 'progress'];

export function isQuestReady(quest, viewer = null) {
  const objectives = quest.requirements ?? [];
  const members = viewer ? effectiveParticipantIds(quest, viewer) : null;
  return quest.status === 'active' && objectives.length > 0 && objectives.every((r) => objectiveProgress(quest, r, members).done);
}

/**
 * Estado da missão para este cliente:
 * 'available' = posso aceitar; 'progress' = aceita por mim e em andamento; 'ready' = pronta para entregar; null = nada.
 * Jogador só vê missão disponível que pode pegar (participantes vazios = qualquer um).
 */
export function questStateFor(quest, viewer = {}) {
  const { userId = '', isGM = false, actors = [] } = viewer;
  // `perActor` ativa: quem ainda não aceitou pode aceitar; quem aceitou vê o próprio andamento.
  const pendingForMe = quest.perActor && quest.status === 'active' && !isGM
    && !acceptedActorIds(quest).some((id) => actors.some((a) => a.id === id && actorCanContribute(a, userId)));
  if (quest.status === 'available' || pendingForMe) {
    const members = effectiveParticipantIds(quest, viewer);
    const canTake = isGM || !members.length
      || actors.some((actor) => members.includes(actor.id) && actorCanContribute(actor, userId));
    return canTake ? 'available' : null;
  }
  const mine = (quest.acceptedBy ?? []).some((entry) => entry.userId && entry.userId === userId)
    || ((quest.isParty || quest.groupActorId) && isQuestVisibleToViewer(quest, viewer));
  const mineQuest = viewerQuest(quest, viewer);
  if (mineQuest.status !== 'active' || !mine) return null;
  return isQuestReady(mineQuest, viewer) ? 'ready' : 'progress';
}

/**
 * NPC (giver) → { glyph, color, state, title, entries } para este cliente. NPC sem nada aplicável não entra no mapa.
 * `entries` = [{ quest, state }] das missões que esse NPC oferece a este cliente.
 */
export function npcQuestMarkers(quests, viewer = {}) {
  const byNpc = new Map();
  for (const quest of quests) {
    if (!quest.giverActorId) continue;
    const state = questStateFor(quest, viewer);
    if (!state) continue;
    byNpc.set(quest.giverActorId, [...(byNpc.get(quest.giverActorId) ?? []), { quest, state }]);
  }
  const markers = new Map();
  for (const [npcId, entries] of byNpc) {
    const state = PRIORITY.find((candidate) => entries.some((entry) => entry.state === candidate));
    markers.set(npcId, { ...STYLES[state], state, title: entries.map((entry) => entry.quest.title).join(', '), entries });
  }
  return markers;
}

/**
 * Missões desta cena que o jogador pode pegar e ainda não aceitou (sem NPC dador: esses já têm "!").
 */
export function sceneOfferQuests(quests, sceneLinks = {}, viewer = {}) {
  return quests.filter((quest) => Object.hasOwn(sceneLinks, quest.id) && !quest.giverActorId
    && questStateFor(quest, viewer) === 'available');
}
