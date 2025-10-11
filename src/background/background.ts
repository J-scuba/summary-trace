// Background service worker for context menu and message handling
console.log('background worker loaded')

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'add-paragraph-to-graph',
    title: 'Add paragraph to Search Knowledge Graph',
    contexts: ['selection', 'page', 'image', 'link']
  })
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'add-paragraph-to-graph') {
    const payload = {
      text: info.selectionText || info.linkUrl || info.srcUrl || info.pageUrl || '',
      url: info.pageUrl || (tab && tab.url) || '',
      timestamp: Date.now()
    }

    // Save into chrome.storage.local under a 'paragraphs' array
    chrome.storage.local.get({ paragraphs: [] }, (items) => {
      const paragraphs = items.paragraphs || []
      paragraphs.push(payload)
      chrome.storage.local.set({ paragraphs })
    })
  }
})
