"""Reader의 "Claude와 대화" 탭이 부르는 이 PC의 브리지 HTTP 앱 (ADR 0003).

- 127.0.0.1에서만 열고, Host가 이 주소가 아니면 거부한다(DNS rebinding 방지).
- Paperloom 웹 주소(origins)에서 온 요청만 받는다. 다른 웹 페이지가 사용자의 구독 사용량을 쓰지 못하게 한다.
- 받는 것은 packet ID와 질문, 사용자가 질문에 붙인 이미지(2026-11-10 사용자 요청)뿐이다. 근거 글·이미지와 질문에 쓴 번호의
  논문 그림은 브리지가 Core에서 직접 읽는다(웹이 보낸 글을 근거로 보내지 않는다). 붙인 이미지는 답과 함께 Core에 저장한다.
- 대화는 논문마다 이어질 수 있다. 이어 묻기는 이 브리지가 답을 저장한 대화 ID로만 한다(다른 Claude Code 세션을
  열지 못한다). 그 대화에 처음 보내는 packet이면 그 근거 글·이미지를 함께 보내고, 이미 보낸 packet이면 질문만 보낸다.
- 한 번에 한 차례만 실행한다(일반적인 개인 사용). 브라우저가 끊겨도 차례를 끝까지 실행해 답을 저장한다.
  첫 사건(start)의 실행 ID로 중단(/cancel)하면 Claude Code를 끝내고 답을 저장하지 않는다(2026-10-02 사용자 요청).
- 갈래(fork): 저장된 대화를 이어받은 새 대화로 묻는다(Claude Code --fork-session). 원래 대화는 그대로다.
- 스킬(2026-11-19 사용자 결정 "B+C", skills.py): 질문 맨 앞이 `/이름 인자`이고 그 이름이 Paperloom 스킬이면 그 줄을 메시지의
  마지막 글 블록으로 따로 보낸다(Claude Code는 마지막 블록이 `/`로 시작할 때만 명령으로 펼친다, 2026-11-19 확인 실행). 그
  차례에만 스킬의 도구를 켠다. 다른 `/`로 시작하는 질문은 명령으로 읽히지 않게 "이번 질문" 머리를 붙인다. `GET /skills`는
  웹의 `/` 목록이다.
- 쪽 번역(U7, `POST /translate-page`): 받는 것은 버전 ID와 쪽 번호뿐이다. 문단은 Core에서 읽어 문장으로 나누고, 문장마다
  번역을 JSON으로 받아 검사한 뒤 Core에 저장한다(읽지 못한 답은 같은 대화에 한 번 고쳐 달라고 한다). 저장된 쪽은 다시
  실행하지 않는다(다시 번역은 force). 대화와 같은
  자물쇠로 한 번에 한 차례다(UI_PLAN D3·D10, ADR 0003).
- 논문 카드(2026-11-29 사용자 요청, `POST /paper-card`): 받는 것은 버전 ID뿐이다. 그 판본의 논문 본문 packet을 Core에서 만들어
  보내고, 다섯 항목을 JSON으로 받아 검사한 뒤 Core에 저장한다(읽지 못한 답은 같은 대화에 한 번 고쳐 달라고 한다). 저장된 카드는
  다시 실행하지 않는다(다시 만들기는 force). 대화·쪽 번역과 따로 한 번에 한 차례다.
- 프로젝트 대화(2026-11-30 사용자 요청): 프로젝트 화면의 대화도 `/chat`으로 묻는다. packet이 프로젝트의 지침·카드와 사용자가 원문을
  붙인 논문의 본문일 뿐(Core context.project) 길은 같다. 파일을 읽는 도구는 켜지 않는다. 스킬도 같은 길이다(스킬 글의 "프로젝트
  대화에서"가 원문을 붙인 논문을 읽게 한다). 원문을 붙인 논문은 그 그림 목록도 보낸다(같은 날 사용자 요청 "그림도 받으면
  되잖아"): 주소에 판본을 붙여(paperloom-figure:<판본>/3) 프로젝트 화면의 아티팩트 창이 어느 논문의 그림인지 안다.
- 로그에는 packet ID·결과·시간(쪽 번역은 실행마다 걸린 시간·글자 수·토큰 수)만 남기고 질문·답은 남기지 않는다(IMPL §15).
"""

import base64
import json
import logging
import queue
import threading
import time
import uuid
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from typing import Any, Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from paperloom.answers.models import MAX_CHAT_IMAGES, MAX_PROMPT_CHARS, UUID_PATTERN, ChatImage
from paperloom.integrations.claude_code.attachments import MAX_FIGURE_IMAGES, attachment_note, figure_refs, image_block
from paperloom.integrations.claude_code.cli import RUN_TIMEOUT_SECONDS, ClaudeCli, ClaudeNotReady
from paperloom.integrations.claude_code.core import CoreClient, CoreRefused, CoreUnavailable
from paperloom.integrations.claude_code.paper_card import CARD_PROMPT, CARD_QUESTION, BadCard, card_request, parse_card
from paperloom.integrations.claude_code.paper_card import repair_request as card_repair_request
from paperloom.integrations.claude_code.page_translation import (
    TRANSLATION_PROMPT,
    BadTranslation,
    continued_blocks,
    following_context,
    group_context,
    parse_translation,
    repair_request,
    split_units,
    translation_request,
    translation_units,
    unfinished,
)
from paperloom.integrations.claude_code.personalization import personalization
from paperloom.integrations.claude_code.skills import Skill, install, invoked, load

