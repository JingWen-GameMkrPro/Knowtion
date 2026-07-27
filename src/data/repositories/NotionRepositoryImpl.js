import { NotionRemoteDataSource } from "../datasources/NotionRemoteDataSource.js";
import { ParseNotionBlocksUseCase } from "../../domain/usecases/ParseNotionBlocksUseCase.js";
import { StorageRepositoryImpl } from "./StorageRepositoryImpl.js";

/**
 * NotionRepositoryImpl
 *
 * Orchestrates the full vocab sync pipeline:
 *   NotionRemoteDataSource  →  ParseNotionBlocksUseCase  →  StorageRepositoryImpl
 *
 * Each entry in the vocab map is a VocabEntry:
 *   { note: RichTextRun[], example: RichTextRun[]|null }
 * Example sentences are stored per note — no separate example cache.
 */
export class NotionRepositoryImpl {
  constructor(
    dataSource   = new NotionRemoteDataSource(),
    parseUseCase = new ParseNotionBlocksUseCase(),
    storageRepo  = new StorageRepositoryImpl()
  ) {
    this._dataSource   = dataSource;
    this._parseUseCase = parseUseCase;
    this._storageRepo  = storageRepo;
  }

  async testConnection(token, databaseId) {
    await this._dataSource.testConnection(token, databaseId);
  }

  /**
   * Full sync pipeline: fetch → parse → merge → persist.
   *
   * @param {string} token
   * @param {string} databaseId
   * @returns {Promise<Record<string, VocabEntry[]>>}
   */
  async syncVocab(token, databaseId) {
    const pages = await this._dataSource.fetchAllPages(token, databaseId);

    const pagesCache = pages
      .map(p => ({ id: p.id, title: extractPageTitle(p) }))
      .filter(p => p.title !== null);
    await this._storageRepo.savePagesCache(pagesCache);

    const [vocabTypes, sourceTypes] = await Promise.all([
      this._storageRepo.getNotionBlockTypes(),
      this._storageRepo.getNotionSourceTypes(),
    ]);

    const merged = Object.create(null);
    const allUnparsed = [];

    for (const page of pages) {
      const pageTitle = extractPageTitle(page);
      const blocks = await this._dataSource.fetchAllBlockChildren(token, page.id);
      const { vocabMap, unparsedBlocks } = this._parseUseCase.execute(blocks, { vocabTypes, sourceTypes, pageTitle });
      mergeVocabInto(merged, vocabMap);
      if (unparsedBlocks && unparsedBlocks.length > 0) {
        allUnparsed.push(...unparsedBlocks);
      }
    }

    await this._storageRepo.saveVocabCache(merged);
    return { vocabMap: merged, unparsedBlocks: allUnparsed };
  }

  /**
   * Add a new vocabulary block to a specific Notion page.
   *
   * @param {string} token
   * @param {string} pageId
   * @param {string} key
   * @param {string} value
   * @param {string} example
   * @param {string} delimiter
   * @param {string} databaseId
   * @param {string} newPageName
   * @returns {Promise<string>} The page ID (existing or newly created)
   */
  async addVocabBlock(token, pageId, key, value, example, delimiter, databaseId, newPageName) {
    const bulletBlock = {
      object: "block",
      type: "bulleted_list_item",
      bulleted_list_item: {
        rich_text: [
          {
            type: "text",
            text: { content: `${key}${delimiter}${value}` }
          }
        ]
      }
    };

    if (newPageName) {
      const children = [];
      if (example) {
        children.push({
          object: "block",
          type: "paragraph",
          paragraph: { rich_text: [{ type: "text", text: { content: example } }] }
        });
      }
      children.push(bulletBlock);
      const newPage = await this._dataSource.createPage(token, databaseId, newPageName, children);
      return newPage.id;
    }

    let insertAfterBlockId = null;
    let children = [];

    if (example) {
      const blocks = await this._dataSource.fetchAllBlockChildren(token, pageId);
      const existingBlock = blocks.find(b => {
        if (b.type === "paragraph") {
          const text = (b.paragraph.rich_text || []).map(r => r.plain_text).join("");
          return text === example;
        }
        return false;
      });

      if (existingBlock) {
        insertAfterBlockId = existingBlock.id;
      } else {
        children.push({
          object: "block",
          type: "paragraph",
          paragraph: { rich_text: [{ type: "text", text: { content: example } }] }
        });
      }
    }

    children.push(bulletBlock);

    await this._dataSource.appendBlockChildren(token, pageId, children, insertAfterBlockId);
    return pageId;
  }
}

// ── module-private helpers ────────────────────────────────────────────────────

/**
 * Read the database page's title property (the property with type "title").
 * Returns null when the page has no title property or it is empty.
 *
 * @param {object} page  Raw Notion page object
 * @returns {string|null}
 */
function extractPageTitle(page) {
  const properties = page.properties ?? {};
  for (const prop of Object.values(properties)) {
    if (prop.type === "title") {
      const text = (prop.title ?? []).map((t) => t.plain_text ?? "").join("");
      return text || null;
    }
  }
  return null;
}

/**
 * Merge source vocab entries into target in-place.
 * Deduplication is by note content — same note text is never pushed twice
 * even when it appears in multiple pages.
 *
 * @param {Record<string, VocabEntry[]>} target
 * @param {Record<string, VocabEntry[]>} source
 */
function mergeVocabInto(target, source) {
  for (const [key, entries] of Object.entries(source)) {
    if (!target[key]) target[key] = [];
    for (const entry of entries) {
      const noteStr = JSON.stringify(entry.note);
      if (!target[key].some((e) => JSON.stringify(e.note) === noteStr)) {
        target[key].push(entry);
      }
    }
  }
}
