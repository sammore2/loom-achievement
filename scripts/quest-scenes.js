import { t } from './i18n.js';
import { escapeHtml } from './banner.js';

const MAX_RESULTS = 8;
const normalize = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Só as quests vinculadas ficam listadas; as outras entram pela busca (autocomplete),
// para a ficha continuar utilizável com centenas de quests.
export function renderSceneQuests(element, stageId, store, showToast) {
  const panel = element?.querySelector('.tab-content[data-tab="misc"]');
  if (!panel || panel.querySelector('[data-la-scene-quests]')) return;

  const fieldset = document.createElement('fieldset');
  fieldset.dataset.laSceneQuests = '';
  fieldset.className = 'la-scene-quests';
  const quests = store.state.quests;

  if (!quests.length) {
    fieldset.innerHTML = `<legend>${t('Scene.Legend')}</legend><p>${t('Scene.Empty')}</p>`;
    panel.append(fieldset);
    return;
  }

  const byId = new Map(quests.map((quest) => [quest.id, quest]));
  const stored = store.state.sceneQuests?.[stageId] ?? {};
  /** questId -> Set(objectiveId), na ordem em que foram vinculadas */
  const selected = new Map(Object.entries(stored).filter(([id]) => byId.has(id)).map(([id, objectives]) => [id, new Set(objectives)]));
  const searchIndex = quests.map((quest) => [quest, normalize([quest.title, ...(quest.requirements ?? []).map((o) => o.label)].join(' '))]);

  fieldset.innerHTML = `
    <legend>${t('Scene.Legend')}</legend>
    <p class="la-scene-quest-hint">${t('Scene.Hint')}</p>
    <div class="la-scene-quest-picker">
      <input type="search" class="la-scene-quest-search" autocomplete="off" role="combobox" aria-expanded="false"
        placeholder="${escapeHtml(t('Scene.Search'))}" aria-label="${escapeHtml(t('Scene.Search'))}">
      <div class="la-scene-quest-results" role="listbox" hidden></div>
    </div>
    <div class="la-scene-quest-list"></div>
    <button type="button" class="la-btn is-primary" data-save>${t('Scene.Save')}</button>
  `;

  const search = fieldset.querySelector('.la-scene-quest-search');
  const results = fieldset.querySelector('.la-scene-quest-results');
  const list = fieldset.querySelector('.la-scene-quest-list');
  let matches = [];
  let active = 0;

  function renderList() {
    list.innerHTML = selected.size ? [...selected].map(([id, objectives]) => {
      const quest = byId.get(id);
      return `
        <div class="la-scene-quest" data-quest="${escapeHtml(id)}">
          <div class="la-scene-quest-title">
            <span>${escapeHtml(quest.title)}</span>
            <button type="button" class="la-scene-quest-remove" data-remove="${escapeHtml(id)}"
              title="${escapeHtml(t('Scene.Remove'))}" aria-label="${escapeHtml(t('Scene.Remove'))}">×</button>
          </div>
          ${(quest.requirements ?? []).length ? `<div class="la-scene-quest-objectives">
            ${quest.requirements.map((objective) => `
              <label><input type="checkbox" data-objective="${escapeHtml(objective.id)}" ${objectives.has(objective.id) ? 'checked' : ''}>
                ${escapeHtml(objective.label)}</label>
            `).join('')}
          </div>` : ''}
        </div>`;
    }).join('') : `<p class="la-scene-quest-empty">${t('Scene.NoneLinked')}</p>`;
  }

  function closeResults() {
    results.hidden = true;
    results.innerHTML = '';
    search.setAttribute('aria-expanded', 'false');
    matches = [];
  }

  function renderResults() {
    const terms = normalize(search.value).split(/\s+/).filter(Boolean);
    if (!terms.length) return closeResults();
    const found = searchIndex.filter(([quest, text]) => !selected.has(quest.id) && terms.every((term) => text.includes(term)));
    matches = found.slice(0, MAX_RESULTS).map(([quest]) => quest);
    active = Math.min(active, Math.max(matches.length - 1, 0));
    results.innerHTML = matches.length
      ? matches.map((quest, index) => `
          <button type="button" role="option" class="la-scene-quest-result${index === active ? ' is-active' : ''}"
            aria-selected="${index === active}" data-add="${escapeHtml(quest.id)}">${escapeHtml(quest.title)}</button>
        `).join('') + (found.length > MAX_RESULTS ? `<p class="la-scene-quest-more">${t('Scene.MoreResults', { n: found.length - MAX_RESULTS })}</p>` : '')
      : `<p class="la-scene-quest-more">${t('Scene.NoMatch')}</p>`;
    results.hidden = false;
    search.setAttribute('aria-expanded', 'true');
  }

  function add(id) {
    if (!byId.has(id) || selected.has(id)) return;
    selected.set(id, new Set());
    search.value = '';
    active = 0;
    closeResults();
    renderList();
    search.focus();
  }

  search.oninput = () => { active = 0; renderResults(); };
  search.onfocus = renderResults;
  search.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault(); // não enviar o formulário da cena
      if (matches[active]) add(matches[active].id);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!matches.length) return;
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      renderResults();
    } else if (event.key === 'Escape' && !results.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeResults();
    }
  };
  // mousedown para escolher antes do blur fechar a lista
  results.onmousedown = (event) => {
    const button = event.target.closest('[data-add]');
    if (!button) return;
    event.preventDefault();
    add(button.dataset.add);
  };
  search.onblur = () => setTimeout(closeResults, 120);

  list.onclick = (event) => {
    const remove = event.target.closest('[data-remove]');
    if (!remove) return;
    selected.delete(remove.dataset.remove);
    renderList();
  };
  list.onchange = (event) => {
    event.stopPropagation();
    const input = event.target.closest('[data-objective]');
    const objectives = selected.get(input?.closest('[data-quest]')?.dataset.quest);
    if (!objectives) return;
    if (input.checked) objectives.add(input.dataset.objective);
    else objectives.delete(input.dataset.objective);
  };
  search.onchange = (event) => event.stopPropagation();

  const save = fieldset.querySelector('[data-save]');
  save.onclick = async () => {
    const payload = Object.fromEntries([...selected].map(([id, objectives]) => [id, [...objectives]]));
    save.disabled = true;
    try {
      await store.setSceneQuests(stageId, payload);
      showToast(t('Scene.Saved'), 'success');
    } catch {
      showToast(t('Scene.SaveFailed'), 'error');
    } finally {
      save.disabled = false;
    }
  };

  renderList();
  panel.append(fieldset);
}
