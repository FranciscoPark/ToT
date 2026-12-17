import type { lobby as en } from '../en/lobby.ts';

/** Korean strings owned by the lobby lane (the default language). Must have exactly the keys of ../en/lobby.ts. */
export const lobby: Record<keyof typeof en, string> = {
  'home.create': '방 만들기',
  'home.join': '입장',
  'home.practice': '혼자 연습',
  'home.name': '닉네임',
  'home.code': '방 코드',
  'room.ready': '준비',
  'room.start': '시작',
  'room.invite': '초대 링크',
};
