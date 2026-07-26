import { APP_CONFIG } from "../../config.js";

/**
 * NotionRemoteDataSource
 *
 * Sole responsibility: send HTTP requests to the Notion API and return raw JSON.
 *
 * Isolation contract:
 *   - Zero chrome.* calls — this module is pure fetch / network.
 *   - Never interprets or transforms domain objects; callers do that.
 *   - Throws on non-2xx responses so callers can handle errors uniformly.
 */

const NOTION_API_BASE = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";

export class NotionRemoteDataSource {
  // ── private helpers ───────────────────────────────────────────────────────

  _buildHeaders(token) {
    return {
      Authorization: `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
    };
  }

  /**
   * Read the error body (if any) and throw a descriptive Error.
   * Must only be called when response.ok === false so the body stream
   * is never consumed twice.
   */
  async _throwApiError(response) {
    const body = await response.json().catch(() => ({}));
    let msg = body.message ?? "(no message)";
    if (response.status === 429) {
      msg = "Notion API 請求過多 (Rate limit exceeded)，請稍後再試";
    } else if (response.status === 401) {
      msg = "API Token 無效，請檢查設定";
    } else if (response.status === 404) {
      msg = "找不到 Database，請確認 Database ID 是否正確";
    }
    throw new Error(`Notion API ${response.status} ${response.statusText}: ${msg}`);
  }

  // ── single-page primitives ────────────────────────────────────────────────

  /**
   * POST /v1/databases/{databaseId}/query  (one cursor page)
   *
   * @param {string}      token
   * @param {string}      databaseId
   * @param {string|null} startCursor  - pass null for the first page
   * @returns {Promise<{ results: object[], has_more: boolean, next_cursor: string|null }>}
   */
  async _queryDatabasePage(token, databaseId, startCursor) {
    const body = { page_size: APP_CONFIG.sync.maxPagesPerQuery };
    if (startCursor) body.start_cursor = startCursor;

    const response = await fetch(
      `${NOTION_API_BASE}/databases/${databaseId}/query`,
      {
        method: "POST",
        headers: this._buildHeaders(token),
        body: JSON.stringify(body),
      }
    );

    if (!response.ok) await this._throwApiError(response);
    return response.json();
  }

  /**
   * GET /v1/blocks/{pageId}/children  (one cursor page)
   *
   * @param {string}      token
   * @param {string}      pageId
   * @param {string|null} startCursor
   * @returns {Promise<{ results: object[], has_more: boolean, next_cursor: string|null }>}
   */
  async _getBlockChildrenPage(token, pageId, startCursor) {
    const url = new URL(`${NOTION_API_BASE}/blocks/${pageId}/children`);
    url.searchParams.set("page_size", String(APP_CONFIG.sync.maxPagesPerQuery));
    if (startCursor) url.searchParams.set("start_cursor", startCursor);

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: this._buildHeaders(token),
    });

    if (!response.ok) await this._throwApiError(response);
    return response.json();
  }

  // ── connection check ─────────────────────────────────────────────────────

  /**
   * Verify that the token and databaseId are valid by fetching the
   * database metadata (GET /v1/databases/{id}).
   * Throws a descriptive Error on auth or not-found failures.
   *
   * @param {string} token
   * @param {string} databaseId
   * @returns {Promise<void>}
   */
  async testConnection(token, databaseId) {
    const response = await fetch(
      `${NOTION_API_BASE}/databases/${databaseId}`,
      {
        method: "GET",
        headers: this._buildHeaders(token),
      }
    );
    if (!response.ok) await this._throwApiError(response);
  }

  // ── fully-paginated public API ────────────────────────────────────────────

  /**
   * Fetch ALL page objects from a Notion database.
   * Automatically follows has_more / next_cursor until exhausted.
   *
   * @param {string} token
   * @param {string} databaseId
   * @returns {Promise<object[]>}  Full array of Notion page objects.
   */
  async fetchAllPages(token, databaseId) {
    const pages = [];
    let cursor = null;

    do {
      const data = await this._queryDatabasePage(token, databaseId, cursor);
      pages.push(...data.results);
      cursor = data.has_more ? data.next_cursor : null;
    } while (cursor !== null);

    return pages;
  }

  /**
   * Fetch ALL block children for a single Notion page.
   * Automatically follows has_more / next_cursor until exhausted.
   *
   * @param {string} token
   * @param {string} pageId
   * @returns {Promise<object[]>}  Full array of Notion block objects.
   */
  async fetchAllBlockChildren(token, pageId) {
    const blocks = [];
    let cursor = null;

    do {
      const data = await this._getBlockChildrenPage(token, pageId, cursor);
      blocks.push(...data.results);
      cursor = data.has_more ? data.next_cursor : null;
    } while (cursor !== null);

    return blocks;
  }

  /**
   * Append block children to a specific page or block.
   * PATCH /v1/blocks/{pageId}/children
   *
   * @param {string} token
   * @param {string} pageId
   * @param {object[]} children
   * @param {string|null} after - Optional block ID to append after
   * @returns {Promise<object>}
   */
  async appendBlockChildren(token, pageId, children, after = null) {
    const body = { children };
    if (after) body.after = after;

    const response = await fetch(
      `${NOTION_API_BASE}/blocks/${pageId}/children`,
      {
        method: "PATCH",
        headers: this._buildHeaders(token),
        body: JSON.stringify(body),
      }
    );

    if (!response.ok) await this._throwApiError(response);
    return response.json();
  }

  /**
   * Create a new page in a database.
   * POST /v1/pages
   *
   * @param {string} token
   * @param {string} databaseId
   * @param {string} pageName
   * @param {object[]} children
   * @returns {Promise<object>}
   */
  async createPage(token, databaseId, pageName, children) {
    const response = await fetch(`${NOTION_API_BASE}/pages`, {
      method: "POST",
      headers: this._buildHeaders(token),
      body: JSON.stringify({
        parent: { database_id: databaseId },
        properties: {
          title: {
            title: [{ text: { content: pageName } }]
          }
        },
        children
      }),
    });

    if (!response.ok) await this._throwApiError(response);
    return response.json();
  }
}
