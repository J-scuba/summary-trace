// Background service worker for page analysis with Chrome AI
console.log('background worker loaded')

// Types for page analysis data
type PageAnalysis = {
    url: string
    title: string
    goal: string
    summary: string
    keyPoints: KeyPoint[]
    timestamp: number
}

type KeyPoint = {
    id: string
    title: string
    text: string
    reasoning?: string // Debug info from AI, not shown in UI
    sources: ParagraphSource[]
}

type ParagraphSource = {
    text: string
    xpath: string
}

type PageExtractionResult = {
    text: string
    title: string
    paragraphs: Array<{ text: string; xpath: string; tags: string[] }>
}

const allowedProtocols = new Set(['http:', 'https:'])
const analyzingTabs = new Map<number, Promise<void>>()
const MAX_CONTENT_LENGTH = 16000
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000 // 2 weeks in milliseconds

// {
//   "goal": "one sentence describing the page's main purpose",
//   "keyPoints": [
//     {
//       "text": "first key point",
//       "paragraphIndices": [0, 2]
//     },
//     {
//       "text": "second key point",
//       "paragraphIndices": [1, 3, 4]
//     }
//   ]
// }

const ParseWebPageResponseSchema = {
    type: 'object',
    properties: {
        goal: {
            type: 'string',
            description: 'One sentence describing the main purpose of the page, less than 20 words'
        },
        summary: {
            type: 'string',
            description: 'A streamlined simple story synthesizing all key points, less than 50 words'
        },
        keyPoints: {
            type: 'array',
            description: '3-5 most important points from the page',
            items: {
                type: 'object',
                properties: {
                    title: {
                        type: 'string',
                        description: 'A short one-line summary title for this key point, less than 10 words'
                    },
                    text: {
                        type: 'string',
                        description: 'Detailed explanation of this key point'
                    },
                    reasoning: {
                        type: 'string',
                        description: 'Debug information: Why was this key point selected? How does it relate to the page goal? How did you reason with the referenced paragraphs to arrive at this conclusion?'
                    },
                    paragraphIndices: {
                        type: 'array',
                        items: { type: 'number' }
                    }
                },
                required: ['title', 'text', 'reasoning', 'paragraphIndices']
            }
        }
    },
    required: ['goal', 'summary', 'keyPoints']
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

// Cache helper functions
async function getCachedAnalysis(url: string): Promise<PageAnalysis | null> {
    const cacheKey = `analysis_cache_${url}`

    try {
        const result = await chrome.storage.local.get(cacheKey)
        const cached = result[cacheKey] as PageAnalysis | undefined

        if (!cached) {
            console.log('💾 [Cache] No cached analysis found for:', url)
            return null
        }

        // Check if cache is expired (older than 2 weeks)
        const age = Date.now() - cached.timestamp
        if (age > CACHE_TTL_MS) {
            console.log(`💾 [Cache] Cached analysis expired (${Math.floor(age / (24 * 60 * 60 * 1000))} days old)`)
            // Remove expired cache
            await chrome.storage.local.remove(cacheKey)
            return null
        }

        const daysOld = Math.floor(age / (24 * 60 * 60 * 1000))
        console.log(`💾 [Cache] Found cached analysis (${daysOld} days old)`)
        return cached
    } catch (error) {
        console.warn('💾 [Cache] Error reading cache:', error)
        return null
    }
}

async function setCachedAnalysis(url: string, analysis: PageAnalysis): Promise<void> {
    const cacheKey = `analysis_cache_${url}`

    try {
        await chrome.storage.local.set({ [cacheKey]: analysis })
        console.log('💾 [Cache] Analysis cached for:', url)
    } catch (error) {
        console.warn('💾 [Cache] Error writing cache:', error)
    }
}

async function clearExpiredCache(): Promise<void> {
    try {
        const allItems = await chrome.storage.local.get(null)

        if (!allItems) {
            return
        }

        const now = Date.now()
        const keysToRemove: string[] = []

        for (const [key, value] of Object.entries(allItems)) {
            if (key.startsWith('analysis_cache_')) {
                const cached = value as PageAnalysis
                if (cached.timestamp && (now - cached.timestamp > CACHE_TTL_MS)) {
                    keysToRemove.push(key)
                }
            }
        }

        if (keysToRemove.length > 0) {
            await chrome.storage.local.remove(keysToRemove)
            console.log(`💾 [Cache] Cleared ${keysToRemove.length} expired cache entries`)
        }
    } catch (error) {
        console.warn('💾 [Cache] Error clearing expired cache:', error)
    }
}

// NOTE: collectPageContent() function moved to content.ts
// It now runs in the content script context where it has access to document

async function extractPageContent(tabId: number): Promise<PageExtractionResult | undefined> {
    console.log(`📝 [Extraction] Requesting content from tab ${tabId} via content script`)

    // First verify the tab still exists
    try {
        const tab = await chrome.tabs.get(tabId)
        console.log(`   Tab URL: ${tab.url}`)
        console.log(`   Tab status: ${tab.status}`)

        if (tab.status !== 'complete') {
            console.warn(`⚠️  [Extraction] Tab is still loading (status: ${tab.status}), waiting...`)
            // Wait a bit for the page to finish loading
            await new Promise(resolve => setTimeout(resolve, 500))
        }
    } catch (error) {
        console.error('❌ [Extraction] Tab does not exist:', tabId)
        return undefined
    }

    // Try with retries in case content script is still initializing
    const maxRetries = 3
    const retryDelay = 300

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        console.log(`   Attempt ${attempt}/${maxRetries}...`)

        const result = await new Promise<PageExtractionResult | undefined>((resolve) => {
            chrome.tabs.sendMessage(
                tabId,
                { type: 'EXTRACT_CONTENT' },
                (response) => {
                    if (chrome.runtime.lastError) {
                        console.warn(`   ⚠️  Attempt ${attempt} failed:`, chrome.runtime.lastError.message)
                        resolve(undefined)
                        return
                    }

                    if (!response) {
                        console.error('   ❌ Content script returned null/undefined')
                        resolve(undefined)
                        return
                    }

                    console.log('   ✅ Received result from content script')
                    resolve(response as PageExtractionResult)
                }
            )
        })

        if (result) {
            console.log('✅ [Extraction] Successfully received result')
            return result
        }

        // Wait before retrying (except on last attempt)
        if (attempt < maxRetries) {
            console.log(`   Waiting ${retryDelay}ms before retry...`)
            await new Promise(resolve => setTimeout(resolve, retryDelay))
        }
    }

    console.error('❌ [Extraction] All retry attempts failed')
    console.error('   Possible causes:')
    console.error('   - Content script not loaded (chrome://, restricted page, etc.)')
    console.error('   - Content script failed to initialize')
    console.error('   - Page was navigated away')
    console.error('   Try: Open PAGE console (F12) and look for "Search Compass content script loaded"')
    return undefined
}

