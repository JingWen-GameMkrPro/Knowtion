/**
 * content.js — Presentation layer: DOM highlighting and tooltip rendering.
 *
 * Responsibilities (this file only):
 *   - Read vocab cache + highlight preference via StorageRepositoryImpl.
 *   - Walk DOM text nodes and wrap matches in highlight <span> elements.
 *   - Render an inline tooltip on hover using APP_CONFIG style values.
 *   - Watch for DOM mutations (SPA support) with debounced re-scanning.
 *   - Handle SET_HIGHLIGHT messages from popup.js.
 *
 * Security hard rules — enforced by this file:
 *   - NEVER call storageRepo.getCredentials() — Token must stay out of content scripts.
 *   - NEVER call the Notion API directly.
 *   - Read only: getVocabCache() and getHighlightEnabled().
 */

import { StorageRepositoryImpl } from "../../data/repositories/StorageRepositoryImpl.js";
import { MatchTextUseCase } from "../../domain/usecases/MatchTextUseCase.js";
import { APP_CONFIG } from "../../config.js";

// ── Singletons ────────────────────────────────────────────────────────────────

const storageRepo = new StorageRepositoryImpl();
const matchUseCase = new MatchTextUseCase();

// ── Runtime state ─────────────────────────────────────────────────────────────

/** @type {Record<string, string[]>|null} */
let vocabMap = null;
let highlightActive = true;
let highlightColor = APP_CONFIG.styles.highlightColor;
let tooltipBgColor = APP_CONFIG.styles.tooltipBgColor;

/** Shared tooltip element, injected once into document.body. */
let tooltip = null;
let tooltipTimer = null;
let mutationTimer = null;

// ── Tags whose text content must never be modified ────────────────────────────

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT", "SELECT", "OPTION"]);

// ── Bootstrap (IIFE) ──────────────────────────────────────────────────────────

(async function init() {
  [vocabMap, highlightActive, highlightColor, tooltipBgColor] = await Promise.all([
    storageRepo.getVocabCache(),
    storageRepo.getHighlightEnabled(),
    storageRepo.getHighlightColor(),
    storageRepo.getTooltipBgColor(),
  ]);

  if (!vocabMap || Object.keys(vocabMap).length === 0) return;

  injectTooltip();

  if (highlightActive) {
    walkAndHighlight(document.body);
  }

  observeMutations();
})();

// ── Highlighting ──────────────────────────────────────────────────────────────

/**
 * Walk all eligible text nodes under `root` and highlight vocab matches.
 * Text nodes are collected into an array before any DOM mutation so the
 * TreeWalker's internal cursor is never invalidated mid-traversal.
 *
 * @param {Node} root
 */
function walkAndHighlight(root) {
  if (!root || !vocabMap) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
      if (parent.classList.contains(APP_CONFIG.styles.highlightClassName))
        return NodeFilter.FILTER_REJECT;
      if (parent.closest(".notion-tooltip-container")) return NodeFilter.FILTER_REJECT;
      if (!node.textContent.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) textNodes.push(node);

  for (const textNode of textNodes) processTextNode(textNode);
}

/**
 * Replace a single text node with a DocumentFragment that interleaves
 * plain text runs and highlighted <span> elements.
 *
 * @param {Text} textNode
 */
function processTextNode(textNode) {
  const text = textNode.textContent;
  const matches = matchUseCase.findMatches(text, vocabMap);
  if (matches.length === 0) return;

  const fragment = document.createDocumentFragment();
  let cursor = 0;

  for (const { start, end, key } of matches) {
    if (start > cursor) {
      fragment.appendChild(document.createTextNode(text.slice(cursor, start)));
    }
    fragment.appendChild(buildHighlightSpan(key, text.slice(start, end)));
    cursor = end;
  }

  if (cursor < text.length) {
    fragment.appendChild(document.createTextNode(text.slice(cursor)));
  }

  textNode.parentNode?.replaceChild(fragment, textNode);
}

/**
 * Create one highlight <span> for a matched vocab key.
 * Inline style is sourced from APP_CONFIG so all style values live in config.js.
 *
 * @param {string} key         - Vocab key (stored as data attribute for tooltip lookup).
 * @param {string} matchedText - The exact text slice that was matched.
 * @returns {HTMLSpanElement}
 */
function buildHighlightSpan(key, matchedText) {
  const span = document.createElement("span");
  span.className = APP_CONFIG.styles.highlightClassName;
  span.setAttribute("style", highlightInlineStyle(highlightColor));
  span.dataset.vocabKey = key;
  span.textContent = matchedText;
  span.addEventListener("mouseenter", onSpanEnter);
  span.addEventListener("mouseleave", onSpanLeave);
  return span;
}

