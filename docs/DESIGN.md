# ToT 디자인

이 문서는 ToT의 겉모습을 정한다. 토큰의 원본은 `client/theme/tokens.css` 하나이고, 이 문서는 그 이유와 규칙을 적는다. 숫자가 서로 다르면 `tokens.css`를 따른다.

## 1. 방향

- **판이 주인공이다.** 화면에서 색을 쓰는 곳은 내 판, 다음/홀드뿐이다. 나머지(상단 바, 패널, 대기실, 상대 판)는 무채색에 가깝게 둔다. Hallmark 기준으로는 "판은 풀 팔레트, 크롬은 절제" 자세다.
- **납작한 모자이크 칸.** 칸은 평평한 단색 사각형이다. 칸 사이에 판 바닥색 1px 이음매가 보이고 모서리는 2px만 둥글게 한다. 베벨, 광택, 그림자, 벽돌 무늬는 쓰지 않는다.
- **시그니처:** 내 판. 홈의 제목은 글자 `ToT` 하나(`lb-wordmark`, 굵은 본문 글꼴, 본문색)이고 조각 그림은 쓰지 않는다. 주인이 2026-12-18에 이 일반 글자 제목을 유지하기로 정했고, T 조각, O 조각, T 조각을 칸으로 세운 타일 워드마크는 폐기했다(되살리지 않는다). 브랜드 색은 따로 두지 않고 **각 테마의 T 조각 색이 곧 강조색(`--accent`)**이다.
- 장르는 playful이고, 화면은 앱 화면(로비, 대기실, 게임)으로 본다. 그래서 마케팅 페이지 규칙(히어로, 폴드, 단어 예산)은 적용하지 않는다.

## 2. 토큰

`tokens.css`의 구조는 tilewise와 같다. 첫 블록 `:root, [data-theme]`이 기본 테마(night)와 테마와 무관한 크기 체계이고, `[data-theme='paper']`, `[data-theme='neon']` 블록이 모든 색 토큰을 다시 정한다. `data-theme`은 어느 요소에나 붙일 수 있다(예전 홈의 테마 견본이 이 방식으로 다른 테마 색을 미리 보여 줬다. 지금 홈에는 테마 선택이 없고 설정 화면에 있다).

| 무리 | 토큰 | 쓰임 |
| --- | --- | --- |
| 바탕 | `--bg` `--surface` `--surface-2` `--board` `--board-cell` `--line` `--field-edge` | 페이지, 패널, 패널 한 단계 위, 판 바닥, 빈 칸, 선, 입력란 테두리 |
| 글자 | `--text` `--muted` `--fg`(`--text`의 별칭, 캔버스용) | 본문, 보조 글 |
| 신호 | `--accent`(= `--piece-t`) `--accent-hi` `--accent-ink` `--focus` `--target` `--ok` | 주 버튼, 선택, 포커스 링, 공격 대상 테두리, 준비 완료 |
| 위험 | `--danger` `--danger-ink` `--danger-surface` `--danger-text` `--incoming` | 게이지 8줄 초과, 장기전 단계, 나를 노리는 화살표, 연결 끊김 |
| 상대 판 | `--opp-cell` `--opp-cell-out` | 단색 칸, 탈락하면 어둡게 |
| 게이지 | `--meter-track` `--meter-fill` | 평소 채움, 8줄을 넘으면 `--danger` |
| 조각 | `--piece-i` `--piece-o` `--piece-t` `--piece-s` `--piece-z` `--piece-j` `--piece-l` `--garbage` | 칸 색. **모두 6자리 hex**(캔버스가 그대로 읽는다) |
| 고스트 | `--ghost` `--ghost-edge` | 옅은 채움과 2px 안쪽 테두리. 조각 색이 아니라 글자색 계열이라 어느 조각 위에서도 같게 읽힌다. `rgba()` |
| 글꼴 | `--font-body` `--font-display` `--font-mono` | 아래 "글꼴" |
| 크기 | `--text-xs` … `--text-display`, `--space-3xs`(2px) … `--space-2xl`(64px), `--radius-cell` 2px, `--radius-sm` 6px, `--radius-md` 10px, `--radius-lg` 16px, `--control-h` 40px, `--control-h-lg` 48px, `--target-width` 3px | |
| 움직임 | `--dur-micro` 120ms, `--dur-short` 220ms, `--dur-long` 420ms, `--ease-out` `--ease-in` `--ease-in-out` | 상태 변화에만 쓴다. 모든 움직임은 `prefers-reduced-motion`에서 멈춘다 |

