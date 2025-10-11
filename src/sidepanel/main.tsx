import { render } from 'solid-js/web'
import { createSignal, onMount } from 'solid-js'
import GraphView from './GraphView'
import './styles.css'

function App() {
  const [nodes, setNodes] = createSignal([])

  onMount(async () => {
    // Fetch history or stored graph from chrome.storage (stubbed for now)
    try {
      const historyItems = []
      // TODO: use chrome.history.search to fetch recent searches and build nodes/links
      setNodes(historyItems)
    } catch (e) {
      console.error('failed to load history', e)
    }
  })

  return (
    <div class="app">
      <h2>Search Knowledge Graph</h2>
      <GraphView data={nodes()} />
      <div class="controls">
        <small>Right-click any selection to add a paragraph to the graph.</small>
      </div>
    </div>
  )
}

render(() => <App />, document.getElementById('root')!)
