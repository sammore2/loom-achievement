import { DEFAULT_THEMES, resolveQuestAppearance } from './themes.js';
import { deliverQuestItems, deliverStartItems } from './quest-rewards.js';
import { questOfferId } from './quest-acceptance.js';
import {
  actorCanContribute, addAcceptedBy, groupModes, itemModes, matchesQuestRoll, objectiveAvailableInScene,
  objectiveProgress, resetQuestProgress
} from './quest-rules.js';
import {
  acceptedActorIds, achievementQuestIds, achievementRecipients, achievementScope, actorQuestView, effectiveParticipantIds,
  isUnlockedFor, ownerPlayerIds, unlockEntry
} from './recipients.js';

export const MODULE_ID = 'loom-achievement';
const KEY_STATE = 'state';
const KEY_TRIGGER = 'trigger';
const BANNER_EVENT_LIMIT = 40;

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultState() {
  return {
    revision: 1,
    activeThemeId: DEFAULT_THEMES[0].id,
    questAppearance: resolveQuestAppearance(),
    questCustomAppearances: [],
    groupActorType: '',
    sceneQuests: {},
    itemGrants: [],
    themes: structuredClone(DEFAULT_THEMES),
    quests: [],
    achievements: [],
    bannerEvents: [],
    unlocked: {}
  };
}

export function isRequirementDone(req) {
  return Number(req.current || 0) >= Number(req.target || 1);
}

export function clearStartItemGrants(grants = [], questId) {
  const prefix = `${JSON.stringify(['start', questId]).slice(0, -1)},`;
  return (Array.isArray(grants) ? grants : []).filter((grant) => typeof grant === 'string' && !grant.startsWith(prefix));
}

/** Conquista salva antes da 0.3.0: `link.questId` vira `link.questIds`; sem `scope`, vale para o jogador. */
function normalizeAchievement(ach) {
  if (!ach || typeof ach !== 'object') return ach;
  const { questId, ...link } = ach.link ?? { type: 'manual' };
  return { ...ach, scope: achievementScope(ach), link: { ...link, questIds: achievementQuestIds(ach.link) } };
}

/** Entradas de `unlocked` sem `userIds`/`actorIds` continuam valendo para o mundo todo (ver isUnlockedFor). */
/** Moves quest `id` to just before `beforeId` (to the end when null). The order of the list is the order players see. */
export function moveQuest(quests, id, beforeId) {
  const moving = quests.find((quest) => quest.id === id);
  if (!moving || id === beforeId) return quests;
  const rest = quests.filter((quest) => quest.id !== id);
  const at = beforeId ? rest.findIndex((quest) => quest.id === beforeId) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, moving);
  return rest;
}

export function normalizeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== 'object') return base;
  const questCustomAppearances = Array.isArray(raw.questCustomAppearances)
    ? raw.questCustomAppearances.filter((style) => typeof style?.id === 'string' && typeof style.name === 'string')
    : [];
  return {
    revision: Number(raw.revision || 1),
    activeThemeId: typeof raw.activeThemeId === 'string' ? raw.activeThemeId : base.activeThemeId,
    questAppearance: questCustomAppearances.some((style) => style.id === raw.questAppearance)
      ? raw.questAppearance : resolveQuestAppearance(raw.questAppearance),
    questCustomAppearances,
    groupActorType: typeof raw.groupActorType === 'string' ? raw.groupActorType : '',
    sceneQuests: raw.sceneQuests && typeof raw.sceneQuests === 'object' && !Array.isArray(raw.sceneQuests) ? raw.sceneQuests : {},
    itemGrants: Array.isArray(raw.itemGrants) ? raw.itemGrants.filter((entry) => typeof entry === 'string') : [],
    themes: Array.isArray(raw.themes) && raw.themes.length ? raw.themes : base.themes,
    quests: Array.isArray(raw.quests) ? raw.quests : [],
    achievements: Array.isArray(raw.achievements) ? raw.achievements.map(normalizeAchievement) : [],
    bannerEvents: Array.isArray(raw.bannerEvents)
      ? raw.bannerEvents.filter((event) => event?.id && event.achievementId).slice(-BANNER_EVENT_LIMIT)
      : [],
    unlocked: raw.unlocked && typeof raw.unlocked === 'object' ? raw.unlocked : {}
  };
}

