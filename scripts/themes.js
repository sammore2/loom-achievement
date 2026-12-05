import { labels, options, t } from './i18n.js';
export const TEMPLATE_OPTIONS = options([
  ['fantasy-epic', 'Theme.Template.fantasyEpic'],
  ['gothic-horror', 'Theme.Template.gothicHorror'],
  ['cyber-neon', 'Theme.Template.cyberNeon'],
  ['minimal-parchment', 'Theme.Template.minimalParchment']
]);

export const ICON_SHAPE_OPTIONS = options([
  ['shield', 'Theme.Shape.shield'],
  ['circle', 'Theme.Shape.circle'],
  ['diamond', 'Theme.Shape.diamond'],
  ['square', 'Theme.Shape.square']
]);

export const POSITION_OPTIONS = options([
  ['top-center', 'Theme.Position.topCenter'],
  ['bottom-center', 'Theme.Position.bottomCenter'],
  ['top-right', 'Theme.Position.topRight']
]);

export const FONT_OPTIONS = options([
  ['"Cinzel", "Palatino Linotype", Georgia, serif', 'Theme.Font.cinzel'],
  ['"Cormorant Garamond", "Georgia", serif', 'Theme.Font.cormorant'],
  ['inherit', 'Theme.Font.inherit'],
  ['"JetBrains Mono", "Consolas", monospace', 'Theme.Font.mono']
]);

export const DEFAULT_THEMES = [
  {
    id: 'fantasy-classic',
    get name() { return t('Theme.Default.fantasyClassic'); },
    template: 'fantasy-epic',
    iconShape: 'shield',
    position: 'top-center',
    get kicker() { return t('Banner.Unlocked'); },
    bg: '#1c1610',
    bgSecondary: '#362712',
    border: '#e5b84b',
    accent: '#fbbf24',
    text: '#fef3c7',
    subtext: '#e7e5e4',
    font: '"Georgia", "Times New Roman", serif',
    durationMs: 5200,
    soundUrl: '',
    customCss: ''
  },
  {
    id: 'gothic-crimson',
    get name() { return t('Theme.Default.gothicCrimson'); },
    template: 'gothic-horror',
    iconShape: 'diamond',
    position: 'top-center',
    get kicker() { return t('Theme.Default.gothicCrimsonKicker'); },
    bg: '#0c0507',
    bgSecondary: '#2a080e',
    border: '#991b1b',
    accent: '#ef4444',
    text: '#f5f5f4',
    subtext: '#d6d3d1',
    font: '"Palatino Linotype", "Book Antiqua", serif',
    durationMs: 5800,
    soundUrl: '',
    customCss: ''
  },
  {
    id: 'cyber-neon',
    name: 'Cyber / Sci-Fi (Neon)',
    template: 'cyber-neon',
    iconShape: 'square',
    position: 'top-center',
    kicker: 'SYSTEM // ACHIEVEMENT',
    bg: '#06111c',
    bgSecondary: '#0f2537',
    border: '#22d3ee',
    accent: '#06b6d4',
    text: '#ecfeff',
    subtext: '#a5f3fc',
    font: '"Consolas", "Courier New", monospace',
    durationMs: 4800,
    soundUrl: '',
    customCss: ''
  },
  {
    id: 'minimal-parchment',
    get name() { return t('Theme.Default.minimalDark'); },
    template: 'minimal-parchment',
    iconShape: 'circle',
    position: 'bottom-center',
    get kicker() { return t('Theme.Default.minimalDarkKicker'); },
    bg: '#111827',
    bgSecondary: '#1f2937',
    border: '#9ca3af',
    accent: '#38bdf8',
    text: '#f9fafb',
    subtext: '#cbd5e1',
    font: 'system-ui, -apple-system, sans-serif',
    durationMs: 4500,
    soundUrl: '',
    customCss: ''
  }
];

export function resolveTheme(themes, themeId, fallbackId) {
  const list = Array.isArray(themes) && themes.length ? themes : DEFAULT_THEMES;
  return (
    list.find((entry) => entry.id === themeId) ||
    list.find((entry) => entry.id === fallbackId) ||
    list[0] ||
    DEFAULT_THEMES[0]
  );
}
export const QUEST_APPEARANCES = labels({
  medieval: 'Appearance.medieval',
  crimson: 'Appearance.crimson',
  gothic: 'Appearance.gothic',
  cyberpunk: 'Appearance.cyberpunk'
});

export function resolveQuestAppearance(id) {
  return typeof id === 'string' && Object.hasOwn(QUEST_APPEARANCES, id) ? id : 'gothic';
}

export function applyQuestAppearance(element, state) {
  const custom = state?.questCustomAppearances?.find((style) => style.id === state.questAppearance);
  element.dataset.laQuestAppearance = resolveQuestAppearance(custom?.base ?? state?.questAppearance);
  element.style.removeProperty('--la-quest-custom-accent');
  element.style.removeProperty('--la-quest-custom-background');
  if (!custom) return;

  if (/^#[0-9a-f]{6}$/i.test(custom.accent)) {
    element.style.setProperty('--la-quest-custom-accent', custom.accent);
  }
  if (custom.background) {
    const url = getQuestBackgroundUrl(custom.background);
    if (url) element.style.setProperty('--la-quest-custom-background', `url(${JSON.stringify(url.href)})`);
  }
}

export function getQuestBackgroundUrl(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const url = new URL(value, globalThis.location?.href);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

