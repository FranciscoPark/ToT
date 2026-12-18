import type { play as en } from '../en/play.ts';

/** Korean strings owned by the play lane (the default language). Must have exactly the keys of ../en/play.ts. */
export const play: Record<keyof typeof en, string> = {
  'play.hold': '홀드',
  'play.next': '다음',
  'play.board': '내 판',
  'play.sound': '소리',
  'play.soundOff': '소리 끄기',
  'play.soundOn': '소리 켜기',
  'play.out': '탈락',
  'play.over': '게임 종료',
  'play.lines': '줄',
  'play.pieces': '블록',
  'play.time': '시간',
  'play.restart': '다시 하기',
  'play.home': '홈으로',
  'play.touch.move': '이동',
  'play.touch.act': '회전, 홀드, 드롭',
  'play.touch.left': '왼쪽으로',
  'play.touch.right': '오른쪽으로',
  'play.touch.soft': '소프트 드롭',
  'play.touch.ccw': '반대로 회전',
  'play.touch.cw': '회전',
  'play.touch.drop': '드롭',
  'play.help': '← → 이동 · ↓ 소프트 드롭 · Space 하드 드롭 · ↑/X 회전 · Z 반대 회전 · C 홀드 · M 음소거 · R 다시 시작 · Esc 홈으로',
};
