"""논문 카드 REST (2026-11-29 사용자 요청). 저장은 이 PC의 Claude Code 브리지가 응답을 검사한 뒤 부르고, 웹은 읽는다."""

from fastapi import APIRouter

from paperloom.api.docs import errors
from paperloom.api.errors import NOT_FOUND_MESSAGE, ApiError
from paperloom.paper_cards.models import PaperCardIn, PaperCardOut
from paperloom.paper_cards.service import CardService, InvalidCard, VersionNotFound


def build_router(service: CardService) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["프로젝트"])

    @router.get("/versions/{version_id}/card", summary="논문 카드 조회", responses=errors("NOT_FOUND", "NO_CARD"))
    def get_card(version_id: str) -> PaperCardOut:
        """판본마다 카드 하나. 항목 글 안의 `[근거 n¶m]`은 카드를 뽑은 문맥(`packet_id`)의 근거 번호다."""
        found = _call(lambda: service.get(version_id))
        if found is None:
            raise ApiError(404, "NO_CARD", "이 논문의 카드를 아직 만들지 않았습니다.")
        return found

    @router.put("/versions/{version_id}/card", summary="논문 카드 저장", responses=errors("NOT_FOUND", "INVALID_CARD"))
    def put_card(version_id: str, body: PaperCardIn) -> PaperCardOut:
        """이 PC의 Claude Code 브리지가 응답을 검사한 뒤 부른다. 판본에 카드가 있으면 바꾼다.
        `packet_id`는 이 판본의 논문 본문 문맥(범위 `paper`)이어야 한다."""
        return _call(lambda: service.put(version_id, body))

    return router


def _call(action):
    try:
        return action()
    except VersionNotFound:
        raise ApiError(404, "NOT_FOUND", NOT_FOUND_MESSAGE) from None
    except InvalidCard as invalid:
        raise ApiError(422, "INVALID_CARD", invalid.message, details=invalid.details) from None
