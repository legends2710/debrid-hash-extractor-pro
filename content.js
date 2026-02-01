// Debrid Media Manager Hash Extractor - Content Script (FIXED VERSION)
// Handles extraction from current page with improved detection

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'extractHashes') {
    // Handle async extraction
    extractHashesFromPage().then(hashes => {
      const pageInfo = getPageInfo();
      sendResponse({ 
        success: true,
        hashes, 
        page: pageInfo.current,
        totalPages: pageInfo.total,
        hasNext: pageInfo.hasNext
      });
    }).catch(error => {
      sendResponse({ 
        success: false, 
        error: error.message 
      });
    });
    return true; // Keep message channel open for async response
  } else if (request.action === 'getPaginationInfo') {
    try {
      const pageInfo = getPageInfo();
      sendResponse({ 
        success: true, 
        ...pageInfo 
      });
    } catch (error) {
      sendResponse({ 
        success: false, 
        error: error.message 
      });
    }
    return true;
  }

  return true;
});

/**
 * Extract torrent hashes from the current page
 * Scrolls through the page to force virtualized list items to render,
 * then collects all hashes found in each scroll position.
 */
async function extractHashesFromPage() {
  const hashMap = new Map();

  console.log('[DMM Extractor] Starting comprehensive extraction...');

  // Find the scrollable container - DMM uses a scrollable list
  const scrollContainer = findScrollContainer();

  if (scrollContainer) {
    // Scroll through the entire container to force all virtualized items to render
    await scrollAndCollect(scrollContainer, hashMap);
  } else {
    // Fallback: scroll the window itself
    await scrollAndCollect(document.documentElement, hashMap);
  }

  // One final collection from current DOM state
  collectHashesFromDOM(hashMap);

  console.log('[DMM Extractor] Extraction complete in', hashMap.size, 'total unique hashes');

  return Array.from(hashMap.values());
}

/**
 * Find the main scrollable container on the DMM page
 */
function findScrollContainer() {
  // Look for common scrollable list containers
  const candidates = document.querySelectorAll('div, main, section');
  for (const el of candidates) {
    if (el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 200) {
      const style = window.getComputedStyle(el);
      const overflow = style.overflowY;
      if (overflow === 'auto' || overflow === 'scroll') {
        console.log('[DMM Extractor] Found scroll container:', el.tagName, el.className?.substring(0, 60));
        return el;
      }
    }
  }
  return null;
}

/**
 * Scroll through a container incrementally, collecting hashes at each position
 */
async function scrollAndCollect(container, hashMap) {
  const scrollStep = Math.floor(container.clientHeight * 0.8);
  const maxScroll = container.scrollHeight;
  let currentScroll = 0;

  // Start from top
  container.scrollTop = 0;
  await pause(300);
  collectHashesFromDOM(hashMap);

  while (currentScroll < maxScroll) {
    currentScroll += scrollStep;
    container.scrollTop = currentScroll;
    await pause(200); // Wait for virtualized items to render
    collectHashesFromDOM(hashMap);

    // Safety: if we've been scrolling a very long time
    if (currentScroll > 500000) break;
  }

  // Scroll back to top
  container.scrollTop = 0;
  console.log('[DMM Extractor] Scroll collection done, found', hashMap.size, 'hashes so far');
}

