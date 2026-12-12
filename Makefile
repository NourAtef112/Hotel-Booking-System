.PHONY: up down build logs shell migrate seed test test-db health

up:
	docker compose up -d

down:
	docker compose down

build:
	docker compose build --no-cache

logs:
	docker compose logs -f

shell:
	docker compose exec backend bash

migrate:
	docker compose exec backend alembic upgrade head

seed:
	docker compose exec backend python seed.py

test:
	docker compose exec backend pytest tests/ -v

# Real-Postgres tests (backend/tests/db). Runs on the host against the compose
# db service; the *_test database is dropped and recreated on every run.
TEST_DATABASE_URL ?= postgresql+asyncpg://postgres:postgres@localhost:5555/university_housing_test
test-db:
	docker compose up -d --wait db
	cd backend && TEST_DATABASE_URL=$(TEST_DATABASE_URL) python -m pytest -m db

health:
	curl -s http://localhost:8000/health | python -m json.tool
