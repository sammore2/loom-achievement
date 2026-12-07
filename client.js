import {
  LoomHooks,
  LoomItemSheet,
  api,
  keybinds,
  settings,
  sheets,
  showToast,
  windowManager
} from '/_loom/sdk/index.js';
import { BannerQueue, escapeHtml } from './scripts/banner.js';
import { HudTracker } from './scripts/hud.js';
import { AchievementManagerWindow, EDITOR_WINDOW_ID, ItemEditorWindow, MANAGER_WINDOW_ID, openItemEditor } from './scripts/manager-window.js';
import { QUEST_LOG_WINDOW_ID, QuestLogWindow } from './scripts/quest-log-window.js';
import { AchievementStore, MODULE_ID } from './scripts/store.js';
import { renderSceneQuests } from './scripts/quest-scenes.js';
import { mountQuestShortcut } from './scripts/quest-sidebar.js';
import {
  makeQuestAcceptRequest, makeQuestOffer, makeQuestTurnIn, QUEST_ACCEPT_SCOPE, questOfferId, readQuestAcceptRequest,
  readQuestOffer, readQuestTurnIn
} from './scripts/quest-acceptance.js';
import { actorCanContribute } from './scripts/quest-rules.js';
import { effectiveParticipantIds, isQuestVisibleToViewer } from './scripts/recipients.js';
import { isQuestReady, npcQuestMarkers, QUEST_MARKER_KEY, questStateFor, sceneOfferQuests } from './scripts/quest-markers.js';
import { openQuestOffer, pickAcceptingCharacter, pickNpcQuest } from './scripts/quest-offer.js';
import { loadStrings, t } from './scripts/i18n.js';
import {
  consumeQuestItems, createQuestItemTracker, holderFor, isQuestItem, itemData, planConsumeOne, QUEST_USE_SCOPE,
  questItemKey, readQuestUseRequest, registerQuestItemSheet
} from './scripts/quest-items.js';
import { renderAchievementSheet, renderQuestItemsSheet } from './scripts/sheet-tab.js';

// Jogador = quem não é GM (conquistas "do jogador" vão para ele, não para o GM).
function isPlayerId(userId) {
  const isGM = userId === globalThis.Loom?.user?.id
    ? Boolean(globalThis.Loom?.user?.isGM)
    : Number(globalThis.Loom?.users?.get?.(userId)?.role ?? 0) >= 4; // LiveUser has no isGM; role 4 = GM
  return !isGM;
}

let initialized = false;

// O Loom registra as configurações do addon.json sem tradução; aqui elas ganham os textos do idioma ativo.
const SETTING_TEXTS = {
  showTracker: { choices: null },
  playSound: { choices: null },
  theaterBehavior: { choices: ['compact', 'hide', 'keep'] }
};

function localizeSettings() {
  let defs = [];
  try {
    const map = settings.settings;
    defs = map instanceof Map ? Object.keys(SETTING_TEXTS).map((key) => map.get(`${MODULE_ID}.${key}`)).filter(Boolean) : [];
  } catch {
    defs = [];
  }
  for (const def of defs) {
    const texts = SETTING_TEXTS[def.key];
    if (!texts) continue;
    const { module, key, ...config } = def;
    try {
      settings.register(MODULE_ID, def.key, {
        ...config,
        name: t(`Settings.${def.key}.Name`),
        hint: t(`Settings.${def.key}.Hint`),
        ...(texts.choices ? { choices: Object.fromEntries(texts.choices.map((id) => [id, t(`Settings.${def.key}.Choices.${id}`)])) } : {})
      });
    } catch (error) {
      console.warn('[loom-achievement] Falha ao traduzir configuração:', def.key, error);
    }
  }
}

function getSetting(key, fallback) {
  try {
    const val = settings.get(MODULE_ID, key);
    return val === undefined ? fallback : val;
  } catch {
    return fallback;
  }
}

