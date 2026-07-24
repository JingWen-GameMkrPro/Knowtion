import { APP_CONFIG } from "../../config.js";

/**
 * StorageRepositoryImpl
 *
 * Implements IStorageRepository using chrome.storage.local.
 *
 * Security contract (enforced by architecture):
 *   - NEVER use localStorage / sessionStorage — vulnerable to XSS.
 *   - Token is NEVER forwarded to or read by Content Scripts.
 *   - Only Popup and Background Service Worker may call this module.
 */

const STORAGE_KEYS = Object.freeze({
  TOKEN: "notionToken",
  DATABASE_ID: "notionDatabaseId",
  VOCAB_CACHE: "vocabCache",
  LAST_SYNC_TIMESTAMP: "lastSyncTimestamp",
  HIGHLIGHT_ENABLED: "highlightEnabled",
  HIGHLIGHT_COLOR: "highlightColor",
  TOOLTIP_BG_COLOR: "tooltipBgColor",
  EXAMPLE_SENTENCE_ENABLED: "exampleSentenceEnabled",
  NOTION_BLOCK_TYPES:       "notionBlockTypes",
  NOTION_SOURCE_TYPES:      "notionSourceTypes",
  PAGES_CACHE:              "pagesCache",
  LAST_SELECTED_PAGE_ID:    "lastSelectedPageId",
});

// ---------- low-level chrome.storage helpers ----------

function chromeGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result);
      }
    });
  });
}

function chromeSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(items, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve();
      }
    });
  });
}

// ---------- public repository ----------

export class StorageRepositoryImpl {
  /**
   * Persist Notion API credentials.
   * @param {{ token: string, databaseId: string }} credentials
   */
  async saveCredentials({ token, databaseId }) {
    await chromeSet({
      [STORAGE_KEYS.TOKEN]: token,
      [STORAGE_KEYS.DATABASE_ID]: databaseId,
    });
  }

  /**
   * Load persisted credentials for Popup auto-fill.
   * Returns null for each field that has never been saved.
   * @returns {Promise<{ token: string|null, databaseId: string|null }>}
   */
  async getCredentials() {
    const result = await chromeGet([STORAGE_KEYS.TOKEN, STORAGE_KEYS.DATABASE_ID]);
    return {
      token: result[STORAGE_KEYS.TOKEN] ?? null,
      databaseId: result[STORAGE_KEYS.DATABASE_ID] ?? null,
    };
  }

  /**
   * Cache the vocabulary dictionary after a successful sync.
   * Structure: Record<string, string[]>  e.g. { "執拗": ["頑固、執拗。しつよう。"] }
   * @param {Record<string, string[]>} vocabMap
   */
  async saveVocabCache(vocabMap) {
    await chromeSet({ [STORAGE_KEYS.VOCAB_CACHE]: vocabMap });
  }

  /**
   * Retrieve the cached vocabulary dictionary.
   * Returns null when no sync has been performed yet.
   * @returns {Promise<Record<string, string[]>|null>}
   */
  async getVocabCache() {
    const result = await chromeGet([STORAGE_KEYS.VOCAB_CACHE]);
    return result[STORAGE_KEYS.VOCAB_CACHE] ?? null;
  }

  /**
   * Cache the list of Notion pages.
   * @param {Array<{id: string, title: string}>} pages
   */
  async savePagesCache(pages) {
    await chromeSet({ [STORAGE_KEYS.PAGES_CACHE]: pages });
  }

  /**
   * Retrieve the cached list of Notion pages.
   * @returns {Promise<Array<{id: string, title: string}>|null>}
   */
  async getPagesCache() {
    const result = await chromeGet([STORAGE_KEYS.PAGES_CACHE]);
    return result[STORAGE_KEYS.PAGES_CACHE] ?? null;
  }

  /**
   * Persist the ISO-8601 timestamp produced by ManualSyncNotionUseCase.
   * @param {string} isoTimestamp  e.g. "2026-05-24T15:30:00.000Z"
   */
  async saveLastSyncTimestamp(isoTimestamp) {
    await chromeSet({ [STORAGE_KEYS.LAST_SYNC_TIMESTAMP]: isoTimestamp });
  }

  /**
   * Retrieve the last successful sync timestamp.
   * Returns null when no sync has been performed yet.
   * @returns {Promise<string|null>}
   */
  async getLastSyncTimestamp() {
    const result = await chromeGet([STORAGE_KEYS.LAST_SYNC_TIMESTAMP]);
    return result[STORAGE_KEYS.LAST_SYNC_TIMESTAMP] ?? null;
  }

