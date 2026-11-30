"""프로젝트 REST (2026-11-29 사용자 요청): 목록·만들기(재전송 방지 키)·조회·이름과 지침 바꾸기·지우기, 논문 넣고 빼기."""

from typing import Annotated

from fastapi import APIRouter, Header, Response

from paperloom.api.docs import IDEMPOTENCY_KEY, IDEMPOTENT, errors
from paperloom.api.errors import NOT_FOUND_MESSAGE, ApiError
from paperloom.api.idempotency import IdempotencyStore
from paperloom.projects.models import MAX_PROJECT_PAPERS, ProjectIn, ProjectList, ProjectOut, ProjectPapersIn, ProjectPatch
from paperloom.projects.service import ProjectExists, ProjectService, TooManyPapers, UnknownPapers


def build_router(service: ProjectService, keys: IdempotencyStore) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["프로젝트"])

    @router.get("/projects", summary="프로젝트 목록")
    def list_projects() -> ProjectList:
        """최근에 바꾼(이름·지침·논문) 프로젝트부터. 논문은 수만 준다."""
        return ProjectList(projects=service.summaries())

    @router.post("/projects", status_code=201, response_model=ProjectOut, summary="프로젝트 만들기", responses=errors("PROJECT_EXISTS", *IDEMPOTENT))
    def create_project(body: ProjectIn, idempotency_key: Annotated[str | None, Header(description=IDEMPOTENCY_KEY)] = None) -> Response:
        def create() -> ProjectOut:
            try:
                return service.create(body)
            except ProjectExists:
                raise _exists() from None

        return keys.respond("POST /api/v1/projects", idempotency_key, body, create)

    @router.get("/projects/{project_id}", summary="프로젝트 조회", responses=errors("NOT_FOUND"))
    def get_project(project_id: str) -> ProjectOut:
        """넣은 차례의 논문과, 논문마다 지금 판본의 카드(만들지 않았으면 null)."""
        return _found(service.get(project_id))

    @router.patch("/projects/{project_id}", summary="프로젝트 이름·지침 바꾸기", responses=errors("NOT_FOUND", "PROJECT_EXISTS"))
    def update_project(project_id: str, body: ProjectPatch) -> ProjectOut:
        try:
            return _found(service.update(project_id, body))
        except ProjectExists:
            raise _exists() from None

    @router.delete("/projects/{project_id}", status_code=204, summary="프로젝트 지우기", responses=errors("NOT_FOUND"))
    def delete_project(project_id: str) -> Response:
        """프로젝트만 지운다. 논문과 카드는 서재에 남는다."""
        if not service.delete(project_id):
            raise ApiError(404, "NOT_FOUND", NOT_FOUND_MESSAGE)
        return Response(status_code=204)

    @router.post("/projects/{project_id}/papers", summary="프로젝트에 논문 넣기", responses=errors("NOT_FOUND", "UNKNOWN_PAPER", "TOO_MANY_PAPERS"))
    def add_papers(project_id: str, body: ProjectPapersIn) -> ProjectOut:
        """이미 든 논문은 그대로 두고 나머지를 뒤에 더한다. 한 프로젝트에 50편까지이고, 한 논문을 여러 프로젝트에 넣을 수 있다."""
        try:
            return _found(service.add_papers(project_id, body.paper_ids))
        except UnknownPapers as unknown:
            raise ApiError(422, "UNKNOWN_PAPER", "서재에 없는 논문입니다.", details={"paper_ids": unknown.paper_ids}) from None
        except TooManyPapers as many:
            raise ApiError(
                422, "TOO_MANY_PAPERS", f"프로젝트에는 논문을 {MAX_PROJECT_PAPERS}편까지 넣을 수 있습니다.", details={"max": MAX_PROJECT_PAPERS, "count": many.count}
            ) from None

    @router.delete("/projects/{project_id}/papers/{paper_id}", status_code=204, summary="프로젝트에서 논문 빼기", responses=errors("NOT_FOUND"))
    def remove_paper(project_id: str, paper_id: str) -> Response:
        """서재에서는 지우지 않는다."""
        if not service.remove_paper(project_id, paper_id):
            raise ApiError(404, "NOT_FOUND", NOT_FOUND_MESSAGE)
        return Response(status_code=204)

    return router


def _found(project: ProjectOut | None) -> ProjectOut:
    if project is None:
        raise ApiError(404, "NOT_FOUND", NOT_FOUND_MESSAGE)
    return project


def _exists() -> ApiError:
    return ApiError(409, "PROJECT_EXISTS", "같은 이름의 프로젝트가 있습니다.")
