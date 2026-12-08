import { t } from './i18n.js';
import { resolveTheme } from './themes.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isImagePath(val) {
  if (!val) return false;
  return /\.(png|jpe?g|webp|gif|svg|avif)(\?.*)?$/i.test(val) || val.startsWith('/') || val.startsWith('http');
}

/** Ícone Font Awesome ("fa-solid fa-x") ou caminho de imagem. */
export function renderIconHtml(val) {
  if (!val) return '<i class="fa-solid fa-trophy"></i>';
  if (isImagePath(val)) return `<img src="${escapeHtml(val)}" alt="" />`;
  if (/^fa[a-z-]*\s+fa-/i.test(val.trim())) return `<i class="${escapeHtml(val.trim())}"></i>`;
  return `<span>${escapeHtml(val)}</span>`;
}

export function buildBannerElement(achievement, theme, targetLabel = '') {
  const el = document.createElement('div');
  el.className = 'la-banner';
  el.dataset.template = theme.template || 'fantasy-epic';
  el.dataset.iconShape = theme.iconShape || 'shield';

  el.style.setProperty('--la-bg', theme.bg || '#1c1610');
  el.style.setProperty('--la-bg-secondary', theme.bgSecondary || '#362712');
  el.style.setProperty('--la-border', theme.border || '#e5b84b');
  el.style.setProperty('--la-accent', theme.accent || '#fbbf24');
  el.style.setProperty('--la-text', theme.text || '#fef3c7');
  el.style.setProperty('--la-subtext', theme.subtext || '#e7e5e4');
  el.style.setProperty('--la-font', theme.font || '"Georgia", serif');

  const iconHtml = renderIconHtml(achievement.icon || 'fa-solid fa-trophy');

  const kicker = achievement.kicker || theme.kicker || t('Banner.Unlocked');
  const kickerText = targetLabel ? `${kicker} • ${targetLabel}` : kicker;
  const pointsHtml = Number(achievement.points) > 0
    ? `<div class="la-banner-points">${escapeHtml(achievement.points)}</div>`
    : '';

  el.innerHTML = `
    <div class="la-banner-icon-wrap">${iconHtml}</div>
    <div class="la-banner-content">
      <div class="la-banner-kicker">${escapeHtml(kickerText)}</div>
      <div class="la-banner-title">${escapeHtml(achievement.title || t('Banner.NewAchievement'))}</div>
      ${achievement.description ? `<div class="la-banner-desc">${escapeHtml(achievement.description)}</div>` : ''}
    </div>
    ${pointsHtml}
  `;

  if (theme.customCss?.trim()) {
    const styleTag = document.createElement('style');
    styleTag.textContent = `.la-banner[data-theme-id="${theme.id}"] { ${theme.customCss} }`;
    el.dataset.themeId = theme.id;
    el.appendChild(styleTag);
  }

  return el;
}

export class BannerQueue {
  constructor({ shouldPlaySound }) {
    this.shouldPlaySound = shouldPlaySound;
    this.queue = [];
    this.isPlaying = false;
    this.stage = null;
  }

  ensureStage() {
    if (this.stage && document.body.contains(this.stage)) return this.stage;
    const stage = document.createElement('div');
    stage.id = 'la-banner-stage';
    stage.dataset.position = 'top-center';
    document.body.appendChild(stage);
    this.stage = stage;
    return stage;
  }

  enqueue(achievement, state, targetLabel = '') {
    const theme = resolveTheme(state?.themes, achievement.themeId, state?.activeThemeId);
    this.queue.push({ achievement, theme, targetLabel });
    if (!this.isPlaying) {
      this._next();
    }
  }

  async _next() {
    if (!this.queue.length) {
      this.isPlaying = false;
      return;
    }

    this.isPlaying = true;
    const { achievement, theme, targetLabel } = this.queue.shift();
    const stage = this.ensureStage();
    stage.dataset.position = theme.position || 'top-center';
    stage.innerHTML = '';

    const bannerEl = buildBannerElement(achievement, theme, targetLabel);
    stage.appendChild(bannerEl);

    this._playSound(achievement.soundUrl || theme.soundUrl);

    const duration = Math.max(1800, Number(theme.durationMs || 5000));
    await new Promise((r) => setTimeout(r, duration));

    bannerEl.classList.add('is-leaving');
    await new Promise((r) => setTimeout(r, 380));
    bannerEl.remove();

    this._next();
  }

  _playSound(url) {
    if (!url || !this.shouldPlaySound?.()) return;
    try {
      const audio = new Audio(url);
      audio.volume = 0.65;
      audio.play().catch(() => {});
    } catch {
      // Ignore audio playback errors
    }
  }
}
