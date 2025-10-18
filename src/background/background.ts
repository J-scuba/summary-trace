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
    type?: 'page' | 'note'
    noteContent?: string
    topic?: string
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
let sourceTabSnapshot: TabSnapshot | undefined
const summarizingTabs = new Map<number, Promise<void>>()
const GRAPH_NODE_LIMIT = 400
const GRAPH_EDGE_LIMIT = 800
const SUMMARY_COOLDOWN_MS = 5 * 60 * 1000
const MAX_CONTENT_LENGTH = 16000
const MAX_SUMMARY_LENGTH = 4000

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
            lastVisited: timestamp,
            type: 'page'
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
    if (!node.type) {
        node.type = 'page'
    }

    if (index > 0) {
        nodes.splice(index, 1)
        nodes.unshift(node)
    }

    return node
}

function storageGet<T = any>(defaults: T): Promise<T> {
    return new Promise((resolve) => {
        chrome.storage.local.get(defaults as any, (items) => {
            if (chrome.runtime.lastError) {
                console.warn('Storage get failed', chrome.runtime.lastError)
                resolve(defaults)
                return
            }
            resolve(items as T)
        })
    })
}

function storageSet(items: Record<string, unknown>): Promise<void> {
    return new Promise((resolve) => {
        chrome.storage.local.set(items, () => {
            if (chrome.runtime.lastError) {
                console.warn('Storage set failed', chrome.runtime.lastError)
            }
            resolve()
        })
    })
}

type PageExtractionResult = {
    text: string
    title?: string
    description?: string
}

function collectPageSummaryPayload(): PageExtractionResult {
    const title = document.title
    const description =
        document.querySelector('meta[name="description"]')?.getAttribute('content') || ''
    const main = document.querySelector('main')
    const rawText = (main?.textContent || document.body?.innerText || '').replace(/\s+/g, ' ')
    const trimmed = rawText.trim().slice(0, 16000)

    return {
        text: trimmed,
        title,
        description
    }
}

async function extractPageSnapshot(tabId: number): Promise<PageExtractionResult | undefined> {
    return new Promise((resolve) => {
        chrome.scripting.executeScript(
            {
                target: { tabId },
                func: collectPageSummaryPayload
            },
            (results) => {
                if (chrome.runtime.lastError) {
                    console.warn('Failed to collect page content', chrome.runtime.lastError)
                    resolve(undefined)
                    return
                }

                const [injection] = results ?? []
                resolve(injection?.result as PageExtractionResult | undefined)
            }
        )
    })
}

async function generateSummaryFromContent(text: string, topic?: string): Promise<string | undefined> {
    const trimmed = text?.trim()
    if (!trimmed) {
        return undefined
    }

   if (!('Summarizer' in self)) {
       console.warn('Summarizer API not available');
       return
    }
    const availability = await Summarizer.availability();
    console.log("Summarizer availability:", availability);
    const aiSummarizer = Summarizer

    if (!aiSummarizer?.create) {
        console.warn('Chrome Summarize API unavailable in this context')
        return undefined
    }

    let summarizer: any
    try {
        summarizer = await aiSummarizer.create({ type: 'key-points', format: 'plain-text', length: 'short', monitor(m) {
            m.addEventListener('downloadprogress', (e: any) => console.debug(`Downloaded ${e.loaded * 100}%`));}})
        const payload: any = { text: trimmed }
        if (topic && topic.trim()) {
            payload.context = `Focus on information related to "${topic.trim()}".`
        }
        const result = await summarizer.summarize(text, {context : payload.context})
        console.log('Summarization result:', result)
        if (typeof result === 'string') {
            return result.trim().slice(0, MAX_SUMMARY_LENGTH)
        }
        if (result?.summary) {
            return String(result.summary).trim().slice(0, MAX_SUMMARY_LENGTH)
        }
        if (Array.isArray(result?.summaries)) {
            return result.summaries.join('\n').trim().slice(0, MAX_SUMMARY_LENGTH)
        }
    } catch (error) {
        console.warn('Summarizer invocation failed', error)
    } finally {
        try {
            summarizer?.destroy?.()
        } catch (error) {
            console.warn('Failed to dispose summarizer', error)
        }
    }

    return undefined
}

