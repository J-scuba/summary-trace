// Background service worker for page analysis with Chrome AI
console.log('background worker loaded')

// Types for page analysis data
type PageAnalysis = {
    url: string
    title: string
    goal?: string // Optional to support progressive loading
    summary?: string // Optional to support progressive loading
    keyPoints?: KeyPoint[] // Optional to support progressive loading
    timestamp: number
    isComplete?: boolean // Track if all analysis is done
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

// Pre-created AI sessions for faster analysis
let goalSession: any = null
let summarySession: any = null
let keyPointsSession: any = null

// Store current page paragraphs for Q&A
let currentPageParagraphs: Array<{ text: string; xpath: string; tags: string[] }> = []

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

// Schema for extracting page goal only
const GoalSchema = {
    type: 'object',
    properties: {
        goal: {
            type: 'string',
            description: 'One sentence describing the main purpose of the page, less than 20 words'
        }
    },
    required: ['goal']
}

// Schema for extracting summary based on goal
const SummarySchema = {
    type: 'object',
    properties: {
        summary: {
            type: 'string',
            description: 'A streamlined simple story synthesizing all key points, less than 50 words'
        }
    },
    required: ['summary']
}

// Schema for extracting key points
const KeyPointsSchema = {
    type: 'object',
    properties: {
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
    required: ['keyPoints']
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

// Helper to check AI availability
async function checkAIAvailability(): Promise<boolean> {
    try {
        const availability = LanguageModel.availability()
        console.log('🤖 Prompt API availability:', availability)

        if (availability === 'unavailable' || !availability) {
            console.error('❌ Prompt API not available on this device')
            console.error('   Possible reasons:')
            console.error('   - AI model not downloaded (check chrome://components/)')
            console.error('   - Device doesn\'t meet requirements')
            console.error('   - Try enabling: chrome://flags/#optimization-guide-on-device-model')
            console.error('   - Set to: "Enabled BypassPerfRequirement"')
            
            if (navigator.userActivation.isActive) {
                console.log('✅ User activation detected')
            } else {
                console.log('⚠️  No user activation detected')
                return false
            }
        }

        console.log('✅ Prompt API is ready!')
        return true
    } catch (error) {
        console.error('❌ Error checking AI availability:', error)
        return false
    }
}

// Helper to build numbered paragraphs string
function buildNumberedParagraphs(paragraphs: Array<{ text: string; xpath: string; tags: string[] }>): string {
    return paragraphs
        .map((p, i) => {
            const tagInfo = p.tags.length > 0 ? ` [tags: ${p.tags.join(', ')}]` : ''
            return `[${i}]${tagInfo} ${p.text}`
        })
        .join('\n\n')
}

// Session management functions
async function createAISessions() {
    console.log('🚀 [Session Management] Creating AI sessions...')
    try {
        // Create all three sessions in parallel
        const [goal, summary, keyPoints] = await Promise.all([
            LanguageModel.create({
                systemPrompt: 'Identify the main purpose of web pages concisely.'
            }),
            LanguageModel.create({
                systemPrompt: 'Summarize web pages in under 50 words.'
            }),
            LanguageModel.create({
                systemPrompt: 'You are a helpful assistant that identifies key points from web pages.'
            })
        ])

        goalSession = goal
        summarySession = summary
        keyPointsSession = keyPoints

        console.log('✅ [Session Management] All three AI sessions created and ready')
    } catch (error) {
        console.error('❌ [Session Management] Failed to create sessions:', error)
    }
}

async function resetAISessions() {
    console.log('🔄 [Session Management] Resetting AI sessions...')
    await destroyAISessions()
    await createAISessions()
}

async function destroyAISessions() {
    console.log('🗑️  [Session Management] Destroying AI sessions...')

    const destroyPromises = []

    if (goalSession) {
        destroyPromises.push(goalSession.destroy())
        goalSession = null
    }

    if (summarySession) {
        destroyPromises.push(summarySession.destroy())
        summarySession = null
    }

    if (keyPointsSession) {
        destroyPromises.push(keyPointsSession.destroy())
        keyPointsSession = null
    }

    await Promise.all(destroyPromises)
    console.log('✅ [Session Management] All sessions destroyed')
}

// Step 1: Extract page goal with streaming (fast, minimal prompt)
async function extractGoal(
    paragraphs: Array<{ text: string; xpath: string; tags: string[] }>,
    onChunk: (chunk: string) => void
): Promise<string | undefined> {
    try {
        // Use pre-created session if available
        if (!goalSession) {
            console.error('❌ Goal session not initialized')
            return undefined
        }

        // Only use headings and first few paragraphs for speed
        const headings = paragraphs
            .filter(p => p.tags.some(t => ['h1', 'h2', 'h3'].includes(t)))
            .slice(0, 5)
            .map(p => p.text)
            .join(' ')

        const firstParagraphs = paragraphs
            .slice(0, 3)
            .map(p => p.text)
            .join(' ')

        const prompt = `Main purpose in one sentence (max 20 words):

Headings: ${headings || 'N/A'}

Content: ${firstParagraphs.slice(0, 1000)}`

        console.log('🤖 [Step 1/3] Streaming goal extraction...')

        // Benchmarking: Start time
        const startTime = performance.now()
        let firstChunkTime: number | null = null

        let fullGoal = ''
        const stream = await goalSession.promptStreaming(prompt)

        for await (const chunk of stream) {
            // Benchmark: Time to first chunk
            if (firstChunkTime === null) {
                firstChunkTime = performance.now()
                const ttfc = ((firstChunkTime - startTime) / 1000).toFixed(2)
                console.log(`⏱️  [Goal] Time to first chunk: ${ttfc}s`)
            }

            fullGoal += chunk
            onChunk(chunk)
        }

        // Benchmark: Total time
        const endTime = performance.now()
        const totalTime = ((endTime - startTime) / 1000).toFixed(2)
        console.log(`⏱️  [Goal] Total time: ${totalTime}s`)
        console.log(`✅ [Step 1/3] Goal extracted: "${fullGoal.trim()}"`)

        return fullGoal.trim()
    } catch (error) {
        console.error('❌ Goal extraction failed:', error)
        return undefined
    }
}

// Step 2: Extract summary with streaming (fast, essential content only)
async function extractSummary(
    paragraphs: Array<{ text: string; xpath: string; tags: string[] }>,
    onChunk: (chunk: string) => void
): Promise<string | undefined> {
    try {
        // Use pre-created session if available
        if (!summarySession) {
            console.error('❌ Summary session not initialized')
            return undefined
        }

        // Use headings and first 10 paragraphs for context
        const headings = paragraphs
            .filter(p => p.tags.some(t => ['h1', 'h2', 'h3', 'h4'].includes(t)))
            .slice(0, 8)
            .map(p => p.text)
            .join('. ')

        const mainContent = paragraphs
            .slice(0, 10)
            .map(p => p.text)
            .join(' ')

        const prompt = `Summarize in under 50 words:

${headings ? `Key topics: ${headings}` : ''}

Content: ${mainContent.slice(0, 2000)}`

        console.log('🤖 [Step 2/3] Streaming summary extraction...')

        // Benchmarking: Start time
        const startTime = performance.now()
        let firstChunkTime: number | null = null

        let fullSummary = ''
        const stream = await summarySession.promptStreaming(prompt)

        for await (const chunk of stream) {
            // Benchmark: Time to first chunk
            if (firstChunkTime === null) {
                firstChunkTime = performance.now()
                const ttfc = ((firstChunkTime - startTime) / 1000).toFixed(2)
                console.log(`⏱️  [Summary] Time to first chunk: ${ttfc}s`)
            }

            fullSummary += chunk
            onChunk(chunk)
        }

        // Benchmark: Total time
        const endTime = performance.now()
        const totalTime = ((endTime - startTime) / 1000).toFixed(2)
        console.log(`⏱️  [Summary] Total time: ${totalTime}s`)
        console.log(`✅ [Step 2/3] Summary extracted: "${fullSummary.trim()}"`)

        return fullSummary.trim()
    } catch (error) {
        console.error('❌ Summary extraction failed:', error)
        return undefined
    }
}

// Step 3: Extract key points with sources (independent, can run in parallel)
async function extractKeyPoints(
    paragraphs: Array<{ text: string; xpath: string; tags: string[] }>
): Promise<KeyPoint[] | undefined> {
    try {
        // Use pre-created session if available
        if (!keyPointsSession) {
            console.error('❌ Key points session not initialized')
            return undefined
        }

        const numberedParagraphs = buildNumberedParagraphs(paragraphs)
        const prompt = `Extract 3-5 key points from this web page. For each key point, identify which numbered paragraphs support it.

Instructions:
- Pay attention to HTML tag metadata (headings, emphasized text)
- Headings (h1-h6) often indicate important topics
- Each key point needs: title, detailed text, reasoning, and paragraphIndices
- The paragraphIndices should contain paragraph numbers (0-indexed) that provide evidence
- Focus on the most important and distinctive information

Page content:

${numberedParagraphs.slice(0, 6000)}`

        console.log('🤖 [Step 3/3] Extracting key points...')

        // Benchmarking: Start time
        const startTime = performance.now()

        const response = await keyPointsSession.prompt(prompt, { responseConstraint: KeyPointsSchema })

        // Benchmark: Response time
        const responseTime = performance.now()
        const ttfr = ((responseTime - startTime) / 1000).toFixed(2)
        console.log(`⏱️  [Key Points] Time to response: ${ttfr}s`)

        const jsonMatch = response.match(/\{[\s\S]*\}/)
        if (!jsonMatch) return undefined

        const result = JSON.parse(jsonMatch[0])

        if (!result.keyPoints || !Array.isArray(result.keyPoints)) {
            console.error('❌ AI response missing keyPoints array')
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
                reasoning: kp.reasoning,
                sources,
                _sortIndex: smallestIndex
            }
        })

        // Sort key points by their smallest referenced paragraph index (reading order)
        keyPoints.sort((a, b) => (a._sortIndex || 0) - (b._sortIndex || 0))

        // Re-assign IDs after sorting
        keyPoints.forEach((kp, idx) => {
            kp.id = `kp-${idx}`
            delete (kp as any)._sortIndex
        })

        // Benchmark: Total time
        const endTime = performance.now()
        const totalTime = ((endTime - startTime) / 1000).toFixed(2)
        console.log(`⏱️  [Key Points] Total time: ${totalTime}s`)
        console.log(`✅ [Step 3/3] Extracted ${keyPoints.length} key points (sorted by reading order)`)

        return keyPoints
    } catch (error) {
        console.error('❌ Key points extraction failed:', error)
        return undefined
    }
}

// Answer user question using the keyPoints session
async function answerQuestion(question: string): Promise<{ answer: string; paragraphIndices: number[]; xpaths: string[] } | undefined> {
    console.log('❓ [Q&A] Processing question:', question)

    if (!keyPointsSession) {
        console.error('❌ [Q&A] Key points session not initialized')
        return undefined
    }

    if (currentPageParagraphs.length === 0) {
        console.error('❌ [Q&A] No paragraphs available. Run analysis first.')
        return undefined
    }

    try {
        const numberedParagraphs = buildNumberedParagraphs(currentPageParagraphs)

        const qaSchema = {
            type: 'object',
            properties: {
                answer: {
                    type: 'string',
                    description: 'The answer to the user\'s question based on the page content'
                },
                paragraphIndices: {
                    type: 'array',
                    items: { type: 'number' },
                    description: 'Array of paragraph indices (0-indexed) that support this answer'
                }
            },
            required: ['answer', 'paragraphIndices']
        }

        const prompt = `Answer the following question based on the page content. Reference specific paragraphs that support your answer.

Question: ${question}

Instructions:
- Provide a clear, concise answer (2-4 sentences)
- Include paragraphIndices array with the paragraph numbers that support your answer
- Only reference paragraphs that are directly relevant

Page content:

${numberedParagraphs.slice(0, 6000)}`

        console.log('🤖 [Q&A] Sending question to AI...')
        const startTime = performance.now()

        const response = await keyPointsSession.prompt(prompt, { responseConstraint: qaSchema })

        const endTime = performance.now()
        const totalTime = ((endTime - startTime) / 1000).toFixed(2)
        console.log(`⏱️  [Q&A] Response time: ${totalTime}s`)

        const jsonMatch = response.match(/\{[\s\S]*\}/)
        if (!jsonMatch) {
            console.error('❌ [Q&A] Invalid JSON response')
            return undefined
        }

        const result = JSON.parse(jsonMatch[0])

        if (!result.answer) {
            console.error('❌ [Q&A] Missing answer in response')
            return undefined
        }

        // Validate paragraph indices and map to xpaths
        const validIndices = (result.paragraphIndices || [])
            .filter((idx: number) => idx >= 0 && idx < currentPageParagraphs.length)

        // Map indices to xpaths from the actual paragraphs
        const xpaths = validIndices
            .map((idx: number) => currentPageParagraphs[idx].xpath)
            .filter((xpath: string) => xpath !== undefined)

        console.log(`✅ [Q&A] Answer generated (${validIndices.length} source paragraphs, ${xpaths.length} valid xpaths)`)

        return {
            answer: result.answer,
            paragraphIndices: validIndices,
            xpaths
        }
    } catch (error) {
        console.error('❌ [Q&A] Failed:', error)
        return undefined
    }
}

async function analyzeCurrentPage(tabId: number, url: string, forceRegenerate: boolean = false) {
    console.log('🚀 [Analysis] Starting analysis for:', url)
    console.log('   Tab ID:', tabId)
    console.log('   Force regenerate:', forceRegenerate)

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

    // Check cache first (unless force regenerate)
    if (!forceRegenerate) {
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

    // Check AI availability first
    const aiAvailable = await checkAIAvailability()
    if (!aiAvailable) {
        console.warn('❌ [Analysis] AI not available')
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

    // Parallel analysis with UI updates as each completes
    const timestamp = Date.now()

    // Initialize partial analysis
    const partialAnalysis: PageAnalysis = {
        url: normalized,
        title: extraction.title,
        timestamp,
        isComplete: false
    }

    // Initialize with empty state to show loading indicators
    await chrome.storage.local.set({
        currentPageAnalysis: { ...partialAnalysis },
        analysisError: null
    })

    // Store paragraphs for Q&A
    currentPageParagraphs = extraction.paragraphs
    console.log(`📚 [Q&A] Stored ${currentPageParagraphs.length} paragraphs for Q&A`)

    console.log('🤖 [Analysis] Starting parallel analysis with streaming (3 sessions simultaneously)...')

    // Kick off all three AI sessions in parallel with streaming callbacks
    const goalPromise = extractGoal(extraction.paragraphs, async (chunk) => {
        // Stream goal chunks to UI
        partialAnalysis.goal = partialAnalysis.goal ? partialAnalysis.goal + chunk : chunk
        await chrome.storage.local.set({
            currentPageAnalysis: { ...partialAnalysis },
            analysisError: null
        })
    })

    const summaryPromise = extractSummary(extraction.paragraphs, async (chunk) => {
        // Stream summary chunks to UI
        partialAnalysis.summary = partialAnalysis.summary ? partialAnalysis.summary + chunk : chunk
        await chrome.storage.local.set({
            currentPageAnalysis: { ...partialAnalysis },
            analysisError: null
        })
    })

    const keyPointsPromise = extractKeyPoints(extraction.paragraphs)

    // Handle goal completion
    goalPromise.then((goal) => {
        if (!goal) {
            console.warn('❌ [Analysis] Failed to extract goal')
            return
        }
        console.log('✅ [Analysis] Goal streaming complete')
    }).catch((error) => {
        console.error('❌ [Analysis] Goal extraction error:', error)
    })

    // Handle summary completion
    summaryPromise.then((summary) => {
        if (!summary) {
            console.warn('❌ [Analysis] Failed to extract summary')
            return
        }
        console.log('✅ [Analysis] Summary streaming complete')
    }).catch((error) => {
        console.error('❌ [Analysis] Summary extraction error:', error)
    })

    // Handle key points completion
    keyPointsPromise.then((keyPoints) => {
        if (!keyPoints || keyPoints.length === 0) {
            console.warn('❌ [Analysis] Failed to extract key points')
            return
        }
        partialAnalysis.keyPoints = keyPoints
        chrome.storage.local.set({
            currentPageAnalysis: { ...partialAnalysis },
            analysisError: null
        })
        console.log(`✅ [Analysis] Key points sent to UI (${keyPoints.length} points)`)
    }).catch((error) => {
        console.error('❌ [Analysis] Key points extraction error:', error)
    })

    // Wait for all three to complete
    const [goal, summary, keyPoints] = await Promise.all([goalPromise, summaryPromise, keyPointsPromise])

    // Check if any failed
    if (!goal || !summary || !keyPoints || keyPoints.length === 0) {
        console.warn('❌ [Analysis] One or more AI extractions failed')
        await chrome.storage.local.set({
            currentPageAnalysis: null,
            analysisError: {
                type: 'ai_failed',
                message: 'AI analysis partially failed. Some content may not have been extracted.',
                url: normalized
            }
        })
        return
    }

    // Mark as complete
    partialAnalysis.isComplete = true
    const pageAnalysis: PageAnalysis = partialAnalysis

    await chrome.storage.local.set({
        currentPageAnalysis: pageAnalysis,
        analysisError: null
    })
    console.log('✅ [Analysis] All three extractions complete!')

    // Cache the analysis for future use
    await setCachedAnalysis(normalized, pageAnalysis)

    console.log('✅ [Analysis] Complete! Analysis stored in chrome.storage and cache')

    // Reset sessions for next analysis
    await resetAISessions()
}

function scheduleAnalysis(tabId: number, url: string, forceRegenerate: boolean = false) {
    console.debug('Scheduling analysis for tab', tabId, 'forceRegenerate:', forceRegenerate)

    if (analyzingTabs.has(tabId)) {
        console.warn('Analysis already in progress for tab', tabId)
        return
    }

    const job = analyzeCurrentPage(tabId, url, forceRegenerate)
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
                const forceRegenerate = message.forceRegenerate || false
                scheduleAnalysis(tab.id, tab.url, forceRegenerate)
                sendResponse({ success: true })
            } else {
                sendResponse({ success: false, error: 'No active tab' })
            }
        })
        return true
    }

    if (message.type === 'SIDEPANEL_OPENED') {
        console.log('📂 [Side Panel] Opened - creating AI sessions')
        createAISessions().then(() => {
            sendResponse({ success: true })
        }).catch((error) => {
            console.error('Failed to create sessions:', error)
            sendResponse({ success: false, error: error.message })
        })
        return true
    }

    if (message.type === 'SIDEPANEL_CLOSED') {
        console.log('📁 [Side Panel] Closed - destroying AI sessions')
        destroyAISessions().then(() => {
            sendResponse({ success: true })
        }).catch((error) => {
            console.error('Failed to destroy sessions:', error)
            sendResponse({ success: false, error: error.message })
        })
        return true
    }

    if (message.type === 'ASK_QUESTION') {
        console.log('❓ [Q&A] Received question:', message.question)
        answerQuestion(message.question).then((result) => {
            if (result) {
                sendResponse({
                    success: true,
                    answer: result.answer,
                    paragraphIndices: result.paragraphIndices,
                    xpaths: result.xpaths
                })
            } else {
                sendResponse({ success: false, error: 'Failed to get answer' })
            }
        }).catch((error) => {
            console.error('❌ [Q&A] Error:', error)
            sendResponse({ success: false, error: error.message })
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
