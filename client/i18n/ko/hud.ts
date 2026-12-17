import type { hud as en } from '../en/hud.ts';

/** Korean strings owned by the hud lane (the default language). Must have exactly the keys of ../en/hud.ts. */
export const hud: Record<keyof typeof en, string> = {
  'hud.round': '{n}라운드',
  'hud.suddenDeath': '장기전 {n}단계',
  'hud.target': '공격 대상',
};
