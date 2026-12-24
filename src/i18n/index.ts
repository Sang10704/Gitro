import { EN_DICTIONARY } from './dictionary';

export type Locale = 'vi' | 'en';

const STORAGE_KEY = 'gitro_lang';
const LOCALE_CHANGE_EVENT = 'gitro:localechange';
const TRANSLATABLE_ATTRS = ['title', 'placeholder', 'aria-label', 'alt'] as const;
type TranslatableAttr = (typeof TRANSLATABLE_ATTRS)[number];

interface TextRecord {
  vi: string;
  translated: string;
}

interface AttrRecord {
  vi: string;
  translated: string;
}

interface CompiledPattern {
  key: string;
  regex: RegExp;
  translation: string;
  /** Placeholder index for each capture group, in capture order. */
  order: number[];
  literalLength: number;
}

const PLACEHOLDER_TEST = /\{\d+\}/;
const PLACEHOLDER_RE = /\{(\d+)\}/g;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function literalToRegex(literal: string): string {
  return literal
    .split(' ')
    .map((part) => escapeRegex(part))
    .join('\\s+');
}

function compilePatterns(): CompiledPattern[] {
  const patterns: CompiledPattern[] = [];
  for (const [key, translation] of Object.entries(EN_DICTIONARY)) {
    if (!PLACEHOLDER_TEST.test(key)) continue;
    const order: number[] = [];
    let source = '^';
    let lastIndex = 0;
    PLACEHOLDER_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PLACEHOLDER_RE.exec(key))) {
      const literal = key.slice(lastIndex, match.index);
      if (literal) source += literalToRegex(literal);
      source += '([\\s\\S]+?)';
      order.push(Number(match[1]));
      lastIndex = match.index + match[0].length;
    }
    const tail = key.slice(lastIndex);
    if (tail) source += literalToRegex(tail);
    source += '$';
    patterns.push({
      key,
      regex: new RegExp(source, 'u'),
      translation,
      order,
      literalLength: key.replace(/\{\d+\}/g, '').length,
    });
  }
  patterns.sort(
    (a, b) =>
      b.literalLength - a.literalLength ||
      b.key.length - a.key.length ||
      a.key.localeCompare(b.key)
  );
  return patterns;
}

const PATTERNS = compilePatterns();

function readStoredLocale(): Locale {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

function persistLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Private browsing or storage disabled: keep the in-memory locale only.
  }
}

let currentLocale: Locale = typeof window === 'undefined' ? 'vi' : readStoredLocale();
let initialized = false;
let observer: MutationObserver | null = null;

const localeListeners = new Set<(locale: Locale) => void>();
const textRecords = new WeakMap<Text, TextRecord>();
const trackedTexts = new Set<Text>();
const attrRecords = new WeakMap<Element, Map<TranslatableAttr, AttrRecord>>();
const trackedAttrElements = new Set<Element>();

// Elements whose text is supplied by users (names, chat, bios, room names) must
// never be passed through the game dictionary. Explicit markers win; the class
// selectors cover older render paths.
const TEXT_SKIP_SELECTOR = [
  '[data-i18n-skip]',
  '[translate="no"]',
  'script',
  'style',
  'noscript',
  'textarea',
  'code',
  'pre',
  '.hud-chat-sender',
  '.hud-chat-text',
  '.hud-name-text',
  '.wchat-row:not(.is-invite):not(.is-mega) .wchat-line',
  '.wchat-line > b',
  '.is-invite .wchat-line > em',
  '.winv-body strong',
  '.winv-body b',
  '.pcard-bio',
  '.seat-name',
  '.seat-player-name',
  '.seat-champ-line',
  '.room-title-text',
  '.lobby-room-name',
  '.lobby-host-name',
  '.lobby-host-champ',
  '.acct-name',
  '.profile-auth .auth-row > div > strong',
].join(',');

const ATTR_SKIP_SELECTOR = [
  '[data-i18n-skip]',
  '[translate="no"]',
  'script',
  'style',
  'noscript',
  '.seat-name',
  '.hud-name',
  '.room-title-text',
  '.lobby-room-name',
  '.lobby-host-name',
  '.lobby-host-champ',
  '.pcard-bio',
  '.acct-name',
].join(',');

const REJECT_WALK_SELECTOR = [
  '[data-i18n-skip]',
  '[translate="no"]',
  'script',
  'style',
  'noscript',
  'textarea',
  'code',
  'pre',
].join(',');

