import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.database import Base


def test_fastapi_startup_does_not_create_database_tables(monkeypatch):
    from app.main import app

    def fail_if_create_all_called(*args, **kwargs):
        raise AssertionError("FastAPI startup must not create database tables")

    monkeypatch.setattr(Base.metadata, "create_all", fail_if_create_all_called)

    with TestClient(app) as client:
        response = client.get("/")

    assert response.status_code == 200
    assert response.json()["message"] == "Trip Management System API"


@pytest.mark.parametrize("secret", [None, "", "short-secret"])
def test_settings_require_a_strong_secret_key(monkeypatch, secret):
    if secret is None:
        monkeypatch.delenv("SECRET_KEY", raising=False)
    else:
        monkeypatch.setenv("SECRET_KEY", secret)

    with pytest.raises(ValidationError) as exc:
        Settings(_env_file=None)

    assert any(error["loc"] == ("SECRET_KEY",) for error in exc.value.errors())
