export class Vocab {
  /**
   * @param {string}   key    - Japanese word (e.g. "執拗")
   * @param {string[]} values - Note snippets from Notion bullets
   */
  constructor(key, values = []) {
    this.key = key;
    this.values = [...values];
  }

  /**
   * Append a vocab entry only when its note does not already exist.
   * Deduplication is by note content only — the same note text appearing
   * under a different example sentence is still considered a duplicate.
   *
   * @param {{ note: RichTextRun[], example: RichTextRun[]|null }} entry
   */
  addValue(entry) {
    if (!entry) return;
    const noteStr = JSON.stringify(entry.note);
    if (!this.values.some((v) => JSON.stringify(v.note) === noteStr)) {
      this.values.push(entry);
    }
  }
}
