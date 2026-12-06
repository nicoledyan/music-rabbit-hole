export function Rabbit({ hopping = false }: { hopping?: boolean }) {
  return <span className={hopping ? 'rabbit hopping' : 'rabbit'} aria-hidden="true">
    <span className="rabbit-head" />
    <span className="rabbit-ear-back" />
    <span className="rabbit-ear-front" />
  </span>;
}
