import type { common as en } from '../en/common.ts';

/** Korean strings owned by the base (the default language). Must have exactly the keys of ../en/common.ts. */
export const common: Record<keyof typeof en, string> = {
  'app.name': 'ToT',
  'conn.connecting': '연결 중…',
  'conn.reconnecting': '다시 연결 중… {seconds}초',
  'conn.lost': '연결이 끊겼습니다',
  'conn.heldRound': '이번 라운드는 탈락 · 자리는 지켜 두었어요 · 다시 연결 중…',
  'conn.heldSeat': '자리는 지켜 두었어요 · 다시 연결 중…',
  'error.roomNotFound': '그 코드의 방이 없습니다.',
  'error.nameTaken': '방에 같은 닉네임이 있습니다.',
  'error.nameInvalid': '닉네임을 1~12자로 입력하세요.',
  'error.notHost': '방장만 할 수 있습니다.',
  'error.notEnoughPlayers': '준비한 사람이 2명 이상이어야 합니다.',
  'error.wrongPhase': '지금은 할 수 없습니다.',
  'error.badToken': '자리가 만료되었습니다.',
  'error.roomFull': '방이 가득 찼습니다.',
  'error.badVersion': '서버가 새 버전입니다. 페이지를 새로고침하세요.',
  'error.badMessage': '문제가 생겼습니다.',
  'error.rateLimited': '잠시 후 다시 해 주세요.',
  'error.replaced': '다른 탭에서 이 방을 열었습니다.',
  'theme.label': '테마',
  'theme.night': '밤',
  'theme.paper': '종이',
  'theme.neon': '네온',
  'lang.label': '언어',
  'shell.placeholder': '예시 화면: 방에 연결되지 않음',
};
