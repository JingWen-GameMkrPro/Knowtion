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
import { NOTION_COLORS, renderNote, buildRunNode } from "../shared/richTextRenderer.js";

// ── Singletons ────────────────────────────────────────────────────────────────

const storageRepo = new StorageRepositoryImpl();
const matchUseCase = new MatchTextUseCase();
const pendingRoots = new Set();

// ── Runtime state ─────────────────────────────────────────────────────────────

/** @type {Record<string, VocabEntry[]>|null} */
let vocabMap = null;
let highlightActive = true;
let exampleSentenceEnabled = APP_CONFIG.styles.exampleSentenceEnabled;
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
  [vocabMap, highlightActive, exampleSentenceEnabled, highlightColor, tooltipBgColor] =
    await Promise.all([
      storageRepo.getVocabCache(),
      storageRepo.getHighlightEnabled(),
      storageRepo.getExampleSentenceEnabled(),
      storageRepo.getHighlightColor(),
      storageRepo.getTooltipBgColor(),
    ]);

  if (!vocabMap || Object.keys(vocabMap).length === 0) return;

  injectTooltip();
  injectSelectionPopup();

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
  heading.style.cssText =
    "font-size:15px;font-weight:bold;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid rgba(128,128,128,0.2);";
  wrapper.appendChild(heading);

  values.forEach((entry, index) => {
    const div = document.createElement("div");
    div.style.cssText = "padding:5px 0;";
    if (index > 0) {
      div.style.borderTop = "1px solid rgba(128,128,128,0.2)";
      div.style.paddingTop = "8px";
    }
    renderNote(div, entry.note);
    wrapper.appendChild(div);

    if (exampleSentenceEnabled && entry.example?.length) {
      const exDiv = document.createElement("div");
      exDiv.style.cssText = "margin-top:4px;" + "font-size:12px;opacity:0.7;font-style:italic;";
      renderNote(exDiv, entry.example);
      wrapper.appendChild(exDiv);
    }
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

    // 關鍵修改 2：一有變動，立刻把節點丟進籃子（不被 setTimeout 延遲）
    for (const mutation of mutations) {
      if (mutation.type === "childList") {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            pendingRoots.add(node);
          } else if (node.nodeType === Node.TEXT_NODE && node.parentElement) {
            // 抓取被框架直接插入的「純文字」
            pendingRoots.add(node.parentElement);
          }
        }
      } else if (mutation.type === "characterData") {
        // 抓取被框架直接替換內容的「現有文字」
        if (mutation.target.parentElement) {
          pendingRoots.add(mutation.target.parentElement);
        }
      }
    }

    // 關鍵修改 3：只有「執行掃描」這個動作被延遲（Debounce）
    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(processPendingRoots, APP_CONFIG.performance.debounceDelayMs);
  });

  // 關鍵修改 4：設定中加入 characterData: true
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

function processPendingRoots() {
  if (pendingRoots.size === 0) return;

  // Check if the user is currently typing in an input/textarea/contentEditable
  // If so, modifying the DOM (especially text nodes managed by React/Vue) can steal focus.
  const active = document.activeElement;
  const isTyping = active && (
    active.tagName === "INPUT" ||
    active.tagName === "TEXTAREA" ||
    active.isContentEditable
  );

  if (isTyping) {
    // Clean up detached nodes to prevent memory leaks during long typing sessions
    for (const root of pendingRoots) {
      if (!document.body.contains(root)) {
        pendingRoots.delete(root);
      }
    }
    
    if (pendingRoots.size === 0) return;

    // Attach a one-time blur listener to resume highlighting once the user is done typing
    if (!active.dataset.highlightBlurBound) {
      active.dataset.highlightBlurBound = "true";
      active.addEventListener("blur", () => {
        delete active.dataset.highlightBlurBound;
        clearTimeout(mutationTimer);
        mutationTimer = setTimeout(processPendingRoots, 100);
      }, { once: true });
    }
    return;
  }

  // 把籃子裡的節點複製出來處理，並清空籃子迎接下一波
  const rootsToProcess = new Set(pendingRoots);
  pendingRoots.clear();

  for (const root of rootsToProcess) {
    // 確保節點還活在畫面上才進行掃描
    if (document.body.contains(root)) {
      walkAndHighlight(root);
    }
  }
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

  if (message.type === "SET_EXAMPLE_SENTENCE") {
    exampleSentenceEnabled = message.enabled;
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

  if (message.type === "SYNC_COMPLETED") {
    // Reload vocab map and re-highlight
    storageRepo.getVocabCache().then((newVocabMap) => {
      vocabMap = newVocabMap;
      if (highlightActive && vocabMap && Object.keys(vocabMap).length > 0) {
        removeAllHighlights();
        walkAndHighlight(document.body);
      }
    });
    return;
  }
});

// ── Selection & Saving ────────────────────────────────────────────────────────

let selectionPopup = null;
let currentSelectionData = null;