function highlightInlineStyle(color) {
  return `background-color: ${color}; border-bottom: 2px solid rgba(0,0,0,0.2); cursor: help;`;
}

/**
 * Remove all highlight spans and restore plain text nodes.
 * Called when the user toggles highlighting off.
 */
function removeAllHighlights() {
  document.querySelectorAll(`.${APP_CONFIG.styles.highlightClassName}`).forEach((span) => {
    const parent = span.parentNode;
    if (!parent) return;
    while (span.firstChild) parent.insertBefore(span.firstChild, span);
    parent.removeChild(span);
    parent.normalize(); // merge adjacent text nodes
  });

  if (tooltip) tooltip.style.display = "none";
}

// ── Notion colour map ─────────────────────────────────────────────────────────

const NOTION_COLORS = {
  gray:              { fg: "#9B9A97" },
  brown:             { fg: "#64473A" },
  orange:            { fg: "#D9730D" },
  yellow:            { fg: "#DFAB01" },
  green:             { fg: "#0F7B6C" },
  blue:              { fg: "#0B6E99" },
  purple:            { fg: "#6940A5" },
  pink:              { fg: "#AD1A72" },
  red:               { fg: "#E03E3E" },
  gray_background:   { bg: "#EBECED" },
  brown_background:  { bg: "#E9E5E3" },
  orange_background: { bg: "#FAEBDD" },
  yellow_background: { bg: "#FBF3DB" },
  green_background:  { bg: "#DDEDEA" },
  blue_background:   { bg: "#DDEBF1" },
  purple_background: { bg: "#EAE4F2" },
  pink_background:   { bg: "#F4DFEB" },
  red_background:    { bg: "#FBE4E4" },
};

// ── Tooltip ───────────────────────────────────────────────────────────────────

/**
 * Returns true when the hex colour is perceived as dark (luminance < 128).
 * Used to pick a legible tooltip text colour automatically.
 * @param {string} hex  e.g. "#1a1a1a"
 */
