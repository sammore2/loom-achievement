import { t } from './i18n.js';
import { escapeHtml } from './banner.js';
import { matchCandidates } from './recipients.js';

const SEARCH_LIMIT = 8;

/** Candidatos a NPC/personagem para o campo de busca (exclui `excludeType` se informado). */
export function actorCandidates(actors, { excludeType = '' } = {}) {
  return actors
    .filter((actor) => !excludeType || actor.type !== excludeType)
    .map((actor) => ({ id: actor.id, label: actor.name, hint: '', online: false }));
}

/**
 * Campo de escolha por nome: etiquetas + busca. Os ids escolhidos ficam em data-ids (lidos ao salvar).
 * `multi=false` guarda um id só (ex.: o NPC que dá a missão).
 */
export function chipFieldHtml({ field, ids, candidates, multi = true, placeholder = '' }) {
  return `
    <div class="la-chip-field" data-chip-field="${escapeHtml(field)}" data-multi="${multi ? 1 : 0}" data-ids="${escapeHtml(JSON.stringify(ids))}">
      <div class="la-pick-chips">${chipsHtml(ids, candidates)}</div>
      <input class="la-input" type="search" data-chip-search autocomplete="off" placeholder="${escapeHtml(placeholder)}" />
      <div class="la-chip-results"></div>
    </div>`;
}

function chipsHtml(ids, candidates) {
  return ids.map((id) => {
    const label = candidates.find((c) => c.id === id)?.label ?? id;
    return `<span class="la-pick-chip">${escapeHtml(label)} <button type="button" data-chip-remove="${escapeHtml(id)}" aria-label="${escapeHtml(t('Recipients.Remove'))}">×</button></span>`;
  }).join('');
}

function paint(field, candidates) {
  const ids = JSON.parse(field.dataset.ids || '[]');
  field.querySelector('.la-pick-chips').innerHTML = chipsHtml(ids, candidates);
  const query = field.querySelector('[data-chip-search]').value;
  const results = field.querySelector('.la-chip-results');
  if (!query.trim()) {
    results.innerHTML = '';
    return;
  }
  const found = matchCandidates(candidates, query).filter((c) => !ids.includes(c.id)).slice(0, SEARCH_LIMIT);
  results.innerHTML = found.length
    ? found.map((c) => `<button type="button" class="la-pick-row" data-chip-pick="${escapeHtml(c.id)}"><strong>${escapeHtml(c.label)}</strong>${c.hint ? `<small>${escapeHtml(c.hint)}</small>` : ''}</button>`).join('')
    : `<small>${escapeHtml(t('Recipients.NoMatch'))}</small>`;
}

/** Clique num campo de escolha (escolher, remover). Devolve true se tratou o clique. */
export function handleChipClick(event, getCandidates) {
  const pick = event.target.closest('[data-chip-pick]');
  const remove = event.target.closest('[data-chip-remove]');
  if (!pick && !remove) return false;
  const field = (pick ?? remove).closest('[data-chip-field]');
  if (!field) return false;
  const ids = JSON.parse(field.dataset.ids || '[]');
  const multi = field.dataset.multi === '1';
  let next;
  if (remove) next = ids.filter((id) => id !== remove.dataset.chipRemove);
  else next = multi ? [...new Set([...ids, pick.dataset.chipPick])] : [pick.dataset.chipPick];
  field.dataset.ids = JSON.stringify(next);
  if (pick) field.querySelector('[data-chip-search]').value = '';
  paint(field, getCandidates());
  return true;
}

/** Digitação na busca: atualiza as sugestões. Devolve true se era um campo de busca. */
export function handleChipInput(event, getCandidates) {
  const search = event.target.closest?.('[data-chip-search]');
  const field = search?.closest('[data-chip-field]');
  if (!field) return false;
  paint(field, getCandidates());
  return true;
}

/** Valor atual de um campo de escolha: lista de ids, ou um id (single). */
export function chipValue(field) {
  const ids = JSON.parse(field.dataset.ids || '[]');
  return field.dataset.multi === '1' ? ids : (ids[0] ?? '');
}
