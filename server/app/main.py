"""도담도담 API 앱. 보안 헤더·본문 상한·Origin 검사·고정 오류 응답을 최외곽 한 곳에서 적용한다 (app_factory 축약)."""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import routes_auth, routes_content, routes_photoguard
from app.auth import AppError
from app.config import get_settings
from app.models import init_db

log = logging.getLogger("demo")
if not log.handlers:  # 앱 로그만. Uvicorn access log는 끈다(쿼리스트링 기록 방지)
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(_h)
    log.setLevel(logging.INFO)
    log.propagate = False

MAX_BODY_BYTES = 64 * 1024  # JSON 요청 실제 수신 바이트 상한
MAX_CALLBACK_BYTES = 12 * 1024 * 1024  # 콜백 multipart만 (사진 ≤10MiB + 부가)
CALLBACK_PATH = "/api/photoguard/callback"
TRACE_PATH = "/api/photoguard/trace"
MAX_TRACE_BYTES = 10 * 1024 * 1024  # 게이트웨이 trace 상한과 같다
UNSAFE = {"POST", "PUT", "DELETE", "PATCH"}
SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"cache-control", b"no-store, private"),
    (b"cross-origin-resource-policy", b"same-origin"),
)
_HEADER_NAMES = frozenset(n for n, _ in SECURITY_HEADERS)
_GENERIC = "요청을 처리할 수 없어요."


def _json(status: int, code: str, message: str = _GENERIC) -> JSONResponse:
    return JSONResponse({"code": code, "message": message}, status_code=status)


class SecurityMiddleware:
    """최외곽 ASGI 미들웨어: 모든 응답에 보안 헤더, 실제 수신 바이트 제한, 상태 변경 요청의 Origin 검사, 고정 500."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path, method = scope["path"], scope["method"]
        headers = {k: v for k, v in scope.get("headers", ())}
        limit = {CALLBACK_PATH: MAX_CALLBACK_BYTES, TRACE_PATH: MAX_TRACE_BYTES}.get(path, MAX_BODY_BYTES)
        received = 0
        started = False

        async def send_with_headers(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                kept = [h for h in message.get("headers", []) if h[0].lower() not in _HEADER_NAMES]
                message["headers"] = [*kept, *SECURITY_HEADERS]
            await send(message)

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise StarletteHTTPException(status_code=413)
            return message

        # Origin 검사 (시큐어코딩가이드 CSRF): 브라우저의 상태 변경 요청은 허용 오리진에서만.
        # 콜백은 서버 간 호출이라 제외
        if method in UNSAFE and path != CALLBACK_PATH:
            origin = headers.get(b"origin", b"").decode("latin-1").rstrip("/")
            if origin != get_settings().allowed_origin:
                await _json(403, "FORBIDDEN", "허용되지 않은 출처예요.")(scope, receive, send_with_headers)
                return
        try:
            await self.app(scope, limited_receive, send_with_headers)
        except Exception as exc:  # noqa: BLE001 — 의도된 유일한 광역 예외 처리: 타입만 기록하고 고정 500
            log.error("unhandled path=%s error=%s", path, type(exc).__name__)
            if not started:  # 이미 응답이 시작됐으면 추가로 보내지 않는다
                await _json(500, "INTERNAL")(scope, receive, send_with_headers)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


fastapi_app = FastAPI(title="도담도담", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
for r in (routes_auth.router, routes_content.router, routes_photoguard.router):
    fastapi_app.include_router(r, prefix="/api")


@fastapi_app.exception_handler(AppError)
async def _app_error(_request: Request, exc: AppError):
    return _json(exc.status, exc.code, exc.message)


@fastapi_app.exception_handler(RequestValidationError)
async def _validation_error(_request: Request, _exc: RequestValidationError):
    return _json(422, "INVALID_INPUT", "입력값을 확인해 주세요.")  # 입력값은 되돌려주지 않는다


@fastapi_app.exception_handler(StarletteHTTPException)
async def _http_error(_request: Request, exc: StarletteHTTPException):
    code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED", 413: "TOO_LARGE"}.get(exc.status_code, "BAD_REQUEST")
    return _json(exc.status_code, code)


@fastapi_app.exception_handler(Exception)
async def _internal_error(_request: Request, _exc: Exception):
    return _json(500, "INTERNAL")


app = SecurityMiddleware(fastapi_app)
