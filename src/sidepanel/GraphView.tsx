import * as d3 from 'd3'
import { createEffect, createSignal, onCleanup } from 'solid-js'

export type GraphNode = d3.SimulationNodeDatum & {
  id: string
  label: string
  type: 'query' | 'result' | 'note'
  url?: string
  timestamp?: number
}

export type GraphLink = d3.SimulationLinkDatum<GraphNode> & {
  source: string | GraphNode
  target: string | GraphNode
  weight?: number
}

export type GraphData = {
  nodes: GraphNode[]
  links: GraphLink[]
}

type Props = { data: GraphData }

export default function GraphView(props: Props) {
  let container: HTMLDivElement | undefined
  let resizeObserver: ResizeObserver | undefined
  let latestData: GraphData | undefined

  function renderGraph(data?: GraphData, size?: { width: number; height: number }) {
    if (!container) return
    latestData = data

    // const rect = container.getBoundingClientRect()
    const measuredWidth = size?.width || container.clientWidth || 0
    const measuredHeight = size?.height || container.clientHeight || 0
    const width = Math.max(measuredWidth, 600)
    const height = Math.max(measuredHeight, 420)
    const margin = 40

    d3.select(container).selectAll('*').remove()

    const svg = d3
      .select(container)
      .append('svg')
      .attr('width', width)
      .attr('height', height)
      .attr('viewBox', `0 0 ${width} ${height}`)
      .style('font-family', 'system-ui, sans-serif')

    const defs = svg.append('defs')
    defs
      .append('marker')
      .attr('id', 'arrowhead')
      .attr('viewBox', '0 -5 10 10')
      .attr('refX', 24)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-5L10,0L0,5Z')
      .attr('fill', '#9ca3af')

    const hasData = data && data.nodes && data.nodes.length > 0
    if (!hasData) {
      svg
        .append('text')
        .attr('x', width / 2)
        .attr('y', height / 2)
        .attr('text-anchor', 'middle')
        .attr('fill', '#666')
        .text('No data yet — grant history permission and search to populate')
      return
    }

    const nodes = data.nodes.map((d) => ({ ...d }))
    const links = data.links.map((d) => ({ ...d }))
    const nodeById = new Map(nodes.map((n) => [n.id, n]))

    const incomingCounts = new Map<string, number>()
    links.forEach((link) => {
      const targetId = typeof link.target === 'string' ? link.target : link.target.id
      incomingCounts.set(targetId, (incomingCounts.get(targetId) ?? 0) + 1)
    })

    const rootNodes = nodes.filter((node) => (incomingCounts.get(node.id) ?? 0) === 0)
    if (rootNodes.length > 0) {
      const leftOffset = margin
      const verticalPadding = margin
      const top = verticalPadding
      const bottom = Math.max(height - verticalPadding, top)
      const span = Math.max(bottom - top, 0)
      const step = rootNodes.length > 1 ? span / (rootNodes.length - 1) : 0

      rootNodes.forEach((node, index) => {
        node.fx = leftOffset
        node.fy = top + step * index
      })
    }

    const color = d3
      .scaleOrdinal<string>()
      .domain(['query', 'result', 'note'])
      .range(['#2563eb', '#16a34a', '#ef4444'])

    const simulation = d3
      .forceSimulation<GraphNode>(nodes)
      .force(
        'link',
        d3
          .forceLink<GraphNode, GraphLink>(links)
          .id((d) => d.id)
          .distance((link) => 120 - (link.weight ?? 0) * 10)
      )
      .force('charge', d3.forceManyBody().strength(-150))
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide(60))

    const zoomLayer = svg.append('g')

    // svg.call(
    //   d3.zoom<SVGSVGElement, unknown>().on('zoom', (event) => {
    //     zoomLayer.attr('transform', event.transform as any)
    //   })
    // )

    const link = zoomLayer
      .append('g')
      .attr('stroke', '#bbb')
      .attr('stroke-opacity', 0.8)
      .selectAll('line')
      .data(links)
      .enter()
      .append('line')
      .attr('stroke-width', (d) => 1.5 + (d.weight ?? 0))
      .attr('marker-end', 'url(#arrowhead)')

    const node = zoomLayer
      .append('g')
      .selectAll('g')
      .data(nodes)
      .enter()
      .append('g')
      .call(
        d3
          .drag<SVGGElement, GraphNode>()
          .on('start', (event, d) => {
            if (!event.active) simulation.alphaTarget(0.3).restart()
            d.fx = d.x
            d.fy = d.y
          })
          .on('drag', (event, d) => {
            d.fx = event.x
            d.fy = event.y
          })
          .on('end', (event, d) => {
            if (!event.active) simulation.alphaTarget(0)
            d.fx = undefined
            d.fy = undefined
          })
      )

    node
      .append('circle')
      .attr('r', 20)
      .attr('fill', (d) => color(d.type) ?? '#94a3b8')
      .attr('stroke', '#0f172a')
      .attr('stroke-width', 1.5)

    node
      .append('text')
      .text((d) => d.label)
      .attr('x', 0)
      .attr('y', 34)
      .attr('text-anchor', 'middle')
      .attr('font-size', 11)
      .attr('fill', '#334155')

    node
      .append('title')
      .text((d) => `${d.label}${d.url ? `\n${d.url}` : ''}`)

    const resolve = (endpoint: GraphLink['source']) => {
      if (typeof endpoint === 'string') {
        return nodeById.get(endpoint)
      }
      return endpoint as GraphNode
    }

    simulation.on('tick', () => {
      link
        .attr('x1', (d) => resolve(d.source)?.x ?? margin)
        .attr('y1', (d) => resolve(d.source)?.y ?? margin)
        .attr('x2', (d) => resolve(d.target)?.x ?? width - margin)
        .attr('y2', (d) => resolve(d.target)?.y ?? height - margin)

      node.attr('transform', (d) => {
        d.x = Math.max(margin, Math.min(width - margin, d.x ?? margin))
        d.y = Math.max(margin, Math.min(height - margin, d.y ?? margin))
        return `translate(${d.x}, ${d.y})`
      })
    })
  }


  onCleanup(() => {
    resizeObserver?.disconnect()
  })

  const [containerSize, setContainerSize] = createSignal({ width: 0, height: 0 })


  createEffect(() => {
    renderGraph(props.data, containerSize())
  })
  return (
    <div
      ref={(el) => {
        container = el
        if (container && !resizeObserver) {
          resizeObserver = new ResizeObserver(() => {
            setContainerSize({ width: container?.clientWidth || 0, height: container?.clientHeight || 0 })
          })
          resizeObserver.observe(container)
        }
        renderGraph(props.data)
      }}
      class="graph-container"
    />
  )
}

