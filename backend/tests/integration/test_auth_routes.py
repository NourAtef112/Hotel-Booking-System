"""
Integration tests for /auth/register and /auth/login.
TestClient → real FastAPI routes → real AuthService → in-memory user store.
No real database — user_repository is monkeypatched via conftest.
"""

from __future__ import annotations

import pytest


# ── /auth/register ────────────────────────────────────────────────────────────

def test_register_guest_successfully(client):
    resp = client.post("/api/v1/auth/register", json={
        "name": "Yassin Mahmoud",
        "email": "yassin@ejust.edu.eg",
        "password": "password123",
    })
    assert resp.status_code == 201
    body = resp.json()
    assert "access_token" in body
    assert body["token_type"] == "bearer"
    assert body["user"]["email"] == "yassin@ejust.edu.eg"


def test_register_duplicate_email_returns_409(client):
    payload = {"name": "Alice", "email": "dup@ejust.edu.eg", "password": "password123"}
    first = client.post("/api/v1/auth/register", json=payload)
    assert first.status_code == 201

    second = client.post("/api/v1/auth/register", json=payload)
    assert second.status_code == 409


def test_register_missing_fields_returns_422(client):
    resp = client.post("/api/v1/auth/register", json={})
    assert resp.status_code == 422


# ── /auth/login ───────────────────────────────────────────────────────────────

def test_login_with_valid_credentials_returns_token(client):
    client.post("/api/v1/auth/register", json={
        "name": "Bob", "email": "bob@ejust.edu.eg", "password": "mypassword1",
    })
    resp = client.post("/api/v1/auth/login", json={
        "email": "bob@ejust.edu.eg", "password": "mypassword1",
    })
    assert resp.status_code == 200
    assert "access_token" in resp.json()


def test_login_with_wrong_password_returns_401(client):
    client.post("/api/v1/auth/register", json={
        "name": "Carol", "email": "carol@ejust.edu.eg", "password": "rightpassword",
    })
    resp = client.post("/api/v1/auth/login", json={
        "email": "carol@ejust.edu.eg", "password": "wrongpassword",
    })
    assert resp.status_code == 401


def test_login_with_nonexistent_email_returns_401(client):
    resp = client.post("/api/v1/auth/login", json={
        "email": "ghost@ejust.edu.eg", "password": "anypassword",
    })
    assert resp.status_code == 401


# ── Protected route auth guards ───────────────────────────────────────────────

def test_protected_route_without_token_returns_401(client):
    # Room listing is public by design; /bookings/me requires a login.
    resp = client.get("/api/v1/bookings/me")
    assert resp.status_code == 401


def test_protected_route_with_invalid_token_returns_401(client):
    resp = client.get("/api/v1/bookings/me", headers={"Authorization": "Bearer invalidtoken"})
    assert resp.status_code == 401


# ── /auth/logout ──────────────────────────────────────────────────────────────

def test_logout_returns_success(client, auth_headers):
    resp = client.post("/api/v1/auth/logout", headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["message"] == "Logged out successfully"


def test_logout_invalidates_token(client, auth_headers):
    client.post("/api/v1/auth/logout", headers=auth_headers)
    resp = client.patch("/api/v1/auth/me", json={}, headers=auth_headers)
    assert resp.status_code == 401


def test_logout_without_token_returns_401(client):
    resp = client.post("/api/v1/auth/logout")
    assert resp.status_code == 401


# ── No self-service password reset ────────────────────────────────────────────

def test_no_route_hands_out_password_reset_codes(client):
    """It used to return the code to anyone who knew an e-mail address."""
    for path in ("forgot-password", "reset-password"):
        assert client.post(f"/api/v1/auth/{path}", json={"email": "dina@ejust.edu.eg"}).status_code == 404


# ── /auth/me (PATCH) ──────────────────────────────────────────────────────────

def test_update_full_name(client, auth_headers):
    resp = client.patch("/api/v1/auth/me", json={"full_name": "Updated Name"}, headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["full_name"] == "Updated Name"


def test_update_email_to_available_address(client, auth_headers):
    resp = client.patch("/api/v1/auth/me", json={"email": "newemail@ejust.edu.eg"}, headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json()["email"] == "newemail@ejust.edu.eg"


def test_update_email_to_taken_address_returns_409(client, auth_headers):
    client.post("/api/v1/auth/register", json={
        "name": "Gamila", "email": "gamila@ejust.edu.eg", "password": "password123",
    })
    resp = client.patch("/api/v1/auth/me", json={"email": "gamila@ejust.edu.eg"}, headers=auth_headers)
    assert resp.status_code == 409
    assert resp.json()["detail"]["error_code"] == "EMAIL_CONFLICT"


def test_update_password_with_correct_current_password(client, auth_headers):
    resp = client.patch("/api/v1/auth/me", json={
        "password": "newpassword1", "current_password": "password123",
    }, headers=auth_headers)
    assert resp.status_code == 200


def test_update_password_with_wrong_current_password_returns_401(client, auth_headers):
    resp = client.patch("/api/v1/auth/me", json={
        "password": "newpassword1", "current_password": "wrongcurrent",
    }, headers=auth_headers)
    assert resp.status_code == 401


def test_update_profile_requires_authentication(client):
    resp = client.patch("/api/v1/auth/me", json={"full_name": "Hacker"})
    assert resp.status_code == 401


def test_update_profile_with_empty_body_returns_current_user(client, auth_headers):
    resp = client.patch("/api/v1/auth/me", json={}, headers=auth_headers)
    assert resp.status_code == 200
    assert "email" in resp.json()
