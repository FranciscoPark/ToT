/**
 * VERSUS-HUD LANE: opponents' mini boards. Left rail: the first 2 opponents by seat; right rail: the next 3.
 * Each shows nickname, wins, the monochrome board (store.boards), target outline (store.targets), incoming arrow,
 * and the place when out (store.places).
 */
export function OpponentRail({ side }: { side: 'left' | 'right' }) {
  return <aside className={`opponent-rail opponent-rail-${side}`} data-side={side} />;
}