# 설정을 읽지 못했을 때(설정 REST가 없는 예전 Core)의 기본 모델. 설정의 처음 값과 같다(사용자 결정 D7).
DEFAULT_MODEL = "sonnet"
# 생각의 깊이(--effort, 2026-10-04 사용자 요청): 대화는 깊게, 쪽 번역은 빠르게. 넘기지 않으면 medium이었다
CHAT_EFFORT = "high"
TRANSLATION_EFFORT = "low"
CARD_EFFORT = "medium"  # 논문 카드: 논문 한 편을 읽고 고르는 일이라 번역보다 깊게, 대화보다 빠르게
MAX_FIGURES = 60  # 대화 첫 메시지에 알리는 번호 붙은 그림 수(_figure_list)
# 동시에 띄운 Claude Code들이 로그인 토큰 갱신에 겹치면, 갱신하지 못한 실행은 몇 초 기다린 뒤 이 글로 끝난다(2026-10-13 기록:
# 묶음 하나가 이렇게 끝나 나머지를 멈추면 갱신하던 실행도 끊겨 1분 가까이 다시 번역해도 모두 실패했다). 그 묶음은 쪽 실패로
# 보지 않고 다른 묶음을 그대로 둔 채 잠시 뒤 다시 실행한다(2026-10-16 사용자 요청).
REFRESH_RACE = "failed to refresh oauth token"
REFRESH_RETRIES = 3
REFRESH_RETRY_SECONDS = 3.0

log = logging.getLogger("paperloom.claude_code")


class ChatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    packet_id: str = Field(min_length=1, max_length=100)
    question: str = Field(max_length=MAX_PROMPT_CHARS)
    session_id: str | None = Field(default=None, pattern=UUID_PATTERN)  # 없으면 새 대화
    model: Literal["sonnet", "opus", "haiku"] | None = None  # 없으면 Claude Code 계정 기본값
    fork: bool = False  # session_id 대화를 이어받은 새 대화(갈래)로 묻는다
    fork_at: str | None = Field(default=None, min_length=1, max_length=100)  # 갈래가 이 답까지만 이어받는다(답 ID)
    images: list[ChatImage] = Field(default_factory=list, max_length=MAX_CHAT_IMAGES)  # 사용자가 질문에 붙인 이미지

    @field_validator("question")
    @classmethod
    def _question_has_text(cls, question: str) -> str:
        question = question.strip()
        if not question:
            raise ValueError("질문이 비어 있습니다.")
        return question

    @model_validator(mode="after")
    def _fork_needs_a_conversation(self) -> "ChatIn":
        if self.fork and self.session_id is None:
            raise ValueError("갈래는 이어받을 대화(session_id)가 있어야 합니다.")
        if self.fork_at is not None and not self.fork:
            raise ValueError("갈라질 답(fork_at)은 갈래에만 줍니다.")
        return self


class TranslatePageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_id: str = Field(min_length=1, max_length=100)
    page_index: int = Field(ge=0, le=100_000)
    force: bool = False  # 저장된 번역이 있어도 다시 번역한다(다시 번역 단추)
    # 문단 묶음으로 나눠 동시에 번역한다(2026-10-03 사용자 결정: 보는 쪽, 2026-10-22: 모든 쪽 번역의 쪽도 — 웹은 늘 나눈다). 아니면 통째로
    split: bool = False


class PaperCardIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_id: str = Field(min_length=1, max_length=100)
    force: bool = False  # 저장된 카드가 있어도 다시 만든다(다시 만들기 단추)


class CancelIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: str = Field(min_length=1, max_length=100)