/** A conquista ligada (missão ou objetivo) está cumprida? Missão: todas as missões concluídas. */
function linkMet(lookup, link, partyCtx = null) {
  const ids = achievementQuestIds(link);
  if (link.type === 'quest') {
    const linked = ids.map(lookup);
    return linked.length > 0 && linked.every((quest) => quest?.status === 'completed');
  }
  const quest = lookup(ids[0]);
  const members = quest && partyCtx ? effectiveParticipantIds(quest, partyCtx) : null;
  return link.type === 'requirement'
    && Boolean(quest?.requirements?.some((r) => r.id === link.reqId && objectiveProgress(quest, r, members).done));
}

export class AchievementStore {
  constructor({ api, getWorldId, isGM, onStateChange, onTrigger, onQuestCompleted, getActors, isPlayerId }) {
    this.api = api;
    this.getActors = getActors;
    this.isPlayerId = isPlayerId;
    this.getWorldId = getWorldId;
    this.isGM = isGM;
    this.onStateChange = onStateChange;
    this.onTrigger = onTrigger;
    this.onQuestCompleted = onQuestCompleted;

    this.state = createDefaultState();
    this.lastSeenTriggerId = null;
    this.seenBannerEvents = new Set();
    this._pollTimer = null;
    this._wsUnsub = null;
    this.questActions = Promise.resolve();
  }

  async _fetchRemote(worldId) {
    const res = await this.api.get(`/module-settings/${worldId}/${MODULE_ID}`);
    const data = res?.data ?? res ?? {};
    return { state: data[KEY_STATE], trigger: data[KEY_TRIGGER] };
  }

  async load() {
    const worldId = this.getWorldId();
    if (!worldId) return this.state;

    try {
      const remote = await this._fetchRemote(worldId);
      this.state = normalizeState(remote.state);
      for (const event of this.state.bannerEvents) this._rememberBanner(event.id);
      if (remote.trigger?.id) this._rememberBanner(remote.trigger.id);
      this.onStateChange?.(this.state);
    } catch (err) {
      console.warn('[loom-achievement] Falha ao carregar estado:', err);
    }
    return this.state;
  }

  async reorderQuest(id, beforeId) {
    const previous = this.state.quests;
    this.state.quests = moveQuest(previous, id, beforeId);
    if (this.state.quests === previous) return;
    try {
      await this.saveState();
    } catch (error) {
      this.state.quests = previous;
      throw error;
    }
  }

  async saveState() {
    const worldId = this.getWorldId();
    if (!worldId || !this.isGM()) return;

    const previousRevision = Number(this.state.revision || 0);
    this.state.revision = previousRevision + 1;
    try {
      await this.api.put(`/module-settings/${worldId}/${MODULE_ID}/${KEY_STATE}`, {
        value: this.state,
        scope: 'world'
      });
    } catch (error) {
      this.state.revision = previousRevision;
      throw error;
    }
    this._broadcast('state', { revision: this.state.revision, state: this.state });
    this.onStateChange?.(this.state);
  }