function pause(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * Collect all hashes currently visible in the DOM
 */
function collectHashesFromDOM(hashMap) {
  // Strategy 1: Links with hash= parameter
  document.querySelectorAll('a[href*="hash="]').forEach(link => {
    const match = link.href.match(/hash=([a-f0-9]{40})/i);
    if (match) addHashFromElement(hashMap, match[1], link);
  });

  // Strategy 2: Links with /torrent/ paths containing hashes
  document.querySelectorAll('a[href*="/torrent/"]').forEach(link => {
    const match = link.href.match(/\/torrent\/([a-f0-9]{40})/i);
    if (match) addHashFromElement(hashMap, match[1], link);
  });

  // Strategy 3: Any link whose href contains a 40-char hex string
  document.querySelectorAll('a[href]').forEach(link => {
    const match = link.href.match(/[/=]([a-f0-9]{40})(?:[/&#?]|$)/i);
    if (match) addHashFromElement(hashMap, match[1], link);
  });

  // Strategy 4: Data attributes
  document.querySelectorAll('[data-hash], [data-id], [data-torrent]').forEach(el => {
    const val = el.getAttribute('data-hash') || el.getAttribute('data-id') || el.getAttribute('data-torrent');
    if (val && /^[a-f0-9]{40}$/i.test(val)) {
      addHashFromElement(hashMap, val, el);
    }
  });

  // Strategy 5: Text content - find 40-char hex strings in visible text nodes
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
  let node;
  while (node = walker.nextNode()) {
    const matches = node.textContent.matchAll(/\b([a-f0-9]{40})\b/gi);
    for (const m of matches) {
      const hash = m[1].toLowerCase();
      if (!hashMap.has(hash)) {
        const parent = node.parentElement;
        if (parent && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName)) {
          addHashFromElement(hashMap, m[1], parent);
        }
      }
    }
  }
}

/**
 * Add a hash to the map with metadata extracted from its DOM context
 */
function addHashFromElement(hashMap, rawHash, element) {
  const hash = rawHash.toLowerCase();
  if (hashMap.has(hash)) return;

  const row = element.closest('tr') ||
              element.closest('div[class*="row"]') ||
              element.closest('div[class*="item"]') ||
              element.closest('div[class*="card"]') ||
              element.closest('li') ||
              element.closest('div');

  let filename = 'N/A', status = 'Unknown', size = 'N/A';

  if (row) {
    // Filename
    const titleEl = row.querySelector('[class*="title"]') ||
                    row.querySelector('[class*="name"]') ||
                    row.querySelector('[class*="filename"]') ||
                    row.querySelector('td:nth-child(2)') ||
                    row.querySelector('td:first-child');
    if (titleEl) {
      filename = titleEl.textContent.trim().substring(0, 150) || 'N/A';
    }

    // Status - look for common status text patterns
    const statusEl = row.querySelector('[class*="status"]') ||
                     row.querySelector('[class*="state"]') ||
                     row.querySelector('.badge');
    if (statusEl) {
      status = statusEl.textContent.trim();
    } else {
      // Fallback: search row text for status keywords
      const rowText = row.textContent;
      if (/Downloaded/i.test(rowText)) status = 'Downloaded';
      else if (/Downloading/i.test(rowText)) status = 'Downloading';
      else if (/Failed|Error/i.test(rowText)) status = 'Failed';
    }

    // Size
    const sizeMatch = row.textContent.match(/(\d+(?:\.\d+)?\s*(?:GB|MB|TB|KB))/i);
    if (sizeMatch) size = sizeMatch[1];
  }

  hashMap.set(hash, {
    hash,
    filename,
    status,
    size,
    extractedAt: new Date().toISOString()
  });
}

/**
 * Get pagination information from the current page
 * Returns current page, total pages, and next page availability
 */
function getPageInfo() {
  // Parse current page from URL
  const pageMatch = window.location.search.match(/page=(\d+)/);
  const currentPage = pageMatch ? parseInt(pageMatch[1]) : 1;

  let totalPages = null;
  let hasNext = false;

  // Strategy 1: Look for pagination display like "Page 3 of 15"
  const paginationText = document.body.innerText.match(/page\s+\d+\s+of\s+(\d+)/i);
  if (paginationText) {
    totalPages = parseInt(paginationText[1]);
    hasNext = currentPage < totalPages;
    return { current: currentPage, total: totalPages, hasNext };
  }

  // Strategy 2: Look for numbered page links and find the highest
  const pageLinks = document.querySelectorAll('a[href*="page="]');
  let maxPage = currentPage;

  pageLinks.forEach(link => {
    const match = link.href.match(/page=(\d+)/);
    if (match) {
      const pageNum = parseInt(match[1]);
      if (pageNum > maxPage) {
        maxPage = pageNum;
      }
    }
  });

  if (maxPage > currentPage) {
    totalPages = maxPage;
    hasNext = true;
    return { current: currentPage, total: totalPages, hasNext };
  }

  // Strategy 3: Look for Next button and check if it's disabled/missing
  const nextButton = document.querySelector('a[class*="next"]') ||
                     document.querySelector('button[class*="next"]') ||
                     document.querySelector('[aria-label*="next" i]') ||
                     document.querySelector('a[rel="next"]');

  if (nextButton) {
    // Check if next button is disabled
    const isDisabled = nextButton.hasAttribute('disabled') ||
                      nextButton.classList.contains('disabled') ||
                      nextButton.getAttribute('aria-disabled') === 'true';

    hasNext = !isDisabled;
  } else {
    // No next button found - might be on last page
    hasNext = false;
  }

  // Strategy 4: Check if pagination container exists
  const paginationContainer = document.querySelector('[class*="pagination"]') ||
                              document.querySelector('.pager') ||
                              document.querySelector('[class*="pages"]');

  if (paginationContainer) {
    // Look for all page number elements
    const pageNumbers = paginationContainer.querySelectorAll('a, button, span');
    pageNumbers.forEach(el => {
      const pageNum = parseInt(el.textContent.trim());
      if (!isNaN(pageNum) && pageNum > maxPage) {
        maxPage = pageNum;
      }
    });

    if (maxPage > 1) {
      totalPages = maxPage;
      hasNext = currentPage < maxPage;
    }
  }

  return { 
    current: currentPage, 
    total: totalPages, 
    hasNext 
  };
}

// Initialize
if (document.readyState === 'complete') {
  console.log('[DMM Extractor] Content script ready and waiting for commands');
} else {
  window.addEventListener('load', () => {
    console.log('[DMM Extractor] Content script ready and waiting for commands');
  });
}