def build_app(cli: ClaudeCli, core: CoreClient, origins: set[str], port: int) -> FastAPI:
    app = FastAPI(title="Paperloom Claude Code bridge", docs_url=None, redoc_url=None, openapi_url=None)
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    # 대화와 쪽 번역은 따로 한 차례씩이다(2026-10-03 사용자 결정: 번역 중에도 대화는 바로 답한다)
    busy = threading.Lock()  # 대화
    translating = threading.Lock()  # 쪽 번역
    carding = threading.Lock()  # 논문 카드
    running = _Running()  # 지금 실행 중인 차례들(중단용)
    informed: set[tuple[str, str]] = set()  # 그림 목록을 보낸 (대화, 판본)(_content)
    shown: dict[str, set[tuple[str, str]]] = {}  # 대화마다 원본 그림을 붙인 (판본, 그림 번호)(_content)
    catalog = load()  # Paperloom 스킬. 작업 폴더에 두어 Claude Code가 읽게 한다
    install(cli.work_dir)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if request.headers.get("host") not in hosts:
            return _error(403, "FORBIDDEN_HOST", "이 브리지는 127.0.0.1에서만 받습니다.")
        origin = request.headers.get("origin")
        if (origin is not None or request.method == "POST") and origin not in origins:
            return _error(403, "FORBIDDEN_ORIGIN", "Paperloom 웹에서 온 요청만 받습니다.")
        return await call_next(request)

    # 나중에 더한 CORS가 바깥이다. preflight(OPTIONS)는 CORS가 직접 답하고(허락한 origin만), 실제 요청은 guard를 거친다.
    app.add_middleware(CORSMiddleware, allow_origins=sorted(origins), allow_methods=["GET", "POST"], allow_headers=["Content-Type"])

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, error: RequestValidationError) -> JSONResponse:
        # 웹은 message만 보인다. FastAPI 기본 응답(detail)이면 이유 없이 "질문을 보내지 못했습니다."로 보였다(2026-11-11)
        return _error(422, "INVALID_REQUEST", _invalid_message(error.errors()))

    @app.get("/health")
    def health() -> dict:
        status = cli.status()
        try:
            cli.check_ready()
            error = None
        except ClaudeNotReady as not_ready:
            error = {"code": not_ready.code, "message": not_ready.message}
        return {"bridge": "paperloom-claude-code", "ready": error is None, "claude": status, "error": error, "paperloom_url": core.base_url}

    @app.get("/skills")
    def skills() -> dict:
        """대화창 `/` 목록에 보일 Paperloom 스킬. tools는 그 차례에만 켜는 도구다(웹이 알린다)."""
        return {
            "skills": [
                {"name": skill.name, "description": skill.description, "argument_hint": skill.argument_hint, "tools": list(skill.tools)}
                for skill in catalog.values()
            ]
        }

    @app.post("/chat")
    def chat(body: ChatIn):
        try:
            cli.check_ready()
        except ClaudeNotReady as not_ready:
            return _error(503, not_ready.code, not_ready.message)
        if not busy.acquire(blocking=False):
            return _error(409, "BUSY", "앞 질문의 답을 만드는 중입니다. 끝난 뒤 다시 보내세요.")
        skill = invoked(body.question, catalog)
        try:
            content, resume_at, intent, sent = _content(core, body, informed, shown, skill is not None)
            preferences = _preferences(core)
            core.hand_off(body.packet_id)
        except CoreUnavailable:
            busy.release()
            return _error(503, "PAPERLOOM_NOT_RUNNING", "이 컴퓨터의 Paperloom에 연결할 수 없습니다.")
        except CoreRefused as refused:
            busy.release()
            return _error(refused.status, refused.code, refused.message)
        except _Refused as refused:
            busy.release()
            return _error(refused.status, refused.code, refused.message)
        except Exception:
            # 예상하지 못한 오류에도 자물쇠를 푼다. 안 풀면 브리지를 다시 켤 때까지 모든 질문이 BUSY였다(2026-11-11)
            busy.release()
            log.exception("질문을 준비하지 못했습니다 packet=%s", body.packet_id)
            return _error(500, "BRIDGE_ERROR", "브리지가 질문을 준비하다 오류가 났습니다. 브리지 창의 로그를 확인하세요.")
        events: queue.Queue = queue.Queue()
        run_id, cancel = running.begin()
        # 대화창에서 모델을 고르지 않으면 설정의 기본 모델(D7). 답 언어·개인화는 기본 규칙 뒤에 붙인다(A3).
        model = body.model or preferences.get("default_model") or DEFAULT_MODEL
        listed, figures = sent

        def remember(session_id: str) -> None:
            """답을 저장한 차례가 붙인 것: 그 대화는 그림 목록과 이 원본 그림들을 받았다."""
            informed.update((session_id, version) for version in listed)
            shown.setdefault(session_id, set()).update(figures)

        turn = (
            cli, core, body, content, resume_at, events, busy, running, run_id, cancel, model, personalization(preferences, intent), remember,
            skill,
        )
        threading.Thread(target=_turn, args=turn, daemon=True).start()
        return StreamingResponse(_stream(events), media_type="application/x-ndjson")

    @app.post("/translate-page")
    def translate_page(body: TranslatePageIn):
        """쪽 하나를 번역해 Core에 저장하고 그 번역을 돌려준다({translation, cached}). 이미 저장된 쪽이면 실행하지 않는다."""
        try:
            cli.check_ready()
        except ClaudeNotReady as not_ready:
            return _error(503, not_ready.code, not_ready.message)
        try:
            preferences = _preferences(core)
            language = preferences.get("answer_language") or "ko"
            if not body.force and (saved := core.page_translation(body.version_id, body.page_index, language)) is not None:
                return {"translation": saved, "cached": True}
        except CoreUnavailable:
            return _error(503, "PAPERLOOM_NOT_RUNNING", "이 컴퓨터의 Paperloom에 연결할 수 없습니다.")
        except CoreRefused as refused:
            return _error(refused.status, refused.code, refused.message)
        if not translating.acquire(blocking=False):
            return _error(409, "BUSY", "다른 쪽을 번역하는 중입니다. 끝난 뒤 다시 번역합니다.")
        run_id, cancel = running.begin()
        started, outcome, groups, chars, sentences = time.monotonic(), "error", 0, 0, 0
        try:
            page_blocks = core.page_text(body.version_id, body.page_index)["blocks"]
            units = translation_units(page_blocks)
            chars, sentences = _size(units)
            if not units:
                outcome = "no_text"
                return _error(422, "NO_TEXT", "이 쪽에는 번역할 글이 없습니다(그림·이미지뿐인 쪽).")
            # 쪽 경계에서 끊긴 문장은 두 쪽이 따로 옮긴다(2026-11-20 사용자 요청): 쪽 첫 묶음에는 앞 쪽의 마지막 문단을, 쪽이 문장
            # 가운데서 끝나면 마지막 묶음에 다음 쪽에서 이어지는 조각을 참고로 붙여, 앞 쪽은 끝맺지 않은 앞부분을, 뒤 쪽은 끝맺는 뒷부분을 옮긴다
            previous = translation_units(core.page_text(body.version_id, body.page_index - 1)["blocks"]) if body.page_index > 0 else []
            following = _next_page_start(core, body.version_id, body.page_index) if unfinished(units[-1]) else None
            continued = continued_blocks(page_blocks)
            model = preferences.get("default_model") or DEFAULT_MODEL  # D9: 설정의 기본 모델
            parts = split_units(units, continued) if body.split else [units]
            groups = len(parts)
            blocks = _translate_groups(
                cli, parts, model, cancel, personalization(preferences, "translate"),
                group_context(previous[-1]) if previous else None, following, continued,
            )
            translation = core.save_page_translation(body.version_id, body.page_index, language, model, blocks)
            outcome = "ok"
            return {"translation": translation, "cached": False}
        except _ClaudeFailed as failed:
            return _error(502, "CLAUDE_FAILED", failed.message or "Claude Code가 번역하지 못했습니다.")
        except BadTranslation:
            outcome = "bad_translation"
            return _error(502, "BAD_TRANSLATION", "Claude의 번역 응답을 읽지 못했습니다(문장 빠짐·JSON 아님). 다시 번역하세요.")
        except CoreUnavailable:
            return _error(503, "PAPERLOOM_NOT_RUNNING", "이 컴퓨터의 Paperloom에 연결할 수 없습니다.")
        except CoreRefused as refused:
            return _error(refused.status, refused.code, refused.message)
        finally:
            running.end(run_id)
            translating.release()
            log.info(
                "쪽 번역 version=%s page=%d 다시=%s 나눔=%s 묶음=%d 글자=%d 문장=%d 결과=%s %.1f초",
                body.version_id, body.page_index, body.force, body.split, groups, chars, sentences, outcome, time.monotonic() - started,
            )

    @app.post("/paper-card")
    def paper_card(body: PaperCardIn):
        """판본 하나의 카드를 만들어 Core에 저장하고 그 카드를 돌려준다({card, cached}). 이미 저장된 카드면 실행하지 않는다."""
        try:
            cli.check_ready()
        except ClaudeNotReady as not_ready:
            return _error(503, not_ready.code, not_ready.message)
        try:
            preferences = _preferences(core)
            if not body.force and (saved := core.paper_card(body.version_id)) is not None:
                return {"card": saved, "cached": True}
        except CoreUnavailable:
            return _error(503, "PAPERLOOM_NOT_RUNNING", "이 컴퓨터의 Paperloom에 연결할 수 없습니다.")
        except CoreRefused as refused:
            return _error(refused.status, refused.code, refused.message)
        if not carding.acquire(blocking=False):
            return _error(409, "BUSY", "다른 논문의 카드를 만드는 중입니다. 끝난 뒤 다시 만드세요.")
        started, outcome = time.monotonic(), "error"
        try:
            packet = core.create_packet({"intent": "summarize", "question": CARD_QUESTION, "scope": "paper", "version_id": body.version_id})
            if not any(item["role"] == "paper_text" for item in packet["evidence"]):
                outcome = "no_text"
                return _error(422, "NO_TEXT", "이 논문에서 읽은 본문이 없어 카드를 만들 수 없습니다(본문 추출 전이거나 글자 층이 없음).")
            text = core.markdown(packet["packet_id"])
            core.hand_off(packet["packet_id"])
            model = preferences.get("default_model") or DEFAULT_MODEL  # 쪽 번역과 같이 설정의 기본 모델(D9)
            fields = _card_fields(cli, card_request(text), model, personalization(preferences, "summarize"))
            card = core.save_paper_card(body.version_id, packet["packet_id"], model, preferences.get("answer_language") or "ko", fields)
            outcome = "ok"
            return {"card": card, "cached": False}
        except _ClaudeFailed as failed:
            return _error(502, "CLAUDE_FAILED", failed.message or "Claude Code가 카드를 만들지 못했습니다.")
        except BadCard:
            outcome = "bad_card"
            return _error(502, "BAD_CARD", "Claude의 카드 응답을 읽지 못했습니다(JSON 아님·항목 틀림). 다시 만드세요.")
        except CoreUnavailable:
            return _error(503, "PAPERLOOM_NOT_RUNNING", "이 컴퓨터의 Paperloom에 연결할 수 없습니다.")
        except CoreRefused as refused:
            return _error(refused.status, refused.code, refused.message)
        finally:
            carding.release()
            log.info("논문 카드 version=%s 다시=%s 결과=%s %.1f초", body.version_id, body.force, outcome, time.monotonic() - started)

    @app.post("/cancel")
    def cancel(body: CancelIn):
        """실행 ID가 지금 실행 중인 차례면 중단한다. 다른 실행·끝난 실행은 404다."""
        if not running.cancel(body.run_id):
            return _error(404, "NO_SUCH_RUN", "지금 실행 중인 그 차례가 없습니다.")
        return {"cancelled": True}

    return app


