import { t } from './i18n.js';
const attachedSidebars = new WeakSet();

export function mountQuestShortcut(sidebar, openQuestLog) {
  if (!sidebar || attachedSidebars.has(sidebar)) return;
  attachedSidebars.add(sidebar);

  function renderShortcut() {
    const bar = sidebar.querySelector('.sidebar-tabs');
    if (!bar || bar.querySelector('[data-la-quest-shortcut]')) return;

    const shortcut = sidebar.ownerDocument.createElement('button');
    shortcut.type = 'button';
    shortcut.className = 'sidebar-tab-btn';
    shortcut.dataset.laQuestShortcut = '';
    shortcut.title = t('QuestLog.Title');
    shortcut.setAttribute('aria-label', shortcut.title);
    shortcut.setAttribute('aria-haspopup', 'dialog');
    shortcut.innerHTML = '<i class="fa-solid fa-book-open" aria-hidden="true"></i>';
    shortcut.addEventListener('click', openQuestLog);

    const settings = bar.querySelector('[data-action="tab-settings"], .sidebar-collapse-btn');
    bar.insertBefore(shortcut, settings);
  }

  // A sidebar re-render replaces the entire tab rail.
  new MutationObserver(renderShortcut).observe(sidebar, { childList: true, subtree: true });
  renderShortcut();
}
