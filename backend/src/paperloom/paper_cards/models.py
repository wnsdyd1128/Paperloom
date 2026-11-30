"""논문 카드 계약 (2026-11-29 사용자 요청). 판본마다 하나다. 항목마다 짧은 글 몇 줄이고, 글 안의 [근거 n¶m]은 카드를 뽑은
packet(그 판본의 논문 본문)의 근거 번호다. 저장은 이 PC의 Claude Code 브리지가 응답을 검사한 뒤 부르고, 웹은 읽는다.
"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from paperloom.answers.models import Citation
from paperloom.translation.models import Language

# 카드 항목: 목표·문제, 기법, 데이터·지표, 주요 결과, 한계 (보일 이름은 웹 features/projects/card.ts)
CardField = Literal["goal", "method", "data", "results", "limitations"]
FIELDS: tuple[CardField, ...] = ("goal", "method", "data", "results", "limitations")
MAX_ITEMS = 5  # 항목마다 글 줄 수. 논문에서 찾지 못한 항목은 빈 목록이다
MAX_ITEM_CHARS = 600

Item = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_ITEM_CHARS)]


class CardFieldsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goal: list[Item] = Field(max_length=MAX_ITEMS)
    method: list[Item] = Field(max_length=MAX_ITEMS)
    data: list[Item] = Field(max_length=MAX_ITEMS)
    results: list[Item] = Field(max_length=MAX_ITEMS)
    limitations: list[Item] = Field(max_length=MAX_ITEMS)


class PaperCardIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    packet_id: str = Field(min_length=1, max_length=100)  # 카드를 뽑은 논문 본문 packet(이 판본, 범위 paper)
    model: str | None = Field(default=None, max_length=50)  # 카드를 만든 Claude 모델
    language: Language  # 카드 글의 언어(설정의 답 언어)
    fields: CardFieldsIn


class CardItem(BaseModel):
    text: str
    citations: list[Citation]  # 글에 쓴 근거 가운데 packet에 있는 것, 처음 나온 차례


class CardFieldsOut(BaseModel):
    goal: list[CardItem]
    method: list[CardItem]
    data: list[CardItem]
    results: list[CardItem]
    limitations: list[CardItem]


class PaperCardOut(BaseModel):
    version_id: str
    paper_id: str
    packet_id: str
    language: Language
    model: str | None
    created_at: str
    fields: CardFieldsOut
