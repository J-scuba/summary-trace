// Content script to handle paragraph highlighting and content extraction on web pages

const HIGHLIGHT_CLASS = 'search-compass-highlight'
const HIGHLIGHT_STYLE_ID = 'search-compass-highlight-style'
const MAX_PARAGRAPHS = 1000

// Types for page extraction
type PageExtractionResult = {
    text: string
    title: string
    paragraphs: Array<{ text: string; xpath: string }>
}

// Inject CSS for highlighting
function injectHighlightStyles() {
    if (document.getElementById(HIGHLIGHT_STYLE_ID)) {
        return
    }

    const style = document.createElement('style')
    style.id = HIGHLIGHT_STYLE_ID
    style.textContent = `
        .${HIGHLIGHT_CLASS} {
            background-color: rgba(255, 235, 59, 0.4) !important;
            outline: 2px solid #fbc02d !important;
            outline-offset: 2px !important;
            transition: all 0.2s ease !important;
            scroll-margin-top: 100px !important;
        }
    `
    document.head.appendChild(style)
}

// Get element by XPath
function getElementByXPath(xpath: string): Element | null {
    try {
        const result = document.evaluate(
            xpath,
            document,
            null,
            XPathResult.FIRST_ORDERED_NODE_TYPE,
            null
        )
        return result.singleNodeValue as Element | null
    } catch (error) {
        console.warn('Invalid XPath:', xpath, error)
        return null
    }
}

// Highlight paragraphs by XPath
function highlightParagraphs(xpaths: string[]) {
    clearHighlights()

    const elements: Element[] = []

    xpaths.forEach((xpath) => {
        const element = getElementByXPath(xpath)
        if (element) {
            element.classList.add(HIGHLIGHT_CLASS)
            elements.push(element)
        }
    })

    // Scroll to first highlighted element
    if (elements.length > 0) {
        elements[0].scrollIntoView({
            behavior: 'smooth',
            block: 'center'
        })
    }
}

// Clear all highlights
function clearHighlights() {
    const highlighted = document.querySelectorAll(`.${HIGHLIGHT_CLASS}`)
    highlighted.forEach((element) => {
        element.classList.remove(HIGHLIGHT_CLASS)
    })
}

