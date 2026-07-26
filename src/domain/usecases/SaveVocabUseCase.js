import { APP_CONFIG } from "../../config.js";

/**
 * SaveVocabUseCase
 *
 * Coordinates saving a new vocabulary entry to a specific Notion page.
 */
export class SaveVocabUseCase {
  constructor(notionRepo, storageRepo) {
    this._notionRepo = notionRepo;
    this._storageRepo = storageRepo;
  }

  /**
   * Executes the use case.
   *
   * @param {string} pageId
   * @param {string} key
   * @param {string} value
   * @param {string} example
   * @param {string} newPageName
   * @returns {Promise<void>}
   */
  async execute(pageId, key, value, example, newPageName) {
    if ((!pageId && !newPageName) || !key || !value) {
      throw new Error("Missing required parameters: pageId/newPageName, key, or value");
    }

    const { token, databaseId } = await this._storageRepo.getCredentials();
    if (!token || !databaseId) {
      throw new Error("Notion API token or database ID is not configured.");
    }

    const delimiter = APP_CONFIG.parser.delimiters[0] || "：";

    const finalPageId = await this._notionRepo.addVocabBlock(token, pageId, key, value, example, delimiter, databaseId, newPageName);
    
    await this._storageRepo.saveLastSelectedPageId(finalPageId);

    const vocabMap = await this._storageRepo.getVocabCache() || {};
    if (!vocabMap[key]) vocabMap[key] = [];
    
    const noteRun = [{ type: "text", plain_text: value }];
    const exampleRun = example ? [{ type: "text", plain_text: example }] : null;
    
    const noteStr = JSON.stringify(noteRun);
    if (!vocabMap[key].some((e) => JSON.stringify(e.note) === noteStr)) {
      vocabMap[key].push({
        note: noteRun,
        example: exampleRun
      });
      await this._storageRepo.saveVocabCache(vocabMap);
    }
  }
}
