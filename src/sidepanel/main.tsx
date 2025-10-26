import { render } from 'solid-js/web'
import { createSignal, onCleanup, onMount, For, Show } from 'solid-js'
import './styles.css'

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
    reasoning?: string // Debug info from AI, not displayed in UI
    sources: ParagraphSource[]
}

type ParagraphSource = {
    text: string
    xpath: string
}

type AnalysisError = {
    type: 'invalid_url' | 'extraction_failed' | 'insufficient_content' | 'ai_failed'
    message: string
    url?: string
    stats?: {
        textLength: number
        paragraphCount: number
    }
}

type QAAnswer = {
    answer: string
    paragraphIndices: number[]
}

function App() {
    const [analysis, setAnalysis] = createSignal<PageAnalysis | null>(null)
    const [error, setError] = createSignal<AnalysisError | null>(null)
    const [loading, setLoading] = createSignal(true)
    const [hoveredPointId, setHoveredPointId] = createSignal<string | null>(null)
    const [lockedPointId, setLockedPointId] = createSignal<string | null>(null)
    const [userQuestion, setUserQuestion] = createSignal<string>('')
    const [qaAnswer, setQaAnswer] = createSignal<QAAnswer | null>(null)
    const [qaLoading, setQaLoading] = createSignal(false)
    const [qaAnswerLocked, setQaAnswerLocked] = createSignal(false)

    const loadAnalysis = () => {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) {
            console.warn('chrome.storage API unavailable')
            setLoading(false)
            return
        }

        chrome.storage.local.get(['currentPageAnalysis', 'analysisError'], (items) => {
            if (chrome.runtime?.lastError) {
                console.error('Failed to load analysis', chrome.runtime.lastError)
                setLoading(false)
                return
            }

            setAnalysis(items.currentPageAnalysis || null)
            setError(items.analysisError || null)
            setLoading(false)
        })
    }

    // Request analysis for current tab
    const requestAnalysis = () => {
        setLoading(true)
        setError(null)
        setAnalysis(null) // Clear current analysis to force UI update

        // Reset Q&A state for new analysis
        setUserQuestion('')
        setQaAnswer(null)
        setQaLoading(false)
        setQaAnswerLocked(false)

        chrome.runtime.sendMessage({
            type: 'ANALYZE_CURRENT_TAB',
            forceRegenerate: true
        }, (response) => {
            if (response?.success) {
                console.log('Analysis requested (force regenerate)')
            }
        })
    }

    // Ask a question about the page
    const askQuestion = () => {
        const question = userQuestion().trim()
        if (!question) return

        setQaLoading(true)
        setQaAnswer(null)

        chrome.runtime.sendMessage({
            type: 'ASK_QUESTION',
            question
        }, (response) => {
            setQaLoading(false)
            if (response?.success && response.answer) {
                setQaAnswer({
                    answer: response.answer,
                    paragraphIndices: response.paragraphIndices || []
                })

                // Highlight the referenced paragraphs
                if (response.paragraphIndices && response.paragraphIndices.length > 0) {
                    const currentAnalysis = analysis()
                    if (currentAnalysis && currentAnalysis.keyPoints) {
                        // Map paragraph indices to xpaths
                        const allParagraphs = currentAnalysis.keyPoints.flatMap(kp => kp.sources)
                        const xpaths = response.paragraphIndices
                            .map((idx: number) => allParagraphs[idx]?.xpath)
                            .filter((xpath: string | undefined) => xpath !== undefined)

                        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                            if (tabs[0]?.id) {
                                chrome.tabs.sendMessage(tabs[0].id, {
                                    type: 'HIGHLIGHT_PARAGRAPHS',
                                    xpaths
                                })
                            }
                        })
                    }
                }
            } else {
                console.error('Failed to get answer:', response?.error)
            }
        })
    }

    // Highlight paragraphs when hovering over a key point
    const handleKeyPointHover = (pointId: string | null) => {
        // Don't update hover if a point is locked
        if (lockedPointId()) {
            return
        }

        setHoveredPointId(pointId)

        if (!pointId) {
            // Clear highlights
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]?.id) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'CLEAR_HIGHLIGHTS'
                    })
                }
            })
            return
        }

        const point = analysis()?.keyPoints.find(kp => kp.id === pointId)
        if (!point?.sources) return

        const xpaths = point.sources.map(s => s.xpath)

        // Send message to content script to highlight
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.id) {
                chrome.tabs.sendMessage(tabs[0].id, {
                    type: 'HIGHLIGHT_PARAGRAPHS',
                    xpaths
                })
            }
        })
    }

    // Highlight paragraphs when hovering over Q&A answer
    const handleAnswerHover = (isHovering: boolean) => {
        // Don't update hover if a point is locked or answer is locked
        if (lockedPointId() || qaAnswerLocked()) {
            return
        }

        if (!isHovering) {
            // Clear highlights
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]?.id) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'CLEAR_HIGHLIGHTS'
                    })
                }
            })
            return
        }

        const answer = qaAnswer()
        if (!answer || !answer.paragraphIndices || answer.paragraphIndices.length === 0) {
            return
        }

        // Get all paragraphs from key points to map indices to xpaths
        const currentAnalysis = analysis()
        if (!currentAnalysis || !currentAnalysis.keyPoints) {
            return
        }

        // Build a flat list of all paragraphs with their xpaths
        const allParagraphs = currentAnalysis.keyPoints.flatMap(kp => kp.sources)

        // Map paragraph indices to xpaths
        const xpaths = answer.paragraphIndices
            .map(idx => allParagraphs[idx]?.xpath)
            .filter(xpath => xpath !== undefined)

        if (xpaths.length === 0) {
            return
        }

        // Send message to content script to highlight
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.id) {
                chrome.tabs.sendMessage(tabs[0].id, {
                    type: 'HIGHLIGHT_PARAGRAPHS',
                    xpaths
                })
            }
        })
    }

    // Handle Q&A answer click (lock/unlock)
    const handleAnswerClick = () => {
        if (qaAnswerLocked()) {
            // Unlock - clicking again
            setQaAnswerLocked(false)
            // Clear highlights
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]?.id) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'CLEAR_HIGHLIGHTS'
                    })
                }
            })
        } else {
            // Lock to this answer
            setQaAnswerLocked(true)
            // Clear any locked key points
            setLockedPointId(null)

            const answer = qaAnswer()
            if (!answer || !answer.paragraphIndices || answer.paragraphIndices.length === 0) {
                return
            }

            const currentAnalysis = analysis()
            if (!currentAnalysis || !currentAnalysis.keyPoints) {
                return
            }

            // Build a flat list of all paragraphs with their xpaths
            const allParagraphs = currentAnalysis.keyPoints.flatMap(kp => kp.sources)

            // Map paragraph indices to xpaths
            const xpaths = answer.paragraphIndices
                .map(idx => allParagraphs[idx]?.xpath)
                .filter(xpath => xpath !== undefined)

            if (xpaths.length === 0) {
                return
            }

            // Highlight paragraphs
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]?.id) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'HIGHLIGHT_PARAGRAPHS',
                        xpaths
                    })
                }
            })
        }
    }

    // Handle key point click (lock/unlock)
    const handleKeyPointClick = (pointId: string) => {
        if (lockedPointId() === pointId) {
            // Unlock - clicking same point again
            setLockedPointId(null)
            setHoveredPointId(null)
            // Clear highlights
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]?.id) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'CLEAR_HIGHLIGHTS'
                    })
                }
            })
        } else {
            // Lock to this point
            setLockedPointId(pointId)
            setHoveredPointId(pointId)

            const point = analysis()?.keyPoints.find(kp => kp.id === pointId)
            if (!point?.sources) return

            const xpaths = point.sources.map(s => s.xpath)

            // Highlight this point's sources
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (tabs[0]?.id) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: 'HIGHLIGHT_PARAGRAPHS',
                        xpaths
                    })
                }
            })
        }
    }

    onMount(() => {
        // Notify background that side panel opened
        console.log('[SidePanel] Sending SIDEPANEL_OPENED message')
        chrome.runtime.sendMessage({ type: 'SIDEPANEL_OPENED' }, (response) => {
            if (response?.success) {
                console.log('[SidePanel] AI sessions created successfully')
            } else {
                console.warn('[SidePanel] Failed to create AI sessions:', response?.error)
            }
        })

        loadAnalysis()

        // Listen for storage changes
        const handleStorageChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (
            changes,
            areaName
        ) => {
            if (areaName !== 'local') {
                return
            }

            console.log('[SidePanel] Storage changed:', changes)

            if (changes.currentPageAnalysis) {
                console.log('[SidePanel] currentPageAnalysis changed:', changes.currentPageAnalysis.newValue)
                setAnalysis(changes.currentPageAnalysis.newValue || null)
                setLoading(false)
            }

            if (changes.analysisError) {
                console.log('[SidePanel] analysisError changed:', changes.analysisError.newValue)
                setError(changes.analysisError.newValue || null)
                setLoading(false)
            }
        }

        chrome.storage.onChanged.addListener(handleStorageChange)
        onCleanup(() => {
            chrome.storage.onChanged.removeListener(handleStorageChange)

            // Notify background that side panel closed
            console.log('[SidePanel] Sending SIDEPANEL_CLOSED message')
            chrome.runtime.sendMessage({ type: 'SIDEPANEL_CLOSED' }, (response) => {
                if (response?.success) {
                    console.log('[SidePanel] AI sessions destroyed successfully')
                } else {
                    console.warn('[SidePanel] Failed to destroy AI sessions:', response?.error)
                }
            })
        })
    })

    return (
        <div class="app">
            <div class="header">
                <h2>Page Insights</h2>
                <button
                    class="analyze-button"
                    onClick={requestAnalysis}
                    disabled={loading()}
                >
                    {loading() ? 'Analyzing...' : 'Analyze Page'}
                </button>
            </div>

            <Show when={loading()}>
                <div class="loading">
                    <div class="spinner"></div>
                    <p>Analyzing page...</p>
                    <small>This may take 5-30 seconds</small>
                </div>
            </Show>

            <Show when={!loading() && error()}>
                <div class="error-state">
                    <div class="error-icon">⚠️</div>
                    <h3>Analysis Failed</h3>
                    <p class="error-message">{error()!.message}</p>

                    <Show when={error()!.type === 'insufficient_content' && error()!.stats}>
                        <div class="error-details">
                            <p><strong>Debug Info:</strong></p>
                            <ul>
                                <li>Text extracted: {error()!.stats!.textLength} characters</li>
                                <li>Paragraphs found: {error()!.stats!.paragraphCount}</li>
                                <li>Minimum required: 100 characters</li>
                            </ul>
                        </div>
                    </Show>

                    <Show when={error()!.type === 'insufficient_content'}>
                        <div class="error-suggestions">
                            <p><strong>Try:</strong></p>
                            <ul>
                                <li>Wait a few seconds for the page to fully load</li>
                                <li>Click "Analyze Page" again</li>
                                <li>Check browser console (F12) for detailed logs</li>
                            </ul>
                        </div>
                    </Show>

                    <Show when={error()!.type === 'ai_failed'}>
                        <div class="error-suggestions">
                            <p><strong>Check:</strong></p>
                            <ul>
                                <li>Chrome flags are enabled (see README)</li>
                                <li>AI model is downloaded at chrome://components/</li>
                                <li>Using Chrome Canary or Chrome Dev</li>
                            </ul>
                        </div>
                    </Show>

                    <button class="retry-button" onClick={requestAnalysis}>
                        Try Again
                    </button>
                </div>
            </Show>

            <Show when={!loading() && !error() && !analysis()}>
                <div class="empty-state">
                    <p>No analysis available for this page.</p>
                    <p class="hint">Click "Analyze Page" to get insights.</p>
                </div>
            </Show>

            <Show when={!loading() && !error() && analysis()}>
                <div class="content">
                    <div class="page-info">
                        <h3 class="page-title">{analysis()!.title}</h3>
                        <a
                            href={analysis()!.url}
                            class="page-url"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {analysis()!.url}
                        </a>
                    </div>

                    <Show when={analysis()!.goal}>
                        <div class="goal-section">
                            <h4>Page Goal</h4>
                            <p class="goal-text">{analysis()!.goal}</p>
                        </div>
                    </Show>

                    <Show when={!analysis()!.goal}>
                        <div class="loading">
                            <div class="spinner"></div>
                            <p>Extracting page goal...</p>
                        </div>
                    </Show>

                    <Show when={analysis()!.summary}>
                        <div class="summary-section">
                            <h4>Summary</h4>
                            <p class="summary-text">{analysis()!.summary}</p>
                        </div>
                    </Show>

                    <Show when={analysis()!.goal && !analysis()!.summary}>
                        <div class="loading">
                            <div class="spinner"></div>
                            <p>Generating summary...</p>
                        </div>
                    </Show>

                    <Show when={analysis()!.keyPoints && analysis()!.keyPoints.length > 0}>
                        <div class="keypoints-section">
                            <h4>Key Points</h4>
                            <ul class="keypoints-list">
                                <For each={analysis()!.keyPoints}>
                                    {(point) => (
                                        <li
                                            class="keypoint-item"
                                            classList={{
                                                'hovered': hoveredPointId() === point.id,
                                                'locked': lockedPointId() === point.id
                                            }}
                                            onMouseEnter={() => handleKeyPointHover(point.id)}
                                            onMouseLeave={() => handleKeyPointHover(null)}
                                            onClick={() => handleKeyPointClick(point.id)}
                                        >
                                            <div class="keypoint-title">{point.title}</div>
                                            <div class="keypoint-text">{point.text}</div>
                                            <div class="keypoint-meta">
                                                <span class="keypoint-sources">
                                                    {point.sources.length} source{point.sources.length !== 1 ? 's' : ''}
                                                </span>
                                                <Show when={lockedPointId() === point.id}>
                                                    <span class="lock-indicator">🔒</span>
                                                </Show>
                                            </div>
                                        </li>
                                    )}
                                </For>
                            </ul>
                        </div>
                    </Show>

                    <Show when={analysis()!.summary && (!analysis()!.keyPoints || analysis()!.keyPoints.length === 0)}>
                        <div class="loading">
                            <div class="spinner"></div>
                            <p>Extracting key points...</p>
                        </div>
                    </Show>

                    {/* Q&A Section - Only show when key points are extracted */}
                    <Show when={analysis()!.keyPoints && analysis()!.keyPoints.length > 0}>
                        <div class="qa-section">
                            <h4>Ask a Question</h4>
                            <div class="qa-input-container">
                                <textarea
                                    class="qa-input"
                                    placeholder="Ask anything about this page..."
                                    value={userQuestion()}
                                    onInput={(e) => setUserQuestion(e.currentTarget.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey) {
                                            e.preventDefault()
                                            askQuestion()
                                        }
                                    }}
                                    rows={2}
                                    disabled={qaLoading()}
                                />
                                <button
                                    class="qa-button"
                                    onClick={askQuestion}
                                    disabled={qaLoading() || !userQuestion().trim()}
                                >
                                    {qaLoading() ? 'Thinking...' : 'Ask'}
                                </button>
                            </div>

                            <Show when={qaLoading()}>
                                <div class="qa-loading">
                                    <div class="spinner"></div>
                                    <p>Finding answer...</p>
                                </div>
                            </Show>

                            <Show when={!qaLoading() && qaAnswer()}>
                                <div
                                    class={qaAnswerLocked() ? "qa-answer locked" : "qa-answer"}
                                    onMouseEnter={() => handleAnswerHover(true)}
                                    onMouseLeave={() => handleAnswerHover(false)}
                                    onClick={handleAnswerClick}
                                >
                                    <h5>Answer:</h5>
                                    <p class="qa-answer-text">{qaAnswer()!.answer}</p>
                                    <Show when={qaAnswer()!.paragraphIndices.length > 0}>
                                        <div class="qa-sources">
                                            <small>
                                                Referenced {qaAnswer()!.paragraphIndices.length} paragraph{qaAnswer()!.paragraphIndices.length !== 1 ? 's' : ''} (click to lock highlight)
                                            </small>
                                        </div>
                                    </Show>
                                </div>
                            </Show>
                        </div>
                    </Show>

                    <div class="hint-section">
                        <small>
                            <Show when={!lockedPointId()}>
                                Hover over key points to highlight sources. Click to lock.
                            </Show>
                            <Show when={lockedPointId()}>
                                Click the locked point again to unlock and enable hover.
                            </Show>
                        </small>
                    </div>
                </div>
            </Show>
        </div>
    )
}

render(() => <App />, document.getElementById('root')!)
