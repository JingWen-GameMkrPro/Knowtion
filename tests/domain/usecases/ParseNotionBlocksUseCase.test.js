import { ParseNotionBlocksUseCase } from "../../../src/domain/usecases/ParseNotionBlocksUseCase.js";

// ------------------------------------------------------------------ helpers

function bullet(text) {
  return {
    type: "bulleted_list_item",
    bulleted_list_item: { rich_text: [{ plain_text: text }] },
  };
}

function paragraph(text) {
  return {
    type: "paragraph",
    paragraph: { rich_text: [{ plain_text: text }] },
  };
}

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

function richSpan(text, annotations = {}) {
  return {
    plain_text: text,
    annotations: {
      bold: false, italic: false, underline: false,
      strikethrough: false, code: false, color: "default",
      ...annotations,
    },
  };
}

function runsText(runs) {
  return runs.map((r) => r.text).join("");
}

// VocabEntry[] → string[] (note text only, for equality checks)
function valueTexts(vocabMap, key) {
  return vocabMap[key].map((e) => runsText(e.note));
}

const useCase = new ParseNotionBlocksUseCase();

// ------------------------------------------------------------------ suite
describe("ParseNotionBlocksUseCase", () => {
  // ── baseline ──────────────────────────────────────────────────────────
  describe("baseline – single bullet", () => {
    test("produces a one-element values array for a single bullet", () => {
      const { vocabMap } = useCase.execute([bullet("執拗：頑固、執拗。しつよう。")]);
      expect(valueTexts(vocabMap, "執拗")).toEqual(["頑固、執拗。しつよう。"]);
    });

    test("trims whitespace around key and value", () => {
      const { vocabMap } = useCase.execute([bullet("  執拗 ：  頑固。  ")]);
      expect(valueTexts(vocabMap, "執拗")).toEqual(["頑固。"]);
    });
  });

  // ── CORE: duplicate key aggregation ──────────────────────────────────
  describe("duplicate key aggregation (critical correctness requirement)", () => {
    test("two bullets with the same key → values array has 2 distinct elements", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。しつよう。"),
        bullet("執拗：小說中出現的特殊語感。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(vocabMap["執拗"]).toHaveLength(2);
      expect(valueTexts(vocabMap, "執拗")).toContain("頑固、執拗。しつよう。");
      expect(valueTexts(vocabMap, "執拗")).toContain("小說中出現的特殊語感。");
    });

    test("three bullets with the same key → values array has 3 elements", () => {
      const blocks = [
        bullet("気：気持ち、元気。"),
        bullet("気：〜な気がする（感覚）。"),
        bullet("気：気をつける（注意）。"),
      ];
      const { vocabMap } = useCase.execute(blocks);
      expect(vocabMap["気"]).toHaveLength(3);
    });

    test("insertion order is preserved (first occurrence first)", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。しつよう。"),
        bullet("執拗：小說中出現的特殊語感。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(runsText(vocabMap["執拗"][0].note)).toBe("頑固、執拗。しつよう。");
      expect(runsText(vocabMap["執拗"][1].note)).toBe("小說中出現的特殊語感。");
    });

    test("duplicate value in same key → deduplication, NOT double-push", () => {
      const blocks = [
        bullet("執拗：頑固、執拗。しつよう。"),
        bullet("執拗：頑固、執拗。しつよう。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(vocabMap["執拗"]).toHaveLength(1);
      expect(valueTexts(vocabMap, "執拗")).toEqual(["頑固、執拗。しつよう。"]);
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
      const { vocabMap } = useCase.execute(blocks);

      expect(Object.keys(vocabMap)).toHaveLength(3);
      expect(vocabMap["執拗"]).toHaveLength(2);
      expect(vocabMap["辛抱"]).toHaveLength(2);
      expect(vocabMap["律儀"]).toHaveLength(1);
    });
  });

  // ── delimiter variants ────────────────────────────────────────────────
  describe("delimiter variants (from APP_CONFIG.parser.delimiters)", () => {
    test("full-width colon '：' is recognised", () => {
      const { vocabMap } = useCase.execute([bullet("辛抱：我慢する。")]);
      expect(valueTexts(vocabMap, "辛抱")).toEqual(["我慢する。"]);
    });

    test("half-width colon ':' is recognised", () => {
      const { vocabMap } = useCase.execute([bullet("辛抱: 我慢する。")]);
      expect(valueTexts(vocabMap, "辛抱")).toEqual(["我慢する。"]);
    });

    test("' - ' (space-dash-space) is recognised", () => {
      const { vocabMap } = useCase.execute([bullet("辛抱 - 我慢する。")]);
      expect(valueTexts(vocabMap, "辛抱")).toEqual(["我慢する。"]);
    });
  });

  // ── filtering ─────────────────────────────────────────────────────────
  describe("non-bullet block filtering", () => {
    test("heading blocks are silently ignored", () => {
      const blocks = [
        { type: "heading_2", heading_2: { rich_text: [{ plain_text: "Chapter 1" }] } },
        bullet("執拗：頑固。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(Object.keys(vocabMap)).toHaveLength(1);
      expect(valueTexts(vocabMap, "執拗")).toEqual(["頑固。"]);
    });

    test("bullets without a recognised delimiter are skipped", () => {
      const blocks = [bullet("これはただのメモです"), bullet("執拗：頑固。")];
      const { vocabMap } = useCase.execute(blocks);
      expect(Object.keys(vocabMap)).toHaveLength(1);
    });

    test("bullet with empty key (delimiter at position 0) is skipped", () => {
      const { vocabMap } = useCase.execute([bullet("：値だけある")]);
      expect(Object.keys(vocabMap)).toHaveLength(0);
    });

    test("bullet with empty value is skipped", () => {
      const { vocabMap } = useCase.execute([bullet("キー：")]);
      expect(Object.keys(vocabMap)).toHaveLength(0);
    });

    test("empty block array returns empty record", () => {
      const { vocabMap } = useCase.execute([]);
      expect(vocabMap).toEqual({});
    });
  });

  // ── rich_text multi-span ──────────────────────────────────────────────
  describe("multi-span rich_text (Notion styling splits)", () => {
    test("concatenates spans before parsing", () => {
      const block = bulletMultiSpan("執拗", "：頑固、執拗。しつよう。");
      const { vocabMap } = useCase.execute([block]);
      expect(valueTexts(vocabMap, "執拗")).toEqual(["頑固、執拗。しつよう。"]);
    });
  });

  // ── rich text annotation preservation ────────────────────────────────
  describe("rich text annotations", () => {
    test("bold annotation is preserved in the run", () => {
      const block = bulletMultiSpan(richSpan("語義："), richSpan("重要！", { bold: true }));
      const { vocabMap } = useCase.execute([block]);
      expect(vocabMap["語義"][0].note[0].text).toBe("重要！");
      expect(vocabMap["語義"][0].note[0].bold).toBe(true);
    });

    test("color annotation is preserved in the run", () => {
      const block = bulletMultiSpan(richSpan("語義："), richSpan("赤い文字", { color: "red" }));
      const { vocabMap } = useCase.execute([block]);
      expect(vocabMap["語義"][0].note[0].color).toBe("red");
    });

    test("multiple annotated spans produce multiple runs", () => {
      const block = bulletMultiSpan(
        richSpan("語義："),
        richSpan("通常テキスト"),
        richSpan("太字部分", { bold: true }),
      );
      const { vocabMap } = useCase.execute([block]);
      expect(vocabMap["語義"][0].note).toHaveLength(2);
      expect(vocabMap["語義"][0].note[1].bold).toBe(true);
    });

    test("delimiter inside a styled span is correctly split", () => {
      const block = bulletMultiSpan(richSpan("執拗", { bold: true }), richSpan("：頑固。"));
      const { vocabMap } = useCase.execute([block]);
      expect(valueTexts(vocabMap, "執拗")).toEqual(["頑固。"]);
    });
  });

  // ── example sentence detection ────────────────────────────────────────
  describe("example sentence detection", () => {
    test("paragraph without delimiter becomes example for following bullets", () => {
      const blocks = [
        paragraph("彼女は執拗に彼を追いかけた。"),
        bullet("執拗：頑固、しつよう。"),
        bullet("追いかける：追う、おいかける。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(runsText(vocabMap["執拗"][0].example)).toBe("彼女は執拗に彼を追いかけた。");
      expect(runsText(vocabMap["追いかける"][0].example)).toBe("彼女は執拗に彼を追いかけた。");
    });

    test("each vocab entry carries its own example", () => {
      const blocks = [
        paragraph("彼女は執拗に追いかけた。"),
        bullet("執拗：頑固。"),
        paragraph("彼は律儀で辛抱強い。"),
        bullet("律儀：誠実。"),
        bullet("辛抱：我慢。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(runsText(vocabMap["執拗"][0].example)).toBe("彼女は執拗に追いかけた。");
      expect(runsText(vocabMap["律儀"][0].example)).toBe("彼は律儀で辛抱強い。");
      expect(runsText(vocabMap["辛抱"][0].example)).toBe("彼は律儀で辛抱強い。");
    });

    test("each note for the same key carries its own example", () => {
      const blocks = [
        paragraph("最初の例文。執拗に。"),
        bullet("執拗：最初の定義。"),
        paragraph("二番目の例文。執拗に。"),
        bullet("執拗：二番目の定義。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(runsText(vocabMap["執拗"][0].example)).toBe("最初の例文。執拗に。");
      expect(runsText(vocabMap["執拗"][1].example)).toBe("二番目の例文。執拗に。");
    });

    test("unsupported block type resets example context", () => {
      const blocks = [
        paragraph("この文章は例句。"),
        { type: "heading_2", heading_2: { rich_text: [{ plain_text: "Chapter" }] } },
        bullet("執拗：頑固。"),
      ];
      const { vocabMap } = useCase.execute(blocks);

      expect(vocabMap["執拗"][0].example).toBeNull();
    });

    test("bullet without preceding paragraph has null example", () => {
      const { vocabMap } = useCase.execute([bullet("執拗：頑固。")]);
      expect(vocabMap["執拗"][0].example).toBeNull();
    });
  });

  // ── page title source label ────────────────────────────────────────────
  describe("page title source label", () => {
    test("appends the page title as a trailing gray run when provided", () => {
      const blocks = [
        paragraph("彼女は執拗に追いかけた。"),
        bullet("執拗：頑固。"),
      ];
      const { vocabMap } = useCase.execute(blocks, { pageTitle: "小説ノート" });
      const example = vocabMap["執拗"][0].example;

      expect(runsText(example)).toBe("彼女は執拗に追いかけた。 （小説ノート）");
      expect(example[example.length - 1].color).toBe("gray");
    });

    test("does not append a label when pageTitle is omitted", () => {
      const blocks = [
        paragraph("彼女は執拗に追いかけた。"),
        bullet("執拗：頑固。"),
      ];
      const { vocabMap } = useCase.execute(blocks);
      expect(runsText(vocabMap["執拗"][0].example)).toBe("彼女は執拗に追いかけた。");
    });
  });
});
