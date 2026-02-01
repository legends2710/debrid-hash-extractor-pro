// Debrid Hash Extractor - Background Service Worker

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    console.log('Debrid Hash Extractor Pro installed');
    chrome.storage.local.set({ 
      extractedHashes: [],
      pageDelay: 3000
    });
  } else if (details.reason === 'update') {
    console.log('Debrid Hash Extractor Pro updated to version', chrome.runtime.getManifest().version);
  }
});

// Handle extension icon click
chrome.action.onClicked.addListener((tab) => {
  if (!tab.url.includes('debridmediamanager.com')) {
    chrome.tabs.create({ 
      url: 'https://debridmediamanager.com/library' 
    });
  }
});

// Listen for messages from content script or popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'getVersion') {
    sendResponse({ version: chrome.runtime.getManifest().version });
  }
  return true;
});