## 3. 테마

| id | 이름 | 바탕 | 성격 |
| --- | --- | --- | --- |
| `night` (기본) | 밤 | `#121823` 남색 밤, 판 `#0c1018` | 밝은 조각이 어두운 판 위에 뜬다. 강조색은 밀짚 노랑(T) |
| `paper` | 종이 | `#e8ebef` 차가운 회색 종이, 판 `#f3f4f1` | 판이 밝고 조각이 진하다. I 조각은 먹색. 포커스는 파랑 `#1f3fbf`, 공격 대상 테두리는 먹색 |
| `neon` | 네온 | `#0d0b1c` 보라빛 검정, 판 `#0b0a18` | 채도를 최대로 올린 조각. 빛 번짐(glow)은 쓰지 않고 채도만으로 낸다. 강조색은 라임(T) |

테마 id, 저장 키(`tot.theme`), 첫 페인트 스크립트(`index.html`)는 바꾸지 않는다. API는 `client/theme/theme.ts`의 `THEMES`, `ThemeId`, `DEFAULT_THEME`, `getTheme`, `setTheme`, `applyTheme`, `token`이고, 이번에 `subscribeTheme(cb)`와 `useTheme()`를 더했다(테마를 바꾸면 캔버스가 색을 다시 읽을 수 있게).

## 4. 조각 팔레트

| 조각 | night | paper | neon | 계열 |
| --- | --- | --- | --- | --- |
| I | `#f1ebdf` | `#171d2e` | `#efecfa` | 무채색(뼈색 / 먹색 / 흰 라일락) |
| O | `#f97266` | `#df5948` | `#fc3f50` | 산호 |
| T | `#e4bc52` | `#a87810` | `#9ce95f` | 밀짚 / 겨자 / 라임 (= 강조색) |
| S | `#2e75cf` | `#394c9d` | `#1f6aed` | 파랑 |
| Z | `#d7aee0` | `#af66dd` | `#e878e6` | 난초 보라 |
| J | `#9d5b12` | `#77482c` | `#ff860d` | 구리 / 갈색 / 주황 |
| L | `#85d49d` | `#167865` | `#39d0b1` | 민트 / 비취 |
| 쓰레기 줄 | `#687280` | `#868d97` | `#6d6d82` | 회색 |

**왜 독자적인가.** 흔히 쓰는 고유 외형은 "I 청록, O 노랑, T 보라, S 초록, Z 빨강, J 파랑, L 주황"이다. ToT는 이 대응을 하나도 따르지 않는다. 시험이 이것을 지킨다: 유채색 조각은 모두 그 조각의 고전 색에서 OKLCH 색상각으로 45도 이상 떨어져 있어야 한다(I는 무채색이라 비교할 색상이 없다). 또 칸은 납작하고 베벨이 없으며, 일곱 색이 무지개 순서가 아니라 밝기 사다리로 짜여 있다.

**왜 구별되는가.** 색은 무작위 탐색으로 골랐다. 조건은 판 바닥 대비 3:1 이상이고, 목표는 아래 최소 거리를 최대로 하는 것이었다.

- 여덟 칸 색(조각 7 + 쓰레기)끼리 CIE76 ΔE 25 이상
- 적색맹(protan), 녹색맹(deutan), 청색맹(tritan) 시뮬레이션(Machado 2009, 완전 결손)에서도 ΔE 12 이상
- 밝기가 첫 단서다. 테마마다 I는 가장 밝거나(night, neon) 가장 어둡고(paper), J와 쓰레기는 어두운 쪽, T와 L은 밝은 쪽에 놓인다.

## 5. 글꼴

외부 글꼴은 내려받지 않는다. `--font-body`는 `'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', 'Segoe UI', system-ui, sans-serif`로 macOS, Windows, Linux 어디서나 한글이 나온다. 제목도 같은 글꼴을 800으로 쓴다. 고정폭 `--font-mono`는 방 코드, 경과 시간, 입력하는 코드에만 쓴다. 굵기는 400, 700, 800 세 가지다. 라벨은 본문 글꼴을 한 단계 작게, 문장형으로 쓰고 대문자나 자간 벌림은 쓰지 않는다. `:lang(ko)`에는 `word-break: keep-all`.

