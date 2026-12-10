import { readFileSync } from 'node:fs';
import { PLUGIN_VERSION } from './env.mjs';

const INJECT_JS_URL = new URL('./hud/inject.js', import.meta.url);
const INJECT_CSS_URL = new URL('./hud/inject.css', import.meta.url);

const VERSION_TOKEN = '__AGY_HUD_VERSION__';
const INIT_CFG_TOKEN = '__AGY_HUD_INIT_CFG__';
const CSS_TOKEN = '__AGY_HUD_CSS__';

let assembledTemplateCache = null;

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

function getAssembledTemplate() {
  if (assembledTemplateCache !== null) {
    return assembledTemplateCache;
  }

  const rawJs = readFileSync(INJECT_JS_URL, 'utf8');
  const cssLiteral = toSafeLiteral(compactHudCss(readFileSync(INJECT_CSS_URL, 'utf8')));
  const cssIdx = rawJs.indexOf(CSS_TOKEN);
  const withCss = cssIdx >= 0
    ? rawJs.slice(0, cssIdx) + cssLiteral + rawJs.slice(cssIdx + CSS_TOKEN.length)
    : rawJs;

  const versionIdx = withCss.indexOf(VERSION_TOKEN);
  const cfgIdx = withCss.indexOf(INIT_CFG_TOKEN);
  if (versionIdx >= 0 && cfgIdx > versionIdx) {
    assembledTemplateCache = {
      parts: [
        withCss.slice(0, versionIdx),
        withCss.slice(versionIdx + VERSION_TOKEN.length, cfgIdx),
        withCss.slice(cfgIdx + INIT_CFG_TOKEN.length),
      ],
      rawJs,
      cssLiteral,
    };
  } else {
    assembledTemplateCache = {
      parts: null,
      rawJs,
      cssLiteral,
    };
  }

  return assembledTemplateCache;
}

export function buildNativeHudScript({ version = PLUGIN_VERSION, config = {} } = {}) {
  const initCfg = {
    lang: config?.lang === 'en' ? 'en' : 'zh',
    themeMode: typeof config?.themeMode === 'string' ? config.themeMode : 'auto',
    showContext: config?.showContext !== false,
    showSpeed: config?.showSpeed !== false,
    showGit: config?.showGit !== false,
  };

  const versionLit = toSafeLiteral(String(version || PLUGIN_VERSION));
  const cfgLit = toSafeLiteral(initCfg);
  const tpl = getAssembledTemplate();

  if (tpl.parts) {
    return tpl.parts[0] + versionLit + tpl.parts[1] + cfgLit + tpl.parts[2];
  }

  return tpl.rawJs
    .replace(VERSION_TOKEN, () => versionLit)
    .replace(INIT_CFG_TOKEN, () => cfgLit)
    .replace(CSS_TOKEN, () => tpl.cssLiteral);
}
