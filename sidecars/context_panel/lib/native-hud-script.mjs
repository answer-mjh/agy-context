import { readFileSync } from 'node:fs';
import { PLUGIN_VERSION } from './env.mjs';

const INJECT_JS_URL = new URL('./hud/inject.js', import.meta.url);
const INJECT_CSS_URL = new URL('./hud/inject.css', import.meta.url);

let templateJsCache = null;
let compactCssCache = null;

function toSafeLiteral(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/<\//g, '<\\/');
}

function compactHudCss(rawCss) {
  return String(rawCss || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,])\s*/g, '$1')
    .trim();
}

function getTemplateJs() {
  if (templateJsCache === null) {
    templateJsCache = readFileSync(INJECT_JS_URL, 'utf8');
  }
  return templateJsCache;
}

function getCompactCss() {
  if (compactCssCache === null) {
    compactCssCache = compactHudCss(readFileSync(INJECT_CSS_URL, 'utf8'));
  }
  return compactCssCache;
}

export function buildNativeHudScript({ version = PLUGIN_VERSION, config = {} } = {}) {
  const initCfg = {
    lang: config?.lang === 'en' ? 'en' : 'zh',
    themeMode: typeof config?.themeMode === 'string' ? config.themeMode : 'auto',
    showContext: config?.showContext !== false,
    showSpeed: config?.showSpeed !== false,
    showGit: config?.showGit !== false,
  };

  return getTemplateJs()
    .replace('__AGY_HUD_VERSION__', () => toSafeLiteral(String(version || PLUGIN_VERSION)))
    .replace('__AGY_HUD_INIT_CFG__', () => toSafeLiteral(initCfg))
    .replace('__AGY_HUD_CSS__', () => toSafeLiteral(getCompactCss()));
}