## 6. 배치 (기준 1280×720)

- **게임 화면**(`client/screens/game.css`)은 `.game-screen`의 CSS grid다: 상단 바 한 줄 아래에 `왼쪽 레일 | 가운데 | 오른쪽 레일`. 크기는 모두 `--cell` 하나에서 나온다. `--cell`은 화면 자신의 상자에서 계산한다(container query 단위, `min((100cqh - 6.5rem) / 20, 100cqw / 41)`). 1280×720에서 30px이라 내 판이 300×600이다.
- 가운데 `.game-center`는 너비 `20 × --cell`, 높이 100%인 상자이고, 그 안의 `.playfield`(play 레인)는 그 상자를 가득 채운다. 캔버스는 이 상자에서 크기를 잰다. `.playfield` 안쪽은 `client/play/play.css`가 맡는다.
- 상대 판은 `--opp-size` 칸 크기(1280×720에서 약 13px, 판 약 130×260)로 그린다. 왼쪽 레일은 2개를 위아래로, 오른쪽 레일은 3개를 두 열로 놓는다. 공격 대상은 `--target` 3px 테두리와 "내 공격 대상" 글자, 나를 노리는 상대는 내 판 쪽을 가리키는 `--incoming` 화살표.
- 상단 바: 방 코드, 라운드, 경과 시간, 장기전 단계(빨강 테두리), 오른쪽 끝에 rtt.
- 로직에는 픽셀 배치를 넣지 않는다. 나중에 터치 배치를 만들 때는 이 CSS만 바꾼다. 좁은 창(60rem 미만)에서 대기실은 한 열로 접힌다. 홈은 처음부터 한 열이다.
- **홈**(`client/lobby/HomeScreen.tsx`, `lobby.css`의 `.home-card`): 가운데 한 열, 너비 최대 440px. 위에서 아래로 글자 제목 `ToT`(`lb-wordmark`, `clamp(2.6rem, 6vw, 4rem)`)와 한 줄 소개("친구 2~6명, 방 코드 하나, 떨어지는 블록."), 닉네임 입력, 채운 버튼 "방 만들기", "방에 들어가기" 구분선, 방 코드 입력과 "입장", 맨 아래 한 줄에 "혼자 연습", "게임 방법", "설정"(윤곽선 없는 버튼), 그 아래 오른쪽에 언어 선택(한국어, English). 초대 링크(`/r/CODE`)에서는 방 만들기, 구분선, 코드 입력이 빠지고 "입장"과 "보기만 할래요"가 나온다. 테마는 홈에 없고 설정 화면에서 고른다. 두 열이 되는 경우는 가로로 눕힌 폰(높이 500px 이하, 너비 1000px 이하)뿐이고, 그때만 제목과 소개, 버튼이 왼쪽, 입력 폼이 오른쪽이다.
- **대기실**: 위에 제목, 큰 방 코드, 초대 링크와 복사, 나가기. 가운데 좌석 6개(3×2), 오른쪽 방 설정(승리 조건, 허용 공격 방식, T스핀). 아래에 관전자, 시작 조건 안내, 준비, 시작.

## 7. 셸과 개발용 경로

로비, 대기실, HUD 파일은 마크업과 클래스만 있는 셸이고, 방이 없을 때 보이는 예시 값은 코드에 `MOCK_*`와 `data-placeholder="mock"`으로 표시돼 있다. 각 레인은 이것을 store 값으로 바꾸고 동작을 붙인다.

개발 서버에서만(`import.meta.env.DEV`):

- `/?shell=game`: 서버 없이 게임 화면
- `/?shell=game&overlay=count`, `&overlay=result`: 카운트다운, 라운드 결과 오버레이
- `/?shell=room`: 대기실
- `/?lang=en`: 영어(저장된 언어가 없을 때)

## 8. 레인 규칙

