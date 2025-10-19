// Background service worker for page analysis with Chrome AI
console.log('background worker loaded')

// Types for page analysis data
type PageAnalysis = {
    url: string
    title: string
    goal: string
    keyPoints: KeyPoint[]
    timestamp: number
}

type KeyPoint = {
    id: string
    text: string
    sources: ParagraphSource[]
}

type ParagraphSource = {
    text: string
    xpath: string
}

type PageExtractionResult = {
    text: string
    title: string
    paragraphs: Array<{ text: string; xpath: string }>
}

const allowedProtocols = new Set(['http:', 'https:'])
const analyzingTabs = new Map<number, Promise<void>>()
const MAX_CONTENT_LENGTH = 16000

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
        goal: { type: 'string' },
        keyPoints: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    text: { type: 'string' },
                    paragraphIndices: {
                        type: 'array',
                        items: { type: 'number' }
                    }
                },
                required: ['text', 'paragraphIndices']
            }           
        }
    },
    required: ['goal', 'keyPoints']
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
    paragraphs: Array<{ text: string; xpath: string }>
): Promise<{ goal: string; keyPoints: KeyPoint[] } | undefined> {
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

        // Create language model session
        const session = await LanguageModel.create({
            systemPrompt: `You are a helpful assistant that analyzes web pages. Your task is to:
1. Identify the main goal/purpose of the page in one clear sentence
2. Extract 3-5 key points (most important information)
3. For each key point, identify which paragraphs from the page support it

The paragraphIndices should reference the paragraph numbers (0-indexed) that support each key point.`
        })

        // Build prompt with numbered paragraphs
        const numberedParagraphs = paragraphs
            .map((p, i) => `[${i}] ${p.text}`)
            .join('\n\n')

        const prompt = `Analyze this web page and extract the goal and key points.

Page content (paragraphs numbered for reference):

${numberedParagraphs.slice(0, 12000)}

Respond with JSON only.`

        const response = await session.prompt(prompt, {responseConstraint:ParseWebPageResponseSchema})
        console.log('🤖 AI raw response:', response.substring(0, 500))

        // Parse JSON response
        let jsonMatch = response.match(/\{[\s\S]*\}/)
        if (!jsonMatch) {
            console.warn('❌ No JSON found in AI response')
            return undefined
        }

        const result = JSON.parse(jsonMatch[0])
        console.log('📊 Parsed JSON structure:', Object.keys(result))

        // Handle different response formats
        let keyPoints: KeyPoint[] = []

        // Format 1: Our requested format with keyPoints array
        if (result.keyPoints && Array.isArray(result.keyPoints)) {
            console.log('✅ Using keyPoints format')
            keyPoints = result.keyPoints.map((kp: any, index: number) => {
                const sources: ParagraphSource[] = (kp.paragraphIndices || [])
                    .filter((idx: number) => idx >= 0 && idx < paragraphs.length)
                    .map((idx: number) => ({
                        text: paragraphs[idx].text,
                        xpath: paragraphs[idx].xpath
                    }))

                return {
                    id: `kp-${index}`,
                    text: kp.text,
                    sources
                }
            })
        }
        // Format 2: AI's actual format with key_points (nested structure)
        else if (result.key_points && Array.isArray(result.key_points)) {
            console.log('⚠️  Using key_points format (AI chose different structure)')
            keyPoints = result.key_points.flatMap((section: any, sectionIdx: number) => {
                const topic = section.topic || `Topic ${sectionIdx + 1}`
                const points = section.points || []

                // Each point in the section becomes a key point
                return points.map((point: string, pointIdx: number) => ({
                    id: `kp-${sectionIdx}-${pointIdx}`,
                    text: `${topic}: ${point}`,
                    sources: [] // AI didn't provide paragraph indices, so no sources
                }))
            })
        }
        else {
            console.error('❌ Unknown AI response format:', result)
            return undefined
        }

        if (keyPoints.length === 0) {
            console.warn('⚠️  AI returned 0 key points')
            return undefined
        }

        console.log(`✅ Processed ${keyPoints.length} key points`)

        await session.destroy()

        return {
            goal: result.goal || 'Unknown goal',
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

    console.log('📥 [Analysis] Extracting page content...')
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

    console.log(`✅ [Analysis] AI returned: goal + ${analysis.keyPoints.length} key points`)

    const pageAnalysis: PageAnalysis = {
        url: normalized,
        title: extraction.title,
        goal: analysis.goal,
        keyPoints: analysis.keyPoints,
        timestamp: Date.now()
    }

    // Store successful analysis and clear any previous errors
    await chrome.storage.local.set({
        currentPageAnalysis: pageAnalysis,
        analysisError: null
    })
    console.log('✅ [Analysis] Complete! Analysis stored in chrome.storage')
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

// Listen for tab navigation
chrome.webNavigation.onCompleted.addListener((details) => {
    console.debug('Navigation completed', details)

    // Only handle main frame (not iframes)
    if (details.frameId !== 0) {
        return
    }

    chrome.tabs.get(details.tabId, (tab) => {
        if (chrome.runtime.lastError || !tab?.url) {
            console.warn('Failed to get tab info', chrome.runtime.lastError)
            return
        }

        // Delay analysis to let page load and content script initialize
        setTimeout(() => {
            scheduleAnalysis(details.tabId, tab.url!)
        }, 2000) // Increased from 1000ms to 2000ms to give content script time to load
    })
})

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

// Analyze current tab when extension loads
chrome.runtime.onInstalled.addListener(() => {
    console.log('Extension installed/updated')
})