class _ClaudeFailed(Exception):
    def __init__(self, message: str | None) -> None:
        super().__init__(message)
        self.message = message


def _translate_groups(
    cli: ClaudeCli,
    groups: list,
    model: str,
    cancel: threading.Event,
    system_extra: str,
    first_context: str | None,
    last_following: str | None,
    continued: set[str],
) -> list[dict]:
    """문단 묶음마다 Claude Code를 동시에 실행해(묶음 하나면 하나) 번역을 받아 쪽 차례대로 잇는다. 둘째 묶음부터는 앞 문단을,
    첫 묶음에는 first_context(앞 쪽의 마지막 문단, 없으면 None)를 참고로 붙이고, 마지막 묶음에는 last_following(다음 쪽에서
    이어지는 조각의 첫머리, 없으면 None)을 붙인다. continued는 앞 문단 끝 문장과 나눠 옮기는 문단
    (page_translation.continued_blocks)이다. 묶음의 답을 읽지 못하면(JSON 문법 오류·id 빠짐) 같은 대화에 무엇이 틀렸는지 알려
    한 번만 다시 받는다(2026-10-16 사용자 요청). 로그인 토큰 갱신이 겹쳐 끝난 실행은 실패로 보지 않고 잠시 뒤 다시 실행한다(REFRESH_RACE).
    묶음 하나라도 끝내 실패하면 나머지를 멈추고 그 실패를 낸다(쪽 전체를 저장하지 않는다). 실행마다 걸린 시간·토큰을 남긴다
    (_log_run)."""

    def ask(text: str, resume: str | None, label: str) -> dict:
        content = [{"type": "text", "text": text}]
        for attempt in range(REFRESH_RETRIES + 1):
            run = cli.run(
                content, resume=resume, model=model, cancel=cancel, system_prompt=TRANSLATION_PROMPT, system_extra=system_extra,
                effort=TRANSLATION_EFFORT,
            )
            result = [event for event in run if event["type"] == "result"][-1]
            _log_run(f"{label} 토큰 갱신 겹침 {attempt}" if attempt else label, result)
            if not _refresh_race(result):
                break
            if attempt == REFRESH_RETRIES:
                raise _ClaudeFailed("Claude Code가 로그인 토큰을 갱신하지 못했습니다(다른 Claude Code 실행과 겹침). 1분쯤 뒤 다시 번역하세요.")
            log.info("Claude Code 로그인 토큰 갱신이 겹쳐 쪽 번역 묶음을 %.0f초 뒤 다시 실행한다(%d/%d)", REFRESH_RETRY_SECONDS, attempt + 1, REFRESH_RETRIES)
            if cancel.wait(REFRESH_RETRY_SECONDS):  # 다른 묶음이 실패해 멈췄다
                raise _ClaudeFailed("중단했습니다.")
        if result["is_error"]:
            raise _ClaudeFailed(result["error"])
        return result

    def translate(index: int) -> list[dict]:
        context = group_context(groups[index - 1][-1]) if index else first_context
        following = last_following if index == len(groups) - 1 else None
        chars, sentences = _size(groups[index])
        label = f"{index + 1}/{len(groups)} 글자={chars} 문장={sentences}"
        result = ask(translation_request(groups[index], context, continued, following), None, label)
        try:
            return parse_translation(result["text"], groups[index])
        except BadTranslation as bad:
            if not result["session_id"]:
                raise
            log.info("쪽 번역 묶음 %d/%d의 답을 읽지 못해 같은 대화에 다시 묻는다", index + 1, len(groups))
            again = ask(repair_request(str(bad)), result["session_id"], f"{label} 다시 묻기")
            return parse_translation(again["text"], groups[index])

    with ThreadPoolExecutor(max_workers=len(groups)) as pool:
        futures = [pool.submit(translate, index) for index in range(len(groups))]
        wait(futures, return_when=FIRST_EXCEPTION)
        failed = next((future.exception() for future in futures if future.done() and future.exception()), None)
        if failed is not None:
            cancel.set()  # 아직 도는 묶음을 멈춘다
            raise failed
        return [block for future in futures for block in future.result()]