// Use Chrome Prompt API to analyze page with structured output
async function analyzePageWithAI(
    text: string,
    paragraphs: Array<{ text: string; xpath: string; tags: string[] }>
): Promise<{ goal: string; summary: string; keyPoints: KeyPoint[] } | undefined> {
    if (!text?.trim()) {
        return undefined
    }

    // Check if Prompt API is available
    const availability = await LanguageModel.availability();
    if (!availability) {
        console.error('❌ Chrome Prompt API not available!')
        console.error('   To enable the Prompt API:')
        console.error('   1. Use Chrome Canary: https://www.google.com/chrome/canary/')
        console.error('   2. Enable flags:')
        console.error('      - chrome://flags/#prompt-api-for-gemini-nano → Enabled')
        console.error('      - chrome://flags/#optimization-guide-on-device-model → Enabled BypassPerfRequirement')
        console.error('      - chrome://flags/#optimization-guide-model-execution → Enabled BypassPerfRequirement')
        console.error('   3. Restart Chrome')
        console.error('   4. Download model at chrome://components/ (find "Optimization Guide On Device Model")')
        console.error('   5. Reference: https://developer.chrome.com/docs/ai/prompt-api')
        return undefined
    }

    const ai = (self as any).ai

    try {
        // Check availability
        const availability = await LanguageModel.availability()
        console.log('🤖 Prompt API availability:', availability)

        if (availability === 'unavailable') {
            console.error('❌ Prompt API not available on this device')
            console.error('   Possible reasons:')
            console.error('   - AI model not downloaded (check chrome://components/)')
            console.error('   - Device doesn\'t meet requirements')
            console.error('   - Try enabling: chrome://flags/#optimization-guide-on-device-model')
            console.error('   - Set to: "Enabled BypassPerfRequirement"')
            return undefined
        }

        console.log('✅ Prompt API is ready!')

        // Create language model session with JSON schema constraint
        const session = await LanguageModel.create({
            systemPrompt: `You are a helpful assistant that analyzes web pages.

Your task:
1. Identify the main goal/purpose of the page in one clear sentence (< 20 words)
2. Synthesize all the information into a streamlined simple story (< 50 words) that gives the reader a quick understanding
3. Extract 3-5 key points (the most important information from the page)
4. For each key point, identify which numbered paragraphs support it

The summary should be a cohesive narrative that flows naturally, not just a list.
The paragraphIndices should contain the paragraph numbers (0-indexed) that provide evidence for each key point.`
        })

        // Build prompt with numbered paragraphs and tag metadata
        const numberedParagraphs = paragraphs
            .map((p, i) => {
                const tagInfo = p.tags.length > 0 ? ` [tags: ${p.tags.join(', ')}]` : ''
                return `[${i}]${tagInfo} ${p.text}`
            })
            .join('\n\n')

        const prompt = `Analyze this web page and extract the goal and key points.

Instructions:
- Pay attention to HTML tag metadata (e.g., h1, h2, h3 for headings; contains-strong for emphasized text)
- Headings (h1-h6) often indicate important topics and should be prioritized
- Content with 'contains-strong' or 'contains-emphasis' may indicate key information
- Use the tag information to help determine which paragraphs are most important

Page content (paragraphs numbered for reference with HTML tag metadata):

${numberedParagraphs.slice(0, 60000)}`

        console.debug(' original paragraphs:', numberedParagraphs)

        console.log('🤖 Sending prompt to AI (truncated):', prompt)
        const response = await session.prompt(prompt, { responseConstraint: ParseWebPageResponseSchema })
        console.log('🤖 AI raw response:', response.substring(0, 500))

        // Parse JSON response (schema constraint ensures correct format)
        let jsonMatch = response.match(/\{[\s\S]*\}/)
        if (!jsonMatch) {
            console.warn('❌ No JSON found in AI response')
            return undefined
        }

        const result = JSON.parse(jsonMatch[0])
        console.log('📊 Parsed JSON structure:', result)

        // Validate the response has the expected structure
        if (!result.keyPoints || !Array.isArray(result.keyPoints)) {
            console.error('❌ AI response missing keyPoints array:', result)
            return undefined
        }

        // Map to our internal KeyPoint format with sources
        const keyPoints: KeyPoint[] = result.keyPoints.map((kp: any, index: number) => {
            const paragraphIndices = (kp.paragraphIndices || [])
                .filter((idx: number) => idx >= 0 && idx < paragraphs.length)

            const sources: ParagraphSource[] = paragraphIndices
                .map((idx: number) => ({
                    text: paragraphs[idx].text,
                    xpath: paragraphs[idx].xpath
                }))

            // Log reasoning for debugging
            if (kp.reasoning) {
                console.log(`🧠 [Debug] Key Point ${index + 1} Reasoning:`, kp.reasoning)
            }

            // Store the smallest paragraph index for sorting
            const smallestIndex = paragraphIndices.length > 0 ? Math.min(...paragraphIndices) : 999999

            return {
                id: `kp-${index}`,
                title: kp.title || 'Key Point',
                text: kp.text,
                reasoning: kp.reasoning, // Store but don't show in UI
                sources,
                _sortIndex: smallestIndex // Temporary field for sorting
            }
        })

        if (keyPoints.length === 0) {
            console.warn('⚠️  AI returned 0 key points')
            return undefined
        }

        // Sort key points by their smallest referenced paragraph index (reading order)
        keyPoints.sort((a, b) => (a._sortIndex || 0) - (b._sortIndex || 0))

        // Re-assign IDs after sorting to maintain sequential numbering
        keyPoints.forEach((kp, idx) => {
            kp.id = `kp-${idx}`
            delete (kp as any)._sortIndex // Remove temporary sorting field
        })

        console.log(`✅ Processed ${keyPoints.length} key points with sources (sorted by reading order)`)

        // Validate summary
        const summary = result.summary || ''
        const wordCount = summary.split(' ').length
        if (wordCount > 60) {
            console.warn(`⚠️  AI summary is longer than expected (${wordCount} words, target: <50)`)
        } else {
            console.log(`📝 Summary length: ${wordCount} words`)
        }

        await session.destroy()

        return {
            goal: result.goal || 'Unknown goal',
            summary: summary || 'No summary available',
            keyPoints
        }
    } catch (error) {
        console.warn('AI analysis failed', error)
        return undefined
    }
}

