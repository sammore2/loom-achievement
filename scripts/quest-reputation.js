// Reputação com facções. Puro: sem DOM, sem store. Cada facção tem a sua escala (min..max); o padrão é -100..100.

export const REPUTATION_LIMIT = 100;

/** Escala da facção: { min, max }, padrão -100..100 (ex.: Status da Camarilla 0..5). */
export function factionRange(faction) {
  const min = Math.trunc(Number(faction?.min));
  const max = Math.trunc(Number(faction?.max));
  return Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : { min: -REPUTATION_LIMIT, max: REPUTATION_LIMIT };
}

/** Escala pequena (até 10 passos, a partir de 0): mostrada como bolinhas, estilo "Status ●●●○○". */
export function isDotScale(faction) {
  const { min, max } = factionRange(faction);
  return min >= -10 && max <= 10;
}

export function clampReputation(value, faction = null) {
  const { min, max } = factionRange(faction);
  return Math.min(max, Math.max(min, Math.trunc(Number(value) || 0)));
}

/** Escala padrão: nível ("Amistoso (30)"); escala própria: "3/5". */
export function reputationLabel(value, faction, translate) {
  const { min, max } = factionRange(faction);
  const v = clampReputation(value, faction);
  return min === -REPUTATION_LIMIT && max === REPUTATION_LIMIT
    ? `${translate(`Reputation.Level.${reputationLevel(v)}`)} (${v})`
    : `${v}/${max}`;
}

/** Nível fixo da facção; a chave é traduzida em `Reputation.Level.<chave>`. */
export function reputationLevel(value) {
  const v = clampReputation(value);
  if (v <= -60) return 'hostile';
  if (v <= -20) return 'unfriendly';
  if (v < 20) return 'neutral';
  if (v < 60) return 'friendly';
  if (v < 90) return 'honored';
  return 'exalted';
}

/** Vínculo com um item da ficha: `{ itemName, itemType, field }`; sem `itemName` não há vínculo (null). */
export function normalizeLink(raw) {
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const itemName = text(raw?.itemName);
  return itemName ? { itemName, itemType: text(raw.itemType), field: text(raw.field), source: text(raw.source) } : null;
}

export function normalizeFactions(list) {
  return (Array.isArray(list) ? list : [])
    .filter((faction) => faction && typeof faction.id === 'string' && faction.id)
    .map((faction) => ({
      id: faction.id,
      name: typeof faction.name === 'string' ? faction.name : '',
      icon: typeof faction.icon === 'string' ? faction.icon : '',
      color: typeof faction.color === 'string' ? faction.color : '',
      ...factionRange(faction),
      link: normalizeLink(faction.link),
      // Defeitos por nível: negatives[0] = nível -1, [1] = -2...; além do último, fica o último.
      negatives: (Array.isArray(faction.negatives) ? faction.negatives : [faction.linkNegative]).map(normalizeLink).filter(Boolean),
      // 0 = cada ponto da missão é um nível; N = é preciso juntar N pontos para subir 1 nível.
      pointsPerLevel: Math.max(0, Math.trunc(Number(faction.pointsPerLevel) || 0))
    }));
}

// Mesma leitura de dados de item que quest-items.js (lá não dá para importar: arrasta o SDK).
const dataOf = (item) => {
  const raw = item?.data ?? item?.system ?? item?.systemData;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) ?? {}; } catch { return {}; }
  }
  return raw && typeof raw === 'object' ? raw : {};
};
const fold = (value) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const AUTO_FIELDS = ['points', 'value', 'rating', 'level', 'rank', 'dots'];

/** Caminho do valor no item: o campo do vínculo, ou o primeiro numérico conhecido. Aceita número direto ou `{ value }`. */
function locateLinkedValue(data, link) {
  const paths = link.field ? [link.field.split('.').filter(Boolean)] : AUTO_FIELDS.map((key) => [key]);
  for (const path of paths) {
    for (const candidate of [path, [...path, 'value']]) {
      const raw = candidate.reduce((node, key) => node?.[key], data);
      const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
      if (typeof value === 'number' && Number.isFinite(value)) return { path: candidate, value };
    }
  }
  return null;
}

/** `{ path, value }` do valor ligado no item, ou null se o item não tem campo numérico. */
export function readLinkedValue(item, link) {
  if (!link) return null;
  const found = locateLinkedValue(dataOf(item), link);
  return found ? { path: found.path.join('.'), value: found.value } : null;
}

