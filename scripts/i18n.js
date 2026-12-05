// Textos do addon. As chaves ficam em lang/<idioma>.json sob "LOOM_ACH".
// No Loom, o loader registra o arquivo do idioma ativo em Loom.i18n (com fallback para "en").
// Fora dele (testes/preview) ou se o loader falhar, o próprio addon carrega o arquivo.

const PREFIX = 'LOOM_ACH';
const bundles = {};

function lookup(bundle, key) {
  let value = bundle;
  for (const part of key.split('.')) {
    if (!value || typeof value !== 'object' || !(part in value)) return undefined;
    value = value[part];
  }
  return typeof value === 'string' ? value : undefined;
}

export function currentLang() {
  return globalThis.document?.documentElement?.lang || 'en';
}

async function fetchBundle(lang) {
  if (bundles[lang] !== undefined) return;
  try {
    const res = await fetch(new URL(`../lang/${lang}.json`, import.meta.url));
    bundles[lang] = res.ok ? (await res.json())?.[PREFIX] ?? null : null;
  } catch {
    bundles[lang] = null;
  }
}

/** Carrega o arquivo do idioma atual e o inglês, para uso quando o Loom.i18n não tiver a chave. */
export async function loadStrings(lang = currentLang()) {
  await Promise.all([...new Set([lang, 'en'])].map(fetchBundle));
}

/** Registra um pacote manualmente (usado pelos testes em Node). */
export function registerStrings(lang, bundle) {
  bundles[lang] = bundle?.[PREFIX] ?? bundle;
}

/**
 * Traduz uma chave relativa a LOOM_ACH, ex.: t('Tracker.Title') ou t('Quest.Count', { n: 2 }).
 * Placeholders usam {nome}.
 */
export function t(key, data) {
  const full = `${PREFIX}.${key}`;
  let text;
  const i18n = globalThis.Loom?.i18n;
  if (typeof i18n?.localize === 'function') {
    const found = i18n.localize(full);
    if (typeof found === 'string' && found !== full) text = found;
  }
  const lang = currentLang();
  text ??= lookup(bundles[lang], key) ?? lookup(bundles[lang.split('-')[0]], key) ?? lookup(bundles.en, key) ?? full;
  if (!data) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in data ? String(data[name]) : match));
}

/**
 * Objeto { id: rótulo } cujos rótulos são traduzidos no momento da leitura
 * (as listas são criadas antes do idioma carregar). Ex.: labels({ a: 'Modes.a' }).
 */
export function labels(keys) {
  const out = {};
  for (const [id, key] of Object.entries(keys)) {
    Object.defineProperty(out, id, { enumerable: true, get: () => t(key) });
  }
  return Object.freeze(out);
}

/** Lista [{ id, label }] com rótulo traduzido na leitura. */
export function options(entries) {
  return entries.map(([id, key]) => Object.freeze({ id, get label() { return t(key); } }));
}
