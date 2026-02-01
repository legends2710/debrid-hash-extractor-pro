// Debrid Media Manager Hash Extractor - Popup Script v2.1
// FIXED: Waits for response before navigating

let allHashes = [];
let isExtracting = false;
let shouldCancel = false;
let pageDelay = 4000; // Increased to 4 seconds

document.addEventListener('DOMContentLoaded', () => {
  console.log('[POPUP] Initializing...');
  loadSavedData();
  setupEventListeners();
  loadSettings();
});

function setupEventListeners() {
  document.getElementById('extractBtn').addEventListener('click', extractCurrentPage);
  document.getElementById('extractAllBtn').addEventListener('click', extractAllPages);
  document.getElementById('cancelBtn').addEventListener('click', cancelExtraction);
  document.getElementById('exportJsonBtn').addEventListener('click', () => exportData('json'));
  document.getElementById('exportCsvBtn').addEventListener('click', () => exportData('csv'));
  document.getElementById('exportTxtBtn').addEventListener('click', () => exportData('txt'));
  document.getElementById('clearBtn').addEventListener('click', clearData);
  document.getElementById('filterStatus').addEventListener('change', applyFilter);
  document.getElementById('pageDelay').addEventListener('change', updateDelay);
  document.getElementById('saveApiKey').addEventListener('click', saveApiKey);
  document.getElementById('toggleApiKey').addEventListener('click', toggleApiKeyVisibility);
  document.getElementById('convertAllBtn').addEventListener('click', () => convertAndCopyLinks(false));
  document.getElementById('convertFilteredBtn').addEventListener('click', () => convertAndCopyLinks(true));
  document.getElementById('cancelConvertBtn').addEventListener('click', cancelConversion);
  console.log('[POPUP] Event listeners attached');
}

async function loadSavedData() {
  const result = await chrome.storage.local.get(['extractedHashes', 'pageDelay', 'rdApiKey']);
  if (result.extractedHashes) {
    allHashes = result.extractedHashes;
    displayHashes();
    updateStats();
    updateConvertButtons();
  }
  if (result.pageDelay) {
    pageDelay = result.pageDelay;
    document.getElementById('pageDelay').value = pageDelay / 1000;
  }
  if (result.rdApiKey) {
    document.getElementById('apiKey').value = result.rdApiKey;
  }
}

async function loadSettings() {
  const result = await chrome.storage.local.get(['pageDelay']);
  if (result.pageDelay) {
    pageDelay = result.pageDelay;
    document.getElementById('pageDelay').value = pageDelay / 1000;
  }
}

function updateDelay(event) {
  pageDelay = parseInt(event.target.value) * 1000;
  chrome.storage.local.set({ pageDelay });
  updateStatus(`Page delay set to ${event.target.value} seconds`, 'info');
}

async function extractCurrentPage() {
  console.log('[POPUP] Extract current page clicked');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab.url.includes('debridmediamanager.com')) {
    updateStatus('⚠ Please navigate to Debrid Media Manager library', 'error');
    return;
  }

  updateStatus('Extracting hashes from current page...', 'info');

  try {
    const response = await sendMessageWithTimeout(tab.id, { action: 'extractHashes' }, 10000);

    if (!response || !response.success) {
      throw new Error(response?.error || 'No response from content script');
    }

    if (response.hashes && response.hashes.length > 0) {
      const addedCount = addHashes(response.hashes, response.page);
      updateStatus(
        `✓ Extracted ${response.hashes.length} hashes from page ${response.page} (${addedCount} new)`,
        'success'
      );
      document.getElementById('currentPage').textContent = response.page;

      if (response.totalPages) {
        document.getElementById('totalPages').textContent = response.totalPages;
      }
    } else {
      updateStatus('No hashes found on this page', 'warning');
    }

    updateStats();
  } catch (error) {
    updateStatus('Error: ' + error.message, 'error');
    console.error('[POPUP] Extraction error:', error);
  }
}

