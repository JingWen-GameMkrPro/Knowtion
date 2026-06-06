# 📝 PROJECT_SPEC.md：個人日文詞彙高亮 Chrome 插件開發規範 (Ultimate Complete Version)

本文件為本專案的唯一核心真理來源（Single Source of Truth），全面涵蓋業務需求、安全防護、核心邊界演算法、全域客製化配置與 Clean Architecture（乾淨架構）開發規範。

---

# 一、專案概述 (Project Overview)

本專案旨在開發一個 Chrome 瀏覽器插件（Manifest V3），與使用者的個人 Notion Database（資料庫）同步。

插件會根據使用者的手動指令，查詢該 Database 底下的所有 Pages（頁面），並深入解析每個 Page 內文以「項目符號（Bullet）」記錄的日文詞彙與詳細筆記。

當使用者瀏覽網頁時，插件會自動高亮（Highlight）網頁中出現的已學詞彙。當滑鼠懸停（Hover）在該詞彙上時，會彈出（Tooltip）顯示來自 Notion 的詳細筆記資訊，協助使用者在真實語境中進行高效的「間歇式複習（Incremental Review）」。

---

# 二、全域客製化設定 (Global Configuration)

為了提高系統的靈活性與可維護性，所有非使用者在 UI 填寫的預設參數與客製化樣式屬性，必須集中管理於 `src/config.js` 中。

此檔案為純配置物件，允許被專案各層級安全地 import。

## 核心配置 Schema 參考

```js
export const APP_CONFIG = {
  sync: {
    maxPagesPerQuery: 100,
  },

  parser: {
    delimiters: ["：", " - ", ":"],
  },

  styles: {
    highlightClassName: "notion-vocab-highlight",

    highlightInlineStyle:
      "background-color: #fef08a; border-bottom: 2px solid #eab308; cursor: help;",

    tooltipDelayMs: 200,
  },

  performance: {
    debounceDelayMs: 300,
  },
};
```

---

# 三、安全防護與自動填入機制 (Security & Auto-Fill)

## 1. 持久化儲存與重開自動填入 (Persistence & Auto-Fill)

### 自動記憶

當使用者在 Popup 介面輸入 Token 與 Database ID 並點擊儲存（或測試連線成功）後，插件必須將其寫入 `chrome.storage.local`。

### 生命週期管理

儲存在 `chrome.storage` 的資料不會因為瀏覽器關閉、電腦重啟或插件更新而消失。

### 自動填入（Auto-Fill）

每次使用者重新開啟 Chrome 並點擊插件 Popup 圖示時，表現層（Popup UI）的初始化腳本必須主動呼叫 Storage 讀取儲存的 Token 與 Database ID，並自動填入輸入框中。

---

## 2. 沙盒隔離與安全性 (Sandbox Security)

### 防範網頁竊取（XSS Protection）

敏感資訊嚴禁儲存在：

- `localStorage`
- `sessionStorage`

必須使用：

- `chrome.storage.local`

### 權限隔離（Principle of Least Privilege）

Content Script：

- 嚴禁讀取 Token
- 嚴禁傳遞 Token
- 嚴禁呼叫 Notion API

只有：

- Popup
- Background Service Worker

可以存取 Token。

---

# 四、技術棧 (Tech Stack)

- Chrome Extension Manifest V3
- HTML
- Tailwind CSS
- Vanilla JavaScript
- Background Service Worker
- Content Scripts
- Notion API

---

# 五、核心功能需求與業務邏輯

## 1. 嚴格的手動同步機制與時間戳記

### 非必要絕不重新拉取

插件不進行背景自動同步。

只有使用者手動點擊：

```text
立即同步
```

才允許呼叫 Notion API。

### 上次更新時間顯示

同步成功後：

- 產生時間戳記
- 寫入 `chrome.storage.local`

Popup 必須顯示：

```text
上次更新時間：YYYY-MM-DD HH:MM:SS
```

