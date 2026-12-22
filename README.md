<div align="center">

<img src=".github/assets/logo.svg" alt="Paperloom 로고" width="160" height="160">

# 🧵 Paperloom

***읽다가 고른 문장을 바로 묻고 답의 근거를 논문에서 확인하는 개인용 논문 리더***

[![CI](https://github.com/wnsdyd1128/Paperloom/actions/workflows/ci.yml/badge.svg)](https://github.com/wnsdyd1128/Paperloom/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/wnsdyd1128/Paperloom?label=release)](https://github.com/wnsdyd1128/Paperloom/releases)
[![Stars](https://img.shields.io/github/stars/wnsdyd1128/Paperloom?style=social)](https://github.com/wnsdyd1128/Paperloom/stargazers)
[![license](https://img.shields.io/github/license/wnsdyd1128/Paperloom)](LICENSE)
[![image](https://img.shields.io/badge/image-ghcr.io-2496ED?logo=docker&logoColor=white)](https://github.com/wnsdyd1128/Paperloom/pkgs/container/paperloom)

</div>

<div align="center">
<img src=".github/assets/image.png" alt='Paperloom 예시(Vaswani, Ashish, et al. "Attention is all you need". Advances in neural information processing systems 30 (2017).'>
</div>

Paperloom은 논문 PDF를 읽으면서 고른 문장·그림·수식을 바로 설명·번역·질문하는 개인용 논문 리더입니다.
AI 기능은 이 PC에 로그인한 Claude Code(claude.ai 구독)로 실행하므로 API 키가 필요 없고 논문과 기록은 모두 내 PC에 저장됩니다.

- **근거가 보이는 답**: 답에 붙은 `근거 n`을 누르면 논문의 그 문단으로 바로 갑니다.
- **원문 옆 쪽 번역**: 원문 레이아웃을 그대로 둔 채 번역하고 원문과 번역을 문장 단위로 짝지어 강조합니다.
- **프로젝트로 비교**: 여러 논문을 묶어 목표·기법·결과·한계를 카드로 나란히 보고, 카드를 바탕으로 여러 논문을 함께 묻습니다.
- **로컬 우선**: 서버는 `127.0.0.1`에서만 열리고 데이터는 이 PC에 남습니다.
- **Claude Code만 준비**: Windows·리눅스·macOS 압축본에 Python·모델이 모두 들어 있어 풀고 실행 파일(`Paperloom.cmd` 등)을 누르면 됩니다.

## 목차

- [주요 기능](#주요-기능)
- [동작 방식](#동작-방식)
- [요구 사항](#요구-사항)
- [빠른 시작](#빠른-시작)
- [Docker로 실행](#docker로-실행)
- [사용법](#사용법)
- [데이터와 개인정보](#데이터와-개인정보)
- [업데이트](#업데이트)
- [문제 해결](#문제-해결)
- [개발](#개발)
- [기여](#기여)
- [서드파티](#서드파티)
- [라이선스](#라이선스)

## 주요 기능

| 영역 | 할 수 있는 일 |
|---|---|
| 서재 | PDF 등록(여러 개, 화면에 끌어 놓기, 파일당 100 MiB·300쪽까지), 첫 쪽 썸네일과 저자·연도·쪽 수 표시, 제목·저자 검색, 태그 붙이기·이름 바꾸기·거르기, 페이지로 나눠 보기(페이지당 5–100편), 본문 추출 상태 확인, 논문 삭제(그 논문의 주석·대화·번역·카드와 함께) |
| 프로젝트 | 서재의 논문을 묶고(이름·지침), 논문마다 목표·문제·기법·데이터·지표·주요 결과·한계를 근거와 함께 정리한 카드를 만들어 비교표로 나란히 보기, 지침과 카드를 바탕으로 여러 논문을 견주는 프로젝트 대화(필요한 논문만 `@`로 원문 붙이기, 스킬, 원본 그림을 넣은 아티팩트) |
| 리더 | 쪽 미리보기·목차(PDF에 목차가 없으면 본문 제목으로 만듦), 본문에서 찾기, 25–500% 확대·회전, 참고문헌 번호 `Ctrl`+클릭으로 이동하고 돌아오기, 논문 정보(저자·연도·DOI·출판 정보) 고치기 |
| 고른 부분에 묻기 | 글을 골라 설명·번역·AI에게 질문·하이라이트(3색)·주석. `Ctrl`+드래그로 그림·표·수식 영역을 골라 설명(수식은 LaTeX와 기호 설명)하거나 이미지로 복사 |
| Claude와 대화 | 논문 본문 또는 현재 쪽을 근거로 대화, 3줄 요약, 스킬(`/`)로 논문 정리·심사·관련 연구 찾기, 그림·정리 화면·단계별 애니메이션을 아티팩트 창으로 보기, 대화 기록·이름 바꾸기, 답마다 갈래 만들기, 모델(Sonnet·Opus·Haiku) 고르기 |
| 쪽 번역 | 레이아웃 유지·번역본만·글로 읽기·별도 탭 네 가지 보기, 보는 쪽 바로 번역, 모든 쪽 번역, 원문 ↔ 번역 문장 강조. 수식·표·그림 속 글자·알고리즘 의사코드·머리글·참고문헌은 원문 그대로 두고 캡션은 번역 |
| 기록 | 하이라이트·주석 패널(검색, 색·종류 거르기, Markdown으로 모두 복사), 모든 논문의 대화를 모은 답변 화면 |
| PDF로 내보내기 | 하이라이트·주석·설명·AI 질문 가운데 고른 것을 PDF 표준 주석(색칠·메모)으로 넣은 원문 PDF나 레이아웃 유지 번역본 PDF 내려받기 |
| 인용 내보내기 | 논문마다 IEEE·ACM·BibTeX 인용을 미리 보고 복사(학술지·학회 이름의 기울임 유지)하거나 `.txt`·`.bib`로 내려받기 |
| 설정 | 답변·번역 언어(한국어·English), 기본 모델, 논문 본문 한도(약 4–100쪽), 다크 모드, 글꼴 크기, 수식 구분 기호, 설명·번역·요약 프롬프트 개인화 |

## 동작 방식

```text
브라우저 ──────────► Paperloom 서버 (이 PC, 127.0.0.1:8000)
   │                  PDF 원본 · 추출한 본문 · 주석 · 대화 · 번역 · 프로젝트 · 카드 (SQLite)
   │                        ▲
   │                        │ 근거 읽기 · 답·카드 저장
   └─────────────► Claude Code 브리지 (이 PC, 127.0.0.1:8001)
                            │
                            ▼
                     claude CLI (구독 로그인) ──► Anthropic
```

- 서버는 PDF를 보관하고 글자 층이 있는 PDF는 본문을 추출해 검색·근거·번역에 씁니다. 본문을 추출할 때 문서 레이아웃 모델(PP-DocLayout_plus-L)로 쪽의 표·알고리즘·수식·그림·머리글을 찾아 번역에서 뺍니다. 글꼴 정보로 읽지 못한 글자가 든 글줄은 글줄 인식(OCR) 모델(PP-OCRv6_small_rec)로 읽어 채웁니다. 두 모델은 이 PC에서 돕니다. 압축본은 CPU로, Docker의 GPU 이미지는 NVIDIA GPU로 돌립니다.
- 브리지는 이 PC에서 `claude` CLI를 실행합니다. 압축본의 실행 파일(`Paperloom.cmd`·`Paperloom.sh`·`Paperloom.command`)은 서버와 브리지를 한 번에 켭니다. 서버를 Docker로 띄우면 컨테이너 안에서는 Claude Code 로그인을 쓸 수 없어서 브리지를 따로 켭니다. 브리지가 꺼져 있어도 읽기·검색·하이라이트·주석은 그대로 됩니다.

## 요구 사항

- Windows 10/11 64비트, 리눅스 x64·arm64(glibc 2.28 이상: Ubuntu 20.04, Debian 10, RHEL 8 이후), macOS 14 이상(Apple Silicon)
- [Claude Code](https://code.claude.com/docs/ko/setup)와 claude.ai 구독 계정 로그인 (API 키 로그인은 브리지가 거부합니다)
- 브라우저: Microsoft Edge 또는 Chrome (Edge에서 시험)

Python·Docker는 깔지 않아도 됩니다. 압축본에 Paperloom이 쓰는 Python·라이브러리·모델이 모두 들어 있습니다. NVIDIA GPU로 모델을 돌리거나 Intel Mac에서 쓰려면 [Docker로 실행](#docker로-실행)합니다.

## 빠른 시작

### 1. Claude Code 설치·로그인

Claude Code를 설치하고([설치 안내](https://code.claude.com/docs/ko/setup)), 새 터미널에서 `claude`를 실행해 claude.ai 구독 계정으로 로그인합니다. 이미 쓰고 있으면 넘어갑니다.

Windows(PowerShell):

```powershell
irm https://claude.ai/install.ps1 | iex
```

리눅스·macOS:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

### 2. Paperloom 받기

내 PC에 맞는 압축본을 받아 원하는 곳에 풉니다.

| PC | 압축본 |
|---|---|
| Windows | [Paperloom-windows-x64.zip](https://github.com/wnsdyd1128/Paperloom/releases/latest/download/Paperloom-windows-x64.zip) |
| 리눅스 (x64) | [Paperloom-linux-x64.tar.gz](https://github.com/wnsdyd1128/Paperloom/releases/latest/download/Paperloom-linux-x64.tar.gz) |
| 리눅스 (arm64) | [Paperloom-linux-arm64.tar.gz](https://github.com/wnsdyd1128/Paperloom/releases/latest/download/Paperloom-linux-arm64.tar.gz) |
| macOS (Apple Silicon) | [Paperloom-macos-arm64.tar.gz](https://github.com/wnsdyd1128/Paperloom/releases/latest/download/Paperloom-macos-arm64.tar.gz) |

Windows는 파일 탐색기에서 이렇게 풉니다. 압축을 푼 폴더는 약 370MB입니다.

1. 받은 `Paperloom-windows-x64.zip`을 마우스 오른쪽 버튼으로 클릭하고 `속성`을 엽니다. 아래쪽에 `차단 해제`가 있으면 체크하고 `확인`을 누릅니다. 그러면 처음 실행할 때 `Windows의 PC 보호` 창이 뜨지 않습니다.
2. 다시 오른쪽 버튼으로 클릭하고 `모두 압축 풀기`를 고릅니다. 대상 폴더를 `C:\`로 바꿉니다. zip 안에 `Paperloom` 폴더가 들어 있으므로 `압축 풀기`를 누르면 `C:\Paperloom`이 생깁니다. 파일이 5천 개가 넘어 몇 분 걸릴 수 있습니다.

zip을 두 번 클릭해 연 창에서 `Paperloom.cmd`를 바로 실행하면 Paperloom이 켜지지 않습니다. 압축을 꼭 끝까지 풀고 푼 폴더에서 `Paperloom.cmd`를 실행합니다.

PowerShell에서 아래 명령을 실행해 받아 풀 수도 있습니다. 이렇게 받으면 탐색기보다 빨리 풀리고 처음 실행할 때 `Windows의 PC 보호` 창도 뜨지 않습니다.

```powershell
cd ~
curl.exe -fLO https://github.com/wnsdyd1128/Paperloom/releases/latest/download/Paperloom-windows-x64.zip
tar -xf Paperloom-windows-x64.zip
```

사용자 폴더(`C:\Users\<사용자>`)에 `Paperloom` 폴더가 생깁니다. 이어서 `.\Paperloom\Paperloom.cmd`를 실행하면 Paperloom이 켜집니다.

리눅스·macOS는 터미널에서 받으면서 풀 수도 있습니다. 지금 폴더에 `Paperloom` 폴더가 생깁니다(파일 이름은 위 표에서 고릅니다).

```bash
curl -fsSL https://github.com/wnsdyd1128/Paperloom/releases/latest/download/Paperloom-macos-arm64.tar.gz | tar xz
```

### 3. 실행

`Paperloom` 폴더의 실행 파일로 Paperloom을 켭니다. 서버와 Claude Code 브리지가 함께 켜지고 브라우저에서 <http://127.0.0.1:8000>이 열립니다. 화면 오른쪽 위 `Claude Code (이 PC)` 표시에 `꺼짐`이 없으면 AI 기능을 쓸 수 있습니다. 서재(논문, 주석, 대화)는 압축을 푼 `Paperloom` 폴더가 아니라 사용자 폴더의 `.paperloom/data`(Windows는 `%USERPROFILE%\.paperloom\data`)에 저장됩니다.

#### Windows

1. `Paperloom` 폴더의 `Paperloom.cmd`를 두 번 클릭합니다. 파일 확장자가 보이지 않으면 종류가 `Windows 명령어 스크립트`인 `Paperloom` 파일이 `Paperloom.cmd`입니다.
2. 처음 실행할 때 `Windows의 PC 보호` 창이 뜨면 `추가 정보` → `실행`을 누릅니다. 이 창은 인터넷에서 받은 파일에 디지털 서명이 없어서 뜹니다. 압축을 풀기 전에 `차단 해제`를 했거나 PowerShell로 받았다면 뜨지 않습니다.
3. 검은 `Paperloom` 창이 뜨고 10초쯤 뒤 브라우저에 Paperloom 화면이 열립니다. 창에는 아래와 같이 나옵니다. 첫 줄의 버전 번호는 예시와 다를 수 있고 사이사이에 `INFO:`로 시작하는 로그가 섞입니다.

   ```text
   Claude Code 2.1.345 (Claude Code): 준비됐습니다.
   Paperloom: http://127.0.0.1:8000
   이 창을 닫거나 Ctrl+C를 누르면 꺼집니다.
   ```

   첫 줄에 `준비됐습니다` 대신 `Claude Code:` 다음에 안내가 나오면 Claude Code가 설치되지 않았거나 로그인하지 않은 것입니다. [문제 해결](#문제-해결)을 봅니다. Claude Code를 설치하거나 로그인하기 전에도 읽기, 검색, 하이라이트, 주석은 됩니다.
4. Paperloom을 쓰는 동안 이 창을 열어 둡니다(최소화해도 됩니다). 브라우저 탭만 닫았다면 <http://127.0.0.1:8000>을 다시 열거나 `Paperloom.cmd`를 다시 두 번 클릭합니다. 이미 켜져 있으면 브라우저만 열립니다.
5. Paperloom을 끌 때는 창을 닫거나 그 창에서 `Ctrl`+`C`를 누릅니다. `일괄 작업을 끝내시겠습니까 (Y/N)?`가 나오면 `Y`를 누릅니다.

자주 켠다면 바로 가기를 만들어 둡니다. `Paperloom.cmd`를 오른쪽 버튼으로 클릭하고(Windows 11에서는 `추가 옵션 표시`를 먼저 누릅니다) `보내기` → `바탕 화면에 바로 가기 만들기`를 누릅니다. `Paperloom.cmd` 파일만 다른 곳으로 옮기거나 복사하면 Paperloom이 켜지지 않습니다.

#### 리눅스·macOS

- **리눅스**: 터미널에서 `./Paperloom/Paperloom.sh`를 실행합니다.
- **macOS**: Finder에서 `Paperloom.command`를 두 번 클릭하거나 터미널에서 `./Paperloom/Paperloom.command`를 실행합니다. 압축 파일에는 디지털 서명이 없으므로 브라우저로 받았다면 macOS가 실행을 막을 수 있습니다. 그때는 터미널에서 `xattr -dr com.apple.quarantine Paperloom`을 한 번 실행하거나 위의 리눅스와 macOS용 `curl` 명령으로 다시 받습니다(터미널로 받은 파일은 막지 않습니다).
- 열린 창에 Claude Code가 준비됐는지 나옵니다.
- 창을 닫거나 `Ctrl`+`C`를 누르면 Paperloom이 꺼집니다. Paperloom이 켜져 있을 때 실행 파일을 다시 실행하면 브라우저만 열립니다.

## Docker로 실행

NVIDIA GPU로 모델을 돌리거나 Intel Mac에서 쓰려면 서버를 Docker로 띄웁니다. [Docker Desktop](https://www.docker.com/products/docker-desktop/)과 Claude Code(구독 로그인)가 필요하고, 브리지는 압축본으로 켭니다(압축본이 없는 Intel Mac은 브리지용 Python 3.13이 필요합니다).

### 서버

```powershell
git clone https://github.com/wnsdyd1128/Paperloom.git
cd Paperloom
powershell -ExecutionPolicy Bypass -File ops\start.ps1
```

브라우저에서 <http://127.0.0.1:8000>을 엽니다. 서버는 재부팅 뒤 Docker가 시작되면 자동으로 다시 올라옵니다.

#### CPU·GPU 고르기

`ops\start.ps1`은 NVIDIA GPU가 있으면 GPU 이미지로, 없거나 GPU로 띄우지 못하면 CPU 이미지로 서버를 띄웁니다(리눅스·macOS는 `sh ops/start.sh`). 본문 추출의 문서 레이아웃 모델과 글줄 인식 모델이 GPU를 씁니다. 직접 고르려면 저장소 폴더에서 둘 가운데 하나를 실행합니다.

CPU:

```powershell
docker compose -f ops/compose/compose.yaml up -d --build
```

GPU:

```powershell
docker compose -f ops/compose/compose.yaml -f ops/compose/compose.gpu.yaml up -d --build
```

- GPU 이미지는 CUDA 라이브러리 때문에 약 2GB 더 받습니다. CUDA 13을 지원하는 NVIDIA 드라이버와 Docker Desktop의 WSL 2 백엔드가 필요합니다. GPU 이미지를 GPU 없이 띄우면 모델은 CPU로 돕니다.
- 쪽마다 레이아웃 모델이 GPU로 약 20ms, CPU로 약 260ms 걸립니다. 논문을 올릴 때만 돌므로 CPU로도 쓸 수 있습니다.
- 다른 쪽 명령으로 다시 띄우면 컨테이너만 바뀝니다. 데이터 볼륨(`paperloom_paperloom-data`)은 같아서 논문·주석·대화는 그대로입니다.
- 어느 쪽으로 도는지는 <http://127.0.0.1:8000/api/v1/health>의 `layout_model.device`·`ocr_model.device`(`cuda`·`cpu`)로 봅니다.

빌드하지 않고 [릴리스 이미지](https://github.com/wnsdyd1128/Paperloom/pkgs/container/paperloom)(CPU)를 받아 쓸 수도 있습니다. 위 Compose와 같은 데이터 볼륨을 쓰므로 둘 가운데 하나만 실행합니다.

```powershell
docker run -d --name paperloom --restart unless-stopped -p 127.0.0.1:8000:8000 -v paperloom_paperloom-data:/data ghcr.io/wnsdyd1128/paperloom:latest
```

### 브리지

[압축본](#2-paperloom-받기)의 실행 파일(`Paperloom.cmd`·`Paperloom.sh`·`Paperloom.command`)을 켜면 됩니다. 떠 있는 Docker 서버를 그대로 쓰고 브리지만 켭니다.

압축본이 없는 Intel Mac은 저장소 폴더에서 브리지를 설치하고(처음 한 번), AI 기능을 쓰는 동안 켜 둡니다.

```bash
python3.13 -m venv backend/.venv
backend/.venv/bin/python -m pip install --require-hashes -r backend/requirements.lock
backend/.venv/bin/python -m pip install --no-deps -e backend
```

```bash
backend/.venv/bin/python -m paperloom.integrations.claude_code
```

화면 오른쪽 위 `Claude Code (이 PC)` 표시에서 `꺼짐`이 사라지면 준비가 끝났습니다.

## 사용법

### 논문 등록

서재에서 `PDF 등록`을 누르거나 PDF를 화면에 끌어다 놓습니다. 제목은 PDF 정보에서 가져오고, 없으면 첫 쪽의 가장 큰 글(논문 제목)에서 찾습니다. 틀리면 리더의 `논문 정보`에서 고칩니다. 등록하면 본문을 추출하고 `검색 가능`이 되면 제목 검색·근거·번역을 쓸 수 있습니다. 스캔한 PDF처럼 글자 층이 없으면 `검색 불가`로 표시됩니다(스캔 쪽 전체를 OCR하지는 않습니다). 글자 층은 있는데 글꼴이 글자를 알려 주지 않아 못 읽은 글줄만 글줄 인식 모델로 읽어 채웁니다.

줄에 마우스를 올리면 끝에 나오는 휴지통 단추로 논문을 지웁니다. 원본 PDF와 그 논문의 본문·주석·하이라이트·대화·쪽 번역·태그·카드가 모두 지워지며 되돌릴 수 없습니다. 그 논문이 든 프로젝트에서도 빠집니다(프로젝트 대화는 남지만, 그 대화에서 이 논문을 짚은 근거는 더는 열리지 않습니다). 본문을 추출하는 중에는 끝난 뒤 지울 수 있습니다. 이 PC의 Claude Code에 남은 대화 기록은 Paperloom이 지우지 않습니다.

### 서재에서 찾기

머리의 검색 칸 앞에서 검색 대상을 `제목`과 `저자` 가운데 고르고 `Enter`로 찾습니다. 서재에서 `Ctrl`+`F`를 누르면 검색 칸으로 갑니다.

- `제목`은 낱말의 앞부분만 써도 찾고, 찾은 낱말을 제목에 표시합니다.
- `저자`는 이름의 일부로 찾고, 찾은 저자를 제목 아래 줄에 표시합니다.
- 표 아래에서 페이지당 논문 수(5·10·20·50·100편)를 고르고 페이지를 넘깁니다. 고른 편 수는 이 브라우저에 기억됩니다.

### 프로젝트로 묶어 비교하기

여러 논문을 함께 읽으며 논문마다의 목표와 기법을 나란히 정리할 때 씁니다. 머리의 `프로젝트`에서 `새 프로젝트`를 누르고 창에 이름과 지침(연구 질문이나 정리 기준, 비워도 됩니다)을 적어 만듭니다. 지침은 프로젝트 화면에서 언제든 고칩니다. `논문 넣기`로 서재의 논문을 골라 넣습니다(한 프로젝트에 50편까지, 한 논문을 여러 프로젝트에 넣을 수 있습니다).

- 줄의 `카드 만들기`를 누르면 Claude Code가 그 논문의 본문을 읽고 `목표·문제`, `기법`, `데이터·지표`, `주요 결과`, `한계`를 정리한 카드를 만듭니다. `빠진 카드 만들기`는 카드가 없는 논문을 차례로 만듭니다. 논문마다 본문 전체를 보내므로 구독 사용량이 듭니다. 만드는 동안 서재나 리더로 넘어가도 이어서 만들고, 돌아오면 만드는 중인 논문과 기다리는 논문이 그대로 보입니다(새로고침하면 기다리던 논문은 다시 눌러야 합니다).
- 카드는 논문마다 하나라 어느 프로젝트에서나 같은 카드를 보여 주고, 다시 열어도 저장한 카드를 씁니다. 바꾸려면 줄의 `카드 다시 만들기`를 누릅니다.
- 줄 끝의 쪽 표시(`p.3`)를 누르면 그 논문의 그 문단을 엽니다. 논문에서 찾지 못한 항목은 `찾지 못함`으로, 저자가 밝히지 않았는데 읽으며 본 한계는 `(추론)`으로 시작합니다.
- `한계`는 기법의 속도·메모리 같은 기술적 약점보다 연구로서의 학술적 한계(일반화 범위, 가정, 실험 설계·비교 기준선·평가 지표의 타당성, 재현성 등)를 짚습니다. 리더 대화와 스킬도 한계를 이 기준으로 짚습니다. 이 기준 전에 만든 카드는 `카드 다시 만들기`로 바꿉니다.
- 프로젝트 화면에서는 머리의 검색 칸(`Ctrl`+`F`)이 그 프로젝트 안을 찾습니다. 적는 대로 제목·저자·카드 글에 모든 낱말이 있는 논문만 비교표에 남기고, 결과 줄의 `서재 전체에서 찾기`로 같은 검색어를 서재 제목 검색으로 넘깁니다.
- 카드는 항목마다 짧게 1–3줄로 만듭니다. 칸이 길면 몇 줄까지만 보이고, 논문 열의 `펼치기`로 그 논문의 칸을 모두 펼칩니다.
- 줄 끝 `×`는 프로젝트에서만 빼고, 프로젝트를 지워도 논문과 카드는 서재에 남습니다. 프로젝트의 대화는 함께 지웁니다.

오른쪽 `Claude와 대화`는 프로젝트 대화입니다(머리의 `대화`로 열고 닫습니다). 리더의 대화와 같은 칸이고 대화 기록·이름 바꾸기·갈래·중단도 같습니다.

- 질문마다 지침과 모든 논문의 카드를 함께 보냅니다(편당 1–2천 자). 카드가 없는 논문은 제목만 보냅니다. 답은 카드의 근거 표시를 옮겨 쓰므로 `근거 3¶2`를 누르면 그 논문의 그 문단이 열립니다.
- 카드에 없는 내용은 입력칸의 `원문 붙이기`로 그 논문의 본문을 함께 보냅니다. 리더의 `논문 본문` 범위처럼 논문마다 앞쪽부터 설정의 본문 한도까지 보내고, 한 번에 3편까지 붙입니다. 같은 대화에 한 번 보낸 원문은 다시 보내지 않습니다. 카드로 답할 수 없으면 Claude가 어느 논문의 원문을 붙여 달라고 말합니다.
- 입력칸에 `@`를 치면 원문을 붙일 논문 목록이 뜹니다. 이어 친 글자로 제목을 거르고 ↑↓·Enter(또는 누르기)로 고르면 `@낱말`은 지워지고 그 논문이 원문으로 붙습니다(`원문 붙이기`와 같습니다).
- 스킬(`/`)도 리더와 같이 씁니다. 범위를 바꾸지 않고 지침·카드와 붙인 원문으로 보내며, 논문 한 편을 읽는 스킬(`/distill-paper`·`/review-paper`)은 원문을 붙인 논문을 읽습니다(붙인 원문이 없으면 `@`로 붙여 달라고 합니다). `/explore-literature`는 지침과 카드를 출발점으로 프로젝트에 더할 연구를 찾습니다.
- 답 안의 아티팩트(정리 화면·슬라이드 등)는 프로젝트 화면에서 열립니다. 원문을 붙인 논문은 그 논문의 그림 목록도 함께 보내므로, 아티팩트에 그 논문의 원본 그림을 넣어 달라고 할 수 있습니다. 질문에 `Figure 3`처럼 그림 번호를 쓰면 그 원본 그림도 함께 보냅니다(이번 질문에 원문을 붙인 논문이 한 편일 때).
- 프로젝트 대화는 그 논문들의 리더 대화 목록이나 `답변` 화면에는 나오지 않습니다.

### 고른 부분에 묻기

본문의 글을 고르면 메뉴가 뜹니다.

| 메뉴 | 키 | 하는 일 |
|---|---|---|
| 설명 | `E` | 고른 글을 앞뒤 문단과 함께 설명 |
| 번역 | `T` | 고른 글을 번역 (`원문 함께 보기`, `주석으로 저장`) |
| 하이라이트 | `H` | 마지막에 쓴 색으로 칠하기 (연한 주황·주황·회색) |
| 주석 | `C` | 메모 남기기 |
| AI에게 질문 | `Enter` | 고른 부분을 두고 직접 묻기 |

답은 원문 위 창에 열립니다. `이어서 물어보기…`로 계속 묻거나 `사이드바로 옮기기`로 대화창에 옮겨 이어 갑니다. 그림·표·수식은 `Ctrl`을 누른 채 끌어 영역으로 고릅니다. 위쪽 도구 막대의 `영역 설명`을 켜거나 그림을 눌러도 됩니다.

### Claude와 대화

오른쪽 사이드바의 `Claude와 대화`에서는 논문 전체를 놓고 묻습니다.

- 범위는 `논문 본문`(기본값, 설정의 본문 한도만큼 앞쪽부터)과 `현재 쪽` 가운데 고릅니다. 같은 대화에 한 번 보낸 본문은 다시 보내지 않아 사용량을 아낍니다.
- 답의 `근거 n`을 누르면 그 문단으로 이동합니다. `[12]` 같은 대괄호 번호는 논문의 참고문헌입니다.
- `여기서 갈래`를 누르면 그 답에서 대화를 갈라 다른 방향으로 이어 갑니다.
- 입력칸에 `/`를 치면 스킬 목록이 뜹니다. `/distill-paper`는 처음 읽는 사람도 따라가도록 핵심 아이디어·방법·결과를 한 장짜리 정리 화면으로 풀고, `/review-paper`는 독창성·엄밀성·명확성·영향력·한계점의 다섯 관점으로 심사 의견과 판정을 쓰고, `/explore-literature`는 가까운 선행·경쟁·후속 연구를 찾아 비교표와 읽을 순서로 정리합니다. 스킬 이름 뒤에 독자 수준이나 심사 기준 같은 요청을 이어 적을 수 있습니다.
- 그림·정리 화면·슬라이드처럼 따로 크게 볼 결과물은 답 안의 아티팩트로 만들어 창에서 엽니다. 방법의 단계나 실행 타임라인처럼 차례로 바뀌는 과정은 `이전`·`다음`·`재생`으로 넘기는 애니메이션으로 만들고(운영체제의 움직임 줄이기를 켜면 움직이지 않고 단계만 바뀝니다), 표·수치 비교·요약은 움직이지 않습니다.

### 쪽 번역

위쪽 도구 막대의 `쪽 번역`을 켜면 지금 보는 쪽을 바로 번역해 저장합니다. 한 번 번역한 쪽은 다시 열어도 저장한 번역을 그대로 씁니다.

- `보기 방식`: `레이아웃 유지`(원문 옆에 원문 레이아웃 그대로 번역), `번역본만`(원문을 감추고 그 자리에 번역 쪽만), `글로 읽기`(문단 글로), `별도 탭`(다른 창·모니터에서 보기, 쪽 이동이 따라감)
- `모든 쪽` 시작·멈춤, `다시 번역`, `번역 모두 지우기`, `A−`/`A+` 글꼴 크기
- 번역 문장에 마우스를 올리면 원문 문장이, 원문 문장에 올리면 번역 문장이 강조됩니다.
- `번역본만`에서는 하이라이트를 그 원문 문장의 번역문에 칠하고, 번역문을 골라도 원문과 같은 메뉴(설명·번역·하이라이트·주석·질문)가 뜹니다. 번역문과 원문은 문장 단위로 이어지므로 고른 글이 걸친 원문 문장 전체를 저장하고 Claude에 보냅니다.

### PDF로 내보내기

Reader 머리의 내려받기 단추(`PDF로 내보내기`)를 눌러 넣을 것을 고르고 `PDF 내려받기`를 누릅니다. 원문 쪽은 그대로 두고 고른 것을 PDF 표준 주석으로 붙인 파일을 받습니다. 파일 이름은 논문 제목입니다.

- `하이라이트`는 원문 위에 같은 색으로 칠합니다. 하이라이트에 단 메모는 `주석`도 고르면 그 하이라이트의 메모가 됩니다.
- `주석`·`설명`·`AI 질문`은 그 줄 높이의 쪽 여백에 메모 아이콘으로 넣습니다. 메모 첫 줄에는 고른 글을 인용하고(영역이면 `[그림]`·`[표]`·`[수식]`), 설명은 Claude의 답을, AI 질문은 물은 말과 답을 그 아래에 적습니다.
- 바탕은 `원문`과 `번역본` 가운데 고릅니다. `번역본`은 번역해 둔 쪽의 원문 문단을 흰 상자로 가리고 그 자리에 레이아웃 유지 번역처럼 번역문을 씁니다. 가린 원문 글은 지워서 다른 PDF 뷰어로 글을 끌어 고르거나 복사해도 섞이지 않습니다. 번역하지 않은 쪽은 원문 그대로 두고, 하이라이트는 걸친 문장의 번역문에 칠합니다. 내보낼 때 새로 번역하지는 않습니다.
- 사이드바의 `Claude와 대화`와 선택 메뉴의 번역은 넣지 않습니다.

### 인용 내보내기

Reader 머리의 인용 단추나 서재 줄 끝의 인용 단추(줄에 마우스를 올리면 보입니다)를 눌러 `IEEE`·`ACM`·`BibTeX` 가운데 고릅니다. `복사`는 인용을 클립보드에 넣고(IEEE·ACM은 문서 편집기에 붙이면 학술지·학회 이름이 기울어집니다), `내려받기`는 논문 제목으로 `.txt`(BibTeX는 `.bib`) 파일을 받습니다.

- 인용은 논문 정보로 만듭니다. 게재처(학술지·학회 논문집)·권·호·쪽·논문 번호·출판사·월은 논문의 DOI나 arXiv 번호로 찾아 채우고, 틀리거나 없으면 Reader의 `논문 정보` → `고치기`의 출판 정보에서 고칩니다.
- 저자 이름은 한 줄에 한 사람, `이름 성` 차례로 적습니다. 성이 두 낱말 넘으면 `성, 이름`으로 적어야 IEEE 머리글자와 BibTeX 저자가 맞습니다.

### 단축키

| 키 | 동작 |
|---|---|
| `Ctrl`+`F` | 본문에서 찾기 (`Enter` 다음, `Shift`+`Enter` 이전, `Esc` 닫기). 서재에서는 검색 칸으로 이동 |
| `Ctrl`+`Shift`+`O` | 논문 목차 |
| `Ctrl`+`+` / `Ctrl`+`-` / `Ctrl`+`0` | 확대 / 축소 / 100% |
| `Ctrl`+휠 | 커서 자리를 기준으로 확대·축소 |
| `Ctrl`+드래그 | 그림·표·수식 영역 고르기 (`Ctrl`+`C`로 이미지 복사) |
| `Ctrl`+클릭 | 참고문헌 번호 `[25]`로 이동 (`Alt`+`←`로 돌아오기) |
| `E` `T` `H` `C` `Enter` | 선택 메뉴: 설명·번역·하이라이트·주석·질문 |
| `Esc` | 메뉴·창 닫기 |

## 데이터와 개인정보

- **저장 위치**: 압축본은 사용자 폴더의 `.paperloom/data`(Windows는 `%USERPROFILE%\.paperloom\data`), Docker는 볼륨 `paperloom_paperloom-data`. `docker compose ... down -v`는 이 볼륨까지 지우므로 서재가 사라집니다. 대화의 Claude Code 세션은 `%USERPROFILE%\.claude\projects`의 Paperloom 폴더에 남습니다([전용 Claude Code](#paperloom-전용-claude-code)를 쓰면 `%USERPROFILE%\.paperloom\claude\config\projects`).
- **접속 범위**: 서버와 브리지는 `127.0.0.1`에만 열려 같은 PC에서만 접속할 수 있습니다.
- **Anthropic으로 가는 것**: 질문과 그 근거(고른 글·앞뒤 문단, 범위에 따른 논문 본문, 고른 영역 이미지, 질문에 적은 번호의 원본 그림, 프로젝트 대화의 지침·카드와 원문을 붙인 논문의 본문), 번역할 쪽의 문단, 카드를 만들 논문의 본문. claude.ai 구독 사용량으로 처리되며 그 밖의 외부 서비스는 부르지 않습니다. 다만 관련 연구를 찾는 스킬(`/review-paper`·`/explore-literature`)을 쓰면 Claude Code가 웹 검색을 하고 학술 사이트(arXiv·OpenReview·ACL Anthology·DBLP·OpenAlex·Semantic Scholar·Crossref)를 읽으므로, 검색어로 논문 제목이나 주제가 나갈 수 있습니다. 문서 레이아웃 모델과 글줄 인식 모델은 압축본·이미지를 만들 때 Hugging Face에서 받아 넣습니다(논문은 보내지 않습니다).
- **API 키**: 쓰지 않습니다. 환경 변수에 API 키가 있어도 브리지가 Claude Code에 넘기지 않습니다.

## 업데이트

압축본은 Paperloom 창을 닫고, 새 [압축본](#2-paperloom-받기)을 풀어 예전 `Paperloom` 폴더와 바꿉니다. 서재는 폴더 밖에 있어 그대로 남습니다.

Docker는 저장소 폴더에서 다시 띄웁니다.

```powershell
git pull
powershell -ExecutionPolicy Bypass -File ops\start.ps1
```

- 릴리스 이미지로 실행했다면 `docker pull ghcr.io/wnsdyd1128/paperloom:latest` 뒤 `docker rm -f paperloom`으로 컨테이너를 지우고 위 `docker run`을 다시 실행합니다. 데이터는 볼륨에 남습니다.
- 브리지도 껐다가 다시 켭니다.

두 방법 모두:

- 열려 있던 탭에 `새로고침` 띠가 뜨면 눌러 새 화면을 받습니다.
- 본문 추출 방식이 바뀐 버전이면 서버가 시작할 때 등록한 논문을 한 번 다시 추출합니다. 그동안 쪽 번역은 잠시 기다리고 문단이 바뀐 쪽은 열 때 다시 번역합니다.

### Docker에서 압축본으로 옮기기

Docker로 쓰던 서재는 압축본을 처음 켜기 전에 옮깁니다. Docker 서버를 끄고(`-v`는 붙이지 않습니다. 볼륨이 지워집니다) 볼륨을 사용자 폴더의 `.paperloom/data`로 복사합니다.

Windows(PowerShell):

```powershell
docker compose -f ops/compose/compose.yaml down
docker run --rm -v paperloom_paperloom-data:/from -v "${HOME}\.paperloom:/to" alpine sh -c 'test -e /to/data && echo .paperloom/data already exists && exit 1; cp -R /from /to/data'
```

리눅스·macOS(복사한 파일을 내 사용자 것으로 돌려놓습니다):

```bash
docker compose -f ops/compose/compose.yaml down
mkdir -p ~/.paperloom
docker run --rm -v paperloom_paperloom-data:/from -v "$HOME/.paperloom:/to" alpine sh -c "test -e /to/data && echo .paperloom/data already exists && exit 1; cp -R /from /to/data && chown -R $(id -u):$(id -g) /to/data"
```

- 릴리스 이미지로 띄웠다면 첫 줄 대신 `docker rm -f paperloom`으로 끕니다.
- 압축본을 이미 켜서 `.paperloom/data`가 있으면 복사하지 않습니다. 그 서재에 넣은 논문이 없다면 압축본을 끄고 그 폴더를 지운 뒤 다시 복사합니다.
- 옮긴 뒤 Docker 볼륨은 그대로 남습니다. 압축본에서 서재를 확인한 다음 필요 없으면 `docker volume rm paperloom_paperloom-data`로 지웁니다.

## 문제 해결

| 증상 | 해결 |
|---|---|
| `Claude Code 브리지가 꺼져 있습니다` | 압축본의 실행 파일을 다시 켜거나(Docker는 [브리지를 실행](#브리지)) `다시 확인` |
| `Claude Code CLI(claude)를 찾지 못했습니다` | [Claude Code를 설치](#1-claude-code-설치로그인)한 뒤 Paperloom 창을 닫고 다시 켭니다 |
| `Claude Code에 로그인하지 않았습니다` | 터미널에서 `claude`를 실행해 구독 계정으로 로그인. 1분 안에 Paperloom이 알아챕니다 |
| `Paperloom 전용 Claude Code`가 없거나 로그인하지 않았다는 안내 | [Paperloom 전용 Claude Code](#paperloom-전용-claude-code)의 `setup`이나 `login`을 다시 실행 |
| Paperloom 창에 `8000번 포트를 열지 못했습니다`나 `8001번 포트를 열지 못했습니다` | 다른 프로그램이 그 포트를 씁니다. Windows에서는 Hyper-V, WSL, Docker가 포트를 예약해 막기도 합니다. `netsh int ipv4 show excludedportrange protocol=tcp`를 실행했을 때 나오는 범위에 그 포트가 들어 있으면 예약 때문에 막힌 경우입니다. 그 포트를 쓰는 프로그램을 끄거나 `Paperloom` 폴더의 `config/paperloom.yaml`에서 포트를 바꿉니다. 서버 포트(8000)는 `port` 값을 고칩니다. 브리지 포트(8001)는 `app:` 아래에 `claude_code_url: http://127.0.0.1:8011`처럼 한 줄을 추가합니다. 8000번 포트를 쓰는 프로그램이 Docker로 실행한 Paperloom 서버라면 끄지 않아도 됩니다. 실행 파일이 그 서버를 그대로 씁니다 |
| (Windows) 압축을 풀 때 경로가 너무 길다는 오류 | `C:\Paperloom`처럼 짧은 경로에 풉니다 |
| (Windows) Paperloom 창에 `지정된 경로를 찾을 수 없습니다.`가 나오고 멈춤 | 압축을 끝까지 풀지 않고 zip 안에서 실행했거나 `Paperloom.cmd`만 옮겼습니다. [폴더째 풀고](#2-paperloom-받기) 그 안의 `Paperloom.cmd`를 실행합니다 |
| (macOS) `Paperloom.command`나 `python3.13`을 열 수 없다는 창 | 서명하지 않은 압축본을 브라우저로 받으면 뜹니다. 터미널에서 `xattr -dr com.apple.quarantine Paperloom` |
| 본문 추출이 `검색 불가 · 글자 층 없음(스캔·이미지)` | 스캔 PDF는 글자를 읽지 못해 검색·근거·번역을 쓸 수 없습니다 |
| 화면이 예전 모습 그대로 | 다시 빌드하기 전에 열어 둔 탭을 새로고침 |
| 8000번 포트를 이미 쓰는 중 | `ops/compose/compose.yaml`의 포트를 바꾸고 브리지에는 `PAPERLOOM_URL` 환경 변수로 새 주소를 알려 줍니다 |

## 개발

필요한 것: Python 3.13, Node.js 22, (브라우저 시험용) Microsoft Edge.

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install --require-hashes -r backend\requirements-dev.lock
backend\.venv\Scripts\python.exe -m pip install --no-deps -e backend
cd apps\web; npm ci
```

| 할 일 | 명령 | 비고 |
|---|---|---|
| 서버 | `backend\.venv\Scripts\python.exe -m paperloom --config ops\config\local.yaml` | 데이터는 `var/` |
| 서버와 브리지 함께 | `backend\.venv\Scripts\python.exe -m paperloom.launcher --config ops\config\local.yaml` | 압축본의 `Paperloom.cmd`가 부르는 실행기. 떠 있는 쪽은 다시 띄우지 않음 |
| 레이아웃 모델 받기 | `backend\.venv\Scripts\python.exe -m paperloom.documents.layout_model download --config ops\config\local.yaml` | `var/models`에 130MB. 없으면 규칙만으로 표·그림을 가림 |
| 글줄 인식 모델 받기 | `backend\.venv\Scripts\python.exe -m paperloom.documents.ocr_model download --config ops\config\local.yaml` | `var/models`에 21MB(모델과 글자 사전). 없으면 글꼴 정보로 읽지 못한 글자는 못 읽은 채로 둠 |
| 전용 Claude Code 준비 | `backend\.venv\Scripts\python.exe -m paperloom.integrations.claude_code.dedicated setup`, 이어서 `… dedicated login` | [Paperloom 전용 Claude Code](#paperloom-전용-claude-code) |
| 웹 개발 서버 | `apps\web`에서 `npm run dev` | <http://127.0.0.1:5173>, 서버는 따로 실행 |
| 백엔드 시험 | `backend\.venv\Scripts\python.exe -m pytest -q` | |
| 웹 시험 | `apps\web`에서 `npm run typecheck`, `npx vitest run` | |
| 브라우저 시험 | `apps\web`에서 `npx playwright test` | 8791·8794 포트에 서버와 가짜 Claude CLI를 띄움(구독 사용량 없음) |
| API 문서 | 서버를 켜고 <http://127.0.0.1:8000/docs> | Swagger 화면, 명세는 `/openapi.json`. 화면 파일이 웹 빌드에 있어 `npm run build` 뒤 서버에서 열림. **Try it out은 실제 서재를 바꿈**. 서버 없이 읽는 사본은 <https://wnsdyd1128.github.io/Paperloom/api/> |
| 압축본 만들기 | `apps\web`에서 `npm run build` 뒤 `backend\.venv\Scripts\python.exe ops\bundle\build.py`(리눅스·macOS는 `backend/.venv/bin/python ops/bundle/build.py`) | 이 PC의 OS용 `dist\Paperloom-<대상>.zip`·`.tar.gz`. Windows는 Visual Studio(MSVC 런타임을 넣는다)가 있어야 함. 시험은 `dist\Paperloom\python\python.exe ops\bundle\smoke.py`(리눅스·macOS는 `dist/Paperloom/python/bin/python3 ops/bundle/smoke.py`) |

```text
backend/src/paperloom/          서버: 문서·본문 추출, 원문 위치, 주석, 문맥, 답변, 대화, 번역, 프로젝트·카드, 설정
backend/src/paperloom/integrations/claude_code/   Claude Code 브리지
apps/web/                       웹앱 (React, PDF.js)
tests/                          단위·통합·계약 시험, 합성 PDF fixture, 가짜 Claude CLI
ops/                            Docker Compose, 압축본(ops/bundle), 실행 설정
```

직접 띄운 서버도 GPU를 쓰려면 CUDA 13과 그 판의 cuDNN 9를 설치하고 `onnxruntime` 대신 `onnxruntime-gpu`를 깝니다(`backend\.venv\Scripts\python.exe -m pip uninstall -y onnxruntime` 뒤 `requirements-gpu.lock`의 `onnxruntime-gpu` 판). `requirements-gpu.lock`은 리눅스 GPU 이미지용입니다(만든 방법은 파일 머리에 있습니다).

유료 모델 API·SDK는 의존성에 넣지 않습니다. `tests/contract/test_dependency_policy.py`가 잠금 파일과 소스를 검사합니다.

`swagger-ui-dist`에 딸려 오는 `@scarf/scarf`는 `npm` 설치 때 통계를 보내는 패키지입니다. `apps/web/package.json`의 `scarfSettings`로 꺼 두었습니다.

푸시와 PR마다 [GitHub Actions](https://github.com/wnsdyd1128/Paperloom/actions)가 백엔드·웹 시험, Docker 이미지 빌드, 압축본(Windows·리눅스 x64·arm64·macOS) 빌드와 시험, Windows에서 Edge로 브라우저 시험을 돌립니다. `v*` 태그를 올리면 같은 검사를 거쳐 이미지를 `ghcr.io/wnsdyd1128/paperloom`에 올리고 압축본을 붙인 GitHub Release를 만듭니다.

### Paperloom 전용 Claude Code

이 PC에 설치된 `claude`와 따로 도는 Claude Code를 Paperloom에만 쓸 수 있습니다(선택, Windows x64). 저장소 폴더에서 아래 두 명령을 실행하고 Paperloom(브리지)을 다시 켭니다.

```powershell
backend\.venv\Scripts\python.exe -m paperloom.integrations.claude_code.dedicated setup
backend\.venv\Scripts\python.exe -m paperloom.integrations.claude_code.dedicated login
```

- `setup`은 버전을 고정한 Claude Code(약 330MB)를 Anthropic에서 받아 sha256을 확인하고 `%USERPROFILE%\.paperloom\claude`에 둡니다. 설정·로그인·대화 세션은 그 안의 `config` 폴더에 따로 남습니다. 이 PC의 `claude` 실행 파일·설정·로그인과 `PATH`는 바꾸지 않습니다.
- `setup`은 `%USERPROFILE%\.claude`에 있던 Paperloom 대화 세션도 복사해 이전 대화를 이어 물을 수 있게 합니다. 원본은 그대로 두고, 다시 실행해도 이미 복사한 세션은 덮어쓰지 않습니다.
- `login`은 브라우저로 claude.ai 구독 계정에 로그인합니다. 이 PC의 `claude`와 같은 계정이면 구독 사용량 한도도 같이 씁니다.
- 이 폴더가 있으면 Paperloom은 전용 Claude Code만 씁니다. 실행 파일이 없거나 손상돼도 이 PC의 `claude`로 넘어가지 않고 오류를 보입니다. `PAPERLOOM_CLAUDE_CLI`로 경로를 정하면 그 경로가 먼저입니다.
- 자동 업데이트는 꺼져 있습니다. Paperloom이 고정한 버전이 바뀌면 `setup`을 다시 실행합니다.
- 이 PC의 `claude`로 되돌리려면 Paperloom을 끄고 `%USERPROFILE%\.paperloom\claude` 폴더의 이름을 바꾸거나 지웁니다. 지우면 전용 로그인과 그 뒤의 대화 세션도 사라집니다.

## 기여

버그 제보와 제안은 [Issues](https://github.com/wnsdyd1128/Paperloom/issues)에 남겨 주세요. 코드를 보내기 전에 [기여 안내](CONTRIBUTING.md)를 읽어 주세요. 보안 문제는 공개 이슈 대신 [보안 정책](SECURITY.md)의 방법으로 알려 주세요.

## 서드파티

- [Wanted Sans](https://github.com/wanteddev/wanted-sans): SIL Open Font License 1.1 (`apps/web/src/shared/theme/fonts/OFL.txt`, 번역본 PDF에 넣는 사본은 `backend/src/paperloom/pdf_export/fonts/OFL.txt`)
- [PDF.js](https://mozilla.github.io/pdf.js/): Apache License 2.0
- [Swagger UI](https://github.com/swagger-api/swagger-ui): Apache License 2.0 (웹 빌드의 `swagger/LICENSE`, `swagger/NOTICE`)
- [PP-DocLayout_plus-L](https://huggingface.co/PaddlePaddle/PP-DocLayout_plus-L_onnx) (PaddlePaddle): Apache License 2.0. 저장소에는 넣지 않고 이미지·압축본을 만들 때 받습니다
- [PP-OCRv6_small_rec](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx) (PaddlePaddle): Apache License 2.0. 저장소에는 넣지 않고 이미지·압축본을 만들 때 받습니다
- 압축본에 함께 넣는 Python(Python Software Foundation License, 리눅스·macOS는 [python-build-standalone](https://github.com/astral-sh/python-build-standalone) 빌드)·Microsoft Visual C++ 런타임(Windows)과 그 밖의 라이선스는 압축본의 `THIRD-PARTY.txt`에 적었습니다

## 라이선스

[MIT](LICENSE) © 2026 Jun-Yong Park
