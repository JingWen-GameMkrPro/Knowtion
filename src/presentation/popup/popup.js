/**
 * popup.js — Presentation layer controller for the Popup UI.
 *
 * Responsibilities (this file only):
 *   - Read DOM on load and wire event listeners.
 *   - Delegate ALL business logic to data / domain layer services.
 *   - Own all UI state transitions (busy state, status messages, button labels).
 *
 * What this file must NOT do:
 *   - Make direct fetch / HTTP calls (use NotionRepositoryImpl instead).
 *   - Access chrome.storage directly (use StorageRepositoryImpl instead).
 *   - Contain parsing or sync logic (that belongs to use cases / repositories).
 */

import { StorageRepositoryImpl }  from "../../data/repositories/StorageRepositoryImpl.js";
import { NotionRepositoryImpl }   from "../../data/repositories/NotionRepositoryImpl.js";
import { ManualSyncNotionUseCase } from "../../domain/usecases/ManualSyncNotionUseCase.js";

// ── DOM refs ──────────────────────────────────────────────────────────────────

const tokenInput          = document.getElementById("tokenInput");
const databaseIdInput     = document.getElementById("databaseIdInput");
const testBtn             = document.getElementById("testBtn");
const syncBtn             = document.getElementById("syncBtn");
const statusEl            = document.getElementById("statusMsg");
const lastSyncEl          = document.getElementById("lastSyncTime");
const highlightToggle     = document.getElementById("highlightToggle");
const viewVocabBtn        = document.getElementById("viewVocabBtn");
const highlightColorInput = document.getElementById("highlightColorInput");
const tooltipBgInput      = document.getElementById("tooltipBgInput");
const exampleToggle       = document.getElementById("exampleToggle");

// ── Service instances (dependency composition root) ───────────────────────────

const storageRepo = new StorageRepositoryImpl();
const notionRepo  = new NotionRepositoryImpl();
const syncUseCase = new ManualSyncNotionUseCase(notionRepo, storageRepo);

// ── Bootstrap ─────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => { void init(); });

/**
 * Populate all UI fields from persisted storage on popup open.
 * Uses Promise.all so the three storage reads run in parallel.
 */
async function init() {
  const [creds, timestamp, highlightEnabled, highlightColor, tooltipBgColor,
         exampleEnabled, vocabTypes, sourceTypes] =
    await Promise.all([
      storageRepo.getCredentials(),
      storageRepo.getLastSyncTimestamp(),
      storageRepo.getHighlightEnabled(),
      storageRepo.getHighlightColor(),
      storageRepo.getTooltipBgColor(),
      storageRepo.getExampleSentenceEnabled(),
      storageRepo.getNotionBlockTypes(),
      storageRepo.getNotionSourceTypes(),
    ]);

  if (creds.token)      tokenInput.value      = creds.token;
  if (creds.databaseId) databaseIdInput.value = creds.databaseId;

  lastSyncEl.textContent       = timestamp ? formatTimestamp(timestamp) : "尚未進行同步";
  highlightToggle.checked      = highlightEnabled;
  highlightColorInput.value    = highlightColor;
  tooltipBgInput.value         = tooltipBgColor;
  exampleToggle.checked        = exampleEnabled;

  vocabTypes.forEach(type => {
    const cb = document.querySelector(`.vocab-type-cb[value="${type}"]`);
    if (cb) cb.checked = true;
  });

  sourceTypes.forEach(type => {
    const cb = document.querySelector(`.source-type-cb[value="${type}"]`);
    if (cb) cb.checked = true;
  });
}

// ── Event listeners ───────────────────────────────────────────────────────────

testBtn.addEventListener("click", async () => {
  const { token, databaseId } = readInputs();
  if (!assertInputsFilled(token, databaseId)) return;

  // Save credentials before testing so they survive a popup close.
  await storageRepo.saveCredentials({ token, databaseId });

  testBtn.textContent = "測試中…";
  setBusy(true);

  try {
    await notionRepo.testConnection(token, databaseId);
    showStatus("連線成功！憑證已儲存。", "success");
  } catch (err) {
    showStatus(`連線失敗：${err.message}`, "error");
  } finally {
    testBtn.textContent = "測試連線";
    setBusy(false);
  }
});

syncBtn.addEventListener("click", async () => {
  const { token, databaseId } = readInputs();
  if (!assertInputsFilled(token, databaseId)) return;

  // Persist credentials so they survive a popup close mid-sync.
  await storageRepo.saveCredentials({ token, databaseId });

  syncBtn.textContent = "同步中…";
  setBusy(true);
  showStatus("正在從 Notion 拉取詞彙…", "loading");

  try {
    const { syncedAt, unparsedBlocks } = await syncUseCase.execute(token, databaseId);
    lastSyncEl.textContent = formatTimestamp(syncedAt);
    
    if (unparsedBlocks && unparsedBlocks.length > 0) {
      showUnparsedModal(unparsedBlocks);
      showStatus(`同步成功！(有 ${unparsedBlocks.length} 句無法解析)`, "success");
    } else {
      showStatus("同步成功！", "success");
    }
    
    sendToActiveTab({ type: "SYNC_COMPLETED" });
  } catch (err) {
    showStatus(`同步失敗：${err.message}`, "error");
  } finally {
    syncBtn.textContent = "立即同步";
    setBusy(false);
  }
});

