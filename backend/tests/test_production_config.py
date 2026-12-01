"""Tests for staging/production configuration and static frontend serving."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import configure_static_frontend


def test_settings_environment_and_cors_separation(monkeypatch, tmp_path):
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    (dist_dir / "index.html").write_text("<html><body>Prod</body></html>", encoding="utf-8")

    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("SERVE_STATIC_FRONTEND", "true")
    monkeypatch.setenv("FRONTEND_DIST_DIR", str(dist_dir))
    monkeypatch.setenv("FRONTEND_URL", "https://app.example.com")
    monkeypatch.setenv("CORS_ORIGINS", "https://admin.example.com, https://app.example.com")

    cfg = Settings(_env_file=None)
    assert cfg.ENVIRONMENT == "production"
    assert cfg.SERVE_STATIC_FRONTEND is True
    assert cfg.get_frontend_dist_path() == dist_dir
    assert cfg.get_cors_origins() == [
        "https://app.example.com",
        "https://admin.example.com",
    ]


def test_configure_static_frontend_serves_index_assets_and_spa_routes(tmp_path):
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>Trip App</body></html>", encoding="utf-8")
    (assets_dir / "main.js").write_text("console.log('ok');", encoding="utf-8")

    test_app = FastAPI()

    @test_app.get("/health")
    def health():
        return {"status": "ok", "environment": "production"}

    configure_static_frontend(test_app, dist_dir)

    with TestClient(test_app) as client:
        root_resp = client.get("/")
        assert root_resp.status_code == 200
        assert "Trip App" in root_resp.text

        asset_resp = client.get("/assets/main.js")
        assert asset_resp.status_code == 200
        assert "console.log('ok');" in asset_resp.text

        spa_resp = client.get("/trips/42")
        assert spa_resp.status_code == 200
        assert "Trip App" in spa_resp.text

        health_resp = client.get("/health")
        assert health_resp.status_code == 200
        assert health_resp.json() == {"status": "ok", "environment": "production"}


def test_production_and_staging_docker_configs_have_no_reload():
    repo_root = Path(__file__).resolve().parent.parent.parent
    prod_dockerfile = (repo_root / "backend" / "Dockerfile.prod").read_text(encoding="utf-8")
    prod_compose = (repo_root / "docker-compose.prod.yml").read_text(encoding="utf-8")
    staging_compose = (repo_root / "docker-compose.staging.yml").read_text(encoding="utf-8")

    assert "--reload" not in prod_dockerfile
    assert "SERVE_STATIC_FRONTEND=true" in prod_dockerfile
    assert "--reload" not in prod_compose
    assert "--reload" not in staging_compose
