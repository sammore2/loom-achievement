// Arcos de missões: um arco é uma lista ordenada de missões (`state.arcs`); a ordem dentro do arco é a sequência.
// Puro: sem DOM, sem store.

// 'group' = só agrupar: é uma pasta de missões, sem sequência nem liberação de etapa.
const CHAIN_MODES = new Set(['auto', 'offer', 'npc', 'group']);

/** Campos da missão ligados à cadeia (o desvio por falha e o resto). Sem `nextQuestId`/`nextMode`/`arcTitle`: isso é do arco. */
export function normalizeChainFields(quest) {
  return {
    nextOnFailQuestId: typeof quest.nextOnFailQuestId === 'string' ? quest.nextOnFailQuestId : '',
    prereqQuestIds: Array.isArray(quest.prereqQuestIds) ? quest.prereqQuestIds.filter((id) => typeof id === 'string' && id) : [],
    turnInActorId: typeof quest.turnInActorId === 'string' ? quest.turnInActorId : '',
    turnInName: typeof quest.turnInName === 'string' ? quest.turnInName : '',
    completionText: typeof quest.completionText === 'string' ? quest.completionText : ''
  };
}

/**
 * Arcos da lista salva: ids de missão que não existem saem; uma missão fica em no máximo um arco (vale o primeiro);
 * arco repetido some. Arco vazio continua existindo.
 */
export function normalizeArcs(list, quests = []) {
  const existing = new Set(quests.map((quest) => quest.id));
  const usedQuests = new Set();
  const usedArcs = new Set();
  const arcs = [];
  for (const arc of Array.isArray(list) ? list : []) {
    if (!arc || typeof arc.id !== 'string' || !arc.id || usedArcs.has(arc.id)) continue;
    usedArcs.add(arc.id);
    const questIds = [];
    for (const id of Array.isArray(arc.questIds) ? arc.questIds : []) {
      if (typeof id !== 'string' || !existing.has(id) || usedQuests.has(id)) continue;
      usedQuests.add(id);
      questIds.push(id);
    }
    arcs.push({
      id: arc.id,
      title: typeof arc.title === 'string' ? arc.title : '',
      questIds,
      nextMode: CHAIN_MODES.has(arc.nextMode) ? arc.nextMode : 'offer'
    });
  }
  return arcs;
}

/**
 * Mundo antigo (sem `arcs`): cada cadeia de `nextQuestId` vira um arco. Raiz = missão com `nextQuestId` válido
 * a que nenhuma outra aponta. Ciclo é cortado quando repete. `makeId` cria o id do arco.
 */
export function migrateArcs(rawQuests, makeId) {
  const quests = (Array.isArray(rawQuests) ? rawQuests : []).filter((quest) => quest && typeof quest.id === 'string' && quest.id);
  const byId = new Map(quests.map((quest) => [quest.id, quest]));
  const pointedAt = new Set(quests
    .filter((quest) => quest.nextQuestId !== quest.id && byId.has(quest.nextQuestId))
    .map((quest) => quest.nextQuestId));
  const arcs = [];
  for (const root of quests) {
    if (root.nextQuestId === root.id || !byId.has(root.nextQuestId) || pointedAt.has(root.id)) continue;
    const questIds = [];
    let node = root;
    while (node && !questIds.includes(node.id)) {
      questIds.push(node.id);
      node = byId.get(node.nextQuestId);
    }
    arcs.push({
      id: makeId(root),
      title: (typeof root.arcTitle === 'string' && root.arcTitle) || root.title || '',
      questIds,
      nextMode: CHAIN_MODES.has(root.nextMode) ? root.nextMode : 'offer'
    });
  }
  return arcs;
}

/** Arco que contém a missão, ou null. */
export function arcOf(arcs = [], questId) {
  return (arcs ?? []).find((arc) => arc.questIds.includes(questId)) ?? null;
}

/**
 * Migração pasta→arco: cada "Grupo / Pasta" de missão que não está em arco vira um arco "só agrupar" (id fixo,
 * então rodar de novo não duplica). Missão que já está num arco ignora a pasta. `rawQuests` traz o `folder` antigo.
 */
export function folderArcs(rawQuests, arcs = [], quests = []) {
  const inArc = new Set(arcs.flatMap((arc) => arc.questIds));
  const known = new Set(quests.map((quest) => quest.id));
  const byFolder = new Map();
  for (const raw of Array.isArray(rawQuests) ? rawQuests : []) {
    const folder = typeof raw?.folder === 'string' ? raw.folder.trim() : '';
    if (!folder || !known.has(raw.id) || inArc.has(raw.id)) continue;
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), raw.id]);
  }
  let next = arcs;
  for (const [title, ids] of byFolder) {
    const id = `arc-folder-${folderSlug(title)}`;
    if (next.some((arc) => arc.id === id)) next = next.map((arc) => (arc.id === id ? { ...arc, questIds: [...arc.questIds, ...ids] } : arc));
    else next = [...next, { id, title, questIds: ids, nextMode: 'group' }];
  }
  return next;
}

function folderSlug(title) {
  return title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'x';
}

/** Tira a missão de todo arco e põe no `arcId` (null = sem arco), antes de `beforeId` (no fim se não houver). */
export function moveQuestInArcs(arcs = [], questId, arcId = null, beforeId = null) {
  if (beforeId === questId) return arcs;
  const next = (arcs ?? []).map((arc) => ({ ...arc, questIds: arc.questIds.filter((id) => id !== questId) }));
  const target = arcId ? next.find((arc) => arc.id === arcId) : null;
  if (target) {
    const at = beforeId ? target.questIds.indexOf(beforeId) : -1;
    target.questIds.splice(at < 0 ? target.questIds.length : at, 0, questId);
  }
  return next;
}

