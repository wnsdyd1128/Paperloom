"""프로젝트 계약 (2026-11-29 사용자 요청: Claude 프로젝트처럼 서재의 논문을 묶는다). 논문은 여러 프로젝트에 들 수 있고,
프로젝트를 지워도 논문과 카드는 서재에 남는다. 지침은 프로젝트의 연구 질문·정리 기준이다.
"""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from paperloom.documents.models import PaperOut
from paperloom.paper_cards.models import PaperCardOut

MAX_NAME_CHARS = 60
MAX_INSTRUCTIONS_CHARS = 4_000
MAX_PROJECT_PAPERS = 50

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NAME_CHARS)]
Instructions = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_INSTRUCTIONS_CHARS)]


class ProjectIn(BaseModel):
    """새 프로젝트. 대소문자만 다른 이름은 같은 이름이다."""

    model_config = ConfigDict(extra="forbid")

    name: Name
    instructions: Instructions = ""


class ProjectPatch(BaseModel):
    """이름·지침 바꾸기. 적은 것만 바꾼다."""

    model_config = ConfigDict(extra="forbid")

    name: Name | None = None
    instructions: Instructions | None = None

    @model_validator(mode="after")
    def _something(self) -> "ProjectPatch":
        if self.name is None and self.instructions is None:
            raise ValueError("바꿀 이름(name)이나 지침(instructions)을 주세요.")
        return self


class ProjectPapersIn(BaseModel):
    """프로젝트에 넣을 논문. 이미 든 논문은 그대로 둔다."""

    model_config = ConfigDict(extra="forbid")

    paper_ids: list[Annotated[str, Field(min_length=1, max_length=100)]] = Field(min_length=1, max_length=MAX_PROJECT_PAPERS)


class ProjectSummary(BaseModel):
    project_id: str
    name: str
    instructions: str
    paper_count: int
    created_at: str
    updated_at: str  # 이름·지침·논문을 바꾼 때. 목록은 이것이 최근인 차례다


class ProjectPaper(BaseModel):
    paper: PaperOut
    card: PaperCardOut | None  # 논문의 지금 판본 카드. 만들지 않았으면 None
    added_at: str


class ProjectOut(ProjectSummary):
    papers: list[ProjectPaper]  # 넣은 차례


class ProjectList(BaseModel):
    projects: list[ProjectSummary]
