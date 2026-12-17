import { GARBAGE_DANGER } from '../../shared/index.ts';
import { useStore } from '../store/store.ts';

/** VERSUS-HUD LANE: queued garbage on the board edge (store.local.pending); red above GARBAGE_DANGER. */
export function GarbageMeter() {
  const pending = useStore((s) => s.local.pending);
  return <div className="garbage-meter" data-danger={pending > GARBAGE_DANGER} style={{ ['--fill' as string]: Math.min(pending, 20) / 20 }} />;
}
