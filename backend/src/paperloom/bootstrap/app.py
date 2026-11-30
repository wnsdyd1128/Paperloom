"""FastAPI 애플리케이션 조립. 도메인 라우터는 각 작업 패키지에서 여기에 연결한다."""

import logging
import mimetypes
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from paperloom import __version__
from paperloom.annotations.routes import build_router as build_annotations_router
from paperloom.answers.routes import build_router as build_answers_router
from paperloom.answers.service import AnswerService
from paperloom.annotations.service import AnnotationService
from paperloom.api.docs import DESCRIPTION, TAGS, Health, install_openapi, install_swagger_ui
from paperloom.api.errors import install_error_handler
from paperloom.api.idempotency import IdempotencyStore
from paperloom.artifacts.routes import build_router as build_artifacts_router
from paperloom.artifacts.store import ArtifactStore
from paperloom.bootstrap.config import Settings
from paperloom.context.routes import build_router as build_context_router
from paperloom.context.service import ContextService
from paperloom.documents import layout_model, ocr_model
from paperloom.documents.bibliography_lookup import BibliographyService
from paperloom.documents.parsing import ParseService
from paperloom.documents.routes import build_router as build_documents_router
from paperloom.documents.service import DocumentService, UploadLimits
from paperloom.evidence_bundles.outbox import Outbox
from paperloom.evidence_bundles.routes import build_router as build_evidence_bundles_router
from paperloom.evidence_bundles.service import EvidenceBundleService
from paperloom.infrastructure.database.sqlite import migrate
from paperloom.infrastructure.files.source_store import SourceStore
from paperloom.paper_cards.routes import build_router as build_paper_cards_router
from paperloom.paper_cards.service import CardService
from paperloom.pdf_export.routes import build_router as build_pdf_export_router
from paperloom.pdf_export.service import PdfExportService
from paperloom.reading.routes import build_router as build_reading_router
from paperloom.reading.service import AnchorService
from paperloom.retrieval.routes import build_router as build_retrieval_router
from paperloom.retrieval.service import SearchService
from paperloom.preferences.routes import build_router as build_preferences_router
from paperloom.preferences.service import PreferenceService
from paperloom.projects.routes import build_router as build_projects_router
from paperloom.projects.service import ProjectService
from paperloom.threads.routes import build_router as build_threads_router
from paperloom.threads.service import ThreadService
from paperloom.translation.routes import build_router as build_translation_router
from paperloom.translation.service import TranslationService

log = logging.getLogger("paperloom")