function injectSelectionPopup() {
  selectionPopup = document.createElement("div");
  selectionPopup.className = "notion-selection-popup";
  Object.assign(selectionPopup.style, {
    position: "absolute",
    zIndex: "999999",
    display: "none",
    background: "linear-gradient(135deg, rgba(15, 23, 42, 0.9), rgba(30, 41, 59, 0.8))",
    backdropFilter: "blur(16px)",
    border: "1px solid rgba(255, 255, 255, 0.1)",
    borderRadius: "12px",
    boxShadow: "0 25px 50px -12px rgba(0,0,0,0.5)",
    padding: "16px",
    width: "300px",
    fontFamily: "sans-serif",
    color: "#f1f5f9"
  });

  selectionPopup.innerHTML = `
    <div style="font-weight: bold; margin-bottom: 8px; font-size: 14px;" id="nsp-key"></div>
    <textarea id="nsp-example" placeholder="來源句子 (可修改)..." style="width: 100%; min-height: 40px; padding: 8px; margin-bottom: 12px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px; box-sizing: border-box; font-size: 12px; background: rgba(0,0,0,0.2); color: #cbd5e1; resize: vertical;"></textarea>
    <input type="text" id="nsp-value" placeholder="輸入筆記..." style="width: 100%; padding: 8px; margin-bottom: 12px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px; box-sizing: border-box; font-size: 13px; background: rgba(255,255,255,0.05); color: #f8fafc;">
    <select id="nsp-page" style="width: 100%; padding: 8px; margin-bottom: 12px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px; box-sizing: border-box; font-size: 13px; background: #1e293b; color: #f8fafc;">
      <option value="">載入中...</option>
    </select>
    <input type="text" id="nsp-new-page" placeholder="新頁面名稱..." style="display: none; width: 100%; padding: 8px; margin-bottom: 12px; border: 1px solid rgba(255,255,255,0.1); border-radius: 4px; box-sizing: border-box; font-size: 13px; background: rgba(255,255,255,0.05); color: #f8fafc;">
    <div style="display: flex; justify-content: flex-end; gap: 8px;">
      <button id="nsp-cancel" style="padding: 6px 12px; background: rgba(255,255,255,0.1); color: #cbd5e1; border: none; border-radius: 4px; cursor: pointer; font-size: 13px;">取消</button>
      <button id="nsp-save" style="padding: 6px 12px; background: #0ea5e9; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 13px;">儲存</button>
    </div>
  `;

  document.body.appendChild(selectionPopup);

  document.getElementById("nsp-page").addEventListener("change", (e) => {
    const newPageInput = document.getElementById("nsp-new-page");
    if (e.target.value === "__NEW__") {
      newPageInput.style.display = "block";
      newPageInput.focus();
    } else {
      newPageInput.style.display = "none";
    }
  });

  document.getElementById("nsp-cancel").addEventListener("click", () => {
    closeSelectionPopup();
  });

  document.getElementById("nsp-save").addEventListener("click", async () => {
    const value = document.getElementById("nsp-value").value.trim();
    let pageId = document.getElementById("nsp-page").value;
    let newPageName = "";

    if (pageId === "__NEW__") {
      newPageName = document.getElementById("nsp-new-page").value.trim();
      pageId = null;
      if (!newPageName) {
        alert("請輸入新頁面名稱");
        return;
      }
    } else if (!pageId) {
      alert("請選擇頁面");
      return;
    }

    if (!value) {
      alert("請輸入筆記");
      return;
    }

    const btn = document.getElementById("nsp-save");
    btn.disabled = true;
    btn.textContent = "儲存中...";

    try {
      const editedExample = document.getElementById("nsp-example").value.trim();
      let resp;
      try {
        resp = await chrome.runtime.sendMessage({
          type: "SAVE_VOCAB",
          pageId,
          key: currentSelectionData.key,
          value,
          example: editedExample,
          newPageName
        });
      } catch (sendErr) {
        if (sendErr.message.includes("Extension context invalidated")) {
          alert("擴充功能已更新，請重新整理此網頁！");
          return;
        }
        throw sendErr;
      }

      if (resp && resp.success) {
        closeSelectionPopup();
      } else {
        alert("儲存失敗: " + (resp?.error || "未知錯誤"));
      }
    } catch (err) {
      alert("儲存失敗: " + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "儲存";
    }
  });

  selectionPopup.addEventListener("mousedown", e => e.stopPropagation());
}

document.addEventListener("mouseup", (e) => {
  if (selectionPopup && selectionPopup.contains(e.target)) return;

  setTimeout(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      closeSelectionPopup();
      return;
    }

    const text = sel.toString().trim();
    if (text.length === 0 || text.length > 50) return;

    const example = getSentenceFromSelection(sel);
    if (!example) return;

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    
    showSelectionPopup(text, example, rect);
  }, 10);
});

document.addEventListener("mousedown", (e) => {
  if (selectionPopup && !selectionPopup.contains(e.target)) {
    closeSelectionPopup();
  }
});

