import { labels, t } from './i18n.js';
export const QUEST_SYSTEMS = labels({
  srd5e: 'System.srd5e',
  wod5e: 'System.wod5e'
});

const d20Abilities = labels(Object.fromEntries(['str', 'dex', 'con', 'int', 'wis', 'cha'].map((id) => [id, `Traits.d20Abilities.${id}`])));
const d20Skills = labels(Object.fromEntries(['acrobatics', 'animalHandling', 'arcana', 'athletics', 'performance', 'deception', 'stealth', 'history', 'intimidation', 'insight', 'investigation', 'medicine', 'nature', 'perception', 'persuasion', 'sleightOfHand', 'religion', 'survival'].map((id) => [id, `Traits.d20Skills.${id}`])));
const vtmAttributes = labels(Object.fromEntries(['strength', 'dexterity', 'stamina', 'charisma', 'manipulation', 'composure', 'intelligence', 'wits', 'resolve'].map((id) => [id, `Traits.vtmAttributes.${id}`])));
const vtmSkills = labels(Object.fromEntries(['athletics', 'brawl', 'craft', 'drive', 'firearms', 'larceny', 'melee', 'stealth', 'survival', 'animalken', 'etiquette', 'insight', 'intimidation', 'leadership', 'performance', 'persuasion', 'streetwise', 'subterfuge', 'academics', 'awareness', 'finance', 'investigation', 'medicine', 'occult', 'politics', 'science', 'technology'].map((id) => [id, `Traits.vtmSkills.${id}`])));

export function questSystemId(id) {
  return id === 'wod5e' || id === 'srd5e' ? id : '';
}

function localizedEntries(table, family) {
  return Object.entries(table).map(([id, fallback]) => {
    const key = `srd5e.${family}.${id}`;
    const label = globalThis.Loom?.i18n?.localize?.(key);
    return [id, label && label !== key ? label : fallback];
  }).sort((a, b) => a[1].localeCompare(b[1]));
}

export function checkTraits(systemId, kind) {
  if (systemId === 'srd5e') return localizedEntries(kind === 'skill' ? d20Skills : d20Abilities, kind === 'skill' ? 'Skills' : 'Abilities');
  const wod = globalThis.WOD5E;
  const entries = (category, definition, fallback) => {
    const list = definition?.getList?.({});
    return Object.entries(list && Object.keys(list).length ? list : fallback).map(([id, entry]) =>
      [`${category}.${id}`, typeof entry === 'string' ? entry : entry.displayName || fallback[id] || entry.label || id]);
  };
  return [
    ...entries('attributes', wod?.Attributes, vtmAttributes),
    ...entries('skills', wod?.Skills, vtmSkills)
  ];
}

export function checkLabel(check) {
  const traits = new Map(checkTraits(check.systemId, check.kind));
  return [check.trait, check.extraTrait].filter(Boolean).map((key) => traits.get(key) || key).join(' + ');
}

export function checkTag(questId, objectiveId, checkId) {
  return JSON.stringify([questId, objectiveId, checkId]);
}

export function rollCheckTag(meta) {
  if (typeof meta?.loomQuestCheck === 'string') return meta.loomQuestCheck;
  const marker = /<!--loom-quest:([^\s<>]+)-->/.exec(String(meta?.diceData?.flavor ?? ''));
  if (!marker) return '';
  try { return decodeURIComponent(marker[1]); } catch { return ''; }
}

export async function rollQuestCheck(quest, objective, check, actor) {
  const tag = checkTag(quest.id, objective.id, check.id);
  const label = checkLabel(check);
  if (check.systemId === 'wod5e') {
    const wod = globalThis.WOD5E;
    if (!wod?.api?.RollFromDataset) throw new Error(t('Roll.Error.WodNotLoaded'));
    actor = globalThis.Loom?.actors?.get?.(actor.id) ?? actor;
    // Surto de Sangue e bônus de itens vivem em actor.derivedData, que o wod5e só
    // recalcula ao abrir a ficha; sem isso o teste da quest sai sem eles.
    try {
      if (typeof actor.prepareData === 'function') await actor.prepareData();
      else await actor.prepareDerivedData?.();
    } catch (error) {
      console.warn('[loom-achievement] Falha ao preparar a ficha para o teste:', error);
    }
    const data = actor.system ?? actor.systemData;
    if ((actor.derivedData?.gamesystem ?? data?.gamesystem) !== 'vampire') {
      throw new Error(t('Roll.Error.NeedVampire'));
    }
    const traits = [check.trait, check.extraTrait].filter(Boolean);
    const selectors = new Set();
    for (const key of traits) {
      const [group, id] = key.split('.');
      if (!Number.isFinite(Number(data?.[group]?.[id]?.value))) throw new Error(t('Roll.Error.MissingTrait', { trait: key }));
      selectors.add(group).add(key);
      const definition = group === 'attributes' ? wod.Attributes : wod.Skills;
      const category = definition?.getList?.({})?.[id]?.type;
      if (category) selectors.add(category);
    }
    return wod.api.RollFromDataset({
      actor,
      dataset: {
        label,
        difficulty: check.threshold,
        valuePaths: traits.map((key) => `${key}.value`).join(' '),
        selectors: [...selectors].join(' '),
        flavor: `<!--loom-quest:${encodeURIComponent(tag)}-->`
      }
    });
  }
  const srd = globalThis.SDR5E;
  if (!srd?.roll) throw new Error(t('Roll.Error.SrdNotLoaded'));
  const data = actor.systemData ?? actor.system;
  const skill = check.kind === 'skill' ? data?.skills?.[check.trait] : null;
  const abilityKey = skill?.ability ?? check.trait;
  const value = skill ? skill.total : data?.abilities?.[abilityKey]?.modifier;
  if (value === null || value === undefined || !Number.isFinite(Number(value))) throw new Error(t('Roll.Error.MissingValue', { label }));
  const conditions = await srd.getActorConditions?.(actor.id) ?? [];
  const armorPenalty = ['str', 'dex'].includes(abilityKey) && Boolean(data?.attributes?.armor?.penalty);
  const advantage = srd.applyAbilityCheckConditionModifiers?.(0, conditions, data?.resources?.exhaustion ?? 0, armorPenalty) ?? 0;
  return srd.roll({
    label, actor, advantage, dc: check.threshold, parts: [{ label, value: Number(value) }],
    extraMeta: { loomQuestCheck: tag, srd5eAbilityKey: abilityKey, ...(skill ? { srd5eSkillKey: check.trait } : {}) }
  });
}
