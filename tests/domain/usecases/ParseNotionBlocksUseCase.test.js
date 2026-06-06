import { ParseNotionBlocksUseCase } from "../../../src/domain/usecases/ParseNotionBlocksUseCase.js";

// ------------------------------------------------------------------ helpers

/** Build a minimal bulleted_list_item block that mirrors the Notion API shape. */
function bullet(text) {
  return {
    type: "bulleted_list_item",
    bulleted_list_item: {
      rich_text: [{ plain_text: text }],
    },
  };
}

/** Build a multi-span rich_text block (Notion splits styled runs). */
function bulletMultiSpan(...spans) {
  return {
    type: "bulleted_list_item",
    bulleted_list_item: {
      rich_text: spans.map((s) =>
        typeof s === "string" ? { plain_text: s } : s
      ),
    },
  };
}

/**
 * Build a Notion rich_text span object with full annotations.
 * @param {string} text
 * @param {Partial<Annotations>} annotations
 */
function richSpan(text, annotations = {}) {
  return {
    plain_text: text,
    annotations: {
      bold: false,
      italic: false,
      underline: false,
      strikethrough: false,
      code: false,
      color: "default",
      ...annotations,
    },
  };
}

/** Flatten a RichTextRun[] back to plain text (for structural assertions). */
function runsText(runs) {
  return runs.map((r) => r.text).join("");
}

/**
 * Return all value notes for a key as plain text strings.
 * Lets existing tests stay readable without restructuring every assertion.
 */
function valueTexts(result, key) {
  return result[key].map(runsText);
}

const useCase = new ParseNotionBlocksUseCase();