function isColorDark(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

/** Inject one shared tooltip element into the page. Called once on init. */
function injectTooltip() {
  tooltip = document.createElement("div");
  tooltip.className = "notion-tooltip-container";
  Object.assign(tooltip.style, {
    position: "fixed",
    zIndex: "999999",
    display: "none",
    background: tooltipBgColor,
    border: "1px solid #e5e7eb",
    borderRadius: "8px",
    boxShadow: "0 10px 25px rgba(0,0,0,0.12)",
    padding: "12px 14px",
    maxWidth: "320px",
    fontSize: "13px",
    lineHeight: "1.6",
    color: isColorDark(tooltipBgColor) ? "#f9fafb" : "#1f2937",
    pointerEvents: "none", // tooltip must not interfere with page mouse events
  });
  document.body.appendChild(tooltip);
}

function onSpanEnter(e) {
  clearTimeout(tooltipTimer);
  const span = e.currentTarget; // must capture before the event handler returns — currentTarget becomes null afterwards (DOM spec)
  tooltipTimer = setTimeout(() => renderTooltip(span), APP_CONFIG.styles.tooltipDelayMs);
}

function onSpanLeave() {
  clearTimeout(tooltipTimer);
  if (tooltip) tooltip.style.display = "none";
}

/**
 * Populate and position the shared tooltip next to `span`.
 * The tooltip is placed off-screen first so its rendered height can be
 * measured before the final position is applied (avoids a layout flash).
 *
 * @param {HTMLSpanElement} span
 */
function renderTooltip(span) {
  if (!tooltip || !vocabMap) return;

  const key = span.dataset.vocabKey;
  const values = vocabMap[key];
  if (!values?.length) return;

  // ── Build content ────────────────────────────────────────────────
  tooltip.innerHTML = "";
  const wrapper = document.createElement("div");
  wrapper.style.cssText = "display:flex;flex-direction:column;";

  // Key heading
  const heading = document.createElement("div");
  heading.textContent = key;
  heading.style.cssText = "font-size:15px;font-weight:bold;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid rgba(128,128,128,0.2);";
  wrapper.appendChild(heading);

  values.forEach((note, index) => {
    const div = document.createElement("div");
    div.style.cssText = "padding:5px 0;";
    if (index > 0) {
      div.style.borderTop = "1px solid rgba(128,128,128,0.2)";
      div.style.paddingTop = "8px";
    }
    renderNote(div, note);
    wrapper.appendChild(div);
  });

  tooltip.appendChild(wrapper);

  // ── Measure then position ────────────────────────────────────────
  // Place off-screen so getBoundingClientRect returns real dimensions.
  tooltip.style.top = "0px";
  tooltip.style.left = "-9999px";
  tooltip.style.display = "block";

  const anchorRect = span.getBoundingClientRect();
  const ttRect = tooltip.getBoundingClientRect();

  let top = anchorRect.bottom + 8;
  let left = anchorRect.left;

  // Flip above anchor if too close to bottom edge
  if (top + ttRect.height > window.innerHeight - 8) {
    top = anchorRect.top - ttRect.height - 8;
  }
  // Clamp to right edge
  if (left + ttRect.width > window.innerWidth - 8) {
    left = window.innerWidth - ttRect.width - 8;
  }
  // Clamp to left edge
  if (left < 8) left = 8;
  if (top < 8) top = 8;

  tooltip.style.top = `${top}px`;
  tooltip.style.left = `${left}px`;
}

// ── Rich-text note rendering ──────────────────────────────────────────────────

/**
 * Render one vocab note into `container`.
 * Handles both the new RichTextRun[] format and old plain-string values
 * (backward compat — old cache entries are strings until user re-syncs).
 *
 * @param {HTMLElement}          container
 * @param {string|RichTextRun[]} note
 */
function renderNote(container, note) {
  if (typeof note === "string") {
    container.textContent = note;
    return;
  }
  for (const run of note) {
    container.appendChild(buildRunNode(run));
  }
}

/**
 * Build a single DOM node for one RichTextRun.
 * Returns a plain TextNode when there are no active annotations (avoids
 * wrapping every character in a <span> for unstyled text).
 *
 * @param {RichTextRun} run
 * @returns {Text|HTMLSpanElement}
 */
function buildRunNode(run) {
  const hasAnnotation =
    run.bold || run.italic || run.underline || run.strikethrough ||
    run.code || (run.color && run.color !== "default");

  if (!hasAnnotation) return document.createTextNode(run.text);

  const span = document.createElement("span");
  span.textContent = run.text;

  if (run.bold)   span.style.fontWeight = "bold";
  if (run.italic) span.style.fontStyle  = "italic";

  if (run.underline && run.strikethrough) span.style.textDecoration = "underline line-through";
  else if (run.underline)                 span.style.textDecoration = "underline";
  else if (run.strikethrough)             span.style.textDecoration = "line-through";

  if (run.code) {
    span.style.fontFamily      = "monospace";
    span.style.backgroundColor = "rgba(135,131,120,0.15)";
    span.style.borderRadius    = "3px";
    span.style.padding         = "0.1em 0.3em";
    span.style.fontSize        = "0.9em";
  }

  const colorDef = NOTION_COLORS[run.color];
  if (colorDef) {
    if (colorDef.fg) span.style.color           = colorDef.fg;
    if (colorDef.bg) span.style.backgroundColor = colorDef.bg;
  }

  return span;
}

// ── MutationObserver (SPA support) ───────────────────────────────────────────

/**
 * Watch for new DOM nodes (e.g. content loaded by React / Vue / HTMX)
 * and highlight any text they contain.
 *
 * The callback is debounced so that bursts of mutations (e.g. a full page
 * re-render) trigger only one highlighting pass, not one per mutation.
 */
function observeMutations() {
  const observer = new MutationObserver((mutations) => {
    if (!highlightActive) return;

    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => {
      const addedRoots = new Set();
      for (const { addedNodes } of mutations) {
        for (const node of addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) addedRoots.add(node);
        }
      }
      for (const root of addedRoots) walkAndHighlight(root);
    }, APP_CONFIG.performance.debounceDelayMs);
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

// ── Message listener (popup → content) ───────────────────────────────────────

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "SET_HIGHLIGHT") {
    highlightActive = message.enabled;
    if (highlightActive) {
      if (vocabMap && Object.keys(vocabMap).length > 0) {
        walkAndHighlight(document.body);
      }
    } else {
      removeAllHighlights();
    }
    return;
  }

  if (message.type === "SET_COLORS") {
    if (message.highlightColor) {
      highlightColor = message.highlightColor;
      document.querySelectorAll(`.${APP_CONFIG.styles.highlightClassName}`).forEach((span) => {
        span.style.backgroundColor = highlightColor;
      });
    }
    if (message.tooltipBgColor) {
      tooltipBgColor = message.tooltipBgColor;
      if (tooltip) {
        tooltip.style.background = tooltipBgColor;
        tooltip.style.color = isColorDark(tooltipBgColor) ? "#f9fafb" : "#1f2937";
      }
    }
  }
});
