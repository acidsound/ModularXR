# ModularXR — Controls & Input Matrix

> **Scope**: Authoritative, code-verified input reference across **Desktop**, **Mobile (Touch)**, and **VR (WebXR 6DoF Controllers)**.
> **Handedness Default**: Right-handed (`HANDEDNESS: RIGHT`). Switching to `HANDEDNESS: LEFT` inside `StageSystemMenu3D → CONTROLS & PAINT` cleanly swaps all Dominant (`R`) and Off-Hand (`L`) roles.
>
> **Source of Truth**: [ModularXRStage.ts](file:///packages/xr-engine/src/ModularXRStage.ts), [XrControlGesture.ts](file:///packages/xr-engine/src/input/XrControlGesture.ts), [StageSystemMenu3D.ts](file:///packages/xr-engine/src/ui/StageSystemMenu3D.ts), [SampleBrowser3D.ts](file:///packages/xr-engine/src/ui/SampleBrowser3D.ts), [index.html](file:///apps/web/index.html)

---

## 1. Camera, Locomotion & View Navigation

| 상황 / 기능 | Desktop (마우스 / 키보드) | Mobile (터치 / HUD) | VR (Meta Quest 6DoF, 오른손잡이 기준) |
| :--- | :--- | :--- | :--- |
| **시점 회전 (Orbit / Look)** | 빈 공간 좌클릭 드래그 | 빈 공간 한 손가락 드래그 | HMD 머리 회전 (자연 6DoF) |
| **전진 / 후진 (Zoom / Dolly)** | `W` / `S`, `↑` / `↓`, 마우스 휠 | 두 손가락 핀치 인/아웃 (순수 줌, 더블탭 확대/콜아웃 차단) | 실제 이동 또는 `Right Grip` 빈 공간 World-Grab |
| **좌우 평행이동 (Strafe)** | `A` / `D`, `←` / `→`, 하단 `◀` / `▶` | 하단 HUD `◀` / `▶` 버튼 누르기 | 실제 이동 또는 `Right Grip` 빈 공간 World-Grab |
| **수직 상승 / 하강 (Zero-G)** | `E` / `Space`(상승), `Q` / `C`(하강), 하단 `▲` / `▼` | 하단 HUD `▲` / `▼` 버튼 누르기 | `Right Grip` 빈 공간 World-Grab 끌어당기기 |
| **이동 가속 (Boost)** | `Shift` 유지하며 이동 | *(미지원)* | World-Grab 끌어당기기 속도로 조절 |
| **카메라 프리셋 전환** | `☰` → `CAMERA VIEWS` | `☰` → `CAMERA VIEWS` | VR/MR에서는 비활성 (`local-floor` 실제 시점) |
| **VR ↔ MR 패스스루 전환** | 상단 `XR` 버튼 / `☰` → `XR MODE` | *(WebXR 지원 기기)* | `X` → `XR MODE: VR / MR` (라이브 세션 전환) |

---

## 2. Knobs, Faders, Buttons & Sequencer Controls

| 상황 / 기능 | Desktop | Mobile (Touch) | VR (6DoF, 오른손잡이 기준) |
| :--- | :--- | :--- | :--- |
| **노브 회전 (Dial)** | 노브 좌클릭 상/하 드래그 (`Shift` 미세조정) | 노브 터치 후 상/하 드래그 | **양손 독립**: 근접 터치 또는 레이 조준 후 `Trigger` 유지 + 손목 회전 (**2× 각도 보정**, `135°` = 풀 스윕, 3D 손 모델 표시) |
| **페이더 이동 (Fader)** | 페이더 좌클릭 상/하 드래그 (`Shift` 미세조정) | 페이더 터치 후 상/하 드래그 | **양손 독립**: 근접 터치 또는 레이 조준 후 `Trigger` 유지 + 컨트롤러 원점 수직 이동 (**1:1 물리 이동**, 손목 틸트 무영향, 3D 손 모델 표시) |
| **바이폴라 12시 `0` 자석 걸림** | 드래그 시 `±2.5%` 범위 자동 스냅 (`Shift` 시 우회) | 드래그 시 `±2.5%` 범위 자동 스냅 | `Trigger` 조작 시 `±2.5%` 범위 자동 스냅 |
| **노브/페이더 `0` (기본값) 리셋** | 노브/페이더 **더블 클릭** | 노브/페이더 **300ms 더블 탭** (명시적 타임스탬프 감지) | 노브/페이더를 **잡은 상태(`Trigger` 유지)**에서 오른손 `B` / 왼손 `Y` 1회 탭 (+ 햅틱) |
| **LED 버튼 / 스텝 패드 토글** | 좌클릭 | 탭 | `Trigger` 클릭 |
| **3D 공간 악기 (`MorphOrb` / `Ribbon`)** | 좌클릭 드래그 | 터치 드래그 | `Trigger` 드래그 |
| **퍼커션 패드 (`SpatialPercPads`) 타격** | 좌클릭 | 탭 | **양손 독립 드럼스틱**: 각 손 조이스틱 **위(↑)**로 해당 손만 드럼스틱 전환 후 실제 스윙 타격 (속도 비례 벨로시티 + 손별 햅틱) |

---

## 3. Patch Cables (패치 케이블)

| 상황 / 기능 | Desktop | Mobile (Touch) | VR (6DoF, 오른손잡이 기준) |
| :--- | :--- | :--- | :--- |
| **새 케이블 연결** | 출력/입력 잭 좌클릭 드래그 또는 클릭→클릭 | 잭 탭→대상 잭 탭 (또는 드래그) | 잭 조준 후 `Trigger` 드래그 또는 클릭→클릭 |
| **기존 플러그 뽑아서 이동** | `Alt`+좌클릭 드래그 또는 휠클릭(`Middle`) 드래그 | 케이블 삭제 후 재연결 | 플러그 조준 후 `Right Grip` 유지 → 다른 잭에서 놓기 |
| **연결 중인 케이블 취소** | `Esc` 또는 우클릭 | 빈 공간 탭 | 빈 공간에서 `Trigger` 놓기 |
| **케이블 삭제** | 케이블/플러그 **우클릭**, 또는 플러그 잡은 상태에서 `X` / `Del` / `Backspace` | 케이블/플러그 **롱프레스 (500ms)** | 플러그를 `Right Grip`으로 잡은 상태에서 왼손 `X` 버튼 |
| **케이블 가시성 전환 (`SOLID` / `GHOST` / `PLUGS ONLY`)** | `H` 키 또는 `☰` → `CABLE VISIBILITY` | `☰` → `CABLE VISIBILITY` | 왼손 `Y` 버튼 (노브 안 잡은 상태) 또는 `X` → `CABLE VISIBILITY` |
| **퍼폼 락 (케이블 오조작 방지)** | 상단 `🔒` 또는 `☰` → `CONTROLS & PAINT` → `PERFORM LOCK` | 상단 `🔒` 또는 `☰` → `CONTROLS & PAINT` → `PERFORM LOCK` | `X` → `CONTROLS & PAINT` → `PERFORM LOCK` |

---

## 4. Racks, Modules & Hardware Palette (랙·모듈 배치 및 편집)

| 상황 / 기능 | Desktop | Mobile (Touch) | VR (6DoF, 오른손잡이 기준) |
| :--- | :--- | :--- | :--- |
| **하드웨어 팔레트 열기 / 닫기** | `Tab` 키 또는 상단 `⊞` 버튼 | 상단 `⊞` 버튼 (모바일 전용 중앙 모달) | **왼손(보조손) `Grip`** (`squeezestart`) |
| **팔레트 페이지 넘김** | 팔레트 위 마우스 휠 또는 `[` / `]` 키 | 모달 스크롤 | 왼손(보조손) 조이스틱 **좌/우(`axes[2]`)** |
| **모듈 추가 (포커스 랙 자동 장착)** | 랙 선택 후 팔레트 카드 클릭 (또는 드래그 스폰) | 랙 선택 후 모달 카드 탭 | 랙 선택 후 팔레트 카드 `Trigger` 클릭 (또는 `Right Grip`으로 꺼내기) |
| **모듈 / 랙 이동 (자석 스냅)** | 상단 `✥` 모드 켜고 좌클릭 드래그 (이동 중 `WASD`/휠 동시 이동 가능) | 상단 `✥` 모드 켜고 드래그 | 모듈 헤더 / 랙 핸들 조준 후 `Right Grip` 유지 이동 → 놓을 때 자석 스냅 |
| **오브젝트 컨텍스트 메뉴 (이름변경/복제/삭제)** | 대상 위 **우클릭** 또는 대상 조준 후 `M` 키 | 모듈 헤더 / 랙 핸들 **롱프레스 (500ms)** | 대상 조준 후 왼손 `X` 버튼 |
| **3D 가상 키보드 입력 (이름 변경 등)** | 실제 키보드 타이핑 자동 미러링 (`Enter`/`Esc`/`Backspace`) | 3D 가상 키보드 탭 | 레이 `Trigger`로 3D 가상 키보드 입력 |

---

## 5. System, Audio, Skin, Paint, Handedness & Sample Browser

| 상황 / 기능 | Desktop | Mobile (Touch) | VR (6DoF, 오른손잡이 기준) |
| :--- | :--- | :--- | :--- |
| **오디오 재생 / 정지** | 상단 `▶` / `■` 또는 `☰` → `PLAY/STOP GROOVE` | 상단 `▶` / `■` 또는 `☰` → `PLAY/STOP GROOVE` | **왼손(보조손) 스틱 클릭(`buttons[3]`)** 또는 `X` → `PLAY/STOP GROOVE` |
| **패닉 (모든 신호/버퍼 리셋)** | 상단 `⚡` 또는 `☰` → `PANIC` | 상단 `⚡` 또는 `☰` → `PANIC` | `X` → `PANIC` |
| **Undo / Redo** | `Cmd/Ctrl + Z`, `Cmd/Ctrl + Shift + Z` (`Cmd/Ctrl + Y`), 상단 `↶` / `↷` | 상단 `↶` / `↷` | 오른손 `A` (Undo) / 오른손 `B` (Redo, 노브 안 잡은 상태) |
| **스테이지 시스템 메뉴 열기 / 닫기** | 빈 공간 우클릭, `M` 키, 상단 `☰`, `Esc`(닫기) | 상단 `☰` 버튼 | 빈 공간 조준 후 왼손 `X` 버튼 |
| **오른손잡이 / 왼손잡이 기준 전환** | `☰` → `CONTROLS & PAINT` → `HANDEDNESS` | `☰` → `CONTROLS & PAINT` → `HANDEDNESS` | `X` → `CONTROLS & PAINT` → `HANDEDNESS: RIGHT / LEFT` |
| **Stage Skin 전환** | `☰` → `SKIN: ...` | `☰` → `SKIN: ...` | `X` → `SKIN: ...` |
| **페인트 모드 토글 (5색 칠하기)** | **`P` 키** 또는 `☰` → `CONTROLS & PAINT` → `PAINT MODE` | `☰` → `CONTROLS & PAINT` → `PAINT MODE` | **오른손(주손) 스틱 클릭(`buttons[3]`)** 또는 `X` → `CONTROLS & PAINT` |
| **5색 스와치 변경** | **`1`~`5` 숫자 키** 또는 `☰` → `CONTROLS & PAINT` → `SWATCH` | `☰` → `CONTROLS & PAINT` → `SWATCH` | **오른손(주손) 스틱 좌/우(`axes[2]`)** (샘플 브라우저 닫힘 시) |
| **드럼스틱 ↔ 컨트롤 레이 전환** | *(VR 전용)* | *(VR 전용)* | **손별 독립**: 각 손 조이스틱 **위(↑) = 드럼스틱**, **아래(↓) = 컨트롤 레이** |
| **3D 샘플 브라우저 부착 / 미리듣기** | 카메라 앞 빌보드, **클릭 시에만** 미리듣기·로드 (미로딩 샘플은 플랫 파형) | 카메라 앞 빌보드, **탭 시에만** 미리듣기·로드 (미로딩 샘플은 플랫 파형) | **왼손(보조손)에 부착**, **트리거 시에만** 미리듣기·로드, 오른손 스틱 좌/우(페이지)·위/아래(카테고리) |

---

## 6. VR Controller Quick Map (오른손잡이 기준 — `HANDEDNESS: LEFT` 시 좌우 역할 반전)

| 입력 | 왼손 컨트롤러 (Off-Hand) | 오른손 컨트롤러 (Dominant Hand) |
| :--- | :--- | :--- |
| **Trigger (`select`)** | 노브/페이더/버튼/잭 조작 (레이 & 근접 3D 손) | 노브/페이더/버튼/잭 조작 (레이 & 근접 3D 손) |
| **Grip (`squeeze`)** | **Hardware Palette** 열기/닫기 | 모듈·랙·플러그 잡기/이동 / 빈 공간 **World-Grab** 이동 |
| **Stick ↑ / ↓ (`axes[3]`)** | **왼손 전용** 드럼스틱(↑) ↔ 컨트롤 레이(↓) | **오른손 전용** 드럼스틱(↑) ↔ 컨트롤 레이(↓) *(샘플 브라우저 열림 시 카테고리 이동)* |
| **Stick ← / → (`axes[2]`)** | 팔레트 열림 시 페이지 이동 *(닫힘 시 기능 없음)* | 5색 스와치 변경 *(샘플 브라우저 열림 시 페이지 이동)* |
| **Stick Click (`buttons[3]`)** | **PLAY / STOP GROOVE** | **Paint Mode** 토글 |
| **Face Top (`Y` / `B`)** | `Y`: 케이블 가시성 전환 *(왼손 노브 잡은 상태: 0 리셋)* | `B`: Redo *(오른손 노브 잡은 상태: 0 리셋)* |
| **Face Bottom (`X` / `A`)** | `X`: 시스템/오브젝트 메뉴 *(플러그 잡은 상태: 케이블 삭제)* | `A`: Undo |

---

## 7. WebXR Hand Tracking (맨손 추적 — 컨트롤러 내려놓으면 자동 전환)

컨트롤러를 내려놓으면 Quest 3 `XRInputSource.hand`를 감지해 자동으로 맨손 모드로 전환되고, 컨트롤러를 다시 잡으면 즉시 컨트롤러 모드로 복귀합니다.

| 상황 / 기능 | 맨손 핸드트래킹 제스처 (오른손잡이 기준) |
| :--- | :--- |
| **16×4 시퀀서 패드 / LED 버튼** | **검지 끝 직접 톡 누르기 (Direct Poke)** |
| **`SpatialPercPads` 퍼커션 타격** | 드럼스틱 전환 없이 **맨손 검지/손으로 직접 타격** (속도 비례 벨로시티) |
| **노브 회전 / 페이더 이동** | **엄지+검지 직접 핀치 (Direct Pinch)** + 손목 회전(`2×`) / 수직 이동(`1:1`) + **70ms 릴리즈 디지터 보정** |
| **노브/페이더 `0` (기본값) 리셋** | **더블 핀치 (`340ms`)** 또는 12시 자석 데텐트 |
| **Zero-G 공간 이동 (World-Grab)** | 주손(오른손) 빈 공간 **주먹 쥐기 (Fist Grab)** 끌어당기기 |
| **시스템·팔레트·재생·Undo/Redo·케이블·페인트** | 보조손(왼손) **손바닥 위로 뒤집기 (Palm-Up 3D Quick Dock)** → 손바닥 위 8개 3D 아이콘(`▶`, `⊞`, `☰`, `⚡`, `↶`, `↷`, `◉`, `◈`)을 반대손 검지로 톡 누르기 |

---

## 8. Status of Gap Improvements

| 우선순위 | 플랫폼 | 항목 | 상태 |
| :---: | :---: | :--- | :---: |
| **P1** | **Mobile** | 플러그/케이블 롱프레스(`500ms`) 시 삭제 | **구현 완료** |
| **P1** | **Mobile** | 모듈 헤더 / 랙 핸들 롱프레스(`500ms`) 시 `ObjectContextMenu3D` 오픈 | **구현 완료** |
| **P1** | **Desktop & Mobile** | `StageSystemMenu3D`에 `PAINT MODE` + `SWATCH` 추가, 데스크톱 `P` / `1~5` 단축키 | **구현 완료** |
| **P2** | **VR** | `StageSystemMenu3D`에 `PERFORM LOCK: ON/OFF` 추가 | **구현 완료** |
| **P2** | **VR** | 왼손(보조손) 스틱 클릭 → `PLAY/STOP GROOVE`, 좌/우(`axes[2]`)는 닫힘 시 미할당 유지 | **구현 완료** |
| **P2** | **Mobile** | `pointerdown` 타임스탬프 기반 명시적 `300ms` 더블탭 리셋 + 더블확대/콜아웃 차단 | **구현 완료** |
| **P3** | **VR** | `HANDEDNESS: RIGHT / LEFT` 설정으로 주손·보조손(그립/팔레트/샘플브라우저/스틱/버튼) 전체 스왑 | **구현 완료** |