async function extractAllPages() {
  console.log('[POPUP] ========== EXTRACT ALL PAGES CLICKED ==========');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab.url.includes('debridmediamanager.com')) {
    updateStatus('⚠ Please navigate to Debrid Media Manager library', 'error');
    return;
  }

  if (isExtracting) {
    updateStatus('Already extracting...', 'warning');
    return;
  }

  // Get initial pagination info
  console.log('[POPUP] Getting pagination info...');
  let paginationInfo;
  try {
    paginationInfo = await sendMessageWithTimeout(tab.id, { action: 'getPaginationInfo' }, 5000);
    console.log('[POPUP] Pagination info:', paginationInfo);
  } catch (error) {
    updateStatus('Error detecting pagination: ' + error.message, 'error');
    console.error('[POPUP] Pagination error:', error);
    return;
  }

  const startPage = paginationInfo.current || 1;
  const estimatedTotal = paginationInfo.total || '?';

  console.log('[POPUP] Starting page:', startPage, 'Estimated total:', estimatedTotal);
  console.log('[POPUP] hasNext:', paginationInfo.hasNext);

  const confirmMsg = paginationInfo.total
    ? `Extract from all ${estimatedTotal} pages starting at page ${startPage}?`
    : `Extract from all pages starting at page ${startPage}. Will keep going until no more hashes are found. Continue?`;

  if (!confirm(confirmMsg)) {
    console.log('[POPUP] User cancelled');
    return;
  }

  console.log('[POPUP] User confirmed, starting extraction...');
  isExtracting = true;
  shouldCancel = false;

  // Update UI
  document.getElementById('extractBtn').disabled = true;
  document.getElementById('extractAllBtn').disabled = true;
  document.getElementById('cancelBtn').style.display = 'inline-block';
  document.getElementById('progress').style.display = 'block';

  let currentPage = startPage;
  let pagesProcessed = 0;
  let totalHashesFound = 0;
  let consecutiveEmptyPages = 0;
  const maxEmptyPages = 3; // Stop after 3 consecutive empty pages

  try {
    updateStatus(`🚀 Starting extraction from page ${currentPage}...`, 'info');
    console.log('[POPUP] Beginning page loop...');

    while (!shouldCancel) {
      console.log(`[POPUP] ========== PROCESSING PAGE ${currentPage} ==========`);

      // Wait a bit before extracting to ensure page is ready
      await new Promise(resolve => setTimeout(resolve, 500));

      // Extract from current page with timeout protection
      console.log(`[POPUP] Sending extractHashes message for page ${currentPage}...`);
      let extractResponse;

      try {
        extractResponse = await sendMessageWithTimeout(
          tab.id, 
          { action: 'extractHashes' },
          10000 // 10 second timeout
        );
      } catch (error) {
        console.error(`[POPUP] Error extracting page ${currentPage}:`, error);
        updateStatus(`Error on page ${currentPage}: ${error.message}`, 'warning');

        // If we got some pages, consider it a success
        if (pagesProcessed > 0) {
          updateStatus(
            `⚠ Stopped at page ${currentPage}. Processed ${pagesProcessed} pages, found ${totalHashesFound} hashes`,
            'warning'
          );
          break;
        } else {
          throw error;
        }
      }

      console.log(`[POPUP] Page ${currentPage} response:`, extractResponse);

      if (!extractResponse || !extractResponse.success) {
        console.warn(`[POPUP] Invalid response from page ${currentPage}`);
        consecutiveEmptyPages++;
        if (consecutiveEmptyPages >= maxEmptyPages) {
          updateStatus(
            `No valid responses from ${maxEmptyPages} pages. Stopping at page ${currentPage}.`,
            'warning'
          );
          break;
        }
      } else {
        pagesProcessed++;
        const hashesOnPage = extractResponse.hashes?.length || 0;
        totalHashesFound += hashesOnPage;

        console.log(`[POPUP] Page ${currentPage}: Found ${hashesOnPage} hashes`);

        // Update progress
        const progressText = extractResponse.totalPages
          ? `Page ${currentPage} of ${extractResponse.totalPages}`
          : `Page ${currentPage}`;

        document.getElementById('progressText').textContent = 
          `${progressText} - Found ${hashesOnPage} hashes (${totalHashesFound} total)`;

        // Add hashes
        if (hashesOnPage > 0) {
          const added = addHashes(extractResponse.hashes, currentPage);
          console.log(`[POPUP] Added ${added} new hashes from page ${currentPage}`);
          consecutiveEmptyPages = 0;
        } else {
          consecutiveEmptyPages++;
          console.log(`[POPUP] Page ${currentPage} is empty (${consecutiveEmptyPages}/${maxEmptyPages})`);
        }

        // Check if we should stop
        const reachedKnownEnd = extractResponse.totalPages && currentPage >= extractResponse.totalPages;
        const tooManyEmptyPages = consecutiveEmptyPages >= maxEmptyPages;

        console.log(`[POPUP] hasNext: ${extractResponse.hasNext}, reachedKnownEnd: ${reachedKnownEnd}, tooManyEmptyPages: ${tooManyEmptyPages}`);

        // Only stop if we have strong evidence there are no more pages:
        // - We reached a known total page count, OR
        // - We got consecutive empty pages (no hashes found)
        // Do NOT stop based solely on hasNext, since DOM detection is unreliable on SPAs
        if (reachedKnownEnd || tooManyEmptyPages) {
          console.log('[POPUP] Stopping condition met');
          updateStatus(
            `✓ Extraction complete! Processed ${pagesProcessed} pages, found ${totalHashesFound} hashes`,
            'success'
          );
          break;
        }
      }

      // Safety check
      if (currentPage >= 500) {
        console.log('[POPUP] Safety limit reached (500 pages)');
        updateStatus('Safety limit reached (500 pages). Stopping.', 'warning');
        break;
      }

      // Navigate to next page AFTER we got the response
      currentPage++;
      console.log(`[POPUP] Navigating to page ${currentPage}...`);
      updateStatus(`📄 Navigating to page ${currentPage}...`, 'info');

      // Build URL preserving any non-page query params
      const urlObj = new URL(tab.url);
      urlObj.searchParams.set('page', currentPage);
      const newUrl = urlObj.toString();

      console.log(`[POPUP] New URL: ${newUrl}`);
      await chrome.tabs.update(tab.id, { url: newUrl });

      // Wait for page to fully load (including dynamic content)
      console.log(`[POPUP] Waiting for page ${currentPage} to load...`);
      await waitForPageLoad(tab.id, pageDelay);
      // Extra wait for SPA content to render
      console.log(`[POPUP] Page ${currentPage} loaded, waiting for content...`);
      await new Promise(resolve => setTimeout(resolve, pageDelay));
    }

    if (shouldCancel) {
      console.log('[POPUP] Extraction cancelled by user');
      updateStatus(`Extraction cancelled. Processed ${pagesProcessed} pages, found ${totalHashesFound} hashes.`, 'warning');
    }

  } catch (error) {
    console.error('[POPUP] EXTRACTION ERROR:', error);
    updateStatus(`Error: ${error.message}`, 'error');
  } finally {
    console.log('[POPUP] Extraction finished, resetting UI...');
    // Reset UI
    isExtracting = false;
    shouldCancel = false;
    document.getElementById('extractBtn').disabled = false;
    document.getElementById('extractAllBtn').disabled = false;
    document.getElementById('cancelBtn').style.display = 'none';
    document.getElementById('progress').style.display = 'none';
    updateStats();
    console.log('[POPUP] ========== EXTRACTION COMPLETE ==========');
  }
}