1. **토큰만 쓴다.** 색, 글꼴, 간격, 반경, 시간은 모두 `var(--…)`. CSS에 hex, `rgb()`, 글꼴 이름을 직접 쓰지 않는다(`themes.test.ts`가 `app.css`와 `game.css`를 검사한다). **스타일시트마다 클래스 이름은 한 곳에서만 정의한다**: `client/app/__tests__/css-classes.test.ts`가 두 시트가 같은 클래스를 정의하면 실패한다(로비는 `lb-` 접두사, 게임 화면의 틀 클래스는 `game.css`가 갖고 `hud.css`는 그 안쪽만 다듬는다).
2. **캔버스는 토큰을 읽는다.** `token('--piece-t')`처럼 읽고, `subscribeTheme`로 테마가 바뀌면 다시 읽는다. 조각은 hex, 고스트는 `rgba()`다.
3. **새 색이 필요하면** `tokens.css`의 세 블록에 모두 넣고, 글자라면 4.5:1, 테두리, 링, 칸이라면 3:1 대비 쌍을 `themes.test.ts`에 더한다.
4. **모든 컨트롤은 여덟 상태**(기본, hover, `:focus-visible`, `:active`, disabled, 로딩 `aria-busy`, 오류 `aria-invalid`, 성공)를 가진다. `app.css`의 `.btn`, `.input`, `.select`, `.segmented`, `.check`, `.switch`를 쓰면 이미 갖춰져 있다.
5. **화면 문구는 모두 i18n 사전에.** 라벨은 문장형, 가운뎃점으로 이은 메타 문자열이나 꾸밈용 점은 쓰지 않는다.
6. **모든 UI 레인은 PR 전에 Hallmark 감사를 돌린다.** `node ~/.claude/skills/hallmark/scripts/sloplint.mjs <내 파일> --genre playful --scope app`, 그리고 개발 서버를 띄우고 `--render --url http://localhost:<port>/<경로>`. FAIL은 모두 고치고, 결과를 PR 설명에 적는다.

## 9. Hallmark 감사 결과

### 9.1 디자인 패스 (2026-12-18, 첫 감사)