def _card_fields(cli: ClaudeCli, request: str, model: str, system_extra: str) -> dict:
    """카드 한 차례를 실행해 항목을 받는다. 답을 읽지 못하면 같은 대화에 무엇이 틀렸는지 알려 한 번만 다시 받는다. 로그인 토큰
    갱신이 다른 실행(쪽 번역 묶음)과 겹쳐 끝나면 다시 만들라고 알린다."""

    def ask(text: str, resume: str | None) -> dict:
        run = cli.run([{"type": "text", "text": text}], resume=resume, model=model, system_prompt=CARD_PROMPT, system_extra=system_extra, effort=CARD_EFFORT)
        result = [event for event in run if event["type"] == "result"][-1]
        if _refresh_race(result):
            raise _ClaudeFailed("Claude Code가 로그인 토큰을 갱신하지 못했습니다(다른 Claude Code 실행과 겹침). 1분쯤 뒤 다시 만드세요.")
        if result["is_error"]:
            raise _ClaudeFailed(result["error"])
        return result

    result = ask(request, None)
    try:
        return parse_card(result["text"])
    except BadCard as bad:
        if not result["session_id"]:
            raise
        log.info("논문 카드 답을 읽지 못해 같은 대화에 다시 묻는다")
        return parse_card(ask(card_repair_request(str(bad)), result["session_id"])["text"])


def _next_page_start(core: CoreClient, version_id: str, page_index: int) -> str | None:
    """다음 쪽에서 이 쪽 끝 문장에 이어지는 조각의 첫머리(page_translation.following_context). 마지막 쪽이면 None."""
    try:
        blocks = core.page_text(version_id, page_index + 1)["blocks"]
    except CoreRefused as refused:
        if refused.status == 404:  # 다음 쪽이 없다
            return None
        raise
    return following_context(blocks)


def _size(units: list) -> tuple[int, int]:
    """번역 단위(문단, 문장들)의 글자 수(굵게 등 표시 포함)와 문장 수"""
    sentences = [sentence for _, items in units for sentence in items]
    return sum(map(len, sentences)), len(sentences)


def _log_run(label: str, result: dict) -> None:
    """쪽 번역 실행 하나의 시간·토큰(cli._measure) (2026-10-22 사용자 요청: 시간이 어디 드는지 잰다). 글·답은 남기지 않는다."""
    measure = result.get("measure")
    if measure is None:
        log.info("쪽 번역 묶음 %s 답 없음", label)
        return

    def seconds(key: str) -> str:
        return "-" if measure[key] is None else f"{measure[key]:.1f}초"

    def tokens(key: str) -> str:
        return "-" if measure[key] is None else str(measure[key])

    log.info(
        "쪽 번역 묶음 %s 시작=%s 첫글자=%s 끝=%s API=%s 토큰 입력=%s 캐시읽기=%s 캐시만들기=%s 출력=%s",
        label, seconds("ready"), seconds("first_text"), seconds("total"), seconds("api"),
        tokens("input_tokens"), tokens("cache_read_input_tokens"), tokens("cache_creation_input_tokens"), tokens("output_tokens"),
    )


def _refresh_race(result: dict) -> bool:
    """Claude Code가 다른 실행과 겹쳐 로그인 토큰을 갱신하지 못하고 끝난 차례(오류 결과의 글이든 답 글이든 그 글로 시작한다)."""
    said = result["error"] if result["is_error"] else result["text"]
    return (said or "").strip().lower().startswith(REFRESH_RACE)