/**
 * Send message with timeout to prevent hanging
 */
function sendMessageWithTimeout(tabId, message, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Message timeout after ${timeout}ms`));
    }, timeout);

    chrome.tabs.sendMessage(tabId, message, (response) => {
      clearTimeout(timer);

      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

function cancelExtraction() {
  console.log('[POPUP] Cancel button clicked');
  if (isExtracting) {
    shouldCancel = true;
    updateStatus('Cancelling extraction...', 'warning');
  }
}

function waitForPageLoad(tabId, timeout) {
  return new Promise((resolve) => {
    const maxWait = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      console.log('[POPUP] Page load timeout reached');
      resolve();
    }, timeout + 5000); // Extra 5 seconds buffer

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        clearTimeout(maxWait);
        chrome.tabs.onUpdated.removeListener(listener);
        console.log('[POPUP] Page load complete, waiting 2 more seconds...');
        setTimeout(resolve, 2000); // Wait 2 seconds after load
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

function addHashes(hashes, page) {
  const existing = new Set(allHashes.map(h => h.hash));
  let addedCount = 0;

  hashes.forEach(hash => {
    if (!existing.has(hash.hash)) {
      allHashes.push({ ...hash, page });
      addedCount++;
    }
  });

  if (addedCount > 0) {
    displayHashes();
    chrome.storage.local.set({ extractedHashes: allHashes });

    document.getElementById('exportJsonBtn').disabled = false;
    document.getElementById('exportCsvBtn').disabled = false;
    document.getElementById('exportTxtBtn').disabled = false;
    updateConvertButtons();
  }

  return addedCount;
}

function displayHashes() {
  const hashList = document.getElementById('hashList');
  const filterValue = document.getElementById('filterStatus').value;

  let filteredHashes = allHashes;
  if (filterValue !== 'all') {
    filteredHashes = allHashes.filter(h => {
      const status = h.status.toLowerCase();
      if (filterValue === 'downloaded') {
        return status.includes('download') && !status.includes('downloading');
      } else if (filterValue === 'downloading') {
        return status.includes('downloading');
      } else if (filterValue === 'failed') {
        return status.includes('fail') || status.includes('error');
      }
      return true;
    });
  }

  hashList.innerHTML = '';

  if (filteredHashes.length === 0) {
    hashList.innerHTML = `
      <div style="text-align: center; padding: 20px; color: #8b949e;">
        ${allHashes.length === 0 ? 'No hashes extracted yet' : 'No hashes match the selected filter'}
      </div>
    `;
    return;
  }

  filteredHashes.slice().reverse().forEach((item) => {
    const hashDiv = document.createElement('div');
    hashDiv.className = 'hash-item';

    const statusClass = getStatusClass(item.status);

    hashDiv.innerHTML = `
      <div class="hash-header">
        <code class="hash-code">${item.hash}</code>
        <span class="status-badge ${statusClass}">${item.status}</span>
      </div>
      <div class="hash-details">
        <div class="hash-filename" title="${item.filename}">${item.filename}</div>
        <div class="hash-meta">
          ${item.size !== 'N/A' ? `<span>📦 ${item.size}</span>` : ''}
          ${item.page ? `<span>📄 Page ${item.page}</span>` : ''}
        </div>
      </div>
    `;

    hashList.appendChild(hashDiv);
  });
}

function getStatusClass(status) {
  const statusLower = status.toLowerCase();
  if (statusLower.includes('download') && !statusLower.includes('downloading')) {
    return 'status-success';
  } else if (statusLower.includes('downloading')) {
    return 'status-info';
  } else if (statusLower.includes('fail') || statusLower.includes('error')) {
    return 'status-error';
  }
  return 'status-unknown';
}

function applyFilter() {
  displayHashes();
  const filterValue = document.getElementById('filterStatus').value;
  const filterLabel = document.querySelector(`#filterStatus option[value="${filterValue}"]`).textContent;
  updateStatus(`Filter applied: ${filterLabel}`, 'info');
}