// Extract page content with paragraph tracking
function collectPageContent(): PageExtractionResult {
    console.log('🔍 [Content Extraction] Starting...')

    const title = document.title
    console.log('📄 [Content Extraction] Page title:', title)

    // Helper to get XPath for an element
    function getXPath(element: Element): string {
        if (element.id) {
            return `//*[@id="${element.id}"]`
        }

        const parts: string[] = []
        let current: Element | null = element

        while (current && current.nodeType === Node.ELEMENT_NODE) {
            let index = 1
            let sibling = current.previousSibling

            while (sibling) {
                if (sibling.nodeType === Node.ELEMENT_NODE &&
                    sibling.nodeName === current.nodeName) {
                    index++
                }
                sibling = sibling.previousSibling
            }

            const tagName = current.nodeName.toLowerCase()
            parts.unshift(`${tagName}[${index}]`)
            current = current.parentElement
        }

        return '/' + parts.join('/')
    }

    // Helper to check if element contains code
    function containsCode(element: Element): boolean {
        // Check if element itself is a code block
        const tagName = element.tagName.toLowerCase()
        if (tagName === 'code' || tagName === 'pre' || tagName === 'kbd' || tagName === 'samp') {
            return true
        }

        // Check if element contains code blocks as children
        const codeElements = element.querySelectorAll('code, pre, kbd, samp')
        if (codeElements.length > 0) {
            // If more than 30% of the text is in code blocks, consider it a code-heavy element
            const totalText = (element.textContent || '').length
            let codeText = 0
            codeElements.forEach(code => {
                codeText += (code.textContent || '').length
            })
            return (codeText / totalText) > 0.3
        }

        return false
    }

    // Helper to remove code blocks from text
    function removeCodeFromText(text: string): string {
        // Remove common code patterns
        let cleaned = text

        // Remove inline code (backticks) - common in markdown-style pages
        cleaned = cleaned.replace(/`[^`]+`/g, '[code]')

        // Remove code block indicators
        cleaned = cleaned.replace(/```[\s\S]*?```/g, '[code block]')

        // Remove code-like patterns (multiple lines of technical syntax)
        // This is a heuristic - if line has lots of special chars and few words
        const lines = cleaned.split('\n')
        const filteredLines = lines.filter(line => {
            const specialChars = (line.match(/[{}()\[\];:=<>]/g) || []).length
            const words = (line.match(/[a-zA-Z]{3,}/g) || []).length
            // Keep line if it has more words than special chars
            return words >= specialChars || specialChars < 3
        })
        cleaned = filteredLines.join('\n')

        return cleaned.trim()
    }

    // Helper to extract semantic HTML tag information from element
    function extractTagMetadata(element: Element): string[] {
        const tags: string[] = []

        // Add the element's own tag
        const tagName = element.tagName.toLowerCase()
        tags.push(tagName)

        // Check for emphasis/importance tags within the element
        const strongElements = element.querySelectorAll('strong, b')
        if (strongElements.length > 0) {
            tags.push('contains-strong')
        }

        const emElements = element.querySelectorAll('em, i')
        if (emElements.length > 0) {
            tags.push('contains-emphasis')
        }

        const markElements = element.querySelectorAll('mark')
        if (markElements.length > 0) {
            tags.push('contains-highlight')
        }

        // Check parent context for semantic importance
        let parent = element.parentElement
        let depth = 0
        while (parent && depth < 3) {
            const parentTag = parent.tagName.toLowerCase()
            if (['header', 'nav', 'aside', 'footer'].includes(parentTag)) {
                tags.push(`in-${parentTag}`)
                break
            }
            if (['article', 'section'].includes(parentTag)) {
                tags.push(`in-${parentTag}`)
            }
            parent = parent.parentElement
            depth++
        }

        return tags
    }

    // Collect paragraphs with their XPaths, tags, and element references
    const paragraphs: Array<{ text: string; xpath: string; tags: string[]; element: Element }> = []
    const main = document.querySelector('main') || document.body

    console.log('📍 [Content Extraction] Target container:', main.tagName,
                main.className ? `class="${main.className}"` : '(no class)')

    // Get all text-containing elements (excluding code-specific elements)
    const textElements = main.querySelectorAll('p, div, li, td, article, section, h1, h2, h3, h4, h5, h6, span')
    console.log(`🔎 [Content Extraction] Found ${textElements.length} total elements`)

    const seenTexts = new Set<string>()
    let tooShortCount = 0
    let duplicateCount = 0
    let codeBlockCount = 0

    textElements.forEach((element, idx) => {
        // Skip code blocks entirely
        if (containsCode(element)) {
            codeBlockCount++
            return
        }

        // Get text content - try innerText first (preserves visible text), fallback to textContent
        let text = (element as HTMLElement).innerText || element.textContent || ''
        text = text.trim()

        // Remove any remaining code patterns from text
        text = removeCodeFromText(text)

        // Debug first few elements
        if (idx < 10) {
            console.log(`  Element ${idx}: <${element.tagName}> ${text.length} chars: "${text.substring(0, 60)}..."`)
        }

        if (text.length < 50) {
            tooShortCount++
            return
        }

        // Only include substantial paragraphs (at least 50 chars) and avoid duplicates
        if (!seenTexts.has(text)) {
            seenTexts.add(text)
            const tags = extractTagMetadata(element)
            paragraphs.push({
                text,
                xpath: getXPath(element),
                tags,
                element
            })
        } else {
            duplicateCount++
        }
    })

    console.log(`📊 [Content Extraction] Stats (before filtering parents):
  - Total elements scanned: ${textElements.length}
  - Code blocks skipped: ${codeBlockCount}
  - Too short (< 50 chars): ${tooShortCount}
  - Duplicates filtered: ${duplicateCount}
  - Valid paragraphs: ${paragraphs.length}`)

    // Filter out parent elements - remove any paragraph whose element contains another paragraph's element
    const filteredParagraphs: Array<{ text: string; xpath: string; tags: string[]; element: Element }> = []
    let parentCount = 0

    for (let i = 0; i < paragraphs.length; i++) {
        const currentParagraph = paragraphs[i]
        let isParent = false

        // Check if this element contains any other element in the list
        for (let j = 0; j < paragraphs.length; j++) {
            if (i !== j) {
                // Check if paragraphs[j].element is a descendant of currentParagraph.element
                if (currentParagraph.element.contains(paragraphs[j].element) &&
                    currentParagraph.element !== paragraphs[j].element) {
                    isParent = true
                    break
                }
            }
        }

        if (!isParent) {
            filteredParagraphs.push(currentParagraph)
        } else {
            parentCount++
        }
    }

    console.log(`🧹 [Content Extraction] Filtered out ${parentCount} parent containers`)
    console.log(`📊 [Content Extraction] Final stats:
  - Valid paragraphs after parent filtering: ${filteredParagraphs.length}`)

    // Remove element references (only keep text, xpath, and tags)
    const finalParagraphs = filteredParagraphs.map(p => ({
        text: p.text,
        xpath: p.xpath,
        tags: p.tags
    }))

    // If we didn't find enough paragraphs, try getting broader content
    if (finalParagraphs.length === 0) {
        console.warn('⚠️  [Content Extraction] No paragraphs found, trying body text fallback...')
        const bodyText = document.body.innerText || document.body.textContent || ''
        console.log(`  Body text length: ${bodyText.length} chars`)

        if (bodyText.trim().length > 100) {
            // Split into pseudo-paragraphs by line breaks
            const lines = bodyText.split(/\n+/).filter(line => line.trim().length >= 50)
            console.log(`  Found ${lines.length} lines after splitting`)

            lines.slice(0, 100).forEach((line, idx) => {
                finalParagraphs.push({
                    text: line.trim(),
                    xpath: `/html/body[pseudo-${idx}]`,
                    tags: ['body'] // Fallback paragraphs from body
                })
            })
            console.log(`  Added ${finalParagraphs.length} pseudo-paragraphs from body text`)
        } else {
            console.error('❌ [Content Extraction] Body text too short!')
        }
    }

    // Concatenate all text for AI analysis
    const fullText = finalParagraphs.map(p => p.text).join(' ').slice(0, 16000)

    console.log(`✅ [Content Extraction] Complete:
  - Extracted ${finalParagraphs.length} paragraphs
  - Total content: ${fullText.length} chars
  - First paragraph preview: "${finalParagraphs[0]?.text.substring(0, 100)}..."`)

    return {
        text: fullText,
        title,
        paragraphs: finalParagraphs.slice(0, MAX_PARAGRAPHS) // Limit to 1000 paragraphs
    }
}

// Initialize
injectHighlightStyles()

// Listen for messages from background and side panel
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    console.log('📨 [Content Script] Received message:', message)
    if (message.type === 'EXTRACT_CONTENT') {
        console.log('📨 [Content Script] Received EXTRACT_CONTENT request')
        try {
            const result = collectPageContent()
            console.log('📤 [Content Script] Sending extraction result back')
            sendResponse(result)
        } catch (error) {
            console.error('❌ [Content Script] Extraction failed:', error)
            sendResponse(null)
        }
        return true // Keep message channel open for async response
    }

    if (message.type === 'HIGHLIGHT_PARAGRAPHS') {
        highlightParagraphs(message.xpaths || [])
        sendResponse({ success: true })
        return true
    }

    if (message.type === 'CLEAR_HIGHLIGHTS') {
        clearHighlights()
        sendResponse({ success: true })
        return true
    }
})

console.log('✅ Search Compass content script loaded and ready')