// ------------------------------------------------------------------ suite
describe("ParseNotionBlocksUseCase", () => {
  // ── baseline ──────────────────────────────────────────────────────────
  describe("baseline – single bullet", () => {
    test("produces a one-element values array for a single bullet", () => {
      const result = useCase.execute([bullet("執拗：頑固、執拗。しつよう。")]);
      expect(valueTexts(result, "執拗")).toEqual(["頑固、執拗。しつよう。"]);
    });

    test("trims whitespace around key and value", () => {
      const result = useCase.execute([bullet("  執拗 ：  頑固。  ")]);
      expect(valueTexts(result, "執拗")).toEqual(["頑固。"]);
    });
  });

  // ── CORE: duplicate key aggregation ──────────────────────────────────
  describe("duplicate key aggregation (critical correctness requirement)", () => {
    test("two bullets with the same key → values array has 2 distinct elements", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。しつよう。"),
        bullet("執拗：小說中出現的特殊語感。"),
      ];
      const result = useCase.execute(blocks);

      expect(result["執拗"]).toHaveLength(2);
      expect(valueTexts(result, "執拗")).toContain("頑固、執拗。しつよう。");
      expect(valueTexts(result, "執拗")).toContain("小說中出現的特殊語感。");
    });

    test("three bullets with the same key → values array has 3 elements", () => {
      const blocks = [
        bullet("気：気持ち、元気。"),
        bullet("気：〜な気がする（感覚）。"),
        bullet("気：気をつける（注意）。"),
      ];
      const result = useCase.execute(blocks);

      expect(result["気"]).toHaveLength(3);
    });

    test("insertion order is preserved (first occurrence first)", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。しつよう。"),
        bullet("執拗：小說中出現的特殊語感。"),
      ];
      const result = useCase.execute(blocks);

      expect(runsText(result["執拗"][0])).toBe("頑固、執拗。しつよう。");
      expect(runsText(result["執拗"][1])).toBe("小說中出現的特殊語感。");
    });

    test("duplicate value in same key → deduplication, NOT double-push", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。しつよう。"),
        bullet("執拗：頑固、執拗。しつよう。"), // exact same value
      ];
      const result = useCase.execute(blocks);

      expect(result["執拗"]).toHaveLength(1);
      expect(valueTexts(result, "執拗")).toEqual(["頑固、執拗。しつよう。"]);
    });
  });

  // ── mixed scenario ────────────────────────────────────────────────────
  describe("mixed scenario – some keys repeat, others do not", () => {
    test("returns correct Record shape and correct lengths for all keys", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。"),
        bullet("辛抱：忍耐、辛抱。"),
        bullet("執拗：小說中的特殊語感。"),
        bullet("律儀：誠実で義理堅い。"),
        bullet("辛抱：辛抱強い（忍耐力が強い）。"),
      ];
      const result = useCase.execute(blocks);

      expect(Object.keys(result)).toHaveLength(3);
      expect(result["執拗"]).toHaveLength(2);
      expect(result["辛抱"]).toHaveLength(2);
      expect(result["律儀"]).toHaveLength(1);
    });
  });

  // ── delimiter variants ────────────────────────────────────────────────
  describe("delimiter variants (from APP_CONFIG.parser.delimiters)", () => {
    test("full-width colon '：' is recognised", () => {
      const result = useCase.execute([bullet("辛抱：我慢する。")]);
      expect(valueTexts(result, "辛抱")).toEqual(["我慢する。"]);
    });

    test("half-width colon ':' is recognised", () => {
      const result = useCase.execute([bullet("辛抱: 我慢する。")]);
      expect(valueTexts(result, "辛抱")).toEqual(["我慢する。"]);
    });

    test("' - ' (space-dash-space) is recognised", () => {
      const result = useCase.execute([bullet("辛抱 - 我慢する。")]);
      expect(valueTexts(result, "辛抱")).toEqual(["我慢する。"]);
    });
  });

  // ── filtering ─────────────────────────────────────────────────────────
  describe("non-bullet block filtering", () => {
    test("heading blocks are silently ignored", () => {
      const blocks = [
        { type: "heading_2", heading_2: { rich_text: [{ plain_text: "Chapter 1" }] } },
        bullet("執拗：頑固。"),
      ];
      const result = useCase.execute(blocks);

      expect(Object.keys(result)).toHaveLength(1);
      expect(valueTexts(result, "執拗")).toEqual(["頑固。"]);
    });

    test("bullets without a recognised delimiter are skipped", () => {
      const blocks = [
        bullet("これはただのメモです"),
        bullet("執拗：頑固。"),
      ];
      const result = useCase.execute(blocks);

      expect(Object.keys(result)).toHaveLength(1);
    });

    test("bullet with empty key (delimiter at position 0) is skipped", () => {
      const result = useCase.execute([bullet("：値だけある")]);
      expect(Object.keys(result)).toHaveLength(0);
    });

    test("bullet with empty value is skipped", () => {
      const result = useCase.execute([bullet("キー：")]);
      expect(Object.keys(result)).toHaveLength(0);
    });

    test("empty block array returns empty record", () => {
      const result = useCase.execute([]);
      expect(result).toEqual({});
    });
  });

  // ── rich_text multi-span ──────────────────────────────────────────────
  describe("multi-span rich_text (Notion styling splits)", () => {
    test("concatenates spans before parsing", () => {
      const block = bulletMultiSpan("執拗", "：頑固、執拗。しつよう。");
      const result = useCase.execute([block]);

      expect(valueTexts(result, "執拗")).toEqual(["頑固、執拗。しつよう。"]);
    });
  });

  // ── rich text annotation preservation ────────────────────────────────
  describe("rich text annotations", () => {
    test("bold annotation is preserved in the run", () => {
      const block = bulletMultiSpan(
        richSpan("語義："),
        richSpan("重要！", { bold: true }),
      );
      const result = useCase.execute([block]);

      expect(result["語義"][0]).toHaveLength(1);
      expect(result["語義"][0][0].text).toBe("重要！");
      expect(result["語義"][0][0].bold).toBe(true);
    });

    test("color annotation is preserved in the run", () => {
      const block = bulletMultiSpan(
        richSpan("語義："),
        richSpan("赤い文字", { color: "red" }),
      );
      const result = useCase.execute([block]);

      expect(result["語義"][0][0].color).toBe("red");
    });

    test("multiple annotated spans produce multiple runs", () => {
      const block = bulletMultiSpan(
        richSpan("語義："),
        richSpan("通常テキスト"),
        richSpan("太字部分", { bold: true }),
      );
      const result = useCase.execute([block]);

      expect(result["語義"][0]).toHaveLength(2);
      expect(result["語義"][0][0].text).toBe("通常テキスト");
      expect(result["語義"][0][0].bold).toBe(false);
      expect(result["語義"][0][1].text).toBe("太字部分");
      expect(result["語義"][0][1].bold).toBe(true);
    });

    test("delimiter inside a styled span is correctly split", () => {
      // Key is bold, delimiter and value are in the same span
      const block = bulletMultiSpan(
        richSpan("執拗", { bold: true }),
        richSpan("：頑固。"),
      );
      const result = useCase.execute([block]);

      expect(result["執拗"]).toBeDefined();
      expect(valueTexts(result, "執拗")).toEqual(["頑固。"]);
    });
  });
});
