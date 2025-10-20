import { render } from 'solid-js/web'
import { createSignal, onCleanup, onMount, For, Show } from 'solid-js'
import './styles.css'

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
    text: string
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

function App() {
    const [analysis, setAnalysis] = createSignal<PageAnalysis | null>(null)
    const [error, setError] = createSignal<AnalysisError | null>(null)
    const [loading, setLoading] = createSignal(true)
    const [hoveredPointId, setHoveredPointId] = createSignal<string | null>(null)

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
        chrome.runtime.sendMessage({ type: 'ANALYZE_CURRENT_TAB' }, (response) => {
            if (response?.success) {
                console.log('Analysis requested')
            }
        })
    }

    // Highlight paragraphs when hovering over a key point
    const handleKeyPointHover = (pointId: string | null) => {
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

    onMount(() => {
        loadAnalysis()

        // Listen for storage changes
        const handleStorageChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (
            changes,
            areaName
        ) => {
            if (areaName !== 'local') {
                return
            }

            if (changes.currentPageAnalysis) {
                setAnalysis(changes.currentPageAnalysis.newValue || null)
                setLoading(false)
            }

            if (changes.analysisError) {
                setError(changes.analysisError.newValue || null)
                setLoading(false)
            }
        }

        chrome.storage.onChanged.addListener(handleStorageChange)
        onCleanup(() => {
            chrome.storage.onChanged.removeListener(handleStorageChange)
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

                    <div class="goal-section">
                        <h4>Page Goal</h4>
                        <p class="goal-text">{analysis()!.goal}</p>
                    </div>

                    <div class="summary-section">
                        <h4>Summary</h4>
                        <p class="summary-text">{analysis()!.summary}</p>
                    </div>

                    <div class="keypoints-section">
                        <h4>Key Points</h4>
                        <ul class="keypoints-list">
                            <For each={analysis()!.keyPoints}>
                                {(point) => (
                                    <li
                                        class="keypoint-item"
                                        classList={{ 'hovered': hoveredPointId() === point.id }}
                                        onMouseEnter={() => handleKeyPointHover(point.id)}
                                        onMouseLeave={() => handleKeyPointHover(null)}
                                    >
                                        <div class="keypoint-text">{point.text}</div>
                                        <div class="keypoint-sources">
                                            {point.sources.length} source{point.sources.length !== 1 ? 's' : ''}
                                        </div>
                                    </li>
                                )}
                            </For>
                        </ul>
                    </div>

                    <div class="hint-section">
                        <small>Hover over key points to highlight source paragraphs on the page.</small>
                    </div>
                </div>
            </Show>
        </div>
    )
}

render(() => <App />, document.getElementById('root')!)
