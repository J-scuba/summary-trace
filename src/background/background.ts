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

type PageAnalysis = {
    title: string
    url: string
    description?: string
    contentPreview: string
    wordCount: number
    timestamp: number
    previousUrl?: string
    previousTitle?: string
}

type PageLink = {
    source: string
    target: string
    timestamp: number
}

type TabSnapshot = {
    id: number
    windowId: number
    url?: string
    title?: string
    active: boolean
    incognito: boolean
    audible?: boolean
    discarded?: boolean
    openerTabId?: number
}

const analyzedTabUrls = new Map<number, string>()
const latestAnalysisByUrl = new Map<string, PageAnalysis>()
const latestAnalysisByTab = new Map<number, PageAnalysis>()
const pendingPreviousByTab = new Map<number, { url: string; title?: string }>()
const tabState = new Map<number, TabSnapshot>()
var preTab = undefined
const allowedProtocols = new Set(['http:', 'https:'])

function snapshotTab(tab: chrome.tabs.Tab): TabSnapshot {
    return {
        id: tab.id!,
        windowId: tab.windowId,
        url: tab.url,
        title: tab.title ?? undefined,
        active: tab.active ?? false,
        incognito: tab.incognito,
        audible: tab.audible ?? undefined,
        discarded: tab.discarded ?? undefined,
        openerTabId: tab.openerTabId ?? undefined
    }
}

function trackTab(tab?: chrome.tabs.Tab) {
    if (!tab || tab.id === undefined) {
        return
    }
    tabState.set(tab.id, snapshotTab(tab))
    console.log("Tab tracked:", tab);
}

chrome.tabs.query({}, (tabs) => {
    if (chrome.runtime.lastError) {
        console.warn('Failed to initialize tab state', chrome.runtime.lastError)
        return
    }
    tabs.forEach((tab) => trackTab(tab))
})

function collectPageDetails() {
    const metaDescription = document.querySelector('meta[name="description"]')?.getAttribute('content') || ''
    const textContent = document.body?.innerText || ''
    const normalized = textContent.replace(/\s+/g, ' ').trim()

    return {
        title: document.title,
        url: location.href,
        description: metaDescription,
        contentPreview: normalized.slice(0, 5000),
        wordCount: normalized ? normalized.split(/\s+/).length : 0
    }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete' || !tab.url) {
        return
    }
    
    let url: URL
    try {
        url = new URL(tab.url)
    } catch (error) {
        console.warn('Unable to parse tab URL for analysis', tab.url, error)
        return
    }

    if (!allowedProtocols.has(url.protocol)) {
        return
    }

    if (analyzedTabUrls.get(tabId) === tab.url) {
        return
    }

    analyzedTabUrls.set(tabId, tab.url)

    chrome.scripting.executeScript(
        {
            target: { tabId },
            func: collectPageDetails
        },
        (results) => {
            if (chrome.runtime.lastError) {
                console.warn('Failed to analyze page content', chrome.runtime.lastError)
                return
            }

            const [injectionResult] = results ?? []
            if (!injectionResult || !injectionResult.result) {
                return
            }

            const previousUrl = tabState.get(tabId)?.url;
            console.log('Previous URL for tab', tabId, 'is', previousUrl)

            trackTab(tab)
        }
    )
})

chrome.tabs.onRemoved.addListener((tabId) => {
    analyzedTabUrls.delete(tabId)
    pendingPreviousByTab.delete(tabId)
    latestAnalysisByTab.delete(tabId)
    tabState.delete(tabId)
})

chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
    console.log("Navigation created current page details:", details);
    chrome.tabs.get(details.sourceTabId, (sourceTab) => {
        if (chrome.runtime.lastError) {
            console.warn('Failed to read source tab info', chrome.runtime.lastError)
            return
        }

        console.log("sourceTab:", sourceTab);
        if (!sourceTab || !sourceTab.url) {
            return
        }
        preTab = sourceTab;
    })
})

chrome.webNavigation.onCommitted.addListener((details) => {
    // if (details.transitionType !== 'auto_subframe') {
    //     const preTabId = preTab != undefined ? preTab.id : details.tabId;
    //     console.log("preTabId:", preTabId);
    //     const previouseTabInfo = tabState.get(preTabId);
    //     preTab = undefined;
    //     console.log("Navigation committed current page details:", details);
    //     console.log("Previous page info:", previouseTabInfo);
    // }

    // console.log("Navigation committed current page details:", details);
    if (details.frameId !== 0) {
        return
    }

    let url: URL
    try {
        url = new URL(details.url)
    } catch (error) {
        console.warn('Unable to parse committed URL', details.url, error)
        return
    }

    //   if (!allowedProtocols.has(url.protocol)) {
    //     return
    //   }

    const currentPageInfo = details
    var previousPageInfo = undefined
    if (preTab != undefined) {
        const preTabId = preTab != undefined ? preTab.id : details.tabId;
        console.log("New tab navigation from tab:", preTabId, preTab.url);
        previousPageInfo = tabState.get(preTabId);
        preTab = undefined;
    } else {
        // same tab navigation, use referrer as previous URL
        previousPageInfo = tabState.get(details.tabId);
        // tabState cached the state before navigation.
        const previousUrl = previousPageInfo?.url;
        console.log("Same tab navigation, previous URL:", previousUrl);
    }
    console.log("Current URL:", details.url);
    console.log("Previous URL:", previousPageInfo?.url);

})
