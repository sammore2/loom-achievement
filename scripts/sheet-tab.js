import { escapeHtml } from './banner.js';
import { t } from './i18n.js';
import { achievementScope, ownerPlayerIds, recipientsKey } from './recipients.js';

function section(title, items) {
  const body = items.length
    ? `<ul>${items.map(({ ach, at }) => `<li>${escapeHtml(ach.title)}${at ? ` <small>${escapeHtml(new Date(Number(at)).toLocaleDateString())}</small>` : ''}</li>`).join('')}</ul>`
    : `<p><small>${escapeHtml(t('Sheet.None'))}</small></p>`;
  return `<section class="la-sheet-achievements"><h3>${escapeHtml(title)}</h3>${body}</section>`;
}

/** Conquistas recebidas por este personagem e pelo jogador dono dele (aba da ficha). */
export function achievementSheetHtml(state, actor, isPlayerId) {
  if (!actor?.id) return '';
  const owners = ownerPlayerIds(actor, isPlayerId);
  const earned = (scope, personIds) => state.achievements
    .filter((ach) => achievementScope(ach) === scope)
    .flatMap((ach) => {
      const item = (state.unlocked?.[ach.id]?.[recipientsKey(scope)] ?? []).find((entry) => personIds.includes(entry.id));
      return item ? [{ ach, at: item.unlockedAt }] : [];
    });
  return section(t('Sheet.Character'), earned('character', [actor.id]))
    + (owners.length ? section(t('Sheet.Player'), earned('player', owners)) : '');
}
