import { DEFAULT_THEMES, resolveQuestAppearance } from './themes.js';
import { deliverQuestItems } from './quest-rewards.js';
import { questOfferId } from './quest-acceptance.js';
import {
  actorCanContribute, groupModes, itemModes, matchesQuestRoll, objectiveAvailableInScene,
  objectiveProgress, participantIds
} from './quest-rules.js';
import {
  achievementQuestIds, achievementRecipients, achievementScope, unlockEntry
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

/** Conquista salva antes da 0.3.0: `link.questId` vira `link.questIds`; sem `scope`, vale para o jogador. */
function normalizeAchievement(ach) {
  if (!ach || typeof ach !== 'object') return ach;
  const { questId, ...link } = ach.link ?? { type: 'manual' };
  return { ...ach, scope: achievementScope(ach), link: { ...link, questIds: achievementQuestIds(ach.link) } };
}

/** Entradas de `unlocked` sem `userIds`/`actorIds` continuam valendo para o mundo todo (ver isUnlockedFor). */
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
function linkMet(lookup, link) {
  const ids = achievementQuestIds(link);
  if (link.type === 'quest') {
    const linked = ids.map(lookup);
    return linked.length > 0 && linked.every((quest) => quest?.status === 'completed');
  }
  const quest = lookup(ids[0]);
  return link.type === 'requirement'
    && Boolean(quest?.requirements?.some((r) => r.id === link.reqId && objectiveProgress(quest, r).done));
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
      const { current, target, contributors, done } = objectiveProgress(quest, objective);
      if (action === 'visibility') {
        objective.hidden = !objective.hidden;
      } else if (groupModes.has(objective.mode)) {
        if (action === 'toggle') {
          objective.manualComplete = !done;
          if (done) objective.contributors = [];
        } else if (actorId && (!participantIds(quest).length || participantIds(quest).includes(actorId))) {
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
  useQuestItem(request, { actor, userId } = {}) {
    return this.runQuestAction(async () => {
      if (!this.isGM() || !actor) return false;
      const quest = this.state.quests.find((entry) => entry.id === request.questId);
      const objective = quest?.requirements?.find((entry) => entry.id === request.objectiveId);
      if (quest?.status !== 'active' || objective?.mode !== 'use-item') return false;
      const members = participantIds(quest);
      if (members.length && !members.includes(actor.id)) return false;
      if (!actorCanContribute(actor, userId)) return false;
      if (!objectiveAvailableInScene(this.state.sceneQuests, request.stageId, quest.id, objective.id)) return false;
      const { current, target, done } = objectiveProgress(quest, objective);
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

  recordRoll(event, { stageId, systemId, actor, gmId }) {
    return this.runQuestAction(async () => {
      if (!this.isGM() || !event.id || !actorCanContribute(actor, event.userId, gmId)) return;
      const changed = [];
      for (const quest of this.state.quests) {
        if (quest.status !== 'active') continue;
        const members = participantIds(quest);
        if (members.length && !members.includes(actor.id)) continue;
        for (const objective of quest.requirements ?? []) {
          const progress = objectiveProgress(quest, objective);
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
    if (quest.status === 'active' && quest.autoComplete && objectives.length
      && objectives.every((objective) => objectiveProgress(quest, objective).done)) {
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
      if (quest?.status !== 'available' || questOfferId(quest) !== request.offerId) return false;
      const participants = participantIds(quest);
      if (participants.length && (!participants.includes(actor?.id)
        || !actorCanContribute(actor, request.userId, gmId))) return false;
      quest.status = 'active';
      try {
        await this.saveState();
      } catch (error) {
        quest.status = 'available';
        throw error;
      }
      return true;
    });
  }

  async _completeQuest(quest) {
    if (quest.status !== 'completed') {
      const previousStatus = quest.status;
      const previousObjectives = structuredClone(quest.requirements);
      quest.status = 'completed';
      for (const objective of quest.requirements ?? []) {
        if (!objectiveProgress(quest, objective).done) {
          if (groupModes.has(objective.mode)) objective.manualComplete = true;
          else objective.current = objectiveProgress(quest, objective).target;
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
    const giveItems = () => deliverQuestItems(this.api, quest, this.state.itemGrants, async (grant) => {
      this.state.itemGrants.push(grant);
      try {
        await this.saveState();
      } catch (error) {
        this.state.itemGrants = this.state.itemGrants.filter((id) => id !== grant);
        throw error;
      }
    });
    return globalThis.navigator?.locks
      ? navigator.locks.request(`${MODULE_ID}:${this.getWorldId()}:${quest.id}`, giveItems)
      : giveItems();
  }

  /**
   * Libera de novo as conquistas automáticas da quest cujo gatilho deixou de valer
   * (objetivo desmarcado, progresso zerado, quest reaberta), para dispararem outra vez.
   * Não salva; quem chama persiste o estado.
   */
  relockAutoAchievements(quest) {
    if (!quest) return false;
    let changed = false;
    for (const ach of this.state.achievements) {
      if (this.state.unlocked[ach.id]?.source !== 'auto' || !achievementQuestIds(ach.link).includes(quest.id)) continue;
      if (!linkMet(this._questLookup(quest), ach.link)) {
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
    for (const ach of this.state.achievements) {
      if (this.state.unlocked[ach.id]?.source === 'auto') continue;
      const link = ach.link;
      if (!link || link.type === 'manual' || !achievementQuestIds(link).includes(quest.id)) continue;

      const matchReq =
        link.type === 'requirement' &&
        (!changedReqId || link.reqId === changedReqId) &&
        quest.requirements.some((r) => r.id === link.reqId && objectiveProgress(quest, r).done);

      const matchQuest = link.type === 'quest' && linkMet(this._questLookup(quest), link);

      if (matchReq || matchQuest) {
        const quests = achievementQuestIds(link).map(this._questLookup(quest)).filter(Boolean);
        const recipients = achievementRecipients(achievementScope(ach), quests, { getActors: this.getActors, isPlayerId: this.isPlayerId });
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
