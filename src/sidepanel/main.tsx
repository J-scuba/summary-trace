import { render } from 'solid-js/web'
import { createSignal, onCleanup, onMount } from 'solid-js'
import GraphView, { GraphData } from './GraphView'
import './styles.css'

type StoredGraphNode = {
  id: string
  url?: string
  title?: string
  visitCount?: number
  lastVisited?: number
}

type StoredGraphEdge = {
  id?: string
  source: string
  target: string
  timestamp?: number
  weight?: number
  transitionType?: string
}

type StoredGraph = {
  graphNodes?: StoredGraphNode[]
  graphEdges?: StoredGraphEdge[]
}

function transformToGraphData(stored: StoredGraph): GraphData {
  const sourceNodes = Array.isArray(stored.graphNodes) ? stored.graphNodes : []
  const sourceEdges = Array.isArray(stored.graphEdges) ? stored.graphEdges : []

  const nodes = sourceNodes
    .filter((node): node is StoredGraphNode & { id: string } => Boolean(node?.id))
    .map((node) => {
      const label = node.title?.trim() || node.url || node.id
      return {
        id: node.id,
        label,
        type: 'result' as const,
        url: node.url,
        timestamp: node.lastVisited
      }
    })

  const nodeIds = new Set(nodes.map((node) => node.id))

  const links = sourceEdges
    .filter((edge) => edge?.source && edge?.target && edge.source !== edge.target)
    .map((edge) => ({
      source: edge.source,
      target: edge.target,
      weight: edge.weight ?? 1
    }))
    .filter((edge) => nodeIds.has(edge.source as string) && nodeIds.has(edge.target as string))

  return { nodes, links }
}

function App() {
  const [graph, setGraph] = createSignal<GraphData>({ nodes: [], links: [] })

  const loadGraphFromStorage = () => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      console.warn('chrome.storage API unavailable — running outside extension context?')
      return
    }

    chrome.storage.local.get({ graphNodes: [], graphEdges: [] }, (items: StoredGraph) => {
      if (chrome.runtime?.lastError) {
        console.error('Failed to load graph from storage', chrome.runtime.lastError)
        return
      }

      setGraph(transformToGraphData(items))
    })
  }

  onMount(() => {
    loadGraphFromStorage()

    const handleStorageChange: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (
      changes,
      areaName
    ) => {
      if (areaName !== 'local') {
        return
      }

      if (changes.graphNodes || changes.graphEdges) {
        loadGraphFromStorage()
      }
    }

    chrome.storage.onChanged.addListener(handleStorageChange)
    onCleanup(() => {
      chrome.storage.onChanged.removeListener(handleStorageChange)
    })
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