/** Novo `data` do item com o valor gravado no campo ligado. Sem campo, devolve os dados como estão. */
export function writeLinkedData(item, link, value) {
  const data = structuredClone(dataOf(item));
  const found = link ? locateLinkedValue(data, link) : null;
  if (!found) return data;
  const node = found.path.slice(0, -1).reduce((current, key) => current[key], data);
  node[found.path.at(-1)] = value;
  return data;
}

/** `reputation[actorId][factionId] = número`; entradas inválidas somem. */
export function normalizeReputation(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [actorId, byFaction] of Object.entries(raw)) {
    if (!byFaction || typeof byFaction !== 'object' || Array.isArray(byFaction)) continue;
    out[actorId] = Object.fromEntries(Object.entries(byFaction)
      .filter(([, value]) => Number.isFinite(Number(value)))
      .map(([factionId, value]) => [factionId, clampReputation(value)]));
  }
  return out;
}

/** Progresso para o próximo nível: `repProgress[actorId][factionId]` = pontos (inteiro >= 0). */
export function normalizeProgress(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [actorId, byFaction] of Object.entries(raw)) {
    if (!byFaction || typeof byFaction !== 'object' || Array.isArray(byFaction)) continue;
    out[actorId] = Object.fromEntries(Object.entries(byFaction)
      .map(([factionId, value]) => [factionId, Math.max(0, Math.trunc(Number(value) || 0))]));
  }
  return out;
}

/** Lista de `{ factionId, amount }` de uma missão; amount zero não conta. */
export function normalizeDeltas(list) {
  return (Array.isArray(list) ? list : [])
    .filter((delta) => delta && typeof delta.factionId === 'string' && delta.factionId
      && Number.isFinite(Number(delta.amount)) && Math.trunc(Number(delta.amount)) !== 0)
    .map((delta) => ({ factionId: delta.factionId, amount: clampReputation(delta.amount) }));
}

const byId = (factions) => new Map((factions ?? []).map((faction) => [faction.id, faction]));

/** Define valores (mestre, na mão): `values` = { factionId: número }. Devolve um novo objeto. */
export function setReputationValues(reputation, actorId, values, factions = []) {
  const lookup = byId(factions);
  const next = structuredClone(reputation ?? {});
  next[actorId] = {
    ...(next[actorId] ?? {}),
    ...Object.fromEntries(Object.entries(values).map(([factionId, value]) => [factionId, clampReputation(value, lookup.get(factionId))]))
  };
  return next;
}

/**
 * Pontos ganhos numa facção. Sem `pointsPerLevel`, cada ponto é um nível. Com ele, os pontos enchem o progresso e cada
 * `pointsPerLevel` sobe 1 nível; ponto negativo esvazia o progresso e, abaixo de zero, desce 1 nível.
 * Devolve `{ level, progress }` dentro da escala da facção.
 */
export function addReputationPoints(level, progress, amount, faction) {
  const { min, max } = factionRange(faction);
  const step = faction?.pointsPerLevel || 0;
  let lv = clampReputation(level, faction);
  if (!step) return { level: clampReputation(lv + amount, faction), progress: 0 };
  let total = Math.max(0, Math.trunc(Number(progress) || 0)) + Math.trunc(Number(amount) || 0);
  while (total >= step && lv < max) { lv += 1; total -= step; }
  while (total < 0 && lv > min) { lv -= 1; total += step; }
  if (lv >= max || total < 0) total = 0;
  return { level: lv, progress: total };
}

/**
 * Soma `deltas` para cada personagem de `actorIds`, ignorando facções que não existem.
 * Devolve `{ reputation, progress }` novos (o progresso só importa nas facções com `pointsPerLevel`).
 */
export function applyReputationDeltas(reputation, actorIds, deltas, factions, progress = {}) {
  const lookup = byId(factions);
  const nextRep = structuredClone(reputation ?? {});
  const nextProgress = structuredClone(progress ?? {});
  for (const actorId of actorIds) {
    const rep = { ...(nextRep[actorId] ?? {}) };
    const prog = { ...(nextProgress[actorId] ?? {}) };
    for (const { factionId, amount } of deltas) {
      const faction = lookup.get(factionId);
      if (!faction) continue;
      const out = addReputationPoints(rep[factionId] ?? clampReputation(0, faction), prog[factionId] ?? 0, amount, faction);
      rep[factionId] = out.level;
      if (faction.pointsPerLevel) prog[factionId] = out.progress;
    }
    nextRep[actorId] = rep;
    if (Object.keys(prog).length) nextProgress[actorId] = prog;
  }
  return { reputation: nextRep, progress: nextProgress };
}

