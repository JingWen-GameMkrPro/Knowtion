import { StorageRepositoryImpl } from "../../data/repositories/StorageRepositoryImpl.js";
import { NotionRepositoryImpl } from "../../data/repositories/NotionRepositoryImpl.js";
import { SaveVocabUseCase } from "../../domain/usecases/SaveVocabUseCase.js";

const storageRepo = new StorageRepositoryImpl();
const notionRepo = new NotionRepositoryImpl();
const saveVocabUseCase = new SaveVocabUseCase(notionRepo, storageRepo);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "GET_PAGES") {
    Promise.all([
      storageRepo.getPagesCache(),
      storageRepo.getLastSelectedPageId()
    ])
      .then(([pages, lastSelectedPageId]) => {
        sendResponse({ success: true, pages, lastSelectedPageId });
      })
      .catch(error => {
        sendResponse({ success: false, error: error.message });
      });
    
    return true; // Indicates asynchronous response
  }

  if (message.type === "SAVE_VOCAB") {
    const { pageId, key, value, example, newPageName } = message;
    
    saveVocabUseCase.execute(pageId, key, value, example, newPageName)
      .then(() => {
        sendResponse({ success: true });
        chrome.tabs.query({}, (tabs) => {
          tabs.forEach(tab => {
            chrome.tabs.sendMessage(tab.id, { type: "SYNC_COMPLETED" }).catch(() => {});
          });
        });
      })
      .catch(error => {
        sendResponse({ success: false, error: error.message });
      });

    return true; // Indicates asynchronous response
  }
});