async function analyzeCurrentPage(tabId: number, url: string) {
    console.log('🚀 [Analysis] Starting analysis for:', url)
    console.log('   Tab ID:', tabId)

    // Check if URL is analyzable (not chrome://, extension://, etc.)
    try {
        const urlObj = new URL(url)
        if (!allowedProtocols.has(urlObj.protocol)) {
            console.warn('❌ [Analysis] URL protocol not allowed:', urlObj.protocol)
            await chrome.storage.local.set({
                currentPageAnalysis: null,
                analysisError: {
                    type: 'invalid_url',
                    message: `Cannot analyze ${urlObj.protocol} pages. Only http:// and https:// pages are supported.`,
                    url
                }
            })
            return
        }
    } catch (e) {
        console.warn('❌ [Analysis] Invalid URL format:', url)
        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: { type: 'invalid_url', message: 'Invalid URL format', url }
        })
        return
    }

    const normalized = normalizeUrl(url)
    if (!normalized) {
        console.warn('❌ [Analysis] URL normalization failed:', url)
        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: { type: 'invalid_url', message: 'Could not normalize URL', url }
        })
        return
    }

    // Check cache first
    const cachedAnalysis = await getCachedAnalysis(normalized)
    if (cachedAnalysis) {
        console.log('✅ [Analysis] Using cached analysis')
        // Clear first to ensure storage.onChanged fires
        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: null
        })
        // Then set the cached analysis to trigger UI update
        await chrome.storage.local.set({
            currentPageAnalysis: cachedAnalysis,
            analysisError: null
        })
        return
    }

    console.log('📥 [Analysis] No cache found, extracting page content...')
    const extraction = await extractPageContent(tabId)

    if (!extraction) {
        console.error('❌ [Analysis] Failed to extract content - script execution failed')
        console.error('   Possible reasons:')
        console.error('   1. Page is on a restricted domain (chrome://, chrome-extension://, etc.)')
        console.error('   2. Content Security Policy blocks script injection')
        console.error('   3. Tab was closed during extraction')
        console.error('   4. Page requires specific permissions')

        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: {
                type: 'extraction_failed',
                message: 'Failed to inject content extraction script. This page may have restrictions that prevent analysis. Try a different page or check the console for details.',
                url: normalized
            }
        })
        return
    }

    console.log(`📊 [Analysis] Extraction result: ${extraction.paragraphs?.length || 0} paragraphs, ${extraction.text?.length || 0} chars`)

    if (!extraction.text || extraction.text.trim().length < 100) {
        console.warn('❌ [Analysis] Insufficient content on page')
        console.warn(`   Text length: ${extraction.text?.length || 0} chars (minimum 100)`)
        console.warn(`   Paragraphs: ${extraction.paragraphs?.length || 0}`)
        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: {
                type: 'insufficient_content',
                message: `Insufficient content extracted (${extraction.text?.length || 0} chars, ${extraction.paragraphs?.length || 0} paragraphs). This page may have dynamic content that hasn't loaded yet, or uses an unusual structure.`,
                url: normalized,
                stats: {
                    textLength: extraction.text?.length || 0,
                    paragraphCount: extraction.paragraphs?.length || 0
                }
            }
        })
        return
    }

    console.log('🤖 [Analysis] Sending to AI for analysis...')
    const analysis = await analyzePageWithAI(extraction.text, extraction.paragraphs)

    if (!analysis) {
        console.warn('❌ [Analysis] AI analysis failed')
        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: {
                type: 'ai_failed',
                message: 'AI analysis failed. Make sure Chrome AI is enabled and the model is downloaded.',
                url: normalized
            }
        })
        return
    }

    console.log(`✅ [Analysis] AI returned: goal + summary + ${analysis.keyPoints.length} key points`)

    const pageAnalysis: PageAnalysis = {
        url: normalized,
        title: extraction.title,
        goal: analysis.goal,
        summary: analysis.summary,
        keyPoints: analysis.keyPoints,
        timestamp: Date.now()
    }

    // Store successful analysis and clear any previous errors
    await chrome.storage.local.set({
        currentPageAnalysis: pageAnalysis,
        analysisError: null
    })

    // Cache the analysis for future use
    await setCachedAnalysis(normalized, pageAnalysis)

    console.log('✅ [Analysis] Complete! Analysis stored in chrome.storage and cache')
}