highlightToggle.addEventListener("change", async () => {
  const enabled = highlightToggle.checked;
  await storageRepo.saveHighlightEnabled(enabled);
  sendToActiveTab({ type: "SET_HIGHLIGHT", enabled });
});

highlightColorInput.addEventListener("input", async () => {
  const color = highlightColorInput.value;
  await storageRepo.saveHighlightColor(color);
  sendToActiveTab({ type: "SET_COLORS", highlightColor: color });
});

tooltipBgInput.addEventListener("input", async () => {
  const color = tooltipBgInput.value;
  await storageRepo.saveTooltipBgColor(color);
  sendToActiveTab({ type: "SET_COLORS", tooltipBgColor: color });
});

exampleToggle.addEventListener("change", async () => {
  const enabled = exampleToggle.checked;
  await storageRepo.saveExampleSentenceEnabled(enabled);
  sendToActiveTab({ type: "SET_EXAMPLE_SENTENCE", enabled });
});

document.querySelectorAll(".vocab-type-cb").forEach(cb => {
  cb.addEventListener("change", async () => {
    const types = Array.from(document.querySelectorAll(".vocab-type-cb:checked")).map(el => el.value);
    await storageRepo.saveNotionBlockTypes(types);
  });
});

document.querySelectorAll(".source-type-cb").forEach(cb => {
  cb.addEventListener("change", async () => {
    const types = Array.from(document.querySelectorAll(".source-type-cb:checked")).map(el => el.value);
    await storageRepo.saveNotionSourceTypes(types);
  });
});

viewVocabBtn.addEventListener("click", () => {
  chrome.tabs.create({
    url: chrome.runtime.getURL("src/presentation/vocab/vocab.html"),
  });
});

document.getElementById("closeUnparsedBtn")?.addEventListener("click", () => {
  const modal = document.getElementById("unparsedModal");
  modal.classList.add("hidden");
  modal.style.display = "none";
});

// ── UI Modal logic ────────────────────────────────────────────────────────────

function showUnparsedModal(unparsedBlocks) {
  const modal = document.getElementById("unparsedModal");
  const countEl = document.getElementById("unparsedCount");
  const listEl = document.getElementById("unparsedList");
  
  countEl.textContent = unparsedBlocks.length;
  listEl.innerHTML = "";
  
  // Group by pageTitle
  const grouped = {};
  for (const b of unparsedBlocks) {
    const title = b.pageTitle || "未知頁面";
    if (!grouped[title]) grouped[title] = [];
    grouped[title].push(b.text);
  }
  
  let isFirst = true;
  for (const [title, sentences] of Object.entries(grouped)) {
    const titleEl = document.createElement("div");
    titleEl.style.cssText = `color: #38bdf8; font-weight: bold; margin-bottom: 6px; ${isFirst ? '' : 'margin-top: 16px;'}`;
    titleEl.textContent = title;
    listEl.appendChild(titleEl);
    isFirst = false;
    
    for (const text of sentences) {
      const textEl = document.createElement("div");
      textEl.style.cssText = "color: #e2e8f0; padding-left: 10px; margin-bottom: 6px; border-left: 2px solid #f43f5e; line-height: 1.4;";
      textEl.textContent = text;
      listEl.appendChild(textEl);
    }
  }
  
  modal.style.display = "flex";
  modal.classList.remove("hidden");
}

// ── Messaging helpers ─────────────────────────────────────────────────────────

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, message).catch(() => {
      // Content script not injected on this page (e.g. chrome:// pages) — ignore.
    });
  }
}

// ── UI helpers (pure DOM, zero business logic) ────────────────────────────────

function readInputs() {
  return {
    token:      tokenInput.value.trim(),
    databaseId: databaseIdInput.value.trim(),
  };
}

/**
 * Show an inline validation error and return false when inputs are empty.
 */
function assertInputsFilled(token, databaseId) {
  if (!token || !databaseId) {
    showStatus("請填寫 Token 與 Database ID。", "error");
    return false;
  }
  return true;
}

/**
 * Disable / enable both action buttons simultaneously.
 * Prevents double-submit while an async operation is in flight.
 */
function setBusy(isBusy) {
  testBtn.disabled = isBusy;
  syncBtn.disabled = isBusy;
}

const STATUS_STYLES = {
  success: "bg-emerald-400/10 text-emerald-300 border border-emerald-400/20",
  error:   "bg-rose-400/10    text-rose-300    border border-rose-400/20",
  loading: "bg-sky-400/10     text-sky-300     border border-sky-400/20",
};

function showStatus(message, type) {
  statusEl.textContent = message;
  statusEl.className   = `text-xs px-3 py-2 rounded-md backdrop-blur-sm ${STATUS_STYLES[type] ?? STATUS_STYLES.loading}`;
}

/**
 * Convert an ISO-8601 timestamp to "YYYY-MM-DD HH:MM:SS" in local time.
 * Matches the display format specified in PROJECT_SPEC §五-1.
 */
function formatTimestamp(iso) {
  const d   = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}