/**
 * Etapa seguinte: falhou → nextOnFailQuestId; concluiu → a missão seguinte no arco dela ('' se for a última).
 * Arco "só agrupar" não tem sequência: concluir não leva a lugar nenhum.
 */
export function nextStepId(quest, outcome, arcs = []) {
  if (outcome === 'failed') return quest?.nextOnFailQuestId || '';
  const arc = arcOf(arcs, quest?.id);
  if (!arc || arc.nextMode === 'group') return '';
  return arc.questIds[arc.questIds.indexOf(quest.id) + 1] ?? '';
}

/** Pré-requisito só bloqueia se a missão existir e não estiver concluída (id apagado não trava a cadeia). */
export function prereqsMet(quest, quests = []) {
  return (quest?.prereqQuestIds ?? []).every((id) => {
    const prereq = quests.find((entry) => entry.id === id);
    return !prereq || prereq.status === 'completed';
  });
}

/** Missões pré-requisito ainda não concluídas (para o mestre ver "Requer: X"). */
export function pendingPrereqs(quest, quests = []) {
  return (quest?.prereqQuestIds ?? [])
    .map((id) => quests.find((entry) => entry.id === id))
    .filter((prereq) => prereq && prereq.status !== 'completed');
}

/** A missão é etapa de um arco, ou o desvio por falha de uma etapa? Usado para o banner "Nova etapa". */
export function isChainStep(quest, quests = [], arcs = []) {
  const sequenced = (arcs ?? []).filter((arc) => arc.nextMode !== 'group');
  if (arcOf(sequenced, quest.id)) return true;
  return sequenced.some((arc) => arc.questIds.some((id) => quests.find((entry) => entry.id === id)?.nextOnFailQuestId === quest.id));
}

/**
 * Arco da missão, ou null. Missão fora de arco, mas desvio de uma etapa, também acha o arco dessa etapa.
 * Etapas na ordem do arco; a etapa falhada leva o desvio logo depois dela. Concluída = done, falhada = failed,
 * a primeira não resolvida = current, as seguintes = locked. Depois de uma falha com desvio (ou sem desvio, que
 * encerra o arco), o resto fica locked: o fluxo não chega lá. Sem atual (tudo acabou), a atual é a última.
 */
export function chainOf(quests = [], questId, arcs = []) {
  const byId = new Map(quests.map((quest) => [quest.id, quest]));
  const arc = arcOf(arcs, questId)
    ?? (arcs ?? []).find((entry) => entry.nextMode !== 'group' && entry.questIds.some((id) => byId.get(id)?.nextOnFailQuestId === questId))
    ?? null;
  if (!arc) return null;
  if (arc.nextMode === 'group') {
    // Só agrupar: sem etapa atual, sem travado; cada missão mostra o status real.
    const steps = arc.questIds.filter((id) => byId.has(id)).map((id) => ({ quest: byId.get(id), state: byId.get(id).status }));
    return {
      rootId: arc.id, title: arc.title, steps, index: 0, total: steps.length, group: true,
      containsQuest: steps.some((step) => step.quest.id === questId)
    };
  }

  const steps = [];
  const seen = new Set();
  let future = false;
  const add = (quest) => {
    seen.add(quest.id);
    let state;
    if (future) state = 'locked';
    else if (quest.status === 'completed') state = 'done';
    else if (quest.status === 'failed') state = 'failed';
    else {
      state = 'current';
      future = true;
    }
    steps.push({ quest, state });
    return state;
  };
  for (const id of arc.questIds) {
    const quest = byId.get(id);
    if (!quest || seen.has(id)) continue;
    if (add(quest) !== 'failed') continue;
    const branch = byId.get(quest.nextOnFailQuestId);
    if (branch && !seen.has(branch.id)) add(branch);
    future = true;
  }

  const currentAt = steps.findIndex((step) => step.state === 'current');
  const index = currentAt >= 0 ? currentAt : steps.length - 1;
  return {
    rootId: arc.id,
    title: arc.title,
    steps,
    index,
    total: steps.length,
    containsQuest: steps.some((step) => step.quest.id === questId)
  };
}

/**
 * Linhas da lista do Diário: missões de um mesmo arco viram UMA linha (a etapa atual; se tudo acabou,
 * a última do caminho). `shown` é a lista já filtrada por status; `members` são os ids que a linha cobre.
 */
export function arcRows(shown = [], quests = [], arcs = []) {
  const chains = new Map();
  for (const quest of shown) {
    const chain = chainOf(quests, quest.id, arcs);
    if (chain?.containsQuest) chains.set(quest.id, chain);
  }
  const rows = [];
  const repOf = new Map();
  for (const quest of shown) {
    const chain = chains.get(quest.id);
    if (!chain) {
      rows.push({ quest, chain: null, members: [quest.id] });
      continue;
    }
    const sameArc = shown.filter((other) => chains.get(other.id)?.rootId === chain.rootId).map((other) => other.id);
    if (repOf.has(chain.rootId)) continue;
    const members = sameArc;
    if (chain.group) {
      // Pasta: uma linha com só as missões visíveis, na ordem do arco.
      const visible = chain.steps.filter((step) => members.includes(step.quest.id));
      repOf.set(chain.rootId, members[0]);
      rows.push({ quest: shown.find((entry) => entry.id === members[0]), chain: { ...chain, steps: visible }, members });
      continue;
    }
    const trailPos = (id) => chain.steps.findIndex((step) => step.quest.id === id);
    const pick = members.find((id) => trailPos(id) === chain.index) ?? members.reduce((best, id) => (trailPos(id) > trailPos(best) ? id : best));
    repOf.set(chain.rootId, pick);
    rows.push({ quest: shown.find((entry) => entry.id === pick), chain: chains.get(pick), members });
  }
  return rows;
}