def create_app(settings: Settings, upload_limits: UploadLimits = UploadLimits()) -> FastAPI:
    data_dir = settings.app.data_dir
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "paperloom.sqlite3"
    migrate(db_path)
    store = SourceStore(data_dir)
    if removed := store.discard_incomplete_uploads():
        log.warning("이전 실행에서 남은 임시 업로드 %d개를 지웠습니다.", removed)
    outbox = Outbox(settings.wiki.outbox_path, settings.wiki.enabled)
    if removed := outbox.discard_incomplete():
        log.warning("이전 실행이 쓰다 끊긴 bundle 임시 폴더 %d개를 지웠습니다.", removed)

    model = layout_model.model_file(settings)
    layout = layout_model.LayoutModel(model, settings.layout.device) if model.is_file() else None
    if layout is None:
        log.info("레이아웃 모델(%s)이 없어 규칙만으로 본문이 아닌 글을 가립니다.", model)
    ocr = ocr_model.OcrModel(ocr_model.model_file(settings), settings.ocr.device)
    if not ocr.available:
        log.info("글줄 인식 모델(%s)이 없어 글꼴 정보로 읽지 못한 글자는 못 읽은 채로 둡니다.", ocr.path)
        ocr = None
    bibliography = BibliographyService(db_path) if settings.metadata.lookup else None
    parsing = ParseService(db_path, store, layout=layout, ocr=ocr, after_extract=bibliography.notify if bibliography else None)

    # 본문 추출 worker는 서버와 함께 시작하고 멈춘다 (IMPL §5.2). 테스트는 app.state.parsing.run_next()로 직접 돌린다.
    # 서지 조회 worker는 추출이 채운 DOI·첫 쪽 문단을 쓰므로 추출 worker의 시작 정리(prepare) 뒤에 시작한다.
    @asynccontextmanager
    async def lifespan(_: FastAPI):
        parsing.start()
        if bibliography:
            bibliography.start()
        try:
            yield
        finally:
            if bibliography:
                bibliography.stop()
            parsing.stop()

    app = FastAPI(title="Paperloom", version=__version__, description=DESCRIPTION, openapi_tags=TAGS, docs_url=None, redoc_url=None, lifespan=lifespan)
    app.state.parsing = parsing
    app.state.bibliography = bibliography
    install_error_handler(app)
    install_openapi(app)

    @app.get(
        "/api/v1/health",
        response_model=Health,
        tags=["상태"],
        summary="서버 상태",
        responses={503: {"model": Health, "description": "데이터 폴더에 쓸 수 없다(`status`가 `degraded`)"}},
    )
    def health() -> JSONResponse:
        writable = _can_write(data_dir)
        body = {
            "status": "ok" if writable else "degraded",
            "version": __version__,
            "mode": settings.app.mode,
            "cost_policy": settings.cost_policy.mode,
            "data_dir_writable": writable,
            "claude_code_url": settings.app.claude_code_url,
            # 문서 레이아웃·글줄 인식 모델. device는 연 뒤의 실제 장치(cuda·cpu), 아직 열지 않았으면 None
            "layout_model": {"name": layout.name, "device": layout.device_in_use} if layout else None,
            "ocr_model": {"name": ocr.name, "device": ocr.device_in_use} if ocr else None,
            # Wiki로 내보낼 폴더. 준비되지 않아도 서버 상태와는 상관없다(내보내기만 막는다)
            "wiki_outbox": {"status": outbox.status(), "path": outbox.shown_path()},
        }
        return JSONResponse(body, status_code=200 if writable else 503)

    app.include_router(build_documents_router(DocumentService(store, db_path, upload_limits, parsing), parsing))
    app.include_router(build_retrieval_router(SearchService(db_path)))
    keys = IdempotencyStore(db_path)
    anchors = AnchorService(db_path, store)
    app.include_router(build_reading_router(anchors, keys))
    app.include_router(build_annotations_router(AnnotationService(db_path, anchors), keys))
    app.include_router(build_pdf_export_router(PdfExportService(db_path, store)))
    preferences = PreferenceService(db_path)
    app.include_router(build_preferences_router(preferences))
    contexts = ContextService(db_path, anchors, preferences)
    app.include_router(build_context_router(contexts, keys))
    answers = AnswerService(db_path)
    app.include_router(build_answers_router(answers))
    app.include_router(build_evidence_bundles_router(EvidenceBundleService(db_path, anchors, answers, outbox), keys))
    app.include_router(build_threads_router(ThreadService(db_path)))
    app.include_router(build_translation_router(TranslationService(db_path)))
    app.include_router(build_projects_router(ProjectService(db_path), keys))
    app.include_router(build_paper_cards_router(CardService(db_path)))
    app.include_router(build_artifacts_router(ArtifactStore(data_dir / "artifacts", settings.artifacts.shown_dir), answers))

    # API 라우트를 먼저 등록해야 정적 파일 mount가 /api 경로를 가리지 않는다.
    if web_dist_dir := settings.app.web_dist_dir:
        index_html = web_dist_dir / "index.html"

        # 버전 고정 링크(IMPL §4.3)와 답변 화면(U6)을 직접 열거나 새로고침해도 웹앱을 돌려준다. 화면 선택은 웹앱이 한다.
        # index.html은 매번 다시 확인하게 한다(다시 빌드한 뒤 새로고침해도 옛 웹앱이 남지 않게). assets는 이름에 해시가 있다.
        def index_page() -> FileResponse:
            return FileResponse(index_html, headers={"Cache-Control": "no-cache"})

        app.get("/", include_in_schema=False)(index_page)
        app.get("/answers", include_in_schema=False)(index_page)
        app.get("/bundles", include_in_schema=False)(index_page)
        app.get("/projects", include_in_schema=False)(index_page)

        @app.get("/projects/{project_id}", include_in_schema=False)
        def project_page(project_id: str) -> FileResponse:
            return index_page()

        @app.get("/reader/{path:path}", include_in_schema=False)
        def reader_page(path: str) -> FileResponse:
            return index_page()

        install_swagger_ui(app)

        # StaticFiles는 mimetypes로 형식을 정하는데, Windows에서는 레지스트리 값이 기본값을 덮어쓴다. 스크립트가 JS가 아니면
        # 브라우저가 module(웹앱, PDF.js worker .mjs)을 거부해 PDF가 열리지 않는다(2026-10-05 GitHub Actions Windows E2E).
        mimetypes.add_type("text/javascript", ".js")
        mimetypes.add_type("text/javascript", ".mjs")
        app.mount("/", StaticFiles(directory=web_dist_dir, html=True), name="web")
    return app


def _can_write(directory: Path) -> bool:
    # Windows에서는 os.access가 디렉터리 쓰기 가능 여부를 신뢰성 있게 알려 주지 않는다.
    try:
        with tempfile.TemporaryFile(dir=directory):
            return True
    except OSError:
        return False