  async triggerAchievement(achievementId, { targetLabel = '', previewOnly = false, source = 'manual', recipients = null } = {}) {
    const ach = this.state.achievements.find((a) => a.id === achievementId);
    if (!ach) return null;

    const payload = {
      id: uid('trig'),
      achievementId: ach.id,
      targetLabel,
      triggeredAt: Date.now()
    };

    if (previewOnly) {
      this.onTrigger?.(ach, payload);
      return payload;
    }

    if (!this.isGM()) return null;

    const previousUnlock = this.state.unlocked[ach.id];
    const previousEvents = this.state.bannerEvents;
    this.state.unlocked[ach.id] = unlockEntry(previousUnlock, {
      at: payload.triggeredAt, targetLabel, source, scope: achievementScope(ach), people: recipients
    });
    this.state.bannerEvents = [...previousEvents, payload].slice(-BANNER_EVENT_LIMIT);
    this._rememberBanner(payload.id);
    try {
      await this.saveState();
    } catch (error) {
      this.seenBannerEvents.delete(payload.id);
      if (previousUnlock) this.state.unlocked[ach.id] = previousUnlock;
      else delete this.state.unlocked[ach.id];
      this.state.bannerEvents = previousEvents;
      throw error;
    }

    this._broadcast('trigger', payload);
    this.onTrigger?.(ach, payload);
    return payload;
  }

  runQuestAction(action) {
    const pending = this.questActions.then(async () => {
      this.questActionInProgress = true;
      try {
        return await action();
      } finally {
        this.questActionInProgress = false;
      }
    });
    this.questActions = pending.catch(() => {});
    return pending;
  }

  _partyCtx() {
    return {
      actors: this.getActors?.() ?? [],
      groupActorType: this.state.groupActorType || '',
      isPlayerId: this.isPlayerId
    };
  }

  _questMembers(quest) {
    return effectiveParticipantIds(quest, this._partyCtx());
  }