  /**
   * Persist the highlight on/off preference.
   * @param {boolean} enabled
   */
  async saveHighlightEnabled(enabled) {
    await chromeSet({ [STORAGE_KEYS.HIGHLIGHT_ENABLED]: enabled });
  }

  /**
   * Retrieve the highlight preference.
   * Defaults to true (highlight enabled) when never explicitly set.
   * @returns {Promise<boolean>}
   */
  async getHighlightEnabled() {
    const result = await chromeGet([STORAGE_KEYS.HIGHLIGHT_ENABLED]);
    const stored = result[STORAGE_KEYS.HIGHLIGHT_ENABLED];
    return stored === undefined ? true : stored;
  }

  /** @param {boolean} enabled */
  async saveExampleSentenceEnabled(enabled) {
    await chromeSet({ [STORAGE_KEYS.EXAMPLE_SENTENCE_ENABLED]: enabled });
  }

  /** @returns {Promise<boolean>} */
  async getExampleSentenceEnabled() {
    const result = await chromeGet([STORAGE_KEYS.EXAMPLE_SENTENCE_ENABLED]);
    const stored = result[STORAGE_KEYS.EXAMPLE_SENTENCE_ENABLED];
    return stored === undefined ? APP_CONFIG.styles.exampleSentenceEnabled : stored;
  }

  /** @param {string} hex  e.g. "#fef08a" */
  async saveHighlightColor(hex) {
    await chromeSet({ [STORAGE_KEYS.HIGHLIGHT_COLOR]: hex });
  }

  /** @returns {Promise<string>} */
  async getHighlightColor() {
    const result = await chromeGet([STORAGE_KEYS.HIGHLIGHT_COLOR]);
    return result[STORAGE_KEYS.HIGHLIGHT_COLOR] ?? APP_CONFIG.styles.highlightColor;
  }

  /** @param {string} hex  e.g. "#ffffff" */
  async saveTooltipBgColor(hex) {
    await chromeSet({ [STORAGE_KEYS.TOOLTIP_BG_COLOR]: hex });
  }

  /** @returns {Promise<string>} */
  async getTooltipBgColor() {
    const result = await chromeGet([STORAGE_KEYS.TOOLTIP_BG_COLOR]);
    return result[STORAGE_KEYS.TOOLTIP_BG_COLOR] ?? APP_CONFIG.styles.tooltipBgColor;
  }

  /** @param {string[]} types */
  async saveNotionBlockTypes(types) {
    await chromeSet({ [STORAGE_KEYS.NOTION_BLOCK_TYPES]: types });
  }

  /** @returns {Promise<string[]>} */
  async getNotionBlockTypes() {
    const result = await chromeGet([STORAGE_KEYS.NOTION_BLOCK_TYPES]);
    return result[STORAGE_KEYS.NOTION_BLOCK_TYPES] ?? APP_CONFIG.notionBlockTypes.types;
  }

  /** @param {string[]} types */
  async saveNotionSourceTypes(types) {
    await chromeSet({ [STORAGE_KEYS.NOTION_SOURCE_TYPES]: types });
  }

  /** @returns {Promise<string[]>} */
  async getNotionSourceTypes() {
    const result = await chromeGet([STORAGE_KEYS.NOTION_SOURCE_TYPES]);
    return result[STORAGE_KEYS.NOTION_SOURCE_TYPES] ?? APP_CONFIG.notionBlockSourceTypes.types;
  }

  /**
   * Wipe all extension data from local storage (e.g. on sign-out).
   */
  async clearAll() {
    return new Promise((resolve, reject) => {
      chrome.storage.local.clear(() => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve();
        }
      });
    });
  }

  /**
   * Save the last selected page ID for the selection popup.
   * @param {string} pageId
   */
  async saveLastSelectedPageId(pageId) {
    await chromeSet({ [STORAGE_KEYS.LAST_SELECTED_PAGE_ID]: pageId });
  }

  /**
   * Retrieve the last selected page ID.
   * @returns {Promise<string|null>}
   */
  async getLastSelectedPageId() {
    const result = await chromeGet([STORAGE_KEYS.LAST_SELECTED_PAGE_ID]);
    return result[STORAGE_KEYS.LAST_SELECTED_PAGE_ID] ?? null;
  }
}
