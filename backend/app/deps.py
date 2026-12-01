from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from . import models
from .db import get_db
from .security import decode_token

STAFF_PAGES = frozenset({"dashboard", "orders", "products", "reports", "users", "broadcast", "settings", "support", "activity"})
LEGACY_STAFF_PAGES = frozenset({"dashboard", "orders", "products", "reports", "broadcast", "settings", "support"})


def has_page(user: models.Account, page: str) -> bool:
    if user.role in ("admin", "owner"):
        return True
    return user.role == "staff" and page in (user.page_access if user.page_access is not None else LEGACY_STAFF_PAGES)


def valid_page_access(pages: list[str] | None) -> list[str] | None:
    if pages is None:
        return None
    if len(pages) != len(set(pages)) or not set(pages) <= STAFF_PAGES:
        raise HTTPException(422, "Invalid page access selection")
    return pages


def _staff_page(path: str) -> tuple[str, ...]:
    if path.startswith("/api/admin/stats"):
        return ("dashboard",)
    if path.startswith("/api/admin/reports/"):
        return ("reports",)
    if path.startswith("/api/admin/customers"):
        return ("orders", "users")
    if path.startswith("/api/admin/orders") or path.startswith("/api/orders") or path == "/api/riders":
        return ("orders",)
    if path.startswith("/api/admin/announcements"):
        return ("broadcast",)
    if path.startswith("/api/products"):
        return ("products",)
    if path.startswith("/api/rates/") or path == "/api/settings":
        return ("settings",)
    if path.startswith("/api/support/threads") or path.startswith("/api/support/messages"):
        return ("support",)
    return ()


def current_user(request: Request, db: Session = Depends(get_db)) -> models.Account:
    auth = request.headers.get("authorization", "")
    uid = decode_token(auth[7:], "access") if auth.lower().startswith("bearer ") else None
    user = db.get(models.Account, uid) if uid else None
    if not user or not user.is_active:
        raise HTTPException(401, "Not authenticated")
    return user


def require_roles(*roles: str):
    def dep(user: models.Account = Depends(current_user)) -> models.Account:
        if user.role not in roles:
            raise HTTPException(403, "Insufficient permissions")
        return user

    return dep


def staff_up(request: Request, user: models.Account = Depends(current_user)) -> models.Account:
    if user.role in ("admin", "owner"):
        return user
    if user.role != "staff" or not any(has_page(user, page) for page in _staff_page(request.url.path)):
        raise HTTPException(403, "Insufficient permissions")
    return user


def owner_up(request: Request, user: models.Account = Depends(current_user)) -> models.Account:
    if user.role in ("admin", "owner"):
        return user
    page = "activity" if request.url.path == "/api/admin/activity" else "users" if request.url.path.startswith(("/api/admin/team", "/api/admin/users")) else ""
    if not page or not has_page(user, page):
        raise HTTPException(403, "Insufficient permissions")
    return user