  setSceneQuests(stageId, links) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return;
      const previous = this.state.sceneQuests;
      this.state.sceneQuests = { ...previous, [stageId]: links };
      try {
        await this.saveState();
      } catch (error) {
        this.state.sceneQuests = previous;
        throw error;
      }
    });
  }

  updateObjective(questId, objectiveId, action, actorId) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return;
      const quest = this.state.quests.find((entry) => entry.id === questId);
      const objective = quest?.requirements?.find((entry) => entry.id === objectiveId);
      if (!objective) return;
      const previous = structuredClone(objective);
      const members = this._questMembers(quest);
      const { current, target, contributors, done } = objectiveProgress(quest, objective, members);
      if (action === 'visibility') {
        objective.hidden = !objective.hidden;
      } else if (groupModes.has(objective.mode)) {
        if (action === 'toggle') {
          objective.manualComplete = !done;
          if (done) objective.contributors = [];
        } else if (actorId && (!members.length || members.includes(actorId))) {
          objective.contributors = action === 'remove'
            ? contributors.filter((id) => id !== actorId)
            : [...new Set([...contributors, actorId])];
        } else {
          return;
        }
      } else {
        objective.current = action === 'toggle' ? (done ? 0 : target)
          : action === 'remove' ? Math.max(0, current - 1) : Math.min(target, current + 1);
      }
      const previousUnlocked = { ...this.state.unlocked };
      this.relockAutoAchievements(quest);
      try {
        await this.saveState();
      } catch (error) {
        quest.requirements[quest.requirements.indexOf(objective)] = previous;
        this.state.unlocked = previousUnlocked;
        throw error;
      }
      await this._afterObjectiveChange(quest, objectiveId);
    });
  }

  /**
   * Recontagem dos objetivos de item: `current` só vale para "item" (o "use-item" conta cliques);
   * `holders` = quem do grupo tem o item, para o tracker e o tooltip.
   */
  setItemObjectiveProgress(questId, objectiveId, { current, holders } = {}) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return;
      const quest = this.state.quests.find((entry) => entry.id === questId);
      const objective = quest?.requirements?.find((entry) => entry.id === objectiveId);
      if (quest?.status !== 'active' || !itemModes.has(objective?.mode)) return;
      const value = objective.mode === 'item'
        ? Math.max(0, Math.trunc(Number(current) || 0))
        : Number(objective.current) || 0;
      const holderList = Array.isArray(holders) ? holders : [];
      if (value === (Number(objective.current) || 0) && JSON.stringify(holderList) === JSON.stringify(objective.holders ?? [])) return;
      const previous = structuredClone(objective);
      const previousUnlocked = { ...this.state.unlocked };
      objective.current = value;
      objective.holders = holderList;
      this.relockAutoAchievements(quest);
      try {
        await this.saveState();
      } catch (error) {
        quest.requirements[quest.requirements.indexOf(objective)] = previous;
        this.state.unlocked = previousUnlocked;
        throw error;
      }
      await this._afterObjectiveChange(quest, objectiveId);
    });
  }

  /** Uso de item (objetivo "use-item"): +1 se o personagem é do dono do pedido e a cena confere. */
  useQuestItem(request, { actor, userId, gmId } = {}) {
    return this.runQuestAction(async () => {
      if (!this.isGM() || !actor) return false;
      const quest = this.state.quests.find((entry) => entry.id === request.questId);
      const objective = quest?.requirements?.find((entry) => entry.id === request.objectiveId);
      if (quest?.status !== 'active' || objective?.mode !== 'use-item') return false;
      const members = this._questMembers(quest);
      if (members.length && !members.includes(actor.id) && userId !== gmId) return false;
      if (!actorCanContribute(actor, userId, gmId)) return false;
      if (!objectiveAvailableInScene(this.state.sceneQuests, request.stageId, quest.id, objective.id)) return false;
      if (quest.perActor) {
        return this._bumpActorObjective(quest, actor, objective, members, (view) => ({ current: view.current + 1 }));
      }
      const { current, target, done } = objectiveProgress(quest, objective, members);
      if (done) return false;
      const previous = structuredClone(objective);
      const previousUnlocked = { ...this.state.unlocked };
      objective.current = Math.min(target, current + 1);
      this.relockAutoAchievements(quest);
      try {
        await this.saveState();
      } catch (error) {
        quest.requirements[quest.requirements.indexOf(objective)] = previous;
        this.state.unlocked = previousUnlocked;
        throw error;
      }
      await this._afterObjectiveChange(quest, objective.id);
      return true;
    });
  }

  /**
   * Missão `perActor`: soma progresso só para este personagem (`actorStates`). `patch(view)` devolve o novo estado
   * do objetivo; ao fechar todos os objetivos do personagem, ele conclui sozinho (recompensa e conquista só dele).
   */
  async _bumpActorObjective(quest, actor, objective, members, patch) {
    if (!acceptedActorIds(quest).includes(actor.id) || quest.actorStates?.[actor.id]?.completed) return false;
    const view = actorQuestView(quest, actor.id);
    const viewObjective = view.requirements.find((entry) => entry.id === objective.id);
    const progress = objectiveProgress(view, viewObjective, members);
    if (progress.done) return false;
    const next = patch(viewObjective);
    const previous = structuredClone(quest.actorStates ?? {});
    quest.actorStates ??= {};
    const st = (quest.actorStates[actor.id] ??= { objectives: {} });
    st.objectives ??= {};
    st.objectives[objective.id] = { ...(st.objectives[objective.id] ?? {}), ...next, current: Math.min(progress.target, next.current ?? progress.current) };
    try {
      await this.saveState();
    } catch (error) {
      quest.actorStates = previous;
      throw error;
    }
    await this._afterActorChange(quest, actor, members);
    return true;
  }

  async _afterActorChange(quest, actor, members) {
    const view = actorQuestView(quest, actor.id);
    if (quest.autoComplete && view.requirements.length
      && view.requirements.every((entry) => objectiveProgress(view, entry, members).done)) {
      await this._completeForActor(quest, actor);
    }
  }

  async _completeForActor(quest, actor) {
    const st = quest.actorStates[actor.id];
    const previousStatus = quest.status;
    st.completed = true;
    const ids = acceptedActorIds(quest);
    if (ids.every((id) => quest.actorStates?.[id]?.completed)) quest.status = 'completed';
    try {
      await this.saveState();
    } catch (error) {
      st.completed = false;
      quest.status = previousStatus;
      throw error;
    }
    const solo = { ...quest, rewardActorIds: [] };
    await this._withItemGrantLock(quest, `:${actor.id}`, (saveReceipt) =>
      deliverQuestItems(this.api, solo, this.state.itemGrants, saveReceipt, [actor.id]));
    await this._triggerActorAchievements(quest, actor);
  }

  async _triggerActorAchievements(quest, actor) {
    for (const ach of this.state.achievements) {
      const link = ach.link;
      if (link?.type !== 'quest' || !achievementQuestIds(link).includes(quest.id)) continue;
      const all = achievementQuestIds(link).every((id) => {
        const linked = this.state.quests.find((entry) => entry.id === id);
        return linked?.status === 'completed' || Boolean(linked?.perActor && linked.actorStates?.[actor.id]?.completed);
      });
      const scope = achievementScope(ach);
      const recipients = scope === 'character' ? [actor.id] : ownerPlayerIds(actor, this.isPlayerId);
      if (!all || !recipients.length || isUnlockedFor(this.state.unlocked[ach.id], scope, recipients[0])) continue;
      await this.triggerAchievement(ach.id, { source: 'auto', recipients });
    }
  }

  recordRoll(event, { stageId, systemId, actor, gmId }) {
    return this.runQuestAction(async () => {
      if (!this.isGM() || !event.id || !actorCanContribute(actor, event.userId, gmId)) return;
      const changed = [];
      for (const quest of this.state.quests) {
        if (quest.status !== 'active') continue;
        const members = this._questMembers(quest);
        if (members.length && !members.includes(actor.id)) continue;
        if (quest.perActor) {
          for (const objective of quest.requirements ?? []) {
            const view = actorQuestView(quest, actor.id).requirements.find((entry) => entry.id === objective.id);
            if (groupModes.has(objective.mode) || view.rollIds?.includes(event.id)
              || !objectiveAvailableInScene(this.state.sceneQuests, stageId, quest.id, objective.id)
              || !matchesQuestRoll(objective, event, systemId, quest.id)) continue;
            await this._bumpActorObjective(quest, actor, objective, members,
              (current) => ({ current: current.current + 1, rollIds: [...(current.rollIds ?? []), event.id] }));
          }
          continue;
        }
        for (const objective of quest.requirements ?? []) {
          const progress = objectiveProgress(quest, objective, members);
          if (progress.done || objective.rollIds?.includes(event.id)
            || !objectiveAvailableInScene(this.state.sceneQuests, stageId, quest.id, objective.id)
            || !matchesQuestRoll(objective, event, systemId, quest.id)) continue;
          const previous = structuredClone(objective);
          if (groupModes.has(objective.mode)) {
            if (progress.contributors.includes(actor.id)) continue;
            objective.contributors = [...progress.contributors, actor.id];
          } else {
            objective.current = progress.current + 1;
          }
          objective.rollIds = [...(objective.rollIds ?? []), event.id];
          changed.push([quest, objective, previous]);
        }
      }
      if (!changed.length) return;
      try {
        await this.saveState();
      } catch (error) {
        for (const [quest, objective, previous] of changed) {
          quest.requirements[quest.requirements.indexOf(objective)] = previous;
        }
        throw error;
      }
      for (const [quest, objective] of changed) await this._afterObjectiveChange(quest, objective.id);
    });
  }

  async _afterObjectiveChange(quest, objectiveId) {
    const objectives = quest.requirements ?? [];
    const members = this._questMembers(quest);
    if (quest.status === 'active' && quest.autoComplete && objectives.length
      && objectives.every((objective) => objectiveProgress(quest, objective, members).done)) {
      await this._completeQuest(quest);
    } else {
      await this.checkAutoTriggersForQuest(quest, objectiveId);
    }
  }

  completeQuest(questId) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return 0;
      const quest = this.state.quests.find((entry) => entry.id === questId);
      return quest ? this._completeQuest(quest) : 0;
    });
  }

  acceptQuest(request, { actor, gmId } = {}) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return false;
      const quest = this.state.quests.find((entry) => entry.id === request.questId);
      if (!(quest?.status === 'available' || (quest?.perActor && quest.status === 'active')) || questOfferId(quest) !== request.offerId) return false;
      const party = Boolean(quest.isParty || quest.groupActorId);
      const participants = this._questMembers(quest);
      const allActors = this.getActors?.() ?? [];
      if (participants.length) {
        const validActor = actor && participants.includes(actor.id) && actorCanContribute(actor, request.userId, gmId);
        const ownsMember = party && !actor && (request.userId === gmId
          || allActors.some((entry) => participants.includes(entry.id) && actorCanContribute(entry, request.userId, gmId)));
        if (!validActor && !ownsMember) return false;
      } else if (party && request.userId && request.userId !== gmId && this.isPlayerId && !this.isPlayerId(request.userId)) {
        return false;
      }
      const previousAccepted = quest.acceptedBy;
      const previousStatus = quest.status;
      quest.status = 'active';
      let nextAccepted = addAcceptedBy(quest.acceptedBy, { actorId: actor?.id ?? '', userId: request.userId ?? '' });
      if (party && participants.length) {
        for (const memberId of participants) {
          const member = allActors.find((entry) => entry.id === memberId);
          nextAccepted = addAcceptedBy(nextAccepted, {
            actorId: memberId,
            userId: ownerPlayerIds(member, this.isPlayerId)[0] ?? ''
          });
        }
      }
      quest.acceptedBy = nextAccepted;
      try {
        await this.saveState();
      } catch (error) {
        quest.status = previousStatus;
        quest.acceptedBy = previousAccepted;
        throw error;
      }
      await this._deliverStartItems(quest, acceptedActorIds(quest))
        .catch((error) => console.error('[loom-achievement] Falha ao entregar itens iniciais:', error));
      return true;
    });
  }

  /** Mestre atribui a missão a personagens sem pedir confirmação; devolve quantos foram atribuídos. */
  assignQuest(questId, actorIds) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return 0;
      const quest = this.state.quests.find((entry) => entry.id === questId);
      if (!(quest?.status === 'available' || (quest?.perActor && quest.status === 'active'))) return 0;
      const members = this._questMembers(quest);
      const targetIds = Array.isArray(actorIds) && actorIds.length ? actorIds
        : (quest.isParty || quest.groupActorId) ? members : [];
      const actors = this.getActors().filter((actor) => targetIds.includes(actor.id)
        && (!members.length || members.includes(actor.id)));
      if (!actors.length) return 0;
      const previousAccepted = quest.acceptedBy;
      const previousStatus = quest.status;
      quest.status = 'active';
      quest.acceptedBy = actors.reduce((list, actor) => addAcceptedBy(list, {
        actorId: actor.id, userId: ownerPlayerIds(actor, this.isPlayerId)[0] ?? ''
      }), quest.acceptedBy);
      try {
        await this.saveState();
      } catch (error) {
        quest.status = previousStatus;
        quest.acceptedBy = previousAccepted;
        throw error;
      }
      await this._deliverStartItems(quest, acceptedActorIds(quest))
        .catch((error) => console.error('[loom-achievement] Falha ao entregar itens iniciais:', error));
      return actors.length;
    });
  }

  /** Retira a missão dos jogadores: volta para Disponível, limpa aceites, progresso e recibos de startItems. */
  revokeQuest(questId) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return false;
      const quest = this.state.quests.find((entry) => entry.id === questId);
      if (!quest) return false;
      const previous = structuredClone(quest);
      const previousGrants = this.state.itemGrants;
      const previousUnlocked = { ...this.state.unlocked };
      quest.status = 'available';
      quest.acceptedBy = [];
      quest.actorStates = {};
      quest.offerId = uid('offer');
      resetQuestProgress(quest);
      this.relockAutoAchievements(quest);
      this.state.itemGrants = clearStartItemGrants(this.state.itemGrants, quest.id);
      try {
        await this.saveState();
      } catch (error) {
        const idx = this.state.quests.indexOf(quest);
        if (idx >= 0) this.state.quests[idx] = previous;
        this.state.itemGrants = previousGrants;
        this.state.unlocked = previousUnlocked;
        throw error;
      }
      return true;
    });
  }

  _withItemGrantLock(quest, lockSuffix, deliver) {
    const saveReceipt = async (grant) => {
      this.state.itemGrants.push(grant);
      try {
        await this.saveState();
      } catch (error) {
        this.state.itemGrants = this.state.itemGrants.filter((id) => id !== grant);
        throw error;
      }
    };
    const run = () => deliver(saveReceipt);
    const lockName = `${MODULE_ID}:${this.getWorldId()}:${quest.id}${lockSuffix}`;
    return globalThis.navigator?.locks ? navigator.locks.request(lockName, run) : run();
  }

  _deliverStartItems(quest, actorIds) {
    if (!quest?.startItems?.length || !actorIds?.length) return Promise.resolve(0);
    return this._withItemGrantLock(quest, ':start', (saveReceipt) =>
      deliverStartItems(this.api, quest, actorIds, this.state.itemGrants, saveReceipt));
  }

  deliverQuestStartItems(questId) {
    return this.runQuestAction(async () => {
      if (!this.isGM()) return 0;
      const quest = this.state.quests.find((entry) => entry.id === questId);
      if (!quest?.startItems?.length) return 0;
      const accepted = acceptedActorIds(quest);
      const targets = accepted.length ? accepted : this._questMembers(quest);
      return this._deliverStartItems(quest, targets);
    });
  }

  async _completeQuest(quest) {
    const members = this._questMembers(quest);
    if (quest.status !== 'completed') {
      const previousStatus = quest.status;
      const previousObjectives = structuredClone(quest.requirements);
      quest.status = 'completed';
      for (const objective of quest.requirements ?? []) {
        if (!objectiveProgress(quest, objective, members).done) {
          if (groupModes.has(objective.mode)) objective.manualComplete = true;
          else objective.current = objectiveProgress(quest, objective, members).target;
        }
      }
      try {
        await this.saveState();
      } catch (error) {
        quest.status = previousStatus;
        quest.requirements = previousObjectives;
        throw error;
      }
      // Ex.: consumir os itens de missão entregues. Falha aqui não desfaz a conclusão.
      Promise.resolve(this.onQuestCompleted?.(quest)).catch((error) => console.error('[loom-achievement] Falha após concluir missão:', error));
    }
    await this.checkAutoTriggersForQuest(quest);
    return this._withItemGrantLock(quest, '', (saveReceipt) =>
      deliverQuestItems(this.api, quest, this.state.itemGrants, saveReceipt, members));
  }

  /**
   * Libera de novo as conquistas automáticas da quest cujo gatilho deixou de valer
   * (objetivo desmarcado, progresso zerado, quest reaberta), para dispararem outra vez.
   * Não salva; quem chama persiste o estado.
   */
  relockAutoAchievements(quest) {
    if (!quest) return false;
    let changed = false;
    const partyCtx = this._partyCtx();
    for (const ach of this.state.achievements) {
      if (this.state.unlocked[ach.id]?.source !== 'auto' || !achievementQuestIds(ach.link).includes(quest.id)) continue;
      if (!linkMet(this._questLookup(quest), ach.link, partyCtx)) {
        delete this.state.unlocked[ach.id];
        changed = true;
      }
    }
    return changed;
  }

  _questLookup(quest) {
    return (id) => (id === quest.id ? quest : this.state.quests.find((entry) => entry.id === id));
  }

  /**
   * Checks whether completing/updating a quest or requirement should auto-trigger linked achievements.
   * Só um disparo automático anterior bloqueia; o botão manual do Mestre não impede o automático.
   */
  async checkAutoTriggersForQuest(quest, changedReqId = null) {
    if (!this.isGM() || !quest) return [];
    const triggered = [];
    const partyCtx = this._partyCtx();
    const members = this._questMembers(quest);
    for (const ach of this.state.achievements) {
      if (this.state.unlocked[ach.id]?.source === 'auto') continue;
      const link = ach.link;
      if (!link || link.type === 'manual' || !achievementQuestIds(link).includes(quest.id)) continue;

      const matchReq =
        link.type === 'requirement' &&
        (!changedReqId || link.reqId === changedReqId) &&
        quest.requirements.some((r) => r.id === link.reqId && objectiveProgress(quest, r, members).done);

      const matchQuest = link.type === 'quest' && linkMet(this._questLookup(quest), link, partyCtx);

      if (matchReq || matchQuest) {
        const quests = achievementQuestIds(link).map(this._questLookup(quest)).filter(Boolean);
        const recipients = achievementRecipients(achievementScope(ach), quests, {
          getActors: this.getActors, isPlayerId: this.isPlayerId, groupActorType: this.state.groupActorType
        });
        if (Array.isArray(recipients) && !recipients.length) continue;
        const res = await this.triggerAchievement(ach.id, { source: 'auto', recipients });
        if (res) triggered.push(ach);
      }
    }
    return triggered;
  }

  startSync() {
    this._attachWs();
    if (!this._pollTimer) {
      this._pollTimer = setInterval(() => this._poll(), 3000);
    }
  }

  stopSync() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    if (this._wsUnsub) {
      this._wsUnsub();
      this._wsUnsub = null;
    }
  }

  _getWsClient() {
    return globalThis.Loom?.wsClient || null;
  }

  _broadcast(kind, data) {
    const ws = this._getWsClient();
    if (ws?.send) {
      ws.send('module.loom-achievement', { kind, data });
    }
  }

  _attachWs() {
    const ws = this._getWsClient();
    if (!ws?.on || this._wsUnsub) return;

    this._wsUnsub = ws.on('module.loom-achievement', (msg) => {
      if (!msg?.kind) return;
      if (msg.kind === 'state' && msg.data?.state) {
        this.state = normalizeState(msg.data.state);
        this.onStateChange?.(this.state);
        for (const event of this.state.bannerEvents) this._handleIncomingTrigger(event);
      } else if (msg.kind === 'trigger' && msg.data?.id) {
        this._handleIncomingTrigger(msg.data);
      }
    });
  }

  async _poll() {
    const worldId = this.getWorldId();
    if (!worldId || this.questActionInProgress) return;
    try {
      const remote = await this._fetchRemote(worldId);
      if (this.questActionInProgress) return;
      const remoteState = normalizeState(remote.state);
      const newer = this.isGM() ? remoteState.revision > this.state.revision : remoteState.revision !== this.state.revision;
      if (newer) {
        this.state = remoteState;
        this.onStateChange?.(this.state);
      }
      for (const event of remoteState.bannerEvents) this._handleIncomingTrigger(event);
      const trig = remote.trigger;
      if (trig?.id && trig.id !== this.lastSeenTriggerId) {
        this._handleIncomingTrigger(trig);
      }
    } catch {
      // Silent retry on transient network error
    }
  }

  _handleIncomingTrigger(trig) {
    if (!trig?.id || this.seenBannerEvents.has(trig.id)) return;
    // Ignore stale triggers older than 15s (e.g., if user just joined)
    if (trig.triggeredAt && Date.now() - trig.triggeredAt > 15000) return;

    const ach = this.state.achievements.find((a) => a.id === trig.achievementId);
    if (!ach) return;
    this._rememberBanner(trig.id);
    this.onTrigger?.(ach, trig);
  }

  _rememberBanner(id) {
    this.lastSeenTriggerId = id;
    this.seenBannerEvents.add(id);
    if (this.seenBannerEvents.size > 2 * BANNER_EVENT_LIMIT) {
      this.seenBannerEvents.delete(this.seenBannerEvents.values().next().value);
    }
  }
}
