/**
 * vocab.js — Presentation layer: full-page vocabulary browser.
 *
 * Opened as a Chrome extension tab via:
 *   chrome.tabs.create({ url: chrome.runtime.getURL("src/presentation/vocab/vocab.html") })
 *
 * Reads vocab cache and last-sync timestamp from StorageRepositoryImpl.
 * Renders a searchable, filterable list of all cached vocab entries.
 *
 * Security rule: only calls storageRepo.getVocabCache() and
 * storageRepo.getLastSyncTimestamp() — never reads the Token.
 */

import { StorageRepositoryImpl } from "../../data/repositories/StorageRepositoryImpl.js";
import { renderNote, noteToText } from "../shared/richTextRenderer.js";

// ── DOM refs ──────────────────────────────────────────────────────────────────

const metaInfoEl    = document.getElementById("metaInfo");
const searchInput   = document.getElementById("searchInput");
const resultCountEl = document.getElementById("resultCount");
const vocabListEl   = document.getElementById("vocabList");
const emptyStateEl  = document.getElementById("emptyState");
const emptyMsgEl    = document.getElementById("emptyMsg");

// ── Service instances ─────────────────────────────────────────────────────────

const storageRepo = new StorageRepositoryImpl();

// ── In-memory data ────────────────────────────────────────────────────────────

/** @type {Array<{ key: string, values: VocabEntry[] }>} */
let allEntries = [];

// ── Bootstrap ─────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  const [vocabMap, timestamp] = await Promise.all([
    storageRepo.getVocabCache(),
    storageRepo.getLastSyncTimestamp(),
  ]);

  // ── Not-synced state ───────────────────────────────────────────────────
  if (!vocabMap || Object.keys(vocabMap).length === 0) {
    metaInfoEl.textContent = "尚未同步詞彙。請至插件 Popup 執行「立即同步」。";
    showEmpty("尚未同步，詞彙表為空");
    return;
  }

  // ── Sort entries (longest key first for display prominence, then abc) ──
  allEntries = Object.entries(vocabMap)
    .map(([key, values]) => ({ key, values }))
    .sort((a, b) =>
      b.key.length - a.key.length ||              // longer words first
      a.key.localeCompare(b.key, "ja")            // then alphabetical
    );

  const count    = allEntries.length;
  const syncTime = timestamp ? formatTimestamp(timestamp) : "—";
  metaInfoEl.textContent = `共 ${count} 個單字　・　上次同步：${syncTime}`;

  renderList(allEntries);

  // ── Search ────────────────────────────────────────────────────────────
  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim();
    if (!q) {
      renderList(allEntries);
      resultCountEl.textContent = "";
      return;
    }
    const lower    = q.toLowerCase();
    const filtered = allEntries.filter(
      ({ key, values }) =>
        key.includes(q) ||                                   // exact match (Japanese)
        key.toLowerCase().includes(lower) ||                  // case-insensitive fallback
        values.some((v) => noteToText(v).toLowerCase().includes(lower))  // search inside notes
    );
    renderList(filtered);
    resultCountEl.textContent = filtered.length < allEntries.length
      ? `${filtered.length} 筆`
      : "";
  });
});

// ── Rendering ─────────────────────────────────────────────────────────────────

/**
 * Replace the vocab list DOM with the given entries.
 * Uses a DocumentFragment so the list is inserted in one reflow.
 *
 * @param {Array<{ key: string, values: string[] }>} entries
 */
function renderList(entries) {
  if (entries.length === 0) {
    vocabListEl.innerHTML = "";
    showEmpty("找不到符合的單字");
    return;
  }

  hideEmpty();

  const fragment = document.createDocumentFragment();
  for (const { key, values } of entries) {
    fragment.appendChild(buildCard(key, values));
  }

  vocabListEl.innerHTML = "";
  vocabListEl.appendChild(fragment);
}

/**
 * Build one vocab card <li> element.
 *
 * Layout:
 *   ┌──────────────────────────────────────────────┐
 *   │ 執拗                                          │
 *   │ ─────────────────────────────────────────── │
 *   │ 頑固、執拗。しつよう。                        │
 *   │   例：彼女は執拗に彼を追いかけた。（italic） │
 *   │ ─────────────────────────────────────────── │
 *   │ 小說中出現的特殊語感。                        │
 *   │   例：彼は二番目の例文。（italic）            │
 *   └──────────────────────────────────────────────┘
 *
 * @param {string}       key
 * @param {VocabEntry[]} values
 * @returns {HTMLLIElement}
 */
function buildCard(key, values) {
  const li = document.createElement("li");
  li.className =
    "bg-white border border-gray-100 rounded-lg shadow-sm px-4 py-3 " +
    "transition-shadow hover:shadow-md";

  // Word key
  const keyEl = document.createElement("p");
  keyEl.className = "text-base font-bold text-gray-900 mb-2";
  keyEl.textContent = key;
  li.appendChild(keyEl);

  // Notes — each entry shows its note then its own example immediately below
  const notesWrapper = document.createElement("div");
  notesWrapper.className = "divide-y divide-gray-50";

  for (const entry of values) {
    const noteEl = document.createElement("p");
    noteEl.className = "text-sm text-gray-600 pt-1 leading-relaxed";
    renderNote(noteEl, entry.note);
    notesWrapper.appendChild(noteEl);

    if (entry.example?.length) {
      const exDiv = document.createElement("div");
      exDiv.className = "text-xs text-gray-400 italic leading-relaxed pb-1";
      renderNote(exDiv, entry.example);
      notesWrapper.appendChild(exDiv);
    }
  }

  li.appendChild(notesWrapper);
  return li;
}

// ── Empty state helpers ───────────────────────────────────────────────────────

function showEmpty(message) {
  emptyMsgEl.textContent = message;
  emptyStateEl.classList.remove("hidden");
  vocabListEl.innerHTML = "";
}

function hideEmpty() {
  emptyStateEl.classList.add("hidden");
}

// ── Utilities ─────────────────────────────────────────────────────────────────

/** Convert ISO-8601 → "YYYY-MM-DD HH:MM:SS" in local time. */
function formatTimestamp(iso) {
  const d   = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}
