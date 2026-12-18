# ToT

한국어 | [English](README.en.md)

**무엇:** 친구 2~6명이 방 코드 하나로 모여 겨루는 낙하 블록 퍼즐 대전 게임입니다(PC 브라우저와 키보드, 계정과 외부 서비스 없음).
**호스트:** 한 사람이 `npm install` 다음 `npm run host`를 실행하고, 화면에 나온 `Same Wi-Fi` 주소를 브라우저로 열어 방을 만듭니다.
**친구:** 같은 Wi-Fi의 친구는 호스트가 보낸 초대 링크(또는 그 주소와 4자리 방 코드)를 열고 닉네임만 넣으면 됩니다.

문서: [규칙(RULES)](docs/RULES.md) · [구현 계획(PLAN)](docs/PLAN.md) · [밸런스(BALANCE)](docs/BALANCE.md) · [검토 기록(REVIEW)](docs/REVIEW.md) · [결정 기록(decision_needed)](decision_needed.md)

ToT(가칭)에서는 줄을 지우면 상대에게 방해 줄을 보내고, 마지막까지 살아남은 사람이 라운드를 이깁니다. 게임은 모두 내 컴퓨터에서 돌아갑니다. Windows, macOS, Linux에서 같은 방법으로 실행됩니다.

## 빠르게 시작하기

**필요한 것**

