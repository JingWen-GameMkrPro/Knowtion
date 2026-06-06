export const APP_CONFIG = {
  sync: {
    maxPagesPerQuery: 100,
  },

  parser: {
    delimiters: ["：", " - ", ":"],
  },

  styles: {
    highlightClassName: "notion-vocab-highlight",

    highlightColor: "#fef08a",
    tooltipBgColor: "#000000",

    tooltipDelayMs: 200,

    exampleSentenceEnabled: true,
  },

  performance: {
    debounceDelayMs: 300,
  },

  notionBlockTypes: {
    types: ["bulleted_list_item", "numbered_list_item"],
  },

  notionBlockSourceTypes: {
    types: ["paragraph"],
  },
};