class _Running:
    """지금 실행 중인 차례들의 ID와 중단 신호(대화 한 차례와 쪽 번역 한 차례가 함께 돌 수 있다)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runs: dict[str, threading.Event] = {}

    def begin(self) -> tuple[str, threading.Event]:
        run_id, event = str(uuid.uuid4()), threading.Event()
        with self._lock:
            self._runs[run_id] = event
        return run_id, event

    def end(self, run_id: str) -> None:
        with self._lock:
            self._runs.pop(run_id, None)

    def cancel(self, run_id: str) -> bool:
        with self._lock:
            event = self._runs.get(run_id)
        if event is None:
            return False
        event.set()
        return True


class _Refused(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _preferences(core: CoreClient) -> dict:
    """사용자 설정. 설정 REST가 없는 예전 Core면 기본값({})으로 묻는다."""
    try:
        return core.preferences()
    except CoreRefused:
        return {}


def _content(
    core: CoreClient, body: ChatIn, informed: set[tuple[str, str]], shown: dict[str, set[tuple[str, str]]], skill: bool = False
) -> tuple[list[dict], str | None, str | None, tuple[set[str], set[tuple[str, str]]]]:
    """(모델에 보낼 메시지, 갈래가 이어받을 마지막 메시지 ID, packet 요청 종류, (그림 목록을 붙인 판본, 붙인 원본 그림)). 그 대화
    (갈래면 이어받는 차례)에 처음 보내는 packet이면 근거 글과 영역 이미지를 붙이고, 아니면 질문만.
    informed는 이 브리지가 그림 목록을 보낸 (대화, 판본)이다. 아직 받지 않은 대화면 이어묻기에도 목록을 한 번 붙인다(2026-11-09 사용자
    보고: 그림 기능 전에 시작한 대화에서 이어 물으니 목록이 가지 않았다). 갈래는 이어받는 대화를 본다(첫 질문에 목록이 있다).
    브리지를 다시 켜면 대화마다 한 번 더 보낸다. 프로젝트 대화는 원문을 붙인 논문마다 그 논문의 목록을 한 번 보낸다(_figure_papers).
    질문에 쓴 그림 번호의 원본 그림과 사용자가 붙인 이미지는 근거 영역 이미지 뒤에 붙이고, 몇 번째 이미지인지 글로 알린다
    (2026-11-10 사용자 요청). shown은 대화마다 원본 그림을 붙인 (판본, 번호)다. 이미 붙인 그림은 다시 붙이지 않는다(갈래는
    이어받은 차례에 그 그림이 없을 수 있어 다시 붙인다).
    skill: 질문이 Paperloom 스킬 명령(`/이름 인자`)이다. 그 줄은 "이번 질문" 대신 메시지의 마지막 글 블록으로 따로 보낸다(그래야
    Claude Code가 명령으로 펼친다). 스킬이 아닌데 `/`로 시작하는 질문은 "이번 질문" 머리를 붙여 명령으로 읽히지 않게 한다."""
    packet = core.packet(body.packet_id)
    if packet is None:
        raise _Refused(404, "PACKET_NOT_FOUND", "문맥을 찾을 수 없습니다.")
    names = _project_names(packet)
    papers = _figure_papers(packet)
    unlisted = [version for version in papers if (body.session_id, version) not in informed]  # 이 대화가 아직 목록을 받지 않은 논문
    version = _figure_version(packet, papers, body.session_id, informed)
    wanted = figure_refs(body.question)
    catalog = {item: _figures(core, item) for item in {*unlisted, *([version] if version is not None and wanted else [])}}
    if not names:
        figure_list = _figure_list(catalog.get(version, [])) if version in unlisted else ""
    else:
        figure_list = _project_figure_list([(names[item], item, catalog[item]) for item in unlisted])
    owner = f"논문 {names[version][0]}({names[version][1]})" if version in names else "이 논문"  # 붙인 그림을 알리는 글의 논문
    figures = [{**figure, "owner": owner} for figure in catalog.get(version, [])]
    resume_at, again = None, False  # again: 그 대화에 이미 보낸 packet이다(질문만 보낸다)
    if body.session_id is not None:
        turns = core.session_answers(body.session_id)  # 최근 것부터
        if not turns:
            raise _Refused(409, "UNKNOWN_SESSION", "이어 갈 수 없는 대화입니다. 새 대화로 물어 주세요.")
        if body.fork_at is not None:
            index = next((index for index, item in enumerate(turns) if item["answer_id"] == body.fork_at), None)
            if index is None:
                raise _Refused(409, "UNKNOWN_TURN", "그 대화의 답이 아닙니다.")
            resume_at = turns[index].get("message_id")
            if not resume_at:
                raise _Refused(409, "NO_FORK_POINT", "이 답은 갈라질 자리를 모릅니다(이 기능 전에 저장한 답). 대화 전체를 이어받는 갈래를 쓰세요.")
            turns = turns[index:]  # 갈래가 이어받는 차례(그 답과 그 전)
        again = any(item["packet_id"] == body.packet_id for item in turns)
    before = set() if body.fork or body.session_id is None else shown.get(body.session_id, set())
    attached, skipped = _figure_images(core, version, figures, wanted, before)
    added = [*(image_block("image/png", data) for _, data in attached), *(image_block(image.media_type, image.data) for image in body.images)]
    sent = ({item for item in unlisted if catalog[item]}, {(version, figure["label"]) for figure, _ in attached})
    command = [{"type": "text", "text": body.question}] if skill else []
    if again:
        note = attachment_note(1, [figure for figure, _ in attached], len(body.images), skipped)
        head = "\n\n".join(part for part in (figure_list.lstrip(), note) if part)
        if skill:
            return [*added, *([{"type": "text", "text": head}] if head else []), *command], resume_at, packet.get("intent"), sent
        if head or body.question.startswith("/"):
            text = "\n\n".join(part for part in (head, f"## 이번 질문\n\n{body.question}") if part)
        else:
            text = body.question
        return [*added, {"type": "text", "text": text}], resume_at, packet.get("intent"), sent
    evidence = [image_block("image/png", base64.b64encode(core.image(item["image"]["url"])).decode()) for item in packet["evidence"] if item["image"]]
    note = attachment_note(len(evidence) + 1, [figure for figure, _ in attached], len(body.images), skipped)
    text = core.markdown(body.packet_id) + figure_list + (f"\n\n{note}" if note else "")
    if not skill and (body.question != packet["question"].strip() or note):  # 붙인 그림을 알렸으면 질문을 맨 끝에 다시 둔다
        text += f"\n\n## 이번 질문\n\n{body.question}"
    return [*evidence, *added, {"type": "text", "text": text}, *command], resume_at, packet.get("intent"), sent


def _paper_version(packet: dict) -> str | None:
    """packet이 한 논문 판본의 것이면 그 판본. 여러 논문의 packet이면 None(그림 번호가 어느 논문의 것인지 모른다)."""
    versions = {source["version_id"] for source in packet["sources"]}
    return versions.pop() if len(versions) == 1 else None


def _project_names(packet: dict) -> dict[str, tuple[int, str]]:
    """프로젝트 packet의 논문 {판본: (프로젝트 문맥의 논문 번호, 제목)}(넣은 차례). 프로젝트 packet이 아니면 비었다."""
    project = packet.get("project")
    if project is None:
        return {}
    sources = {source["source_ref"]: source for source in packet["sources"]}
    return {sources[paper["source_ref"]]["version_id"]: (number, sources[paper["source_ref"]]["title"]) for number, paper in enumerate(project["papers"], 1)}


def _figure_papers(packet: dict) -> list[str]:
    """그림 목록을 보낼 논문의 판본. 논문 packet은 그 판본이고, 프로젝트 packet은 사용자가 이 packet에 원문을 붙인 논문이다(넣은
    차례). 다른 여러 논문 packet은 없다(그림 번호가 어느 논문의 것인지 모른다)."""
    project = packet.get("project")
    if project is None:
        version = _paper_version(packet)
        return [version] if version is not None else []
    sources = {source["source_ref"]: source["version_id"] for source in packet["sources"]}
    return [sources[paper["source_ref"]] for paper in project["papers"] if paper["full_text"]]


def _figure_version(packet: dict, papers: list[str], session_id: str | None, informed: set[tuple[str, str]]) -> str | None:
    """질문에 쓴 그림 번호("Figure 3")를 찾을 판본. 논문 packet은 그 논문이다. 프로젝트 packet은 이 packet에 원문을 붙인 논문이,
    없으면 이 대화가 그림 목록을 받은 논문이 한 편일 때만 그 논문이다(여러 편이면 어느 논문의 그림인지 모른다)."""
    if packet.get("project") is None:
        return _paper_version(packet)
    candidates = list(papers) or sorted({version for session, version in informed if session is not None and session == session_id})
    return candidates[0] if len(candidates) == 1 else None


def _figures(core: CoreClient, version: str) -> list[dict]:
    """판본의 번호 붙은 그림. 읽지 못하면(이 기능 전의 Core) 없다."""
    try:
        return core.figures(version)
    except (CoreRefused, CoreUnavailable):
        return []


def _figure_images(
    core: CoreClient, version: str | None, figures: list[dict], wanted: list[str], before: set[tuple[str, str]]
) -> tuple[list[tuple[dict, str]], list[tuple[str, str]]]:
    """질문에 쓴 번호(wanted)의 원본 그림: ([(그림, base64 PNG)], [(붙이지 않은 번호, 이유)]). 한 차례에 MAX_FIGURE_IMAGES장까지."""
    if version is None:
        return [], [(label, "여러 논문의 근거라 어느 논문의 그림인지 몰라 붙이지 못했습니다(프로젝트 대화는 원문을 붙인 논문이 한 편일 때만 붙입니다).") for label in wanted]
    known = {figure["label"]: figure for figure in figures}
    attached: list[tuple[dict, str]] = []
    skipped: list[tuple[str, str]] = []
    for label in wanted:
        if label not in known:
            skipped.append((label, "이 논문의 그림 목록에 없어 붙이지 못했습니다."))
        elif (version, label) in before:
            skipped.append((label, "이 대화의 앞 메시지에 이미 붙였습니다."))
        elif len(attached) == MAX_FIGURE_IMAGES:
            skipped.append((label, f"한 번에 {MAX_FIGURE_IMAGES}장까지만 붙여 붙이지 못했습니다."))
        elif (data := _figure_image(core, version, label)) is None:
            skipped.append((label, "원문에서 그림 영역을 찾지 못해 붙이지 못했습니다."))
        else:
            attached.append((known[label], base64.b64encode(data).decode()))
    return attached, skipped


def _figure_image(core: CoreClient, version: str, label: str) -> bytes | None:
    """그림 하나를 그리지 못해도(다시 추출 중·그리기 실패) 질문은 보낸다."""
    try:
        return core.figure_image(version, label)
    except (CoreRefused, CoreUnavailable):
        return None


def _figure_list(figures: list[dict]) -> str:
    """packet 논문의 번호 붙은 그림 목록: 아티팩트에 원본 그림을 넣을 번호다(시스템 프롬프트의 paperloom-figure 규칙,
    2026-11-09 사용자 요청). 그림은 질문에 그 번호를 쓴 것만 붙이고 나머지는 캡션만 알린다. 여러 논문의 packet이거나 그림이
    없거나 읽지 못하면(이 기능 전의 Core) 빈 글이다."""
    if not figures:
        return ""
    lines = [
        "",
        "",
        "## 이 논문의 그림",
        "",
        "아티팩트에 원본 그림을 넣을 때 쓰는 번호입니다. 그림 이미지는 이 목록과 함께 오지 않고, 사용자가 질문에 그림 번호를 쓴 그림만"
        " 붙습니다. 캡션은 PDF에서 뽑은 글입니다.",
        "",
    ]
    lines += [f"- paperloom-figure:{figure['label']} · p.{figure['page_index'] + 1} · {figure['caption']}" for figure in figures[:MAX_FIGURES]]
    return "\n".join(lines)


def _project_figure_list(papers: list[tuple[tuple[int, str], str, list[dict]]]) -> str:
    """프로젝트 대화에서 원문을 붙인 논문들의 그림 목록 [((논문 번호, 제목), 판본, 그림)]. 주소에 판본을 붙인다(paperloom-figure:<판본>/3):
    프로젝트 화면의 아티팩트 창은 한 논문의 판본을 모르므로 주소로 그 논문의 그림을 찾는다(웹 paperFigures.ts). 그림이 없는 논문은
    뺀다. 모두 없으면 빈 글이다."""
    sections = [
        [f"### 논문 {number}. {title}", *(f"- paperloom-figure:{version}/{figure['label']} · p.{figure['page_index'] + 1} · {figure['caption']}" for figure in figures[:MAX_FIGURES])]
        for (number, title), version, figures in papers
        if figures
    ]
    if not sections:
        return ""
    head = [
        "",
        "",
        "## 원문을 붙인 논문의 그림",
        "",
        "아티팩트에 원본 그림을 넣을 때 쓰는 주소입니다. 주소 앞에 논문의 판본이 붙어 있으니 적힌 주소를 그대로 쓰세요(번호만 쓰면"
        " 어느 논문의 그림인지 모릅니다). 그림 이미지는 이 목록과 함께 오지 않습니다. 캡션은 PDF에서 뽑은 글입니다.",
    ]
    return "\n".join(head + [line for section in sections for line in ["", *section]])


def _turn(
    cli: ClaudeCli, core: CoreClient, body: ChatIn, content: list[dict], resume_at: str | None, events: queue.Queue,
    busy: threading.Lock, running: "_Running", run_id: str, cancel: threading.Event, model: str | None, system_extra: str,
    remember: Callable[[str], None], skill: Skill | None,
) -> None:
    """답을 저장하면 그 대화 ID로 remember를 부른다(이 차례가 붙인 그림 목록·원본 그림을 그 대화가 받았다, build_app). 사용자가
    질문에 붙인 이미지는 답과 함께 저장한다. 도구는 Paperloom 스킬(Skill)과, 사용자가 고른 스킬이면 그 스킬의 도구다."""
    started, outcome = time.monotonic(), "error"
    try:
        events.put({"type": "start", "run_id": run_id})
        run = cli.run(
            content, resume=body.session_id, model=model, fork=body.fork, resume_at=resume_at, cancel=cancel, system_extra=system_extra,
            effort=CHAT_EFFORT, tools=("Skill", *(skill.tools if skill else ())), allowed=skill.allowed_tools if skill else (),
        )
        for event in run:
            if event["type"] == "delta":
                events.put(event)
                continue
            if event["cancelled"]:
                events.put({"type": "cancelled"})  # 답을 저장하지 않는다
                outcome = "cancelled"
            elif event["is_error"] or not event["session_id"]:
                events.put({"type": "error", "code": "CLAUDE_FAILED", "message": event["error"] or "Claude Code가 답하지 못했습니다."})
            else:
                context = (event["context_tokens"], event["context_window"])
                images = [image.model_dump() for image in body.images]
                answer = core.save_answer(body.packet_id, body.question, event["text"], event["session_id"], context, event["message_id"], images)
                remember(event["session_id"])
                events.put({"type": "done", "answer": answer})
                outcome = "ok"
    except (CoreUnavailable, CoreRefused) as failure:
        events.put({"type": "error", "code": "SAVE_FAILED", "message": f"답을 Paperloom에 저장하지 못했습니다: {failure}"})
    except Exception:
        log.exception("대화 차례 실패 packet=%s", body.packet_id)
        events.put({"type": "error", "code": "BRIDGE_FAILED", "message": "브리지에서 오류가 났습니다. 브리지 창의 로그를 확인하세요."})
    finally:
        running.end(run_id)
        busy.release()
        events.put(None)
        log.info(
            "대화 차례 packet=%s 이어묻기=%s 갈래=%s 스킬=%s 결과=%s %.1f초",
            body.packet_id, body.session_id is not None, body.fork, skill.name if skill else "-", outcome, time.monotonic() - started,
        )


def _stream(events: queue.Queue) -> Iterator[bytes]:
    while (event := events.get(timeout=RUN_TIMEOUT_SECONDS + 60)) is not None:
        yield (json.dumps(event, ensure_ascii=False) + "\n").encode()


def _error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"code": code, "message": message}, status_code=status)


def _invalid_message(problems: Sequence[Any]) -> str:
    """요청 검증 실패를 웹에 보일 한 문장으로 (첫 문제만). 우리 검증기가 쓴 이유(value_error)는 그대로 쓴다."""
    problem = problems[0]
    field = [part for part in problem["loc"] if part != "body"]
    kind = problem["type"]
    if kind == "value_error":
        return str(problem["ctx"]["error"])
    if field == ["question"] and kind == "string_too_long":
        return f"질문이 너무 깁니다. {MAX_PROMPT_CHARS:,}자까지 보낼 수 있습니다."
    if field == ["images"] and kind == "too_long":
        return f"이미지는 질문 하나에 {MAX_CHAT_IMAGES}장까지 붙일 수 있습니다."
    if field[:1] == ["images"] and kind == "string_too_long":
        return "붙인 이미지가 너무 큽니다."
    if kind == "extra_forbidden":  # 웹이 브리지보다 새 코드다
        return "이 브리지가 모르는 칸이 요청에 있습니다. 브리지를 최신 코드로 다시 켜 주세요."
    return f"요청 형식이 맞지 않습니다({'.'.join(map(str, field))})."
