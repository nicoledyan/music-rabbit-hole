import { pathToNode, type Music, type TrailNode } from './music';

export function TrailMap({ nodes, current, visit }: {
  nodes: TrailNode[];
  current: Music[];
  visit: (path: Music[], event: { detail: number }) => void;
}) {
  const children = new Map<number, number[]>();
  nodes.forEach(({ parent }, index) => {
    const group = children.get(parent) ?? [];
    group.push(index);
    children.set(parent, group);
  });

  function render(parent: number, depth = 0) {
    const group = children.get(parent);
    return group && <ul>{group.map(index => {
      const { music } = nodes[index];
      const path = pathToNode(nodes, index);
      const active = path.length === current.length
        && path.every((item, position) => item.id === current[position].id && item.kind === current[position].kind);
      return <li key={index} className={depth >= 3 ? "trail-map-flat" : undefined}>
        <button aria-current={active ? 'step' : undefined} onClick={event => visit(path, event)}>
          {music.title}{music.kind === 'recording' && music.subtitle && <small>{music.subtitle}</small>}
        </button>
        {render(index, depth + 1)}
      </li>;
    })}</ul>;
  }

  return <nav className="trail-map" aria-label="Rabbit hole branches">{render(-1)}</nav>;
}
