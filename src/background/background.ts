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
            url: info.pageUrl || tab?.url || '',
            timestamp: Date.now()
        }

        chrome.storage.local.get({ paragraphs: [] }, (items) => {
            const paragraphs = Array.isArray(items.paragraphs) ? items.paragraphs : []
            paragraphs.push(payload)
            chrome.storage.local.set({ paragraphs })
        })
    }
})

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

type GraphNodeRecord = {
    id: string
    url: string
    title?: string
    visitCount: number
    lastVisited: number
}

type GraphEdgeRecord = {
    id: string
    source: string
    target: string
    timestamp: number
    weight: number
    transitionType?: string
}

const allowedProtocols = new Set(['http:', 'https:'])
const tabState = new Map<number, TabSnapshot>()
var sourceTabSnapshot
const GRAPH_NODE_LIMIT = 400
const GRAPH_EDGE_LIMIT = 800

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
    console.log("tracking tab:", tab.id, tab)
    tabState.set(tab.id, snapshotTab(tab))
}

function normalizeUrl(raw?: string): string {
    if (!raw) {
        return ''
    }

    try {
        const parsed = new URL(raw)
        if (!allowedProtocols.has(parsed.protocol)) {
            return ''
        }
        parsed.hash = ''
        let pathname = parsed.pathname
        if (pathname.length > 1 && pathname.endsWith('/')) {
            pathname = pathname.slice(0, -1)
        }
        return `${parsed.origin}${pathname}${parsed.search}`
    } catch (error) {
        console.warn('Unable to normalize URL', raw, error)
        return ''
    }
}

function upsertNode(
    nodes: GraphNodeRecord[],
    url: string,
    title: string | undefined,
    timestamp: number,
    incrementVisit: boolean
): GraphNodeRecord {
    let index = nodes.findIndex((candidate) => candidate.id === url)
    if (index === -1) {
        const node: GraphNodeRecord = {
            id: url,
            url,
            title: title?.trim() ? title : undefined,
            visitCount: incrementVisit ? 1 : 0,
            lastVisited: timestamp
        }
        nodes.unshift(node)
        return node
    }

    const node = nodes[index]
    if (incrementVisit) {
        node.visitCount = (node.visitCount ?? 0) + 1
    }
    node.lastVisited = timestamp
    if (title && title.trim()) {
        node.title = title
    }

    if (index > 0) {
        nodes.splice(index, 1)
        nodes.unshift(node)
    }

    return node
}

function ensureGraphConnection(
    current?: TabSnapshot,
    previous?: TabSnapshot,
    context?: { transitionType?: string }
) {
    console.log('ensuring graph connection', { current, previous, context })
    const normalizedCurrent = normalizeUrl(current?.url)
    if (!normalizedCurrent) {
        return
    }

    const normalizedPrevious = normalizeUrl(previous?.url)
    const now = Date.now()

    if (current?.id !== undefined && previous?.id !== undefined && current.id === previous.id && normalizedCurrent === normalizedPrevious) {
        console.log('current and previous tab are the same, skipping graph update')
        return
    }

    chrome.storage.local.get({ graphNodes: [], graphEdges: [] }, (items) => {
        if (chrome.runtime.lastError) {
            console.warn('Failed to read graph from storage', chrome.runtime.lastError)
            return
        }

        const nodes: GraphNodeRecord[] = Array.isArray(items.graphNodes)
            ? [...items.graphNodes]
            : []
        const edges: GraphEdgeRecord[] = Array.isArray(items.graphEdges)
            ? [...items.graphEdges]
            : []

        const currentNode = upsertNode(nodes, normalizedCurrent, current?.title, now, true)

        if (normalizedPrevious && normalizedPrevious !== normalizedCurrent) {
            const previousNode = upsertNode(nodes, normalizedPrevious, previous?.title, now, false)

            const edgeId = `${previousNode.id}->${currentNode.id}`
            const existingIndex = edges.findIndex(
                (edge) => edge.source === previousNode.id && edge.target === currentNode.id
            )

            if (existingIndex >= 0) {
                const existing = edges.splice(existingIndex, 1)[0]
                existing.timestamp = now
                existing.weight = (existing.weight ?? 0) + 1
                if (context?.transitionType) {
                    existing.transitionType = context.transitionType
                }
                edges.unshift(existing)
            } else {
                edges.unshift({
                    id: edgeId,
                    source: previousNode.id,
                    target: currentNode.id,
                    timestamp: now,
                    weight: 1,
                    transitionType: context?.transitionType
                })
            }
        }

        chrome.storage.local.set({
            graphNodes: nodes.slice(0, GRAPH_NODE_LIMIT),
            graphEdges: edges.slice(0, GRAPH_EDGE_LIMIT)
        })
    })
}

chrome.tabs.query({}, (tabs) => {
    if (chrome.runtime.lastError) {
        console.warn('Failed to initialize tab state', chrome.runtime.lastError)
        return
    }
    tabs.forEach((tab) => trackTab(tab))
})

chrome.tabs.onCreated.addListener((tab) => {
    trackTab(tab)
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (!tab || tabId === undefined) {
        return
    }

    // If only the title changed, update the corresponding graph node's title in storage
    console.log("tab updated:", tabId, changeInfo, tab)
    if (typeof changeInfo.title === 'string') {
        const normalized = normalizeUrl(tab.url)
        if (normalized) {
            chrome.storage.local.get({ graphNodes: [] }, (items) => {
                if (chrome.runtime.lastError) {
                    console.warn('Failed to read graph nodes from storage', chrome.runtime.lastError)
                    return
                }

                const nodes: GraphNodeRecord[] = Array.isArray(items.graphNodes) ? [...items.graphNodes] : []
                const idx = nodes.findIndex((n) => n.id === normalized)
                if (idx >= 0) {
                    const updated = { ...nodes[idx], title: changeInfo.title.trim() || undefined }
                    nodes.splice(idx, 1, updated)
                    chrome.storage.local.set({ graphNodes: nodes.slice(0, GRAPH_NODE_LIMIT) })
                    console.log('Updated graph node title', updated)
                }
            })
        }
    }

    // Always refresh the in-memory snapshot for this tab
    trackTab(tab)
})

chrome.tabs.onRemoved.addListener((tabId) => {
    tabState.delete(tabId)
})

chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
    chrome.tabs.get(details.sourceTabId, (sourceTab) => {
        if (chrome.runtime.lastError) {
            console.warn('Failed to read source tab info', chrome.runtime.lastError)
            return
        }

        if (!sourceTab || sourceTab.id === undefined) {
            return
        }

        const snapshot = snapshotTab(sourceTab)
        sourceTabSnapshot = snapshot
        trackTab(sourceTab)
    })
})

chrome.webNavigation.onCommitted.addListener((details) => {
    if (details.frameId !== 0) {
        return
    }

    chrome.tabs.get(details.tabId, (tab) => {
        if (chrome.runtime.lastError) {
            console.warn('Failed to read current tab info', chrome.runtime.lastError)
            return
        }

        var previousSnapshot = undefined
        if (sourceTabSnapshot != undefined) {
            console.log("new tab created:", details.tabId, details.transitionType)
            previousSnapshot = sourceTabSnapshot
            sourceTabSnapshot = undefined
        } else {
            console.log("no new tab created, nav within same tab")
            previousSnapshot = tabState.get(details.tabId);
        }

        const currentSnapshot = tab ? snapshotTab(tab) : undefined
        ensureGraphConnection(currentSnapshot, previousSnapshot, {
            transitionType: details.transitionType
        })

        trackTab(tab)
    })
})

