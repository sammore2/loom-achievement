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
import { AchievementManagerWindow, MANAGER_WINDOW_ID } from './scripts/manager-window.js';
import { QUEST_LOG_WINDOW_ID, QuestLogWindow } from './scripts/quest-log-window.js';
import { AchievementStore, MODULE_ID } from './scripts/store.js';
import { renderSceneQuests } from './scripts/quest-scenes.js';
import { mountQuestShortcut } from './scripts/quest-sidebar.js';
import { makeQuestAcceptRequest, QUEST_ACCEPT_SCOPE, readQuestAcceptRequest } from './scripts/quest-acceptance.js';
import { actorCanContribute, participantIds } from './scripts/quest-rules.js';
import { loadStrings, t } from './scripts/i18n.js';
import { consumeQuestItems, createQuestItemTracker, isQuestItem, itemData, questItemKey, registerQuestItemSheet } from './scripts/quest-items.js';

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
    onOpenManager: () => openManager('live'),
    onOpenQuestLog: (questId) => openQuestLog(questId)
  });

  const store = new AchievementStore({
    api,
    getWorldId: () => globalThis.Loom?.world?.id,
    isGM,
    onStateChange: (state) => {
      hud.render(state);
      if (isGM()) questItems?.schedule();
      const win = globalThis.Loom?.windowManager?.get?.(MANAGER_WINDOW_ID);
      if (win?.rerender) win.rerender({ fromSync: true });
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
      isConsumable: (key) => worldQuestItems().some((item) => questItemKey(item) === key && itemData(item).consumeOnComplete),
      deleteItem: (actorId, item, quantity) => {
        const route = `/actors/${encodeURIComponent(actorId)}/items/${encodeURIComponent(item.id)}`;
        if (quantity === null) return api.delete(route);
        const data = itemData(item);
        const next = typeof data.quantity === 'object' && data.quantity ? { ...data.quantity, value: quantity } : quantity;
        return api.put(route, { data: { ...data, quantity: next } });
      }
    })
  });

  // Itens de missão: a ficha própria e a contagem nos inventários para os objetivos "Possuir item".
  async function readInventory(actorId) {
    const items = await api.get(`/actors/${encodeURIComponent(actorId)}/items`);
    return Array.isArray(items) ? items : [];
  }
  const worldQuestItems = () => (globalThis.Loom?.items?.contents ?? []).filter((item) => isQuestItem(item) && !item.actorId);
  registerQuestItemSheet({ sheets, LoomItemSheet, api, isGM, getQuests: () => store.state.quests });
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
      await windowManager.open(MANAGER_WINDOW_ID, AchievementManagerWindow);
      const win = globalThis.Loom?.windowManager?.get?.(MANAGER_WINDOW_ID);
      if (win) {
        if (tab) win.activeTab = tab;
        if (questId) win.selectedQuestId = questId;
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
    getItems: () => globalThis.Loom?.items?.contents ?? [],
    getSystemId: () => globalThis.Loom?.system?.id ?? globalThis.Loom?.world?.system ?? ''
  };
  QuestLogWindow.context = {
    store,
    isGM,
    getStageId,
    getActors: AchievementManagerWindow.context.getActors,
    getSystemId: AchievementManagerWindow.context.getSystemId,
    acceptQuest: requestQuestAcceptance,
    openManager,
    onTrackChange: () => hud.render(store.state)
  };

  async function requestQuestAcceptance(quest) {
    const engine = globalThis.Loom;
    const userId = engine?.user?.id;
    const members = participantIds(quest);
    const actor = AchievementManagerWindow.context.getActors().find((entry) => members.includes(entry.id)
      && (isGM() || actorCanContribute(entry, userId)));
    if (members.length && !actor) throw new Error(t('Client.QuestReserved'));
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
  socket?.on?.('chat.message', receiveQuestAcceptance);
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
