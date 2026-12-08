"""실행 설정 계약 (IMPL §3). YAML 파일을 읽어 검증한다.

알 수 없는 키는 거부한다. 비용 경계 플래그는 v0.1에서 false만 허용하지만, 설정 값만으로
비용 경계를 보장하지는 않는다 — 의존성 감사(tests/contract)와 함께 둔다.
모델 API 키 환경변수는 읽지 않는다.
"""

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class AppSettings(_Strict):
    # `connected` 프로파일은 없다(MCP 연결 W07은 2026-10-05에 뺐다).
    mode: Literal["local", "test"] = "local"
    bind_host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    data_dir: Path
    # 빌드된 웹 정적 파일. 없으면 API만 제공하고 웹은 Vite 개발 서버가 맡는다.
    web_dist_dir: Path | None = None
    # Reader의 Claude 대화 탭이 부르는 이 PC의 Claude Code 브리지 주소 (ADR 0003). 웹이 health로 받는다.
    claude_code_url: str = "http://127.0.0.1:8001"


class LayoutSettings(_Strict):
    """문서 레이아웃 모델(documents.layout_model). 모델 파일이 없으면 규칙만으로 본문이 아닌 글을 가린다."""

    # None이면 <data_dir>/models/pp-doclayout-plus-l/inference.onnx
    model_path: Path | None = None
    # auto: CUDA를 쓸 수 있으면 GPU, 아니면 CPU
    device: Literal["auto", "cpu", "cuda"] = "auto"


class OcrSettings(_Strict):
    """글줄 인식 모델(documents.ocr_model). 모델 파일이 없으면 글꼴 정보로 읽지 못한 글자는 못 읽은 채로 둔다."""

    # None이면 <data_dir>/models/pp-ocrv6-small-rec/inference.onnx(글자 사전은 같은 폴더의 inference.yml)
    model_path: Path | None = None
    # auto: CUDA를 쓸 수 있으면 GPU, 아니면 CPU
    device: Literal["auto", "cpu", "cuda"] = "auto"


class WikiSettings(_Strict):
    """LLM Wiki로 넘기는 Evidence Bundle을 쓰는 outbox 폴더. 없거나 폴더가 없으면 내보내기만 막는다."""

    # Wiki로 내보내기는 아직 개발 중이라 기본으로 끈다(2026-11-13 사용자 결정). 끄면 화면에서 진입점을 숨기고 bundle도 쓰지 않는다
    enabled: bool = False
    outbox_path: Path | None = None


class ArtifactSettings(_Strict):
    """대화 답의 아티팩트를 링크로 열 페이지 파일(paperloom.artifacts). 서버는 <data_dir>/artifacts에 쓴다."""

    # 화면에 보일 폴더. Docker처럼 서버가 쓰는 폴더가 이 PC의 다른 폴더에 붙어 있을 때만 쓴다(경로로 풀지 않고 글자 그대로 보인다)
    shown_dir: str | None = None


class MetadataSettings(_Strict):
    """논문 정보의 서지 조회(documents.bibliography)."""

    # 비어 있는 저자·연도를 DOI는 Crossref, arXiv 번호는 arXiv에 물어 채운다(2026-11-16 사용자 결정). 밖으로는 식별자만 나간다.
    # 2026-12-08부터 인용 내보내기에 쓸 출판 정보(게재처·권·호·쪽 등)도 같은 응답에서 채운다.
    # 시험이 밖으로 나가지 않게 기본은 끄고, 실행 설정(ops/config의 docker·local·bundle)에서 켠다
    lookup: bool = False


class CostPolicy(_Strict):
    mode: Literal["plan_only"] = "plan_only"
    paid_model_calls_allowed: Literal[False] = False
    paid_fallback_allowed: Literal[False] = False
    automatic_credit_purchase_allowed: Literal[False] = False


class Settings(_Strict):
    app: AppSettings
    layout: LayoutSettings = LayoutSettings()
    ocr: OcrSettings = OcrSettings()
    wiki: WikiSettings = WikiSettings()
    artifacts: ArtifactSettings = ArtifactSettings()
    metadata: MetadataSettings = MetadataSettings()
    cost_policy: CostPolicy = CostPolicy()


def load_settings(path: Path) -> Settings:
    """설정 파일을 읽는다. 파일 안의 상대 경로는 실행 위치가 아니라 설정 파일 위치 기준이고, ~로 시작하면 사용자 폴더 기준이다."""
    settings = Settings.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")) or {})
    base = path.resolve().parent
    web_dist_dir = settings.app.web_dist_dir
    app = settings.app.model_copy(
        update={
            "data_dir": _resolve(base, settings.app.data_dir),
            "web_dist_dir": _resolve(base, web_dist_dir) if web_dist_dir else None,
        }
    )
    model_path = settings.layout.model_path
    layout = settings.layout.model_copy(update={"model_path": _resolve(base, model_path) if model_path else None})
    ocr_path = settings.ocr.model_path
    ocr = settings.ocr.model_copy(update={"model_path": _resolve(base, ocr_path) if ocr_path else None})
    outbox_path = settings.wiki.outbox_path
    wiki = settings.wiki.model_copy(update={"outbox_path": _resolve(base, outbox_path) if outbox_path else None})
    return settings.model_copy(update={"app": app, "layout": layout, "ocr": ocr, "wiki": wiki})


def _resolve(base: Path, path: Path) -> Path:
    path = path.expanduser()  # Windows 압축본의 데이터 폴더(~/.paperloom/data, ops/config/bundle.yaml)
    return path if path.is_absolute() else (base / path).resolve()
