import * as d3 from 'd3'
import { onCleanup } from 'solid-js'

type Props = { data: any }

export default function GraphView(props: Props) {
  let container: HTMLDivElement | undefined

  function renderGraph(data: any) {
    if (!container) return
    const width = container.clientWidth || 600
    const height = 400
    d3.select(container).selectAll('*').remove()

    const svg = d3
      .select(container)
      .append('svg')
      .attr('width', width)
      .attr('height', height)

    // Simple empty state
    svg
      .append('text')
      .attr('x', width / 2)
      .attr('y', height / 2)
      .attr('text-anchor', 'middle')
      .text('No data yet — grant history permission and search to populate')
  }

  // react to changes (simple)
  const observer = new MutationObserver(() => renderGraph(props.data))
  onCleanup(() => observer.disconnect())

  return (
    <div ref={container!} class="graph-container">
      {/* D3 will render here */}
    </div>
  )
}