function translateCore(core: string): string | null {
  if (!core) return null;
  const normalized = core.replace(/\s+/g, ' ');
  if (!PLACEHOLDER_TEST.test(normalized)) {
    const exact = EN_DICTIONARY[normalized];
    if (typeof exact === 'string') return exact;
  }
  for (const pattern of PATTERNS) {
    const match = pattern.regex.exec(normalized);
    if (!match) continue;
    let paired = false;
    const translated = pattern.translation.replace(PLACEHOLDER_RE, (_all, index: string) => {
      const position = pattern.order.indexOf(Number(index));
      if (position < 0) return '';
      paired = true;
      return match[position + 1] ?? '';
    });
    if (paired) return translated;
  }
  return null;
}

function translatePreservingWhitespace(raw: string): string | null {
  const whitespace = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
  if (!whitespace) return null;
  const lead = whitespace[1];
  const core = whitespace[2];
  const trail = whitespace[3];
  if (!core) return null;
  const translated = translateCore(core);
  if (translated === null || translated === core) return null;
  return `${lead}${translated}${trail}`;
}

function normalizeTemplate(source: string): string {
  let nextIndex = 0;
  PLACEHOLDER_RE.lastIndex = 0;
  let existing: RegExpExecArray | null;
  while ((existing = PLACEHOLDER_RE.exec(source))) {
    nextIndex = Math.max(nextIndex, Number(existing[1]) + 1);
  }
  return source.replace(/\{\}/g, () => `{${nextIndex++}}`);
}

/**
 * Translate a source string for the active locale. Parameters fill `{}` or
 * `{0}`, `{1}`, ... placeholders. Canvas/HUD code that cannot be reached by the
 * DOM translator should call this helper directly.
 */
export function t(text: string, ...params: unknown[]): string {
  if (!text) return text;
  const values = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
  if (!values.length) {
    if (currentLocale !== 'en') return text;
    return translatePreservingWhitespace(text) ?? text;
  }
  const template = normalizeTemplate(text);
  if (!PLACEHOLDER_TEST.test(template)) {
    if (currentLocale !== 'en') return text;
    return translatePreservingWhitespace(text) ?? text;
  }
  const fill = (source: string): string =>
    source.replace(PLACEHOLDER_RE, (_all, index: string) => {
      const value = values[Number(index)];
      return value === undefined || value === null ? '' : String(value);
    });
  if (currentLocale !== 'en') return fill(template);
  const directTemplate = EN_DICTIONARY[template];
  if (typeof directTemplate === 'string') return fill(directTemplate);
  const filled = fill(template);
  return translatePreservingWhitespace(filled) ?? filled;
}

function isTextSkipped(parent: Element): boolean {
  return Boolean(parent.closest(TEXT_SKIP_SELECTOR));
}

function isAttrSkipped(element: Element): boolean {
  return Boolean(element.closest(ATTR_SKIP_SELECTOR));
}

function processTextNode(node: Text): void {
  const parent = node.parentElement;
  if (!parent) return;
  if (isTextSkipped(parent)) {
    if (textRecords.has(node)) {
      textRecords.delete(node);
      trackedTexts.delete(node);
    }
    return;
  }
  const current = node.data;
  const previous = textRecords.get(node);
  if (previous && current === previous.translated) return;
  const translated = translatePreservingWhitespace(current);
  if (translated === null) {
    if (previous && current !== previous.vi) {
      textRecords.delete(node);
      trackedTexts.delete(node);
    }
    return;
  }
  textRecords.set(node, { vi: current, translated });
  trackedTexts.add(node);
  if (node.data !== translated) node.data = translated;
}

function processElementAttrs(element: Element): void {
  if (isAttrSkipped(element)) {
    if (attrRecords.has(element)) {
      attrRecords.delete(element);
      trackedAttrElements.delete(element);
    }
    return;
  }
  let records: Map<TranslatableAttr, AttrRecord> | undefined;
  for (const attr of TRANSLATABLE_ATTRS) {
    if (!element.hasAttribute(attr)) continue;
    const current = element.getAttribute(attr) ?? '';
    if (!current) continue;
    const previous = records?.get(attr) ?? attrRecords.get(element)?.get(attr);
    if (previous && current === previous.translated) continue;
    const translated = translatePreservingWhitespace(current);
    if (translated === null) {
      if (previous && current !== previous.vi) {
        const map = attrRecords.get(element);
        map?.delete(attr);
        if (map && map.size === 0) trackedAttrElements.delete(element);
      }
      continue;
    }
    if (!records) {
      records = attrRecords.get(element);
      if (!records) {
        records = new Map<TranslatableAttr, AttrRecord>();
        attrRecords.set(element, records);
      }
    }
    records.set(attr, { vi: current, translated });
    trackedAttrElements.add(element);
    if (current !== translated) element.setAttribute(attr, translated);
  }
}