若未同步過：

```text
尚未進行同步
```

---

## 2. Notion Database 遍歷與筆記解析規範

### 步驟一：查詢資料庫

```http
POST /v1/databases/{database_id}/query
```

必須支援：

- `has_more`
- `next_cursor`

完整 Pagination。

---

### 步驟二：遍歷 Page 內容

```http
GET /v1/blocks/{page_id}/children
```

只解析：

```text
bulleted_list_item
```

忽略：

- heading
- paragraph
- empty block
- database properties

---

### 步驟三：Key-Value 分割

Delimiter 來自：

```js
APP_CONFIG.parser.delimiters;
```

格式：

```text
執拗：頑固、執拗。しつよう。
```

其中：

- Key：`執拗`
- Value：`頑固、執拗。しつよう。`

---

## 3. 核心演算法與邊界條件

### 長字串優先原則（Greedy Match First）

字典需先：

```js
sort((a, b) => b.length - a.length);
```

例如：

- `気`
- `気がする`

文章：

```text
気がする
```

必須優先匹配：

```text
気がする
```

避免被拆成：

```text
気
```

---

### 子字串嵌套（Substring Nesting）

例如：

文章：

```text
やる気がする
```

字典：

- `やる気`
- `気がする`

需允許：

- HTML 巢狀高亮
- Tooltip 正確 hover
- z-index 正確堆疊

---

### 相同 Key 多重定義（Duplicate Keys）

資料結構：

```ts
Record<string, string[]>;
```

例如：

```json
{
  "執拗": ["頑固、執拗。しつよう。", "小說中出現的特殊語感。"]
}
```

Tooltip 必須分區塊渲染。

---

## 4. 快取與效能機制

### 本地快取

儲存：

- vocab dictionary
- sync timestamp

於：

```text
chrome.storage.local
```

---

### 動態網頁支援

Content Script 必須：

- 使用 `MutationObserver`
- Debounce
- Memoization

支援 SPA。

---

## 5. Popup UI

必須提供：

- Token 輸入框
- Database ID 輸入框
- 測試連線按鈕
- 立即同步按鈕
- 上次更新時間
- 高亮開關 Toggle

---

# 六、乾淨架構規範 (Clean Architecture)

## 1. 專案結構

```text
src/
├── config.js
├── domain/
│   ├── entities/
│   └── usecases/
├── data/
│   ├── repositories/
│   └── datasources/
└── presentation/
    ├── popup/
    ├── background/
    └── content/
```

---

## 2. 依賴規則

只能：

```text
Presentation → Data → Domain
```

不可反向依賴。

---

## 3. Domain 純粹性

Domain 層禁止：

- fetch
- chrome.storage
- document
- window

---

## 4. 時間戳記規則

時間戳記必須於：

```text
ManualSyncNotionUseCase
```

中建立。

---

## 5. Vocab Entity 範例

```js
export class Vocab {
  constructor(key, values = []) {
    this.key = key;
    this.values = values;
  }

  addValue(value) {
    if (!this.values.includes(value)) {
      this.values.push(value);
    }
  }
}
```

---

## 6. Tooltip UI 規範

```html
<div
  class="notion-tooltip-container bg-white shadow-xl rounded-lg p-3 border border-gray-200 max-w-sm z-[999999]"
>
  <div class="flex flex-col divide-y divide-gray-100">
    <div class="py-2 text-sm text-gray-800">筆記內容一：しつよう...</div>

    <div class="py-2 text-sm text-gray-800">筆記內容二：小說中的特殊語感...</div>
  </div>
</div>
```

---

# 七、開發範疇限制 (Out of Scope)

## 單向同步

第一階段只做：

```text
Notion → Chrome Highlight
```

不做：

```text
Chrome → Notion
```

---

## 零外部伺服器

所有敏感資訊：

- 僅存在 chrome.storage.local
- 不得上傳第三方伺服器
- 不建立後端 API