- [Node.js](https://nodejs.org/) **22.18 이상**(24 LTS 권장). 터미널(Windows는 PowerShell이나 명령 프롬프트)에서 `node -v`로 확인합니다. 서버가 TypeScript 소스를 Node의 타입 제거 기능으로 바로 실행하는데 22.18보다 낮은 버전에는 이 기능이 기본으로 켜져 있지 않습니다. 버전이 낮으면 `npm install`이 먼저 알려 줍니다.
- Git(없으면 GitHub 페이지의 **Code > Download ZIP**으로 받아 압축을 풀어도 됩니다).
- 브라우저: 최신 Chrome, Edge, Firefox, Safari. 모바일 터치 조작은 아직 없습니다.

**순서**

```sh
git clone https://github.com/FranciscoPark/ToT.git
cd ToT
npm install
npm run host
```

1. `npm install`은 한두 분 걸립니다. `npm warn install-scripts ... fsevents` 같은 경고는 무시해도 됩니다.
2. `npm run host`는 화면을 빌드한 뒤 서버를 띄우고 이런 주소를 출력합니다. 이 창은 게임하는 동안 열어 둡니다(끄려면 `Ctrl+C`).

   ```
   ToT is hosting.

     This computer:   http://localhost:5173
     Same Wi-Fi:      http://192.168.0.10:5173
   ```

3. 호스트 컴퓨터의 브라우저로 `This computer` 주소를 엽니다. 닉네임을 넣고 **방 만들기**를 누르면 4자리 방 코드와 초대 링크가 생깁니다.
4. 한 사람이라도 더 있어야 시작할 수 있습니다. 친구가 없으면 아래 **컴퓨터 플레이어(봇)** 로 빈자리를 채우거나, `/practice`(첫 화면의 **혼자 연습**)로 혼자 연습합니다.

포트가 이미 쓰이고 있으면 다른 포트로 띄웁니다. 어느 셸에서나 똑같이 됩니다.

```sh
npm run host -- --port 8080
```

## 친구와 하기

### 같은 네트워크에서

1. 위 순서대로 호스트를 띄웁니다. 처음 실행할 때 운영체제가 node의 네트워크 연결을 허용할지 물으면 **허용**합니다(아래 문제 해결 참고).
2. 호스트가 `This computer` 주소로 열어도 초대 링크는 같은 Wi-Fi용 주소(LAN 주소)로 자동으로 만들어집니다. **링크 복사**를 눌러 친구에게 보냅니다.
3. 친구는 링크를 열거나, 첫 화면에서 `Same Wi-Fi` 주소를 열고 방 코드를 입력한 다음 닉네임을 넣어 들어옵니다. 같은 방에서 닉네임은 겹칠 수 없습니다. 브라우저 프로필이나 시크릿 창을 하나 더 열면 혼자서도 두 명 몫을 시험해 볼 수 있습니다.
4. 대기실에서 각자 **준비**를 누릅니다. 준비한 사람이 2명 이상이면 방장이 **시작**을 누릅니다. 3초 카운트다운 뒤 모두 같은 순간에 시작합니다.
5. 라운드가 끝나면 순위를 보여 주고 다음 라운드가 이어집니다. 먼저 승수(기본 3승)를 채운 사람이 매치 우승이고, **다시 하기**로 새 매치를 합니다.

방은 서버 메모리에만 있습니다. `npm run host`를 끄면 방도 사라집니다. 인터넷 너머의 친구와 하려면 `cloudflared` 같은 터널이 필요합니다. 이 프로젝트는 터널을 설치하거나 설정하지 않습니다.

### 컴퓨터 플레이어(봇)

호스트를 켜 둔 창은 그대로 두고 **새 터미널**을 하나 더 열어, 프로젝트 폴더에서 방 코드를 넣어 실행합니다.

```sh
npm run bots -- --room 방코드 --count 5 --skill mid
```

봇은 방에 들어와 스스로 준비하고, 플레이하고, 다시 하기까지 누릅니다. 사람은 대기실에서 **준비**를 누르고 **시작**하면 됩니다. `--skill`은 `low`, `mid`, `high`(또는 `pps:실수율`, 예 `2:0.05`)이고 `--count`는 1~5입니다(방은 최대 6명). 다른 컴퓨터에서 돌리거나 포트를 바꿨다면 `--host 192.168.0.10:8080`을 붙입니다. `--create`를 붙이면 봇이 방을 먼저 만들고 방 코드를 알려 줍니다. `Ctrl+C`로 봇이 모두 나갑니다. 더 많은 명령(밸런스 시뮬레이션 등)은 [sim/README.md](sim/README.md)에 있습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--room ABCD` | 들어갈 방 코드(대기실에서 보이는 4자리) |
| `--count 5` | 봇 수. 방은 6자리까지라서 내 자리를 빼고 최대 5 |
| `--skill low\|mid\|high` | 실력. `low`는 초당 0.8블록에 실수 25%, `mid`는 1.6블록에 10%, `high`는 2.8블록에 3%. `2:0.05`처럼 초당 블록 수와 실수율을 직접 줄 수도 있습니다 |
| `--host 192.168.0.5:5173` | 서버 주소(기본 `localhost:5173`). 다른 컴퓨터의 서버에도 붙을 수 있습니다 |
| `--create` | 방을 직접 만들고 코드를 출력(방 코드 없이 봇끼리 시험할 때) |
| `--faults lag` | 일부러 지연, 손실, 끊김을 넣어 봅니다(`lag lossy flaky brutal longcut`) |

### 연결이 끊기면

연결이 끊겨도 게임은 끝나지 않습니다. 화면에 다시 연결하는 중이라는 알림이 뜨고 알아서 다시 연결합니다. 10초 안에 돌아오면 같은 자리, 같은 판에서 이어서 합니다. 페이지를 새로고침해도 같은 방, 같은 자리로 돌아옵니다. 10초가 넘으면 그 라운드에서는 탈락하고 다음 라운드부터 다시 참가합니다.

## 문제 해결

**처음 실행할 때 방화벽이 묻습니다.** 운영체제가 node가 들어오는 연결을 받아도 되는지 묻는 것이 정상입니다. 친구가 접속하려면 **허용**해야 합니다.

- Windows: "Windows Defender 방화벽에서 이 앱의 일부 기능을 차단했습니다" 창에서 **개인 네트워크**를 체크하고 **액세스 허용**. 놓쳤다면 설정 > 개인 정보 및 보안 > Windows 보안 > 방화벽 및 네트워크 보호 > 방화벽을 통해 앱 허용에서 Node.js JavaScript Runtime의 개인 네트워크를 켭니다.
- macOS: node의 연결 허용 창에서 **허용**. 놓쳤다면 시스템 설정 > 네트워크 > 방화벽 > 옵션에서 node를 허용으로 바꿉니다.
- Linux: `ufw` 같은 방화벽이 켜져 있으면 포트를 엽니다(예: `sudo ufw allow 5173/tcp`).

**`Same Wi-Fi` 주소가 여러 개이거나 맞는 것이 없습니다.** 가상 어댑터(VPN, VirtualBox, VMware, Docker, WSL)와 링크 로컬 주소는 걸러내고 `192.168.x.x`, `10.x.x.x`, `172.16~31.x.x` 순으로 보여 줍니다. 초대 링크는 맨 위 주소를 씁니다. 그 주소로 친구가 못 열면 목록의 다른 주소를 직접 보내세요. 아무것도 안 나오면 Wi-Fi나 유선 랜에 연결돼 있는지 확인합니다. VPN을 켠 채라면 끄고 다시 `npm run host`를 실행해 보세요.

**친구가 주소를 열지 못합니다.** 같은 Wi-Fi(같은 공유기)에 있는지, 호스트의 방화벽 허용을 했는지 확인합니다. 손님용 Wi-Fi, 회사와 학교 Wi-Fi, 일부 공공 Wi-Fi는 기기끼리의 연결을 막습니다. 이때는 호스트 휴대폰의 핫스폿에 모두 연결해 보세요.

**`Port 5173 is busy`.** 이미 ToT나 다른 프로그램이 그 포트를 씁니다. `npm run host -- --port 5174`처럼 다른 포트를 고르고, 친구에게도 바뀐 주소를 알려 줍니다. 환경 변수로 하려면 macOS/Linux는 `PORT=5174 npm run host`, PowerShell은 `$env:PORT=5174; npm run host`, 명령 프롬프트는 `set PORT=5174&& npm run host`.

**`npm install`이 Node 버전이 낮다고 합니다.** https://nodejs.org/ 에서 24 LTS를 설치하고 터미널을 새로 엽니다. nvm이나 fnm 등을 쓰면 `nvm install 24`(또는 `fnm install 24`) 후 `nvm use 24`.

**화면이 하얗거나 이전 화면이 보입니다.** `npm run host`는 실행할 때마다 다시 빌드합니다. 브라우저에서 강력 새로고침(`Ctrl+Shift+R`, macOS는 `Cmd+Shift+R`)을 해 보세요.

**지원하는 브라우저.** 최신 Chrome, Edge, Firefox, Safari(CSS `:has()`와 컨테이너 쿼리가 필요해서 Chrome 105+, Firefox 121+, Safari 16+). 오래된 브라우저에서는 레이아웃이 깨질 수 있습니다.

## 조작

| 키 | 동작 |
|---|---|
| ← → | 좌우 이동 |
| ↓ | 소프트 드롭(천천히 내리기) |
| Space | 하드 드롭(바로 내려 고정) |
| ↑ 또는 X | 시계 방향 회전 |
| Z | 반시계 방향 회전 |
| C | 홀드 |
| 1 ~ 5 | 공격할 상대 직접 지정(나를 뺀 상대를 좌석 순서대로) |

키와 DAS/ARR/SDF는 설정 화면에서 바꿀 수 있습니다. 첫 화면과 대기실의 **게임 방법** 버튼에서 조작과 공격표를 볼 수 있습니다.

## 규칙 요약

- 판은 가로 10, 세로 20입니다. 7종 블록이 7개 한 묶음으로 나오고, 시드가 같아서 모든 플레이어가 같은 순서를 받습니다.
- 줄을 지우면 상대에게 방해 줄을 보냅니다. 2줄을 지우면 1줄, 3줄이면 2줄, 4줄이면 4줄을 보내고, 콤보와 연속 4줄(백투백)이면 더 보냅니다.
- 받은 방해 줄은 대기열에 쌓입니다. 내가 줄을 지우면 먼저 대기열이 깎입니다.
- 공격 대상은 무작위, 반격, 숫자 키 직접 지정 중에서 고릅니다.
- 마지막 한 명이 라운드를 이기고, 먼저 3승(방장이 1~5로 설정)을 채운 사람이 매치를 이깁니다.
- 라운드가 2분을 넘기면 30초마다 낙하 속도와 보내는 줄이 올라갑니다.

자세한 규칙과 숫자는 [docs/RULES.md](docs/RULES.md)(한국어)와 [docs/RULES.en.md](docs/RULES.en.md)(English)에 있습니다.

## 개발

### 명령

| 명령 | 하는 일 |
|---|---|
| `npm install` | 설치(Node 버전도 확인) |
| `npm run dev` | 게임 서버(5174, 변경 시 재시작)와 Vite 개발 서버(5173, `/ws`는 게임 서버로 전달)를 함께 띄움. http://localhost:5173 을 엽니다. 포트를 바꾸려면 환경 변수 `PORT`(화면)와 `TOT_SERVER_PORT`(서버) |
| `npm run host` | 빌드한 뒤 한 포트(5173)에서 화면과 서버를 함께 제공. 친구는 출력된 Same Wi-Fi 주소로 접속. 포트는 `npm run host -- --port 8080` |
| `npm run serve` | 빌드 없이 서버만 띄움(이미 `dist/`가 있을 때) |
| `npm run typecheck` (= `npm run lint`) | shared, client, server 세 가지 tsconfig로 타입 검사 |
| `npm test` | 단위 테스트 전부(Vitest) |
| `npm run test:shared` / `test:server` / `test:client` / `test:sim` | 폴더별 단위 테스트 |
| `npm run build` | 타입 검사 후 `dist/`로 묶음 |
| `npm run e2e` | Google Chrome(Windows, macOS, Linux 모두 설치된 것을 씀)으로 `e2e/*.e2e.mjs`를 전부 확인. 파일마다 별도 프로세스와 별도 포트로 병렬 실행. `E2E_ONLY=smoke`로 일부만, `E2E_SHARD=1/3`으로 나눠서, `E2E_NO_BUILD=1`로 빌드 없이 실행 |
| `npm run sim -- run --seeds 100 --jobs 4` | 봇끼리의 시뮬레이션과 밸런스 보고서(자세한 것은 [sim/README.md](sim/README.md)) |
| `npm run bots -- --room ABCD --count 5` | 실행 중인 서버의 방에 봇을 채움 |

### 프로젝트 구조

```
shared/    규칙 엔진, 난수, 공격 계산, 판 사본, 통신 규약과 검증, 신뢰 채널, 전송 계층(브라우저와 서버가 함께 씀)
server/    Node 서버: 연결 허브(hub), 앱, 방(rooms)
client/    React 앱: 통신, 상태 저장소, 화면, 테마, 설정, 문구(i18n)
sim/       봇과 시뮬레이션(밸런스 보고서, 방에 봇 채우기)
e2e/       Chrome으로 하는 브라우저 확인(Google Chrome 필요)
docs/      PLAN.md(구현 계획과 작업 레인 지도), RULES.md / RULES.en.md(규칙), DESIGN.md(디자인 기준), BALANCE.md(밸런스), REVIEW.md(검토 기록)
```

구현 계획, 메시지 프로토콜, 작업 레인 지도는 [docs/PLAN.md](docs/PLAN.md)에 있습니다. 디자인 기준은 [docs/DESIGN.md](docs/DESIGN.md)에 있습니다. 원안과 다르게 정한 것은 [decision_needed.md](decision_needed.md)에 한 항목씩 적습니다.

## 라이선스

[MIT](LICENSE)
