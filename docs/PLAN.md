# ToT 구현 계획

Dec 17, 2026 · 원안: @FranciscoPark (`plan-original.md`) · 이 문서는 원안을 구현 수준으로 풀어 쓴 것이다

ToT(가칭)는 친구 2~6명이 방 코드 하나로 모여 겨루는 낙하 블록 퍼즐 대전 게임이다. 이 문서는 규칙의 모든 숫자, 메시지 프로토콜, 방 상태 기계, 화면 구성, 연결 안정성 설계, 그리고 병렬 작업 레인 지도를 담는다. 숫자의 원본은 코드(`shared/constants.ts`)이고, 이 문서는 그것을 설명한다. 둘이 다르면 코드가 맞다.

원안에서 바꾸거나 새로 정한 것은 모두 `decision_needed.md`에 한 항목씩 적었다.

## 1. 범위

- **1차에 넣는 것**: 개인전, 4자리 방 코드와 초대 링크, 대기실과 준비, 매치(기본 3승), 공격 대상 방식 세 가지(무작위, 반격, 숫자 키 직접 지정), 핸디캡, 장기전 방지, 재접속(10초), 관전, 도중 입장, 방장 이전, 재대결, 혼자 연습, 한국어/영어, 테마 3종.
- **빼는 것**: 계정과 랭킹, 자동 매칭, 팀전, 아이템, 서버 쪽 판 검증.
- **나중 패치로 넣은 것**: 모바일 터치 조작과 폰 배치(PR #22, `decision_needed.md` 28~32번).
- **호스팅**: tilewise처럼 한 사람이 자기 컴퓨터에서 `npm run host`로 서버를 띄우고, 같은 네트워크의 친구가 그 주소로 들어온다. 서버는 모든 네트워크 인터페이스에서 듣고, 시작할 때 LAN 주소를 출력하며, localhost로 연 화면의 초대 링크는 LAN 주소를 쓴다.

## 2. 게임 규칙 (모든 숫자)

### 2.1 판과 블록

| 항목 | 값 | 코드 |
| --- | --- | --- |
| 판 | 가로 10, 보이는 세로 20. 내부 행렬은 10×40(위 20줄은 숨은 버퍼) | `COLS`, `VISIBLE_ROWS`, `ROWS` |
| 좌표 | x는 오른쪽, y는 위쪽으로 증가. y=0이 맨 아래 줄 | `shared/pieces.ts` |
| 블록 | 7종(I O T S Z J L), 7개 한 묶음(7-bag) | `PIECE_KINDS`, `drawPiece` |
| 난수 | mulberry32(32비트 정수 연산). 서버가 보낸 시드 하나로 모두 같은 순서 | `shared/rng.ts` |
| 등장 위치 | 3~5열(I는 3~6열, O는 4~5열), 숨은 버퍼의 20~21행 | `spawnPosition` |
| 회전 | SRS와 표준 벽 차기 표(JLSTZ용, I용). 180도 회전 없음 | `kicks` |
| 홀드 | 1칸, 블록 하나당 한 번 | |
| 다음 블록 | 5개 미리 보기 | `NEXT_COUNT` |
| 착지 표시 | 고스트(`ghostOf`) | |

### 2.2 시간 규칙

모든 시간 규칙은 라운드 시작 후 흐른 밀리초(`nowMs`)의 함수다. 프레임 수를 세지 않으므로 탭이 뒤로 가서 타이머가 늦어져도 돌아오면 따라잡는다.

| 항목 | 값 |
| --- | --- |
| 기본 낙하 | 레벨 1 = 1000ms에 한 줄 |
| 낙하 곡선 | 레벨 L에서 한 줄당 `1000 × (0.8 − (L−1)×0.007)^(L−1)` ms. L2 793, L3 618, L4 473, L5 355, L6 262, L8 135, L10 64ms. 최대 레벨 15 |
| 장기전 단계 | 2:00에 1단계, 이후 30초마다 +1 (2:30에 2, 3:00에 3 …) |
| 장기전 낙하 | 레벨 = 1 + 장기전 단계 (최대 15) |
| 장기전 공격 | 보내는 양이 1 이상인 모든 공격에 + 장기전 단계 (1줄 지우기처럼 0인 공격은 0 그대로) |
| 소프트 드롭 | 중력 × SDF(기본 20, 설정 가능) |
| 고정 지연 | 바닥에 닿고 500ms 뒤 고정 |
| 고정 지연 리셋 | 바닥에서 이동/회전에 성공하면 다시 500ms. 블록 하나당 최대 15번. 더 낮은 줄에 닿으면 횟수 초기화 |
| DAS / ARR | 기본 167ms / 33ms, 사용자 설정(localStorage). ARR 0이면 벽까지 즉시 |

### 2.3 공격

| 지운 줄 | 보내는 방해 줄 |
| --- | --- |
| 1줄 | 0 |
| 2줄 | 1 |
| 3줄 | 2 |
| 4줄 | 4 |

- **콤보**: 줄을 지운 고정이 연달아 n번째일 때 n=2~3 +1, 4~5 +2, 6 이상 +3.
- **연속 4줄(백투백)**: 4줄 지우기 다음의 4줄 지우기부터 +1. 1~3줄 지우기가 끼면 끊기고, 줄을 못 지운 고정은 끊지 않는다.
- **T스핀(방 옵션, 기본 꺼짐)**: 엔진은 언제나 3코너 규칙으로 판정한다(마지막 동작이 회전, 네 모서리 중 셋이 막힘, 앞쪽 두 모서리가 막혔거나 다섯 번째 차기를 썼으면 정식, 아니면 미니). 옵션을 켜면 T스핀 1/2/3줄이 2/4/6, 미니 1/2줄이 0/1을 보내고 백투백 대상이 된다. 끄면 보통 줄 지우기로 센다.
- **순서**: 기본값 + 콤보 + 백투백 → (1 이상이면) + 장기전 단계 → 내 대기열 상쇄 → 남은 양을 `attack`으로 보낸다.
- **핸디캡**: 사람별로 보내는 양과 받는 양을 따로, 각각 끔 / 75% / 50% 세 단계(`HANDICAP_STEPS`)로 정한다. 서버가 `attack`을 받아 보낸 사람의 보내는 배율, 받는 사람의 받는 배율을 차례로 곱한다. 소수점은 사람별로 이월해서(`scaleWithCarry`) 1줄짜리 공격 두 번이 0+1줄이 된다.

### 2.4 방해 줄과 방어

- 한 번의 공격은 줄 수와 빈칸 열 하나를 가진다. 서버가 빈칸 열을 무작위로 정한다.
- 받은 공격은 대기열에 쌓인다. 게이지로 보이고 8줄을 넘으면 빨갛다(`GARBAGE_DANGER`).
- 줄을 지우면 보내기 전에 대기열 앞부터 깎는다.
- 줄을 못 지운 채 고정하면 대기열 앞부터 최대 8줄이 판 아래에서 올라온다(`GARBAGE_CAP_PER_LOCK`). 나머지는 기다린다.
- 방해 줄이 행렬 맨 위(40행)를 넘겨 블록을 밀어내면 탈락이다.

### 2.5 탈락과 승패

- 새 블록이 나올 자리가 막히면 탈락(`topOut`). 클라이언트가 `dead`를 보낸다.
- 접속이 끊긴 채 10초가 지나면 서버가 그 라운드만 탈락 처리한다(자리, 닉네임, 승수는 남는다. 3장 예외 상황).
- 마지막 한 명이 라운드 승자다. 둘이 같은 순간에 탈락해 아무도 안 남으면 늦게 받은 `dead`의 주인이 2위, 승자 없는 라운드(무승부)로 처리하고 승수는 주지 않는다.
- 먼저 `winsToMatch`(기본 3, 방장이 1~5) 승을 채운 사람이 매치 우승.

### 2.6 공격 대상

| 방식 | 대상 |
| --- | --- |
| 무작위(기본) | 공격마다 살아 있는 상대 중 무작위 한 명 |
| 반격 | 나를 마지막으로 공격한 사람(그가 탈락했거나 없으면 무작위) |
| 직접 지정 | 숫자 키 1~5로 상대를 좌석 순서대로 고른다(나를 뺀 순서). 고른 상대가 탈락하면 무작위 |

- 방장이 허용할 방식을 고른다(`allowedTargeting`, 기본 셋 다). 각자 허용된 것 중에서 고른다(`target` 메시지).
- 살아 있는 사람이 둘이면 방식과 상관없이 서로를 공격한다.
- 대상 선택은 서버가 하고, 바뀔 때마다 `targets`로 모두에게 알린다(테두리와 화살표 표시용).

## 3. 방과 로비 흐름

1. 방장이 닉네임을 넣고 "방 만들기" → 4자리 코드(헷갈리는 0 O 1 I L 제외)와 초대 링크 `http://<호스트>/r/ABCD`.
2. 참가자는 링크를 열거나 코드를 입력하고 닉네임을 넣는다. 같은 방에 같은 닉네임은 안 된다(`nameTaken`). 닉네임은 1~12자.
3. 대기실에서 각자 "준비". 방장은 승수, 허용 공격 방식, T스핀 옵션, 사람별 핸디캡을 정한다.
4. 준비한 사람이 2명 이상이면 방장이 시작한다. 준비 안 한 사람은 그 매치 전체를 관전한다(매치 도중 들어온 사람만 다음 라운드부터 참가, decision_needed 25번). 3초 카운트다운 뒤 모두 같은 서버 시각 `startAt`에 시작한다.
5. 라운드가 끝나면 순위와 각자 보낸 줄 수를 5초 보여 주고 다음 라운드(같은 참가자, 새 시드).
6. 누가 승수를 채우면 최종 결과 화면. "다시 하기"를 누른 사람이 준비 상태로 대기실로 돌아가고, 좌석에 앉은 모두가 누르면 바로 새 매치가 시작된다. 방장은 대기실에서 언제든 시작할 수 있다.

### 예외 상황

| 상황 | 처리 |
| --- | --- |
| 7번째 입장자 | 좌석 6개가 차면 관전자로 들어온다. 대기실에서 자리가 나면 `spectate {on:false}`로 앉는다 |
| 게임 도중 입장 | 좌석이 있으면 `waiting: true`로 앉고 진행 중인 라운드는 관전, 다음 라운드부터 참가 |
| 접속 끊김 | 10초 안에 같은 토큰으로 돌아오면 같은 자리, 같은 판으로 이어서 한다. 넘으면 그 라운드만 탈락하고 자리, 닉네임, 승수는 매치 끝까지 지킨다(대기실에서는 `LOBBY_SEAT_HOLD_MS` 2분, 지켜 둔 자리도 6석에 센다). 같은 토큰으로 돌아오면 같은 자리에서 진행 중인 라운드를 관전하고 다음 라운드부터 승수 그대로 참가한다. 라운드는 빈자리를 기다리지 않는다(라운드 시작 때 없으면 바로 탈락). 끝날 때 없었던 라운드가(끊긴 라운드 포함) 연속 `MAX_ABSENT_ROUNDS`(2)번이면 다음 라운드 전에 자리를 비운다. 방장은 10초에 넘긴다 |
| 방장 퇴장 | 가장 먼저 들어온(좌석 번호가 아니라 입장 순서) 남은 사람이 방장. 관전자만 남으면 관전자 중 먼저 온 사람 |
| 빈 방 | 연결된 사람이 0명이 되고 10초 유예가 지나면 방을 지운다 |
| 라운드 중 1명만 남음 | 다른 사람이 모두 나가면 남은 사람이 라운드 승자 |
| 매치 중 참가자 1명 | 매치를 끝내고 대기실로 |

## 4. 메시지 프로토콜

정확한 타입은 `shared/protocol.ts`, 검증은 `shared/validate.ts`. 모든 메시지는 `t` 태그가 있는 JSON이고, 선로 위에서는 신뢰 채널 프레임 `{ s?, a?, m? }`에 담긴다(6장).

### 4.1 클라이언트 → 서버

| t | 필드 | 전달 | 보내는 때 |
| --- | --- | --- | --- |
| create | name, v | 핸드셰이크 | 방 만들기 |
| join | code, name, v, token?, ack?, spectate?, fresh?, reload? | 핸드셰이크 | 입장, 재접속(token). 새로고침 뒤에는 `reload`(스트림을 `sessionStorage`에서 복원) 또는 `fresh`(기록 없음) |
| leave | | 신뢰 | 나가기 |
| ready | ready | 신뢰 | 준비 버튼 |
| settings | settings(부분) | 신뢰 | 방장이 설정 변경 |
| handicap | player, handicap | 신뢰 | 방장이 핸디캡 변경 |
| start | | 신뢰 | 방장이 시작 |
| target | mode, player? | 신뢰 | 공격 방식 변경, 숫자 키 |
| board | cells(136자), pending, pieces, hold, gid? | 최신값 | 블록을 고정할 때마다. `gid`는 그때까지 받아 넣은 마지막 방해 줄 id(새로고침 뒤 다시 보낼 줄을 가리는 데 쓴다) |
| attack | lines, seq | 신뢰 | 상쇄하고 남은 공격이 있을 때 |
| dead | at | 신뢰 | 판이 막혔을 때 |
| rematch | | 신뢰 | 결과 화면 "다시 하기" |
| spectate | on | 신뢰 | 대기실에서 관전/착석 |
| ping | n | 최신값 | 1초마다 |

### 4.2 서버 → 클라이언트

| t | 필드 | 전달 | 보내는 때 |
| --- | --- | --- | --- |
| welcome | you, token, spectator, room, serverNow, lanUrls, resumed, ack | 핸드셰이크 | create/join 응답 |
| room | room(RoomView 전체) | 최신값 | 방 상태가 바뀔 때마다 |
| error | code, detail? | 신뢰 | 거절 |
| start | round, seed, startAt, players, settings | 신뢰 | 라운드 시작(카운트다운 시작 때 보내고 startAt은 3초 뒤) |
| resume | round(RoundSnapshot 또는 null) | 신뢰 | 재접속 welcome 직후 |
| board | from, cells, pending | 최신값 | 다른 사람이 고정할 때 |
| garbage | id, lines, hole, from | 신뢰 | 나를 노린 attack 직후 |
| targets | targets | 최신값 | 누가 누구를 노리는지 바뀔 때 |
| dead | player, place, at | 신뢰 | 누가 탈락 |
| roundEnd | round, winner, standings, wins, matchOver, nextAt | 신뢰 | 생존자가 1명 이하 |
| matchEnd | winner, wins | 신뢰 | 누가 승수를 채움 |
| pong | n, serverNow | 최신값 | ping 응답 |

에러 코드: `badMessage badVersion roomNotFound nameTaken nameInvalid notHost notEnoughPlayers wrongPhase badToken roomFull rateLimited replaced`. 화면 문구는 클라이언트의 i18n 사전에서 찾는다(`error.<code>`).

## 5. 방/매치 상태 기계

```
lobby ──start(방장, 준비 2명+)──▶ countdown ──3초──▶ playing ──생존 ≤1──▶ roundEnd
  ▲                                                                       │
  │                                     승수 미달, 5초 ◀──────────────────┤
  │                                     (다음 라운드: countdown)            │
  └──── 전원 rematch 또는 방장 ◀── matchEnd ◀── 승수 달성 ────────────────┘
```

- **lobby**: 입장, 준비, 설정, 핸디캡, 관전 전환. `start` → countdown.
- **countdown**(3초): `start` 메시지(시드, startAt) 발송, `phaseEndsAt = startAt`. 이 사이 들어온 사람은 `waiting`.
- **playing**: board 중계, attack → 대상 선택 → 핸디캡 → garbage. `dead` 또는 접속 유예 초과로 탈락. 생존 1명 이하 → roundEnd.
- **roundEnd**(5초): `roundEnd` 발송, 승수 갱신. 승수 달성 → matchEnd, 아니면 countdown(새 시드, `waiting` 사람도 참가).
- **matchEnd**: `matchEnd` 발송. 결과 화면. 전원 `rematch` → 승수 초기화 후 countdown, 방장이 대기실로 돌리거나 15초 뒤 lobby.
- 어느 상태에서든: 접속 끊김(유예 10초), 방장 이전, 빈 방 정리.

## 6. 연결 안정성

**원칙: 연결이 한 번 끊겼다고 게임이 끝나면 안 된다.** 이 장의 모든 것은 base가 공통 모듈로 이미 만들어 두었고, 레인은 그 위에서 일한다.

### 6.1 세션과 재접속

- 입장하면 서버가 플레이어 id와 재접속 토큰을 준다(`welcome`). 클라이언트는 `sessionStorage`에 둔다(탭 하나에 자리 하나, 새로고침해도 남음). 닉네임은 신원이 아니다. 예외 하나(결정 33, 소유자): 연결이 끊긴 사람의 자리는 같은 닉네임으로 토큰 없이 들어온 사람이 넘겨받는다(같은 id와 자리, 새 토큰, 새 신뢰 스트림, 판은 `join.fresh`처럼 서버 사본에서). 옛 토큰은 `badToken`이 된다. 연결된 사람의 닉네임은 그대로 `nameTaken`이다.
- 새 소켓이 `join {token, ack}`을 보내면 같은 세션(같은 자리, 같은 id)을 넘겨받는다. 예전 소켓은 `error replaced`를 받고 닫힌다. 밀려난 탭은 저장된 세션을 지우고 스스로 다시 들어가지 않는다("탭 복제"는 sessionStorage를 복사하므로, 그러지 않으면 두 탭이 자리를 끝없이 서로 빼앗는다). 홈에 "다른 탭에서 열려 있어요"를 보이고, 플레이어가 "여기서 계속하기"를 누를 때만 메모리에 남겨 둔 토큰으로 한 번 넘겨받는다.
- 서버는 `welcome {resumed: true}` 다음에 `resume {round}`로 진행 중인 라운드 전체(시드, 시작 시각, 설정, 생존자, 순위, 대상, 모든 판의 마지막 사본)를 보낸다. 클라이언트는 메모리에 있는 자기 판으로 계속하고, 새로고침해서 메모리가 없으면 서버 사본으로 `restoreGame`(고정한 블록 수와 홀드로 7-bag 위치를 맞춘다)을 한다. 새로고침 때는 신뢰 스트림(순번, 확인 안 된 메시지)도 `sessionStorage`의 `tot.stream`에서 이어 받아(`join.reload`) 확인 안 된 공격을 다시 보내고, 서버는 마지막 `board`의 `gid` 뒤에 보낸 방해 줄과 놓친 `roundEnd`/`matchEnd`를 다시 보낸다(`server/rooms/room.ts`의 `redeliver`). 저장소가 막혀 기록이 없으면 `join.fresh`로 들어가 방해 줄만 다시 받는다.
- 클라이언트 `Connection`이 스스로 다시 연결한다. 대기 250, 500, 1000, 2000ms(이후 2000ms 반복). 10초가 지나도 멈추지 않는다(서버가 자리를 지키므로). 서버가 자리가 없다고 답할 때(`badToken`, `roomNotFound`)만 `lost`가 되고 다시 들어가기를 권한다. 서버가 다른 빌드라고 답하면(`badVersion`, 서버는 그 소켓을 닫는다) 역시 `lost`가 되어 다시 연결하지 않고 "게임이 업데이트됐어요. 페이지를 새로 고침하세요."와 새로 고침 버튼을 보인다. 상태는 `connected / reconnecting(남은 초, 0이면 "이번 라운드는 탈락 · 다시 연결 중") / lost`로 store의 `conn`에 있고, 모든 화면 위에 배너로 보인다. 남은 초가 0이 되면 자기 판은 입력을 받지 않고 어둡게 "탈락"으로 보인다(`client/hud/model.ts`의 `heldOut`). 판은 손을 놓은 사람처럼 중력으로만 계속 가고, 서버가 탈락을 알린 뒤에는 멈춘다. 다시 연결해 같은 라운드의 `resume`이 아직 살아 있다고 하면(서버가 끊김을 늦게 알아 유예가 남은 경우) 다시 입력을 받는다. 라운드가 없는 `resume`이면 다음 라운드 `start`까지 그대로다.
- 연결이 끊긴 채 누른 나가기는 자리를 바로 비운다(소유자 결정 2026-12-18). 보내지 못한 `leave`는 `localStorage`의 `tot.leaves`에 남고, `client/net/leaveCourier.ts`가 별도 소켓으로 토큰 재접속(`join.fresh`) 뒤 신뢰 채널로 `leave`를 보내고 확인을 받으면 닫는다(앱의 store에는 아무것도 전하지 않는다). 대기 간격은 위와 같고, 10분(`PENDING_LEAVE_MS`) 뒤 포기한다. 그 사이 같은 방에 다시 들어가면 `join`이 나가기가 끝나기를 3초(`LEAVE_HOLD_MS`)까지 기다렸다가 새 자리로 들어간다(넘으면 나가기를 버리고 결정 33대로 넘겨받는다). 자세한 것은 decision_needed 25번.

### 6.2 신뢰 채널 (`shared/reliable.ts`)

- 메시지를 두 부류로 나눈다(`isReliable`).
  - **신뢰**: attack, garbage, dead, target, ready, settings, start, roundEnd, matchEnd, error, resume 등. 방향마다 세션마다 번호(s)를 붙이고, 받는 쪽은 누적 확인(a)을 돌려준다. 보낸 쪽은 확인될 때까지 보관하고 1초 안에 확인이 없으면 다시 보내며, 재접속하면 남은 것을 모두 다시 보낸다. 받는 쪽은 번호로 중복을 버리고 빈 번호가 채워질 때까지 기다려 순서대로 딱 한 번 전달한다. 그래서 **보낸 방해 줄 = 받은 방해 줄**이 끊김과 재접속을 지나도 성립한다.
  - **최신값**: board, room, targets, ping, pong. 번호가 없고 보관하지 않는다. 연결이 없으면 버리고, 다음 것이 앞의 것을 대신한다. 신뢰 메시지 뒤에 줄 서지 않는다.
- 핸드셰이크(create, join, welcome)는 채널 밖의 평문 프레임이다.

### 6.3 하트비트와 시계

- 양쪽 다 1초마다 ping을 보내고, 4초 동안 아무 프레임도 없으면 연결이 죽은 것으로 보고 닫는다(클라이언트는 곧바로 재연결).
- `ClockSync`가 ping/pong에서 왕복 시간과 서버 시계와의 차이를 잰다(최근 8개 중 왕복이 가장 짧은 표본). `rttMs`는 store의 `conn`에 있다. 라운드 시작 시각과 장기전 일정은 서버 시각 `startAt`을 로컬 시각으로 바꿔(`conn.toLocal`) 모두 같은 순간을 기준으로 한다.

### 6.4 서버의 견고함

- 모든 프레임은 크기(4KB) 제한과 `parseClientMsg` 검증을 거친다. 실패하면 조용히 버린다.
- 방 로직 호출은 모두 `Hub.safely`의 try/catch 안에서 돈다. 한 방의 예외가 다른 방이나 서버를 건드리지 않는다.
- 접속이 끊긴 세션의 10초 유예와 유예 초과 탈락은 방 상태 기계(5장)의 일이고 server 레인이 `RoomService.disconnected`에서 구현한다.

### 6.5 시험

- **전송 계층은 인터페이스다**(`shared/transport.ts`의 `Transport`). 실제 소켓(서버 `wsTransport`, 브라우저 `browserSocket`)과 메모리 링크(`createMemoryLink`)가 같은 인터페이스를 쓴다. 메모리 링크는 지연, 지터, 순서 뒤섞기, 손실, 끊기를 시드로 재현 가능하게 넣는다. 가짜 시계(`Clock`)로 돌릴 수 있다.
- base의 단위 시험: 손실과 뒤섞임 속에서 신뢰 메시지가 순서대로 한 번씩 도착, 재접속 후 재전송과 중복 제거, 최신값 메시지는 재전송하지 않음, Hub가 잘못된 입력과 던지는 핸들러에 살아남음, 토큰으로 자리를 넘겨받음.
- server 레인과 sim 레인: 메모리 링크로 6클라이언트 장시간(soak) 시험, 끊김을 넣어도 보낸 방해 줄 합 = 받은 방해 줄 합인지, 실제 소켓으로도 같은 시험.

## 7. 화면 (기준 1280×720)

| 화면 | 경로/조건 | 내용 | 레인 |
| --- | --- | --- | --- |
| 홈 | `/` | 워드마크, 닉네임, 방 만들기, 코드로 입장, 혼자 연습, 설정 | lobby |
| 초대 입장 | `/r/ABCD` | 홈과 같고 코드가 채워져 있음 | lobby |
| 대기실 | room.phase = lobby | 좌석 6개, 준비, 방장 설정, 초대 링크 복사, 관전자 목록, 시작 | lobby |
| 게임 | countdown/playing/roundEnd | 아래 배치 | play + versus-hud |
| 결과 | matchEnd | 최종 순위, 승수, 보낸 줄, 다시 하기, 나가기 | lobby |
| 설정 | `/settings` | 키, DAS/ARR/SDF, 테마, 언어 | lobby |
| 연습 | `/practice` | 서버 없이 혼자 | play |

게임 화면 배치(1280×720, CSS grid, 뷰포트 기준 크기):

```
┌──────────────────────────── 상단 바: 방 코드 · 라운드 · 경과 시간 · 장기전 단계 · 연결 ────────────────────────────┐
│ ┌상대1┐ ┌상대2┐ │ ┌홀드┐ ▌┌──────── 내 판 10×20 ────────┐ ┌다음×5┐ │ ┌상대3┐ ┌상대4┐ ┌상대5┐ │
│ │     │ │     │ │ │    │ ▌│  셀 30px, 판 300×600       │ │      │ │ │     │ │     │ │     │ │
│ │ 약  │ │     │ │ └────┘ ▌│  고스트, 효과               │ │      │ │ │ 약  │ │     │ │     │ │
│ │130× │ │     │ │  게이지▌│                              │ │      │ │ │130× │ │     │ │     │ │
│ │260  │ │     │ │        ▌└──────────────────────────────┘ └──────┘ │ │260  │ │     │ │     │ │
│ └─────┘ └─────┘ │                                                    │ └─────┘ └─────┘ └─────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- 상대 판은 단색으로 채운 칸만(색 없음). 닉네임, 승수, 탈락하면 어둡게 하고 순위.
- 내가 노리는 상대 판은 굵은 테두리, 나를 노리는 상대 판에는 작은 화살표.
- 게이지는 내 판 왼쪽 가장자리, 8줄을 넘으면 빨강.

## 8. 레인 지도

base가 끝난 뒤 다섯 레인이 동시에 일한다. **두 레인이 같은 파일을 고치는 일은 없다.** 공유하는 것은 모두 base에 이미 있고, base 소유다. base 소유 파일을 바꿔야 하면 코디네이터에게 요청한다(추가만, 이름 변경이나 모양 변경은 안 됨).

### 8.1 소유 지도

| 레인 | 소유 폴더/파일 | 시험 파일 |
| --- | --- | --- |
| **base** (공유, 고정) | `shared/**`, `client/net/**`, `client/store/**`, `client/app/**`, `client/screens/**`, `client/theme/**`, `client/settings/**`, `client/i18n/index.ts`, `client/i18n/*/common.ts`, `server/app.ts`, `server/hub.ts`, `server/main.ts`, `scripts/dev.mjs`, `e2e/run.mjs`, `e2e/lib.mjs`, `e2e/chrome.mjs`, `e2e/smoke.e2e.mjs`, `index.html`, `package.json`, `package-lock.json`, `tsconfig*.json`, `vite.config.ts`, `.github/**`, `docs/PLAN.md`, `docs/DESIGN.md` | `shared/__tests__/**`, `server/__tests__/hub*.test.ts` |
| **play** | `client/play/**`, `client/i18n/{ko,en}/play.ts`, `public/sounds/**` | `client/play/__tests__/**`, `e2e/play-*.e2e.mjs` |
| **versus-hud** | `client/hud/**`, `client/i18n/{ko,en}/hud.ts` | `client/hud/__tests__/**`, `e2e/hud-*.e2e.mjs` |
| **server** | `server/rooms/**` | `server/__tests__/rooms*.test.ts`, `e2e/server-*.e2e.mjs` |
| **lobby** | `client/lobby/**`, `client/i18n/{ko,en}/lobby.ts` | `client/lobby/__tests__/**`, `e2e/lobby-*.e2e.mjs` |
| **sim** | `sim/**`, `scripts/sim.mjs` | `sim/__tests__/**`, `e2e/sim-*.e2e.mjs` |
| 공용 추가 문서 | `decision_needed.md`(모두 **끝에 추가만**), `docs/RULES.md`(play), `README.md`(base, 레인은 PR에 문구 제안) | |

의존성 추가(`package.json`)가 필요하면 코디네이터에게 요청한다.

### 8.2 레인 사이의 인터페이스

| 경계 | 인터페이스 | 위치 |
| --- | --- | --- |
| 모두 ↔ 서버 | `ClientMsg`, `ServerMsg`, `RoomView`, `RoundSnapshot`, `isReliable` | `shared/protocol.ts` |
| play, sim ↔ 규칙 | `createGame`, `step(state, actions, nowMs)`, `receiveGarbage`, `restoreGame`, `ghostOf`, `pendingLines`, `GameEvent`, `LockInfo` | `shared/engine.ts` |
| play, hud, sim ↔ 판 사본 | `encodeBoard`, `decodeBoard`, `stackHeight` | `shared/snapshot.ts` |
| 화면 ↔ 서버 | `store.conn.send(msg)`(또는 `send`), `conn.on(type, fn)`, `conn.toLocal(startAt)`, `conn.create/join/resume/leave` | `client/net/connection.ts` |
| 화면 ↔ 상태 | `useStore(selector)`, `ClientState`(conn, me, room, round, boards, ownBoard, garbageInbox, targets, places, roundEnd, matchEnd, lastError, local) | `client/store/store.ts` |
| play → hud | `store.setLocal({ pending, elapsedMs, stage, dead })` → hud는 `useStore(s => s.local)` | `client/store/store.ts` |
| 서버 받음 → play | `store.drainGarbage()`를 매 프레임 호출해 `receiveGarbage`에 넣는다(인박스라 재마운트해도 안 잃는다) | `client/store/store.ts` |
| play ↔ 게임 화면 | `PlayField({ mode, meter })` — `meter` 자리에 hud의 `<GarbageMeter/>`가 들어온다 | `client/play/PlayField.tsx`(이름과 props 고정) |
| hud ↔ 게임 화면 | `TopBar`, `OpponentRail({side})`, `GarbageMeter`, `RoundOverlay`, `SpectatorView` | `client/hud/*.tsx`(이름과 props 고정) |
| lobby ↔ 앱 | `HomeScreen({joinCode})`, `RoomScreen`, `ResultsScreen`, `SettingsScreen`; 이동은 `navigate`, 초대 링크는 `inviteUrl` | `client/lobby/*.tsx`, `client/app/router.ts` |
| lobby ↔ play | 조작 설정 `loadHandling/saveHandling`, `TARGET_KEYS` | `client/settings/handling.ts` |
| 서버 레인 ↔ Hub | `RoomService { create, join, resume, handle, disconnected }`, `Session { id, token, name, roomCode, connected, send, welcome, error }`, `hub.forget(s)`; 진입점 `createRoomService(getHub, log)` | `server/hub.ts`, `server/rooms/index.ts` |
| sim ↔ 서버 | 메모리 링크 `createMemoryLink(faults, clock)`로 `Hub.connect(link.b)`, 클라이언트 쪽은 `new Connection({ connect: () => link.a, storage: null })` | `shared/transport.ts` |
| 테마 | CSS 변수(`--piece-i` … `--garbage`, `--surface` …), 캔버스는 `token('--piece-t')`로 읽는다 | `client/theme/tokens.css`, `theme.ts` |
| 문구 | `useI18n().t(key)`, 레인별 사전 파일 | `client/i18n/` |

### 8.3 레인별 할 일

- **play**: 캔버스 렌더러(셀 크기는 컨테이너에서 계산), 입력(DAS/ARR/소프트 드롭, 키 설정), 시간 기반 게임 루프, 홀드/다음/고스트, 숫자 키 1~5로 `target` 전송, 고정마다 `board`, 남은 공격 `attack`, 탈락 `dead`, 효과와 소리, 혼자 연습, 재접속과 새로고침 복구(`ownBoard` → `restoreGame`).
- **versus-hud**: 상대 미니 판(단색), 대상 테두리와 화살표, 게이지, KO/순위, 상단 바(방 코드, 라운드, 시간, 장기전 단계, 연결 상태와 rtt), 관전 화면, 카운트다운과 라운드/매치 결과 오버레이.
- **server**: `server/rooms/`의 실제 상태 기계(5장)와 대상 선택, 핸디캡, 탈락과 승자, 장기전 일정(시간은 클라이언트가 계산, 서버는 `startAt`만), 재접속 10초 유예, 관전과 도중 입장, 방장 이전, 빈 방 정리, `resume` 스냅숏. 메모리 링크로 6인 soak 시험.
- **lobby**: 홈, 코드/링크 입장, 닉네임, 대기실(준비, 방장 설정, 핸디캡), 결과와 다시 하기, 설정 화면(키, DAS/ARR/SDF, 테마, 언어), 한국어/영어 문구.
- **sim**: 공용 엔진 위의 헤드리스 봇, 다인원 시뮬레이션 하네스(메모리 링크 또는 실제 소켓), 밸런스 숫자(라운드 길이, 공격량) 보고, e2e에서 빈자리 채우기. 시드/방 단위로 병렬 프로세스, `--shard i/n`, 합친 요약.

### 8.4 모든 UI 레인의 규칙

- **PR을 열기 전에 자기 화면에 Hallmark 감사(hallmark 스킬의 audit)를 돌리고 지적을 고친다.** 결과를 PR 설명에 적는다.
- 색과 크기는 토큰만 쓴다(`docs/DESIGN.md`). 고정 픽셀 배치를 로직에 넣지 않는다(나중 터치 배치를 위해).
- 화면 문구는 모두 i18n 사전에. "Tetris"라는 이름과 고유 외형은 쓰지 않는다.

## 9. 명령과 시험

| 명령 | 하는 일 |
| --- | --- |
| `npm install` | 설치 |
| `npm run dev` | 게임 서버(5174, 변경 시 재시작) + Vite(5173, `/ws` 프록시). http://localhost:5173 |
| `npm run host` | 빌드 후 한 포트(기본 5173, `npm run host -- --port 8080`이나 `PORT`로 바꿈)에서 화면과 서버를 함께. 친구는 출력된 Same Wi-Fi 주소로 |
| `npm run serve` | 빌드 없이 서버만(이미 `dist/`가 있을 때) |
| `npm run typecheck` (= `npm run lint`) | shared(DOM/Node 없음), client, server 세 tsconfig |
| `npm test` | 단위 시험 전부(vitest, 파일별 병렬) |
| `npm run test:shared` / `test:server` / `test:client` / `test:sim` | 패키지별 단위 시험 |
| `npm run build` | 타입 검사 + `dist/` |
| `npm run e2e` | `e2e/*.e2e.mjs` 전부, 파일마다 별도 프로세스와 별도 포트로 병렬. `E2E_SHARD=1/3`, `E2E_ONLY=smoke` |
| `npm run sim -- run --seeds 100 --shard 1/4` | 시뮬레이션(sim 레인). 명령 목록은 `npm run sim -- help` |
| `npm run bots -- --room ABCD --count 5 --skill mid` | 실행 중인 서버의 방에 봇을 앉힌다 |

- 레인은 공용 설정을 고치지 않고 시험 파일만 더한다(vitest는 `**/__tests__/*.test.ts`, e2e는 `e2e/*.e2e.mjs`를 자동으로 찾는다).
- CI(`.github/workflows/ci.yml`)는 typecheck, 패키지별 단위 시험, build, e2e(샤드 매트릭스)를 병렬 job으로 돌린다.