function scheduleAnalysis(tabId: number, url: string) {
    console.debug('Scheduling analysis for tab', tabId)

    if (analyzingTabs.has(tabId)) {
        console.warn('Analysis already in progress for tab', tabId)
        return
    }

    const job = analyzeCurrentPage(tabId, url)
        .catch((error) => {
            console.warn('Page analysis failed', error)
        })
        .finally(() => {
            analyzingTabs.delete(tabId)
        })

    analyzingTabs.set(tabId, job)
}

// NOTE: Automatic analysis on navigation is disabled
// Users must manually click "Analyze Page" button to trigger analysis
// If you want to re-enable automatic analysis, uncomment the code below:
//
// chrome.webNavigation.onCompleted.addListener((details) => {
//     if (details.frameId !== 0) return
//     chrome.tabs.get(details.tabId, (tab) => {
//         if (chrome.runtime.lastError || !tab?.url) return
//         setTimeout(() => scheduleAnalysis(details.tabId, tab.url!), 2000)
//     })
// })

// Listen for messages from content script or side panel
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'GET_CURRENT_ANALYSIS') {
        chrome.storage.local.get(['currentPageAnalysis'], (items) => {
            sendResponse(items.currentPageAnalysis)
        })
        return true // Keep channel open for async response
    }

    if (message.type === 'ANALYZE_CURRENT_TAB') {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            const tab = tabs[0]
            if (tab?.id && tab.url) {
                scheduleAnalysis(tab.id, tab.url)
                sendResponse({ success: true })
            } else {
                sendResponse({ success: false, error: 'No active tab' })
            }
        })
        return true
    }
})

// Clean up expired cache when extension loads or updates
chrome.runtime.onInstalled.addListener(async () => {
    console.log('Extension installed/updated')
    await clearExpiredCache()
})

// Clean up expired cache when service worker starts
chrome.runtime.onStartup.addListener(async () => {
    console.log('Service worker started')
    await clearExpiredCache()
})

// Open side panel when extension icon is clicked
chrome.action.onClicked.addListener(async (tab) => {
    if (tab.id) {
        await chrome.sidePanel.open({ tabId: tab.id })
    }
})
