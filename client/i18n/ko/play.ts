import type { play as en } from '../en/play.ts';

/** Korean strings owned by the play lane (the default language). Must have exactly the keys of ../en/play.ts. */
export const play: Record<keyof typeof en, string> = {
  'play.hold': '홀드',
  'play.next': '다음',
};