async function upsertSummaryNote(params: {
    pageId: string
    pageTitle?: string
    topic?: string
    summary: string
    timestamp: number
}) {
    const { pageId, pageTitle, topic, summary, timestamp } = params
    const defaults = { graphNodes: [], graphEdges: [] }
    const data = await storageGet<{ graphNodes: GraphNodeRecord[]; graphEdges: GraphEdgeRecord[] }>(
        defaults
    )

    const nodes: GraphNodeRecord[] = Array.isArray(data.graphNodes)
        ? [...data.graphNodes]
        : []
    const edges: GraphEdgeRecord[] = Array.isArray(data.graphEdges)
        ? [...data.graphEdges]
        : []

    const pageNode = upsertNode(nodes, pageId, pageTitle, timestamp, false)
    pageNode.type = 'page'

    const noteUrl = `note:${pageId}`
    const existingIndex = nodes.findIndex((node) => node.type === 'note' && node.url === noteUrl)
    const noteTitle = topic?.trim()
        ? `Insight: ${topic.trim()}`
        : `Insight for ${pageTitle || pageId}`
    const trimmedSummary = summary.trim().slice(0, MAX_SUMMARY_LENGTH)
    let noteId: string

    if (existingIndex >= 0) {
        const existingNode = nodes[existingIndex]
        noteId = existingNode.id
        const updatedNode: GraphNodeRecord = {
            ...existingNode,
            title: noteTitle,
            noteContent: trimmedSummary,
            topic: topic?.trim() || existingNode.topic,
            lastVisited: timestamp,
            visitCount: existingNode.visitCount ?? 0,
            type: 'note'
        }
        nodes.splice(existingIndex, 1)
        nodes.unshift(updatedNode)

        const existingEdgeIndex = edges.findIndex(
            (edge) => edge.source === pageNode.id && edge.target === noteId
        )
        if (existingEdgeIndex >= 0) {
            const existingEdge = edges[existingEdgeIndex]
            const updatedEdge: GraphEdgeRecord = {
                ...existingEdge,
                timestamp,
                weight: (existingEdge.weight ?? 0) + 1,
                transitionType: 'summary'
            }
            edges.splice(existingEdgeIndex, 1)
            edges.unshift(updatedEdge)
        } else {
            edges.unshift({
                id: `${pageNode.id}->${noteId}`,
                source: pageNode.id,
                target: noteId,
                timestamp,
                weight: 1,
                transitionType: 'summary'
            })
        }
    } else {
        noteId = `note::${timestamp.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        nodes.unshift({
            id: noteId,
            url: noteUrl,
            title: noteTitle,
            visitCount: 0,
            lastVisited: timestamp,
            type: 'note',
            noteContent: trimmedSummary,
            topic: topic?.trim() || undefined
        })
        edges.unshift({
            id: `${pageNode.id}->${noteId}`,
            source: pageNode.id,
            target: noteId,
            timestamp,
            weight: 1,
            transitionType: 'summary'
        })
    }

    await storageSet({
        graphNodes: nodes.slice(0, GRAPH_NODE_LIMIT),
        graphEdges: edges.slice(0, GRAPH_EDGE_LIMIT)
    })
}

async function shouldSkipSummary(pageId: string): Promise<boolean> {
    const defaults = { graphNodes: [] }
    const data = await storageGet<{ graphNodes: GraphNodeRecord[] }>(defaults)
    const nodes: GraphNodeRecord[] = Array.isArray(data.graphNodes) ? data.graphNodes : []
    const existingNote = nodes.find(
        (node) => node.type === 'note' && node.url === `note:${pageId}`
    )
    if (!existingNote) {
        return false
    }
    const lastVisited = existingNote.lastVisited ?? 0
    return Date.now() - lastVisited < SUMMARY_COOLDOWN_MS
}

async function summarizePageForGraph(
    tabId: number,
    currentSnapshot?: TabSnapshot,
    previousSnapshot?: TabSnapshot
) {
    console.log('summarizing page for graph', { tabId, currentSnapshot, previousSnapshot })
    if (!currentSnapshot?.url) {
        console.warn('No URL found in current snapshot')
        return
    }
    const normalizedCurrent = normalizeUrl(currentSnapshot.url)
    if (!normalizedCurrent) {
        console.warn('Invalid normalized URL', currentSnapshot.url)
        return
    }

    // if (await shouldSkipSummary(normalizedCurrent)) {
    //     return
    // }

    const extraction = await extractPageSnapshot(tabId)
    if (!extraction?.text || extraction.text.trim().length < 120) {
        console.warn('No text found in page snapshot')
        return
    }

    const topic = previousSnapshot?.title || previousSnapshot?.url || currentSnapshot.title || ''
    const summary = await generateSummaryFromContent(extraction.text, topic)
    if (!summary) {
        return
    }

    await upsertSummaryNote({
        pageId: normalizedCurrent,
        pageTitle: extraction.title || currentSnapshot.title || undefined,
        topic: topic.trim() ? topic : undefined,
        summary,
        timestamp: Date.now()
    })
}

function scheduleSummarization(
    tabId: number,
    currentSnapshot?: TabSnapshot,
    previousSnapshot?: TabSnapshot
) {
    console.debug('scheduling summarization for tab', tabId)
    if (!currentSnapshot?.id || !currentSnapshot.url) {
        console.warn('Invalid current snapshot', currentSnapshot)
        return
    }

    if (summarizingTabs.has(tabId)) {
        console.warn('Summarization already in progress for tab', tabId)
        return
    }

    const job = summarizePageForGraph(tabId, currentSnapshot, previousSnapshot)
        .catch((error) => {
            console.warn('Page summarization failed', error)
        })
        .finally(() => {
            summarizingTabs.delete(tabId)
        })

    summarizingTabs.set(tabId, job)
}

function ensureGraphConnection(
    current?: TabSnapshot,
    previous?: TabSnapshot,
    context?: { transitionType?: string }
) {
    console.debug('ensuring graph connection', { current, previous, context })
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
    console.debug('navigation committed', details)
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
        scheduleSummarization(details.tabId, currentSnapshot, previousSnapshot)
    })
})