function getTextOffset(container, targetNode, targetOffset) {
  let currentOffset = 0;
  let found = false;

  function traverse(node) {
    if (found) return;

    if (node === targetNode) {
      found = true;
      if (node.nodeType === Node.TEXT_NODE) {
        currentOffset += targetOffset;
      } else {
        for (let i = 0; i < targetOffset; i++) {
          currentOffset += node.childNodes[i].textContent.length;
        }
      }
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      currentOffset += node.textContent.length;
    } else {
      for (const child of node.childNodes) {
        traverse(child);
        if (found) return;
      }
    }
  }

  traverse(container);
  return found ? currentOffset : -1;
}

function getSentenceFromSelection(sel) {
  if (sel.rangeCount === 0) return "";
  const range = sel.getRangeAt(0);
  const normalizedSelText = sel.toString().replace(/\s+/g, ' ').trim();
  if (!normalizedSelText) return "";
  
  let node = range.commonAncestorContainer;
  while (node && node.nodeType !== Node.ELEMENT_NODE) {
    node = node.parentNode;
  }
  
  const inlineTags = new Set(["SPAN", "A", "STRONG", "EM", "B", "I", "U", "MARK", "CODE", "S"]);
  while (node && node !== document.body && inlineTags.has(node.tagName.toUpperCase())) {
    node = node.parentNode;
  }
  
  if (!node) return normalizedSelText;
  
  const rawText = node.textContent;
  const normalizedText = rawText.replace(/\s+/g, ' ').trim();
  
  if (!normalizedText.includes(normalizedSelText)) {
    return normalizedSelText;
  }
  
  const startOffset = getTextOffset(node, range.startContainer, range.startOffset);
  
  if (startOffset !== -1) {
    const sentences = rawText.split(/(?<=[。！？!?\n]|\.\s)/);
    let runningIndex = 0;
    
    for (const s of sentences) {
      const sentenceLength = s.length;
      if (startOffset >= runningIndex && startOffset < runningIndex + sentenceLength) {
        const candidate = s.replace(/\s+/g, ' ').trim();
        if (candidate.includes(normalizedSelText)) {
          return candidate;
        }
        break; // Selection spans multiple sentences
      }
      runningIndex += sentenceLength;
    }
  }
  
  if (normalizedText.length > 300) {
    return normalizedSelText;
  }
  
  return normalizedText;
}

function showSelectionPopup(key, example, rect) {
  if (!selectionPopup) return;

  currentSelectionData = { key, example };

  document.getElementById("nsp-key").textContent = key;
  document.getElementById("nsp-example").value = example;
  document.getElementById("nsp-value").value = "";
  
  const pageSelect = document.getElementById("nsp-page");
  pageSelect.innerHTML = '<option value="">載入中...</option>';
  const newPageInput = document.getElementById("nsp-new-page");
  newPageInput.style.display = "none";
  newPageInput.value = "";
  
  try {
    chrome.runtime.sendMessage({ type: "GET_PAGES" }, (resp) => {
      if (resp && resp.success && resp.pages) {
        pageSelect.innerHTML = '<option value="">請選擇頁面...</option>';
        
        const newPageOpt = document.createElement("option");
        newPageOpt.value = "__NEW__";
        newPageOpt.textContent = "--- 建立新頁面 ---";
        newPageOpt.style.fontWeight = "bold";
        pageSelect.appendChild(newPageOpt);

        resp.pages.forEach(p => {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent = p.title;
          pageSelect.appendChild(opt);
        });

        if (resp.lastSelectedPageId) {
          pageSelect.value = resp.lastSelectedPageId;
        }
      } else {
        pageSelect.innerHTML = '<option value="">無法載入頁面 (請先在 Popup 同步)</option>';
      }
    });
  } catch (err) {
    if (err.message.includes("Extension context invalidated")) {
      pageSelect.innerHTML = '<option value="">擴充功能已更新，請重新整理網頁</option>';
      alert("擴充功能已更新，請重新整理此網頁！");
    } else {
      pageSelect.innerHTML = '<option value="">發生未知錯誤</option>';
    }
  }

  selectionPopup.style.top = "-9999px";
  selectionPopup.style.left = "-9999px";
  selectionPopup.style.display = "block";
  
  const ttRect = selectionPopup.getBoundingClientRect();
  let top = rect.bottom + window.scrollY + 8;
  let left = rect.left + window.scrollX;
  
  if (top - window.scrollY + ttRect.height > window.innerHeight - 8) {
    top = rect.top + window.scrollY - ttRect.height - 8;
  }
  if (left - window.scrollX + ttRect.width > window.innerWidth - 8) {
    left = window.innerWidth + window.scrollX - ttRect.width - 8;
  }
  if (left - window.scrollX < 8) left = window.scrollX + 8;
  if (top - window.scrollY < 8) top = window.scrollY + 8;
  
  selectionPopup.style.top = `${top}px`;
  selectionPopup.style.left = `${left}px`;
}

function closeSelectionPopup() {
  if (selectionPopup && selectionPopup.style.display !== "none") {
    selectionPopup.style.display = "none";
    window.getSelection().removeAllRanges();
  }
}
