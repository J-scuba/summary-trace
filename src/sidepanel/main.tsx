import { render } from 'solid-js/web'
import { createSignal, onMount } from 'solid-js'
import GraphView, { GraphData } from './GraphView'
import './styles.css'

function App() {
  const [graph, setGraph] = createSignal<GraphData>({ nodes: [], links: [] })

  onMount(async () => {
    // Fetch history or stored graph from chrome.storage (stubbed for now)
    try {
      const historyItems: GraphData = {
        nodes: [
          {
            id: 'query::ai-productivity-tools',
            label: 'AI productivity tools',
            type: 'query',
            timestamp: Date.now() - 1000 * 60 * 5
          },
          {
            id: 'query::note-taking-apps',
            label: 'Note taking apps',
            type: 'query',
            timestamp: Date.now() - 1000 * 60 * 15
          },
          {
            id: 'page::notion-ai',
            label: 'Notion AI overview',
            type: 'result',
            url: 'https://www.notion.so/product/ai',
            timestamp: Date.now() - 1000 * 60 * 4
          },
          {
            id: 'page::mem-ai',
            label: 'Mem AI knowledge base',
            type: 'result',
            url: 'https://get.mem.ai/',
            timestamp: Date.now() - 1000 * 60 * 12
          },
          {
            id: 'note::research-ideas',
            label: 'Draft: connect meeting notes with search results',
            type: 'note',
            timestamp: Date.now() - 1000 * 60 * 3
          },
          {
            id: 'note::integration-plan',
            label: 'Plan: build browser side panel graph',
            type: 'note',
            timestamp: Date.now() - 1000 * 60 * 2
          }
        ],
        links: [
          { source: 'query::ai-productivity-tools', target: 'page::notion-ai', weight: 2 },
          { source: 'query::ai-productivity-tools', target: 'page::mem-ai', weight: 1 },
          { source: 'query::note-taking-apps', target: 'page::notion-ai', weight: 1 },
          { source: 'page::notion-ai', target: 'note::research-ideas', weight: 1 },
          { source: 'page::mem-ai', target: 'note::research-ideas', weight: 1 },
          { source: 'note::research-ideas', target: 'note::integration-plan', weight: 1 }
        ]
      }
      // TODO: replace dummy data with chrome.history.search and chrome.storage content
      setGraph(historyItems)
    } catch (e) {
      console.error('failed to load history', e)
    }
  })

  return (
    <div class="app">
      <h2>Search Knowledge Graph</h2>
      <GraphView data={graph()} />
      <div class="controls">
        <small>Right-click any selection to add a paragraph to the graph.</small>
      </div>
    </div>
  )
}

render(() => <App />, document.getElementById('root')!)
