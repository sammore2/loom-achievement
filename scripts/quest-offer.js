import { t } from './i18n.js';
import { escapeHtml } from './banner.js';
import { objectiveProgress } from './quest-rules.js';

function dialogApi() {
  return globalThis.Loom?.LoomDialog?.wait ? globalThis.Loom.LoomDialog : null;
}

function questOfferHtml(quest, state) {
  const objectives = (quest.requirements ?? []).filter((r) => !r.hidden).map((r) => {
    const { done, current, target } = objectiveProgress(quest, r);
    return `<li style="${done ? 'text-decoration:line-through;' : ''}">${escapeHtml(r.label)} (${current}/${target})</li>`;
  }).join('');
  const rw = quest.rewards ?? {};
  const rewards = [
    Number(rw.gold) > 0 ? t('QuestLog.Gold', { n: Number(rw.gold) }) : '',
    Number(rw.xp) > 0 ? `${Number(rw.xp)} XP` : '',
    ...(rw.items ?? []).map((it) => `${Number(it.quantity) > 1 ? `${Number(it.quantity)}× ` : ''}${escapeHtml(it.name)}`)
  ].filter(Boolean);
  return `
    <div class="la-offer">
      ${quest.giverName ? `<p class="la-quest-giver">${t('QuestLog.OfferedBy', { name: `<strong>${escapeHtml(quest.giverName)}</strong>` })}</p>` : ''}
      ${quest.description ? `<p>${escapeHtml(quest.description)}</p>` : ''}
      <h4>${t('Offer.Objectives')}</h4>
      <ul>${objectives || `<li>${t('QuestLog.NoObjectives')}</li>`}</ul>
      ${rewards.length ? `<h4>${t('Offer.Rewards')}</h4><p>${rewards.join(', ')}</p>` : ''}
      <small>${t(`Offer.State.${state}`)}</small>
    </div>`;
}

/**
 * Janela da missão (Aceitar / Recusar / Entregar). Clicar aqui nunca aceita sozinho:
 * só o botão "Aceitar" chama onAccept. `state` vem de questStateFor (quest-markers.js).
 */
export async function openQuestOffer(quest, { state, onAccept, onDeliver }) {
  const Dialog = dialogApi();
  if (!Dialog) return null;
  const buttons = [];
  if (state === 'available') buttons.push({ action: 'accept', label: t('Offer.Accept'), default: true, callback: () => 'accept' });
  if (state === 'ready') buttons.push({ action: 'deliver', label: t('Offer.Deliver'), default: true, callback: () => 'deliver' });
  buttons.push({ action: 'close', label: t(state === 'available' ? 'Offer.Decline' : 'Offer.Close'), callback: () => null });
  const choice = await Dialog.wait({ window: { title: quest.title }, content: questOfferHtml(quest, state), buttons });
  if (choice === 'accept') return onAccept?.();
  if (choice === 'deliver') return onDeliver?.();
  return null;
}

/** Vários personagens elegíveis: pergunta com qual aceitar. Devolve o escolhido, ou null se cancelar. */
export async function pickAcceptingCharacter(actors) {
  const Dialog = dialogApi();
  if (!Dialog) return actors[0] ?? null;
  const id = await Dialog.wait({
    window: { title: t('Offer.PickCharacterTitle') },
    content: `<p>${t('Offer.PickCharacter')}</p>`,
    buttons: [
      ...actors.map((actor) => ({ action: `char-${actor.id}`, label: actor.name, default: actor === actors[0], callback: () => actor.id })),
      { action: 'cancel', label: t('Recipients.Cancel'), callback: () => null }
    ]
  });
  return actors.find((actor) => actor.id === id) ?? null;
}

/** Um NPC com várias missões para este cliente: escolhe qual abrir. */
export async function pickNpcQuest(entries) {
  const Dialog = dialogApi();
  if (!Dialog) return entries[0]?.quest ?? null;
  const id = await Dialog.wait({
    window: { title: t('Offer.ChooseQuestTitle') },
    content: `<p>${t('Offer.ChooseQuest')}</p>`,
    buttons: [
      ...entries.map(({ quest }) => ({ action: `quest-${quest.id}`, label: quest.title, callback: () => quest.id })),
      { action: 'cancel', label: t('Recipients.Cancel'), callback: () => null }
    ]
  });
  return entries.find((entry) => entry.quest.id === id)?.quest ?? null;
}