정적 검사(`sloplint --scope app --genre playful`, tokens.css, app.css, game.css, HomeScreen, RoomScreen, hud/*): **0 FAIL, 0 REFLEX, 0 WARN.** 렌더 검사(1280×800, 1440×900, 1920×1080, 375 전체; `/`, `/?shell=room`, `/?shell=game`, `&overlay=result`, `/?lang=en`, night 테마)도 마지막에 깨끗했다. paper와 neon의 대비는 렌더 대신 `themes.test.ts`가 토큰 단위로 검사한다.

고친 것:

| 지적 | 게이트 | 고침 |
| --- | --- | --- |
| 375px에서 워드마크가 화면 밖으로 21px | 34 | 칸 크기를 `clamp(1.25rem, 4.2vw, 3.5rem)`, 좁은 창 여백 축소 |
| 375px에서 대기실 버튼이 8px 넘침 | 34 | 60rem 미만에서 초대 링크와 안내 문구를 한 줄 전체로, 40rem 미만에서 좌석 한 열 |
| 라운드 결과 막이 상대 이름을 덮음 | 73 | 오버레이를 화면 전체 `position: fixed` 모달로 |
| paper에서 큰 방 코드(강조색 글자) 2.98:1 | 40 | paper T 조각을 `#a87810`으로 |
| paper `--ok`가 `--surface-2` 위 4.04:1 | 40 | `#166443` |
| night 쓰레기 줄이 `--surface`(play 레인 캔버스 바닥) 위 2.80:1 | 40 | `#687280` |
| 작은 글자에 강조색(paper에서 대비 부족) | 40 | 상단 바 방 코드와 결과 1위 색을 본문색으로 |

새로 본 리뷰(fresh-context finish review, 판정 `fix`)의 지적과 처리:

1. 상대 판이 작고 레인 가운데에 떠 있음: 레인을 위로 붙이고, 왼쪽 2개는 위아래, 오른쪽 3개는 두 열로 바꿔 판을 약 90×180에서 130×260으로 키웠다.
2. 공격 대상 테두리의 뜻이 안 보임: 판 아래에 "내 공격 대상" 글자를 더했다.
3. 대기실 좌석 카드 아래 빈 공간: 행 높이를 내용에 맞췄다.
4. 홈 오른쪽 카드가 흔한 로그인 카드 같음: 카드 바탕을 없애고 왼쪽 세로선 하나로 나눴다. 이제 채워진 덩어리는 워드마크뿐이다.
5. 1920에서 상단 바가 양끝까지 늘어남: 최대 너비 100rem에 가운데 정렬.
6. 게이지가 라벨 없는 빨간 막대: 그대로 둔다(dismissed). 셸의 예시 값이 위험선을 넘는 9줄이라 빨강을 보여 주려는 것이고, 줄 수는 `aria-label`로 읽힌다. 실제 값은 0에서 시작한다.
7. 375px 게임 화면과 대기실 나가기 버튼 위치: 그대로 둔다(dismissed). PC 전용 게임이고 터치 배치는 나중에 CSS만 바꿔서 만든다. 가로 넘침은 없다.

남은 것: 게임 렌더 검사에서 REFLEX 71(라벨 "홀드"/"다음" 위아래 간격)이 하나 나오는데, play 레인 파일(`client/play/PlayField.tsx`)의 지적이라 그 레인에 넘긴다. 대기실에는 칸 모양이 없다는 리뷰 의견이 있었다. 좌석 카드를 판 칸처럼 만들면 카드 위장이 되므로 지금은 두고, lobby 레인이 결과 화면에서 다시 본다.

스크린숏(1280×720, 2026-12-18에 `npm run shots`로 다시 찍은 홈 그림 `home-*.png`와 `home-en-night.png`은 현재 글자 제목 홈이다. 방, 게임, 결과 그림은 옛 디자인 때 것이다): `docs/screenshots/home-night.png`, `room-night.png`, `game-night.png`, `game-result-night.png`, `home-en-night.png`, 그리고 `-paper`, `-neon` 판.

## 10. 모바일 패치 (2026-12-18)

폰과 태블릿, 좁은 창(`(pointer: coarse), (max-width: 760px)`)에서만 보이는 배치다. 1280×720 PC는 배치와 동작이 그대로이고(홈, 설정, 연습은 픽셀 단위로 같고 게임 화면의 모든 상자 위치가 같음을 메인과 나란히 비교해 확인), 이유와 다른 안은 `decision_needed.md` 28~32번에 있다.

- **게임 화면(세로 390×844, 360×640)**: 위 막대 → 상대 판 한 줄(최대 5) → 홀드 | 내 판 | 다음 → 두 엄지 묶음. **가로(844×390)**: 내 판이 위에서 아래까지, 상대는 위쪽 두 모서리, 버튼은 아래쪽 두 모서리. 내 판이 가장 크고(칸 15~22px 대 상대 4~7px) 게이지, 홀드, 다음은 항상 보인다. 안전 영역은 `--safe-*` 토큰, 터치 대상은 `--touch-min`(44px) 이상.
- 새 스타일시트 `client/play/touch.css`(`tc-` 접두사). 색과 크기는 토큰만 쓰고, 채운 버튼은 하드 드롭 하나(강조색)뿐이다.
- 스크린숏: `docs/screenshots/mobile/`(6명, 세 크기: `game-6p-*`, `countdown-6p-*`, `ko-6p-*`, `watching-6p-*`, `round-result-6p-*`, `match-results-6p-*`, `room-host6-*`; 홈, 입장, 설정, 게임 방법, 결과는 같은 세 크기; paper와 neon은 게임, 홈, 대기실).

### Hallmark 감사 결과 (모바일 패치)

정적(`sloplint --scope app --genre playful`: touch.css, play.css, game.css, hud.css, lobby.css, TouchControls, GameScreen, TopBar, RoomScreen, SettingsScreen, HowToPlay, tokens.css)과 렌더(`--render --url`: `/`, `/?shell=room`, `/?shell=game`, `&overlay=result`, `/settings`, `/practice`). 마지막 결과: **0 FAIL, 0 REFLEX, 0 WARN**. 고친 것:

| 지적 | 게이트 | 고침 |
| --- | --- | --- |
| 결과 카드 너비에 `100vw` 사용(스크롤바 넘침) | 34 | 오버레이에 안전 영역 패딩, 카드는 `width: min(26rem, 100%)` |
| touch.css에 `prefers-reduced-motion` 없음 | 27 | 전환과 눌림 이동을 끄는 블록 |
| 버튼에 `:disabled` 없음 | 26b | 탈락하면 버튼을 `disabled`로 하고 흐리게 |
| 로비 CSS에 4px 단위를 벗어난 값(10, 14, 6px) | 24b | `--space-*` 토큰으로 |
| 판 틈에 10px 고정값 | 24b(NOTE) | `--space-xs` + 칸 크기 비례 |

남은 것: `app.css` 단독 검사의 REFLEX 26b(":active 없음")는 이 패치 전의 메인에서도 같다(그 시트에는 버튼이 없고 컨트롤은 각 시트가 가짐). 기록하고 넘긴다.

### 9.2 두 번째 감사 (PR #9–#21이 HUD, 대기실, 결과, 로비를 바꾼 뒤)

범위와 장르는 첫 감사와 같다: `sloplint --url <주소> --scope app --genre playful --render`. 린터가 정하는 창 크기는 1280×800, 1440×900, 1920×1080(접힘)이다. 1280×720에서 스크롤이 없는지는 `hud-layout.e2e`가 따로 지킨다. 화면마다 한국어와 영어로 돌렸고, 직접 찍은 1280×720, 1440×900, 1920×1080 스크린숏으로 눈으로도 봤다(가로·세로 스크롤 없음).

화면을 주소 하나로 열 수 있어야 린터가 읽는다. 홈, 대기실, 게임, 매치 결과는 개발 서버의 `/`, `/?shell=room`, `/?shell=game`, `/?shell=results`로, 라운드 결과, 탈락 뒤 관전, 게임 방법 대화상자는 HUD 미리보기 페이지(`/client/hud/preview/index.html?s={"players":4,"phase":"roundEnd"}`, `?s={"players":5,"elapsedMs":40000}&dead=4`, `?view=howto`)로 연다. 끝에 `&lang=en`을 붙이면 영어다. 개발 서버는 `npm run dev:client -- --port <빈 포트>`.

| 화면 | 결과 |
| --- | --- |
| 홈 (ko, en) | FAIL 40: `input.lb-input` 테두리가 둘러싼 면 대비 1.66:1 |
| 대기실 (ko, en) | 같은 FAIL 40 (초대 링크 칸) |
| 게임 (ko, en) | REFLEX 39b: `button.opp` 높이 374px |
| 라운드 결과 (ko, en) | REFLEX 39b (같은 상대 판 버튼) |
| 탈락 뒤 관전 (ko, en) | REFLEX 39b (같은 상대 판 버튼) |
| 매치 결과 (ko, en) | 깨끗함 |
| 게임 방법 (ko, en) | 깨끗함 |

처리:

| 지적 | 게이트 | 고침 |
| --- | --- | --- |
| 라벨 "홀드"/"다음"이 위 상단 바에서 7px, 아래 칸에서 7px라 바에 매달려 보임 (첫 감사의 REFLEX 71. 지금 린터에서는 잡히지 않지만 간격은 같았다) | 71 | 판 영역 위 여백 +8px, 라벨과 칸 사이 4px. 위 15px 대 아래 4px. `hud-layout.e2e`가 모든 크기에서 위 간격 ≥ 2×아래 간격을 검사 |
| 홈과 대기실의 입력란 테두리 1.66:1 | 40 | `.lb-input` 테두리를 `--field-edge`로. `field-edge.test.ts`가 규칙을 고정 |
| 상대 판이 높이 374px의 `button` | 39b | 그대로 둔다(dismissed). 이 버튼은 컨트롤이 아니라 상대 판 한 장이고 높이는 판 그림이다. 눌러서 공격 대상을 고르는 기능이라 버튼이어야 하고, 판을 32–52px로 줄이면 판이 안 보인다 |

화면을 눈으로 보며 새로 알게 된 것(고치지 않음):

- 홈은 `lb-wordmark` 글자 하나뿐이다. 이 감사 때 §1의 "T 조각, O 조각, T 조각을 칸으로 세운 `ToT` 워드마크"는 로비 레인(#3)이 홈을 다시 만든 뒤 이미 없어진 상태였다. 되살릴지를 주인에게 물었고, 주인이 2026-12-18에 일반 글자 제목 유지로 정했다(타일 워드마크 폐기). §1, §6의 홈 설명은 이에 맞춰 고쳤다.
- 탈락 뒤 관전과 KO 장면은 타이머(1.8초)가 지나야 관전 화면이 된다. 린터의 첫 창 크기(1280)에서는 KO 장면이, 이후 크기에서는 관전 화면이 읽힌다. 1280×720의 관전 화면은 `hud-watch.e2e`가 지킨다.
- 이 감사에서 폰, 터치 배치는 다루지 않았다(PC 전용). 좁은 창에서 나빠지지 않는지만 `hud-layout`, `lobby-layout` e2e가 본다.

스크린숏은 `docs/screenshots/`의 기존 파일을 그대로 두고, PR 본문의 전후 1280×720 그림은 `audit-screenshots` 가지에 있다.