function processSubtree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;

  if (root.nodeType === Node.ELEMENT_NODE) {
    const element = root as Element;
    if (element.matches(REJECT_WALK_SELECTOR)) return;
    processElementAttrs(element);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        if (element.matches(REJECT_WALK_SELECTOR)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      processTextNode(node as Text);
    } else {
      processElementAttrs(node as Element);
    }
    node = walker.nextNode();
  }
}

function handleMutations(mutations: MutationRecord[]): void {
  if (currentLocale !== 'en') return;
  for (const mutation of mutations) {
    if (mutation.type === 'characterData') {
      processTextNode(mutation.target as Text);
    } else if (mutation.type === 'attributes') {
      processElementAttrs(mutation.target as Element);
    } else {
      mutation.addedNodes.forEach((added) => {
        if (added.nodeType === Node.TEXT_NODE) processTextNode(added as Text);
        else if (added.nodeType === Node.ELEMENT_NODE) processSubtree(added);
      });
    }
  }
  pruneTrackedNodes();
}

function pruneTrackedNodes(): void {
  if (trackedTexts.size > 4000) {
    for (const node of trackedTexts) {
      if (!node.isConnected) trackedTexts.delete(node);
    }
  }
  if (trackedAttrElements.size > 4000) {
    for (const element of trackedAttrElements) {
      if (!element.isConnected) trackedAttrElements.delete(element);
    }
  }
}

function enableEnglishTranslation(): void {
  if (!observer) {
    observer = new MutationObserver(handleMutations);
  }
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATABLE_ATTRS],
  });
  processSubtree(document.documentElement);
}

function restoreVietnamese(): void {
  observer?.disconnect();
  for (const node of trackedTexts) {
    const record = textRecords.get(node);
    if (record && node.data === record.translated) node.data = record.vi;
    textRecords.delete(node);
  }
  trackedTexts.clear();
  for (const element of trackedAttrElements) {
    const records = attrRecords.get(element);
    if (!records) continue;
    for (const [attr, record] of records) {
      if (element.getAttribute(attr) === record.translated) {
        element.setAttribute(attr, record.vi);
      }
    }
    attrRecords.delete(element);
  }
  trackedAttrElements.clear();
}

export function getLocale(): Locale {
  return currentLocale;
}

/** Keep every language switch button in sync with the active locale. */
export function syncLocaleButtons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-do="set-lang"], [data-hud-lang]').forEach((button) => {
    const value = button.dataset.lang ?? button.dataset.hudLang ?? '';
    const active = value === currentLocale;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('is-active', active);
  });
}

function applyDocumentLocale(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.lang = currentLocale === 'en' ? 'en' : 'vi';
  root.dataset.locale = currentLocale;
}

export function setLocale(locale: Locale): void {
  const next: Locale = locale === 'en' ? 'en' : 'vi';
  if (next === currentLocale) {
    applyDocumentLocale();
    syncLocaleButtons();
    return;
  }
  if (currentLocale === 'en') {
    restoreVietnamese();
  }
  currentLocale = next;
  persistLocale(next);
  applyDocumentLocale();
  if (currentLocale === 'en' && typeof document !== 'undefined' && document.documentElement) {
    enableEnglishTranslation();
  }
  syncLocaleButtons();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<Locale>(LOCALE_CHANGE_EVENT, { detail: currentLocale }));
  }
  localeListeners.forEach((listener) => {
    try {
      listener(currentLocale);
    } catch (error) {
      console.error('[i18n] locale listener failed', error);
    }
  });
}

export function onLocaleChange(listener: (locale: Locale) => void): () => void {
  localeListeners.add(listener);
  return () => localeListeners.delete(listener);
}

/**
 * Install the locale from storage and translate static DOM when English is
 * selected. Safe to call once during application bootstrap.
 */
export function initI18n(): void {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;
  applyDocumentLocale();
  if (!document.documentElement) return;
  if (currentLocale === 'en') enableEnglishTranslation();
  syncLocaleButtons();
  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        if (currentLocale === 'en') {
          enableEnglishTranslation();
        }
        syncLocaleButtons();
      },
      { once: true }
    );
  }
}