async function boot() {
  if (initialized) return;
  const worldId = globalThis.Loom?.world?.id;
  if (!worldId) return;
  initialized = true;
  await loadStrings();
  localizeSettings();

  const isGM = () => Boolean(globalThis.Loom?.user?.isGM);
  let activatedStageId;
  const getStageId = () => activatedStageId ?? globalThis.Loom?.scenes?.active?.id ?? globalThis.Loom?.world?.activeStageId;

  const bannerQueue = new BannerQueue({
    shouldPlaySound: () => Boolean(getSetting('playSound', true))
  });

  const hud = new HudTracker({
    isGM,
    getSetting,
    getStageId,
    getQuestItem: (key) => worldQuestItems().find((item) => questItemKey(item) === key),
    getActors: () => globalThis.Loom?.actors?.contents ?? [],
    getUsers: () => (globalThis.Loom?.users?.contents ?? []).filter((user) => !['Display Viewer', 'Streamer'].includes(user.name)),
    isPlayerId,
    getOwnedActorIds: () => (globalThis.Loom?.actors?.contents ?? [])
      .filter((actor) => isGM() || actorCanContribute(actor, globalThis.Loom?.user?.id)).map((actor) => actor.id),
    onOpenManager: () => openManager('live'),
    onOpenQuestLog: (questId) => openQuestLog(questId),
    onUpdateObjective: (questId, objectiveId, action) => store.updateObjective(questId, objectiveId, action)
      .catch((error) => showToast(error.message || t('QuestLog.ObjectiveFailed'), 'error')),
    // Missões da cena que o jogador pode pegar (sem NPC dador): lista discreta no tracker.
    getSceneOffers: (state, stageId) => (isGM() ? [] : sceneOfferQuests(state?.quests ?? [], state?.sceneQuests?.[stageId] ?? {}, questViewer())),
    onOpenOffer: (questId) => {
      const quest = store.state.quests.find((entry) => entry.id === questId);
      if (quest) showQuestOffer(quest);
    },
    onUseItem: (quest, objective) => requestQuestItemUse(quest, objective)
      .catch((error) => showToast(error.message || t('Client.UseFailed'), 'error')),
    getSystemId: () => globalThis.Loom?.system?.id ?? globalThis.Loom?.world?.system ?? '',
    onRollObjective: (questId, objectiveId) => QuestLogWindow.rollObjective(questId, objectiveId)
      .catch((error) => showToast(error.message || t('QuestLog.RollFailed'), 'error'))
  });

  const store = new AchievementStore({
    api,
    getWorldId: () => globalThis.Loom?.world?.id,
    isGM,
    getActors: () => globalThis.Loom?.actors?.contents ?? [],
    isPlayerId,
    onStateChange: (state) => {
      hud.render(state);
      syncQuestMarkers();
      if (isGM()) questItems?.schedule();
      const win = globalThis.Loom?.windowManager?.get?.(MANAGER_WINDOW_ID);
      if (win?.rerender) win.rerender({ fromSync: true });
      const edWin = globalThis.Loom?.windowManager?.get?.(EDITOR_WINDOW_ID);
      if (edWin?.rerender) edWin.rerender({ fromSync: true });
      const qlWin = globalThis.Loom?.windowManager?.get?.(QUEST_LOG_WINDOW_ID);
      if (qlWin?.rerender) qlWin.rerender();
    },
    onTrigger: (ach, payload) => {
      bannerQueue.enqueue(ach, store.state, payload?.targetLabel || '');
    },
    onQuestCompleted: (quest) => consumeQuestItems({
      quest,
      getActors: () => globalThis.Loom?.actors?.contents ?? [],
      readInventory,
      isConsumable,
      deleteItem: deleteQuestItem
    })
  });

  // Itens de missão: a ficha própria e a contagem nos inventários para os objetivos "Possuir item".
  async function readInventory(actorId) {
    const items = await api.get(`/actors/${encodeURIComponent(actorId)}/items`);
    return Array.isArray(items) ? items : [];
  }
  const worldQuestItems = () => (globalThis.Loom?.items?.contents ?? []).filter((item) => isQuestItem(item) && !item.actorId);
  // "Consumível" = marcado para sair da ficha ao concluir a missão (mesma noção nos dois usos).
  function isConsumable(key) {
    return worldQuestItems().some((item) => questItemKey(item) === key && itemData(item).consumeOnComplete);
  }
  // Remove a ficha inteira (quantity null) ou ajusta a quantidade restante.
  function deleteQuestItem(actorId, item, quantity) {
    const route = `/actors/${encodeURIComponent(actorId)}/items/${encodeURIComponent(item.id)}`;
    if (quantity === null) return api.delete(route);
    const data = itemData(item);
    const next = typeof data.quantity === 'object' && data.quantity ? { ...data.quantity, value: quantity } : quantity;
    return api.put(route, { data: { ...data, quantity: next } });
  }
  registerQuestItemSheet({ sheets, LoomItemSheet, api, isGM, getQuests: () => store.state.quests });
  // Aba "Conquistas" nas fichas; só com o motor que tem Loom.sheets.addTab (ausente em versões antigas).
  // Direto no Loom.sheets: o SDK (/_loom/sdk) é um build à parte e pode não ter o addTab ainda.
  const engineSheets = globalThis.Loom?.sheets;
  if (typeof engineSheets?.addTab === 'function') {
    engineSheets.addTab('actor', {
      id: 'loom-achievement.achievements',
      label: t('Sheet.Tab'),
      icon: 'fa-solid fa-trophy',
      render: (container, sheet) => renderAchievementSheet(container, store.state, sheet?.document, isPlayerId)
    });
    engineSheets.addTab('actor', {
      id: 'loom-achievement.questItems',
      label: t('Sheet.QuestItemsTab'),
      icon: 'fa-solid fa-scroll',
      render: (container, sheet) => renderQuestItemsSheet(container, {
        actor: sheet?.document,
        state: store.state,
        readInventory,
        isGM,
        deleteQuestItem,
        onUseItem: (quest, objective, actorId) => requestQuestItemUse(quest, objective, actorId)
          .catch((error) => showToast(error.message || t('Client.UseFailed'), 'error')),
        getStageId,
        userId: globalThis.Loom?.user?.id ?? ''
      })
    });
  }
  const questItems = createQuestItemTracker({
    store,
    isGM,
    readInventory,
    getActors: () => globalThis.Loom?.actors?.contents ?? []
  });
  // A chave liga as cópias de um item de missão; sem ela, a cópia arrastada para uma ficha não contaria.
  async function ensureQuestItemKey(item) {
    if (!isGM() || !isQuestItem(item) || item.actorId || itemData(item).questKey || !item.id) return;
    await api.put(`/items/${encodeURIComponent(item.id)}`, { data: { ...itemData(item), questKey: item.id } })
      .catch((error) => console.warn('[loom-achievement] Falha ao marcar item de missão:', error));
  }

  async function openManager(tab = 'live', questId = null) {
    if (!isGM()) {
      showToast(t('Client.GMOnly'), 'warning');
      return;
    }
    try {
      if (questId) {
        await openItemEditor('quest', questId);
        return;
      }
      await windowManager.open(MANAGER_WINDOW_ID, AchievementManagerWindow);
      const win = globalThis.Loom?.windowManager?.get?.(MANAGER_WINDOW_ID);
      if (win) {
        if (tab) win.activeTab = tab;
        win.rerender?.();
      }
    } catch (error) {
      console.error('[loom-achievement] Falha ao abrir o painel do mestre:', error);
      showToast(t('Client.OpenManagerFailed'), 'error');
    }
  }

  async function openQuestLog(questId = null) {
    try {
      await windowManager.open(QUEST_LOG_WINDOW_ID, QuestLogWindow);
      const win = globalThis.Loom?.windowManager?.get?.(QUEST_LOG_WINDOW_ID);
      if (win && questId) {
        win.detailQuestId = questId;
        win.rerender?.();
      }
    } catch (error) {
      console.error('[loom-achievement] Falha ao abrir o diário de missões:', error);
      showToast(t('Client.OpenQuestLogFailed'), 'error');
    }
  }

  AchievementManagerWindow.context = {
    store,
    bannerQueue,
    getActors: () => globalThis.Loom?.actors?.contents ?? [],
    getUsers: () => (globalThis.Loom?.users?.contents ?? []).filter((user) => !['Display Viewer', 'Streamer'].includes(user.name)),
    isPlayerId,
    getItems: () => globalThis.Loom?.items?.contents ?? [],
    getSystemId: () => globalThis.Loom?.system?.id ?? globalThis.Loom?.world?.system ?? '',
    sendQuestOffer
  };
  ItemEditorWindow.context = AchievementManagerWindow.context;
  QuestLogWindow.context = {
    store,
    isGM,
    getStageId,
    getActors: AchievementManagerWindow.context.getActors,
    getUsers: AchievementManagerWindow.context.getUsers,
    isPlayerId,
    getSystemId: AchievementManagerWindow.context.getSystemId,
    acceptQuest: requestQuestAcceptance,
    openManager,
    onTrackChange: () => hud.render(store.state)
  };

  // Uso de item ("Usar item"): o mestre aplica, um de cada vez; o jogador manda o pedido pelo chat.
  let questUseQueue = Promise.resolve();
  function applyQuestItemUse(request) {
    const run = questUseQueue.then(async () => {
      const quest = store.state.quests.find((entry) => entry.id === request.questId);
      const objective = quest?.requirements?.find((entry) => entry.id === request.objectiveId);
      const actor = globalThis.Loom?.actors?.get?.(request.actorId);
      if (!quest || objective?.mode !== 'use-item' || !actor) return false;
      const planned = planConsumeOne(await readInventory(actor.id), objective.itemKey);
      if (!planned) return false;
      const gmId = request.userId === globalThis.Loom?.user?.id ? request.userId : undefined;
      if (!await store.useQuestItem(request, { actor, userId: request.userId, gmId })) return false;
      if (isConsumable(objective.itemKey)) await deleteQuestItem(actor.id, planned.item, planned.quantity);
      return true;
    });
    questUseQueue = run.catch(() => {});
    return run;
  }

  async function requestQuestItemUse(quest, objective, preferredActorId = '') {
    const engine = globalThis.Loom;
    const userId = engine?.user?.id;
    const actors = engine?.actors?.contents ?? [];
    const usableActors = actors.filter((actor) => isGM() || actorCanContribute(actor, userId));
    const holder = preferredActorId && usableActors.some((actor) => actor.id === preferredActorId)
      ? { id: preferredActorId }
      : holderFor(objective.holders, usableActors.map((actor) => actor.id));
    if (!holder) throw new Error(t('Client.UseNoItem'));
    const request = { questId: quest.id, objectiveId: objective.id, actorId: holder.id, stageId: getStageId() ?? '' };
    if (isGM()) {
      if (!await applyQuestItemUse({ ...request, userId })) throw new Error(t('Client.UseRejected'));
      return;
    }
    if (!userId || !engine?.ChatMessage?.create) throw new Error(t('Client.NoSession'));
    const item = worldQuestItems().find((entry) => questItemKey(entry) === objective.itemKey);
    const message = await engine.ChatMessage.create({
      content: t('Client.UseMessage', { item: escapeHtml(item?.name ?? objective.label), title: escapeHtml(quest.title) }),
      flags: { [QUEST_USE_SCOPE]: { useItem: request } }
    });
    if (!message) throw new Error(t('Client.UseSendFailed'));
  }

  async function receiveQuestUse(message) {
    if (!isGM()) return;
    const request = readQuestUseRequest(message, worldId);
    if (!request) return;
    try {
      if (!await applyQuestItemUse(request)) showToast(t('Client.UseRejected'), 'warning');
    } catch (error) {
      console.error('[loom-achievement] Falha ao usar item de missão:', error);
      showToast(t('Client.UseFailed'), 'error');
    }
  }

  /**
   * Aceita pelo personagem: o atribuído ao jogador, se elegível; um só elegível; ou pergunta quando há vários.
   * Devolve null se o jogador cancelar a escolha.
   */
  async function requestQuestAcceptance(quest, { actorId = '' } = {}) {
    const engine = globalThis.Loom;
    const userId = engine?.user?.id;
    const members = effectiveParticipantIds(quest, questViewer());
    const eligible = members.length ? (engine?.actors?.contents ?? []).filter((entry) => members.includes(entry.id)
      && (isGM() || actorCanContribute(entry, userId))) : [];
    if (members.length && !eligible.length) throw new Error(t('Client.QuestReserved'));
    let actor = eligible.find((entry) => entry.id === actorId) ?? eligible.find((entry) => entry.id === engine?.user?.actorId) ?? null;
    if (!actor && eligible.length > 1) {
      actor = await pickAcceptingCharacter(eligible);
      if (!actor) return null;
    }
    actor ??= eligible[0] ?? null;
    const request = makeQuestAcceptRequest(quest, actor?.id);
    if (isGM()) return store.acceptQuest({ ...request, userId }, { actor, gmId: userId });
    if (!userId || !engine?.ChatMessage?.create) throw new Error(t('Client.NoSession'));
    const message = await engine.ChatMessage.create({
      content: t('Client.AcceptMessage', { title: escapeHtml(quest.title) }),
      flags: { [QUEST_ACCEPT_SCOPE]: { acceptQuest: request } }
    });
    if (!message) throw new Error(t('Client.AcceptSendFailed'));
    return false;
  }

  async function sendQuestOffer(quest, actorIds) {
    const engine = globalThis.Loom;
    if (!engine?.ChatMessage?.create) throw new Error(t('Client.NoSession'));
    const message = await engine.ChatMessage.create({
      content: t('Client.OfferMessage', { title: escapeHtml(quest.title) }),
      flags: { [QUEST_ACCEPT_SCOPE]: { offerQuest: makeQuestOffer(quest, actorIds) } }
    });
    if (!message) throw new Error(t('Client.AcceptSendFailed'));
  }

  // Jogador: o mestre mandou a missão para um personagem dele → abre a janela da missão.
  function receiveQuestOffer(message) {
    if (isGM()) return;
    const offer = readQuestOffer(message, worldId);
    if (!offer) return;
    const userId = globalThis.Loom?.user?.id;
    const actor = (globalThis.Loom?.actors?.contents ?? []).find((entry) => offer.actorIds.includes(entry.id)
      && actorCanContribute(entry, userId));
    const quest = store.state.quests.find((entry) => entry.id === offer.questId && questOfferId(entry) === offer.offerId);
    if (actor && quest?.status === 'available') showQuestOffer(quest, { actorId: actor.id });
  }

  // Entrega: o jogador pede (missão pronta) e o mestre conclui se quem pede aceitou a missão.
  async function requestQuestTurnIn(quest) {
    const engine = globalThis.Loom;
    if (isGM()) {
      const delivered = await store.completeQuest(quest.id);
      showToast(t('Offer.Delivered', { n: delivered }), 'success');
      return;
    }
    const userId = engine?.user?.id;
    if (!userId || !engine?.ChatMessage?.create) throw new Error(t('Client.NoSession'));
    const actorId = (quest.acceptedBy ?? []).find((entry) => entry.userId === userId)?.actorId ?? '';
    const message = await engine.ChatMessage.create({
      content: t('Client.TurnInMessage', { title: escapeHtml(quest.title) }),
      flags: { [QUEST_ACCEPT_SCOPE]: { turnInQuest: makeQuestTurnIn(quest, actorId) } }
    });
    if (!message) throw new Error(t('Client.AcceptSendFailed'));
    showToast(t('Offer.DeliverSent'), 'info');
  }

  async function receiveQuestTurnIn(message) {
    if (!isGM()) return;
    const request = readQuestTurnIn(message, worldId);
    const quest = store.state.quests.find((entry) => entry.id === request?.questId);
    const viewer = { ...questViewer(), userId: request?.userId ?? '', isGM: false };
    const canTurnIn = Boolean(quest) && (
      (quest.acceptedBy ?? []).some((entry) => entry.userId === request.userId)
      || ((quest.isParty || quest.groupActorId) && isQuestVisibleToViewer(quest, viewer))
    );
    if (!quest || !isQuestReady(quest, viewer) || !canTurnIn) return;
    try {
      await store.completeQuest(quest.id);
    } catch (error) {
      console.error('[loom-achievement] Falha ao concluir missão entregue:', error);
      showToast(t('Client.AcceptSaveFailed'), 'error');
    }
  }

  const questViewer = () => ({
    userId: globalThis.Loom?.user?.id ?? '',
    isGM: isGM(),
    actors: globalThis.Loom?.actors?.contents ?? [],
    groupActorType: store.state.groupActorType || '',
    isPlayerId
  });

  // Janela da missão a partir do que o jogador pode fazer agora (aceitar, entregar, só ver).
  async function showQuestOffer(quest, { actorId = '' } = {}) {
    const state = questStateFor(quest, questViewer());
    if (!state) return;
    try {
      await openQuestOffer(quest, {
        state,
        onAccept: async () => {
          const accepted = await requestQuestAcceptance(quest, { actorId });
          if (accepted === false && !isGM()) showToast(t('QuestLog.AcceptSentToast'), 'info');
        },
        onDeliver: () => requestQuestTurnIn(quest)
      });
    } catch (error) {
      showToast(error.message || t('Client.AcceptFailed'), 'warning');
    }
  }

  // Marcadores de NPC (Loom.markers): "!" disponível, "?" em andamento, "?" amarelo pronta para entregar.
  let markedNpcIds = new Set();
  function syncQuestMarkers() {
    const markers = globalThis.Loom?.markers;
    if (typeof markers?.set !== 'function') return;
    const next = npcQuestMarkers(store.state.quests, questViewer());
    for (const npcId of markedNpcIds) if (!next.has(npcId)) markers.set(QUEST_MARKER_KEY, npcId, null);
    for (const [npcId, marker] of next) {
      markers.set(QUEST_MARKER_KEY, npcId, {
        glyph: marker.glyph, color: marker.color, title: marker.title, onClick: () => openNpcQuests(npcId)
      });
    }
    markedNpcIds = new Set(next.keys());
  }

  async function openNpcQuests(npcId) {
    const entries = npcQuestMarkers(store.state.quests, questViewer()).get(npcId)?.entries ?? [];
    if (!entries.length) return;
    const quest = entries.length === 1 ? entries[0].quest : await pickNpcQuest(entries);
    if (quest) await showQuestOffer(quest);
  }

  async function receiveQuestAcceptance(message) {
    if (!isGM()) return;
    const request = readQuestAcceptRequest(message, worldId);
    if (!request) return;
    const actor = globalThis.Loom?.actors?.get?.(request.actorId);
    try {
      await store.acceptQuest(request, { actor, gmId: globalThis.Loom?.user?.id });
    } catch (error) {
      console.error('[loom-achievement] Falha ao aceitar missão:', error);
      showToast(t('Client.AcceptSaveFailed'), 'error');
    }
  }

  const addSidebarShortcut = () => mountQuestShortcut(
    document.getElementById('hud-sidebar'),
    () => openQuestLog()
  );
  addSidebarShortcut();
  LoomHooks.once('ready', addSidebarShortcut);

  keybinds.register({
    id: 'loom-achievement-toggle-tracker',
    label: t('Keybind.ToggleTracker'),
    defaultKey: 'Alt+Q',
    category: t('Keybind.Category'),
    onPress: () => {
      hud.collapsed = !hud.collapsed;
      hud.applyVisibility();
    }
  });

  keybinds.register({
    id: 'loom-achievement-open-manager',
    label: t('Keybind.OpenManager'),
    defaultKey: 'Alt+Shift+Q',
    category: t('Keybind.Category'),
    onPress: openManager
  });

  globalThis.Loom?.mainMenu?.register?.({
    id: 'loom-achievement-questlog-menu',
    label: t('QuestLog.Title'),
    icon: 'fa-solid fa-book-open',
    onClick: () => openQuestLog()
  });

  globalThis.Loom?.mainMenu?.register?.({
    id: 'loom-achievement-menu',
    label: t('Menu.Manager'),
    icon: 'fa-solid fa-trophy',
    onClick: () => openManager('live')
  });

  LoomHooks.on('stage.theaterToggled', (payload) => {
    hud.setTheaterMode(Boolean(payload?.active));
  });

  LoomHooks.on('renderWindow', (win, element) => {
    const windowId = win?.id ?? win?.options?.id;
    if (!isGM() || !windowId?.startsWith('stage-config-')) return;
    const stageId = windowId.slice('stage-config-'.length);
    renderSceneQuests(element, stageId, store, showToast);
  });

  const socket = globalThis.Loom?.socket;
  socket?.on?.('chat.message', (message) => {
    receiveQuestAcceptance(message);
    receiveQuestUse(message);
    receiveQuestOffer(message);
    receiveQuestTurnIn(message);
  });
  socket?.on?.('actor.updated', syncQuestMarkers);
  LoomHooks.once('ready', syncQuestMarkers);
  for (const event of ['item.created', 'item.updated', 'item.deleted', 'actor.updated']) {
    socket?.on?.(event, (doc) => {
      if (!isGM()) return;
      if (event === 'item.created') ensureQuestItemKey(doc);
      questItems.schedule();
    });
  }
  socket?.on?.('stage.activated', ({ stageId, worldId: eventWorld }) => {
    if (!stageId || (eventWorld && eventWorld !== worldId)) return;
    activatedStageId = stageId;
    hud.render(store.state);
    globalThis.Loom?.windowManager?.get?.(QUEST_LOG_WINDOW_ID)?.rerender?.();
  });
  const recentRolls = new Map();
  function recordRoll(event, stageId) {
    if (!isGM() || !event?.id || !event?.roll || (event.worldId && event.worldId !== worldId)) return;
    const actorId = event.speaker?.actorId ?? event.actorId;
    if (!actorId) return;
    const actor = globalThis.Loom?.actors?.get?.(actorId);
    const systemId = AchievementManagerWindow.context.getSystemId();
    store.recordRoll(event, { stageId, systemId, actor, gmId: globalThis.Loom?.user?.id }).catch((error) => {
      console.error('[loom-achievement] Falha no progresso de rolagem:', error);
      showToast(error.message || t('Client.RollRecordFailed'), 'error');
    });
  }
  socket?.on?.('chat.roll', (event) => {
    if (!isGM() || !event?.id) return;
    const stageId = getStageId();
    recentRolls.set(event.id, { event, stageId });
    if (recentRolls.size > 100) recentRolls.delete(recentRolls.keys().next().value);
    recordRoll(event, stageId);
  });
  socket?.on?.('chat.messageUpdated', (update) => {
    const initial = recentRolls.get(update?.id);
    if (initial && update.roll) recordRoll({ ...initial.event, roll: update.roll }, initial.stageId);
  });

  hud.mount();
  await store.load();
  syncQuestMarkers();
  store.startSync();
  if (isGM()) {
    for (const item of worldQuestItems()) await ensureQuestItemKey(item);
    questItems.schedule();
  }
  if (isGM() && store.state.quests.some((quest) => quest.status === 'available')) {
    try {
      const history = await api.get(`/chat-messages?worldId=${encodeURIComponent(worldId)}&limit=100`);
      for (const message of history ?? []) await receiveQuestAcceptance(message);
    } catch (error) {
      console.warn('[loom-achievement] Falha ao consultar aceites recentes:', error);
    }
  }
}

LoomHooks.on('ready', boot);
if (globalThis.Loom?.world?.id) {
  boot();
}