/** Tira de `reputation` as facções apagadas e ajusta os valores à escala atual de cada facção. */
export function pruneReputation(reputation, factions) {
  const lookup = byId(factions);
  const next = {};
  for (const [actorId, byFaction] of Object.entries(reputation ?? {})) {
    next[actorId] = Object.fromEntries(Object.entries(byFaction)
      .filter(([factionId]) => lookup.has(factionId))
      .map(([factionId, value]) => [factionId, clampReputation(value, lookup.get(factionId))]));
  }
  return next;
}

/** Mudanças entre dois estados: [{ actorId, factionId, delta }] (só o que mudou). */
export function reputationChanges(before, after) {
  const changes = [];
  for (const [actorId, byFaction] of Object.entries(after ?? {})) {
    for (const [factionId, value] of Object.entries(byFaction)) {
      const delta = clampReputation(value) - clampReputation(before?.[actorId]?.[factionId] ?? 0);
      if (delta !== 0) changes.push({ actorId, factionId, delta });
    }
  }
  return changes;
}

/** "+10" / "-5": texto do banner e dos chips de recompensa. */
export function formatDelta(amount) {
  return amount > 0 ? `+${amount}` : `${amount}`;
}

/** Nome do item que vale no nível atual: defeito daquele nível negativo (ou o último), ou o item positivo; '' em 0. */
export function factionTierName(faction, level) {
  const negatives = faction?.negatives ?? [];
  if (level < 0) return negatives.length ? negatives[Math.min(-level, negatives.length) - 1].itemName : '';
  return level > 0 ? faction?.link?.itemName ?? '' : '';
}

/** Marca, nos dados do item criado pelo addon, de qual facção e nível ele é ("f1:+" positivo, "f1:-1", "f1:-2" defeitos). */
export const FACTION_ITEM_FLAG = 'loomAchievementFaction';
export const factionItemKey = (factionId, sign) => `${factionId}:${sign}`;

/**
 * O que fazer na ficha para refletir `level` (o addon manda; a ficha só espelha, nunca é lida de volta):
 * nível > 0 → item positivo com o valor; < 0 → o defeito daquele nível (negatives[-level - 1], ou o último) com o valor
 * absoluto, e qualquer outro defeito desta facção sai; 0 → positivo existente vai a 0 e nada é criado.
 * Devolve [{ op: 'create'|'update'|'delete', sign, link, item?, value? }].
 */
export function factionItemPlan(items, faction, level) {
  const list = Array.isArray(items) ? items : [];
  const flagOf = (item) => String(dataOf(item)?.[FACTION_ITEM_FLAG] ?? '');
  const ops = [];

  const positive = list.find((item) => flagOf(item) === factionItemKey(faction.id, '+'));
  const up = Math.max(0, level);
  if (up === 0 && !positive) {
    // nada
  } else if (level < 0) {
    if (positive) ops.push({ op: 'delete', sign: '+', link: faction.link, item: positive });
  } else if (!positive) {
    if (faction.link?.source) ops.push({ op: 'create', sign: '+', link: faction.link, value: up });
  } else if (faction.link && readLinkedValue(positive, faction.link)?.value !== up) {
    ops.push({ op: 'update', sign: '+', link: faction.link, item: positive, value: up });
  }

  const negatives = faction.negatives ?? [];
  const down = Math.max(0, -level);
  const tier = down && negatives.length ? Math.min(down, negatives.length) - 1 : -1;
  const sign = tier >= 0 ? `-${tier + 1}` : '';
  const prefix = `${faction.id}:-`;
  let kept = null;
  for (const item of list.filter((entry) => flagOf(entry).startsWith(prefix))) {
    if (!kept && sign && flagOf(item) === factionItemKey(faction.id, sign)) kept = item;
    else ops.push({ op: 'delete', sign: flagOf(item).slice(faction.id.length + 1), link: null, item });
  }
  if (sign) {
    const link = negatives[tier];
    if (!kept) {
      if (link.source) ops.push({ op: 'create', sign, link, value: down });
    } else if (readLinkedValue(kept, link)?.value !== down) {
      ops.push({ op: 'update', sign, link, item: kept, value: down });
    }
  }
  return ops;
}
