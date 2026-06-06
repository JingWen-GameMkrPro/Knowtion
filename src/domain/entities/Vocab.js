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
   * Append a note value only when it does not already exist.
   * Uses JSON serialisation for equality so both string and RichTextRun[]
   * values are deduplicated correctly.
   * @param {string|RichTextRun[]} value
   */
  addValue(value) {
    if (value === null || value === undefined) return;
    const serialized = JSON.stringify(value);
    if (!this.values.some((v) => JSON.stringify(v) === serialized)) {
      this.values.push(value);
    }
  }
}