function exportData(format) {
  if (allHashes.length === 0) {
    updateStatus('No hashes to export', 'warning');
    return;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
  let filename, content, mimeType;

  if (format === 'json') {
    filename = `debrid-hashes-${timestamp}.json`;
    content = JSON.stringify(allHashes, null, 2);
    mimeType = 'application/json';
  } else if (format === 'csv') {
    filename = `debrid-hashes-${timestamp}.csv`;
    content = generateCSV(allHashes);
    mimeType = 'text/csv';
  } else if (format === 'txt') {
    filename = `debrid-hashes-${timestamp}.txt`;
    content = allHashes.map(h => h.hash).join('\n');
    mimeType = 'text/plain';
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();

  URL.revokeObjectURL(url);

  updateStatus(`✓ Exported ${allHashes.length} hashes as ${format.toUpperCase()}`, 'success');
}

function generateCSV(hashes) {
  const headers = ['Hash', 'Filename', 'Status', 'Size', 'Page', 'Extracted At'];
  const rows = hashes.map(h => [
    h.hash,
    `"${h.filename.replace(/"/g, '""')}"`,
    h.status,
    h.size || 'N/A',
    h.page || 'N/A',
    h.extractedAt || 'N/A'
  ]);

  return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
}

function clearData() {
  if (allHashes.length === 0) {
    updateStatus('No data to clear', 'warning');
    return;
  }

  if (!confirm(`Clear all ${allHashes.length} extracted hashes?`)) {
    return;
  }

  allHashes = [];
  chrome.storage.local.set({ extractedHashes: [] });
  displayHashes();
  updateStats();

  document.getElementById('exportJsonBtn').disabled = true;
  document.getElementById('exportCsvBtn').disabled = true;
  document.getElementById('exportTxtBtn').disabled = true;

  updateConvertButtons();
  updateStatus('All data cleared', 'success');
}

function updateStats() {
  const totalCount = allHashes.length;
  const uniqueCount = new Set(allHashes.map(h => h.hash)).size;

  document.getElementById('totalCount').textContent = totalCount;
  document.getElementById('uniqueCount').textContent = uniqueCount;

  const statusCounts = {
    downloaded: 0,
    downloading: 0,
    failed: 0
  };

  allHashes.forEach(h => {
    const status = h.status.toLowerCase();
    if (status.includes('download') && !status.includes('downloading')) {
      statusCounts.downloaded++;
    } else if (status.includes('downloading')) {
      statusCounts.downloading++;
    } else if (status.includes('fail') || status.includes('error')) {
      statusCounts.failed++;
    }
  });

  document.getElementById('downloadedCount').textContent = statusCounts.downloaded;
  document.getElementById('downloadingCount').textContent = statusCounts.downloading;
  document.getElementById('failedCount').textContent = statusCounts.failed;
}

function updateStatus(message, type = 'info') {
  const statusEl = document.getElementById('status');
  statusEl.textContent = message;
  statusEl.className = `status-message status-${type}`;

  console.log(`[POPUP STATUS] ${type.toUpperCase()}: ${message}`);
}

// ==================== Real-Debrid Integration ====================

let shouldCancelConvert = false;

function saveApiKey() {
  const key = document.getElementById('apiKey').value.trim();
  if (!key) {
    updateStatus('Please enter an API key', 'warning');
    return;
  }
  chrome.storage.local.set({ rdApiKey: key });
  updateStatus('API key saved', 'success');
  updateConvertButtons();
}

function toggleApiKeyVisibility() {
  const input = document.getElementById('apiKey');
  input.type = input.type === 'password' ? 'text' : 'password';
}

function updateConvertButtons() {
  const hasHashes = allHashes.length > 0;
  const hasKey = document.getElementById('apiKey').value.trim().length > 0;
  const enabled = hasHashes && hasKey;
  document.getElementById('convertAllBtn').disabled = !enabled;
  document.getElementById('convertFilteredBtn').disabled = !enabled;
}

function getFilteredHashes() {
  const filterValue = document.getElementById('filterStatus').value;
  if (filterValue === 'all') return allHashes;
  return allHashes.filter(h => {
    const status = h.status.toLowerCase();
    if (filterValue === 'downloaded') return status.includes('download') && !status.includes('downloading');
    if (filterValue === 'downloading') return status.includes('downloading');
    if (filterValue === 'failed') return status.includes('fail') || status.includes('error');
    return true;
  });
}

async function rdFetch(endpoint, options = {}) {
  const apiKey = document.getElementById('apiKey').value.trim();
  const url = `https://api.real-debrid.com/rest/1.0${endpoint}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`RD API ${res.status}: ${text}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

async function convertHash(hash) {
  // 1. Add magnet
  const addResult = await rdFetch('/torrents/addMagnet', {
    method: 'POST',
    body: new URLSearchParams({ magnet: `magnet:?xt=urn:btih:${hash}` })
  });
  if (!addResult || !addResult.id) {
    throw new Error('addMagnet returned no id: ' + JSON.stringify(addResult));
  }
  const torrentId = addResult.id;

  // 2. Select all files
  await rdFetch(`/torrents/selectFiles/${torrentId}`, {
    method: 'POST',
    body: new URLSearchParams({ files: 'all' })
  });

  // 3. Poll for status (max 30s)
  let info;
  for (let i = 0; i < 30; i++) {
    info = await rdFetch(`/torrents/info/${torrentId}`);
    if (info.status === 'downloaded') break;
    if (['magnet_error', 'error', 'virus', 'dead'].includes(info.status)) {
      throw new Error(`Torrent status: ${info.status}`);
    }
    if (i === 29) throw new Error(`Timeout - last status: ${info.status}`);
    await new Promise(r => setTimeout(r, 1000));
  }

  if (!info.links || info.links.length === 0) {
    throw new Error('No links in torrent info');
  }

  // 4. Unrestrict each link
  const downloadUrls = [];
  for (const link of info.links) {
    const unrestricted = await rdFetch('/unrestrict/link', {
      method: 'POST',
      body: new URLSearchParams({ link })
    });
    if (unrestricted && unrestricted.download) {
      downloadUrls.push(unrestricted.download);
    }
  }

  return downloadUrls;
}

async function convertAndCopyLinks(useFilter) {
  const hashes = useFilter ? getFilteredHashes() : allHashes;
  if (hashes.length === 0) {
    updateStatus('No hashes to convert', 'warning');
    return;
  }

  const apiKey = document.getElementById('apiKey').value.trim();
  if (!apiKey) {
    updateStatus('Please save your Real-Debrid API key first', 'error');
    return;
  }

  shouldCancelConvert = false;
  const progressEl = document.getElementById('convertProgress');
  const progressText = document.getElementById('convertProgressText');
  const progressFill = document.getElementById('convertProgressFill');
  const resultEl = document.getElementById('convertResult');
  resultEl.style.display = 'none';
  progressEl.style.display = 'block';

  document.getElementById('convertAllBtn').disabled = true;
  document.getElementById('convertFilteredBtn').disabled = true;

  const allDownloadUrls = [];
  let succeeded = 0;
  let failed = 0;
  let lastError = '';
  const uniqueHashes = [...new Set(hashes.map(h => h.hash))];

  // Quick API key validation first
  try {
    await rdFetch('/user');
  } catch (err) {
    progressEl.style.display = 'none';
    updateConvertButtons();
    resultEl.className = 'convert-result result-error';
    resultEl.textContent = `API key error: ${err.message}`;
    resultEl.style.display = 'block';
    return;
  }

  for (let i = 0; i < uniqueHashes.length; i++) {
    if (shouldCancelConvert) break;

    const hash = uniqueHashes[i];
    const pct = Math.round(((i + 1) / uniqueHashes.length) * 100);
    progressText.textContent = `Converting ${i + 1}/${uniqueHashes.length}... (${succeeded} ok, ${failed} failed)`;
    progressFill.style.width = `${pct}%`;

    try {
      const urls = await convertHash(hash);
      allDownloadUrls.push(...urls);
      succeeded++;
    } catch (err) {
      console.error(`[RD] Failed hash ${hash}:`, err);
      lastError = err.message;
      failed++;
    }

    // Rate limit: 1s delay between hashes
    if (i < uniqueHashes.length - 1 && !shouldCancelConvert) {
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  progressEl.style.display = 'none';
  updateConvertButtons();

  // Copy to clipboard
  if (allDownloadUrls.length > 0) {
    const text = allDownloadUrls.join('\n');
    await navigator.clipboard.writeText(text);
    resultEl.className = 'convert-result result-success';
    resultEl.textContent = `${succeeded} hashes converted, ${allDownloadUrls.length} links copied to clipboard!` +
      (failed > 0 ? ` (${failed} failed)` : '');
  } else {
    resultEl.className = 'convert-result result-error';
    resultEl.textContent = `No links obtained. ${failed} failed. Last error: ${lastError}`;
  }
  resultEl.style.display = 'block';
}

function cancelConversion() {
  shouldCancelConvert = true;
}
