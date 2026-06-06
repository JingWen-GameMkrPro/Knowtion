import { NotionRemoteDataSource } from "../datasources/NotionRemoteDataSource.js";
import { ParseNotionBlocksUseCase } from "../../domain/usecases/ParseNotionBlocksUseCase.js";
import { StorageRepositoryImpl } from "./StorageRepositoryImpl.js";

/**
 * NotionRepositoryImpl
 *
 * Orchestrates the full vocab sync pipeline:
 *   NotionRemoteDataSource  →  ParseNotionBlocksUseCase  →  StorageRepositoryImpl
 *
 * What this class does NOT do (separation of concerns):
 *   - Does NOT create the sync timestamp — that is ManualSyncNotionUseCase's job.
 *   - Does NOT read credentials — the caller (use case) supplies token + databaseId.
 *   - Does NOT touch chrome.* directly — delegated entirely to StorageRepositoryImpl.
 *
 * Dependency injection via constructor enables unit testing with mocks.
 */
export class NotionRepositoryImpl {
  /**
   * @param {NotionRemoteDataSource}  dataSource
   * @param {ParseNotionBlocksUseCase} parseUseCase
   * @param {StorageRepositoryImpl}   storageRepo
   */
  constructor(
    dataSource = new NotionRemoteDataSource(),
    parseUseCase = new ParseNotionBlocksUseCase(),
    storageRepo = new StorageRepositoryImpl()
  ) {
    this._dataSource = dataSource;
    this._parseUseCase = parseUseCase;
    this._storageRepo = storageRepo;
  }

  /**
   * Verify credentials without running a full sync.
   * Delegates to NotionRemoteDataSource.testConnection().
   *
   * @param {string} token
   * @param {string} databaseId
   * @returns {Promise<void>}  Throws on failure.
   */
  async testConnection(token, databaseId) {
    await this._dataSource.testConnection(token, databaseId);
  }

  /**
   * Full sync pipeline:
   *
   *   1. Fetch all Notion page objects from the database (paginated).
   *   2. For each page, fetch all block children (paginated).
   *   3. Parse each page's blocks → Record<string, string[]>.
   *   4. Merge results across pages with per-key value deduplication.
   *      (The same vocab key can appear in multiple pages.)
   *   5. Persist the merged vocab map via StorageRepositoryImpl.
   *
   * Returns the merged vocab so the caller can use it immediately without
   * a second storage read.
   *
   * @param {string} token       - Notion API integration token
   * @param {string} databaseId  - Target Notion database ID
   * @returns {Promise<Record<string, string[]>>}
   */
  async syncVocab(token, databaseId) {
    const pages = await this._dataSource.fetchAllPages(token, databaseId);

    const merged = Object.create(null); // prototype-free object for safety

    for (const page of pages) {
      const blocks = await this._dataSource.fetchAllBlockChildren(token, page.id);
      const pageVocab = this._parseUseCase.execute(blocks);
      mergeVocabInto(merged, pageVocab);
    }

    await this._storageRepo.saveVocabCache(merged);

    return merged;
  }
}

// ── module-private helper ─────────────────────────────────────────────────────

/**
 * Merge `source` into `target` in-place.
 *
 * When the same vocab key exists in multiple Notion pages, values from all
 * pages are accumulated into a single array. Duplicates are suppressed so
 * that identical notes from different pages do not appear twice.
 *
 * @param {Record<string, string[]>} target  - accumulator (mutated)
 * @param {Record<string, string[]>} source  - one page's parsed vocab
 */
function mergeVocabInto(target, source) {
  for (const [key, values] of Object.entries(source)) {
    if (!target[key]) {
      target[key] = [];
    }
    for (const v of values) {
      if (!target[key].includes(v)) {
        target[key].push(v);
      }
    }
  }
}
