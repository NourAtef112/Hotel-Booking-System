"""The public contact-form endpoint used by the self-hosted guest site."""
import pytest


def test_contact_message_accepted(client):
    resp = client.post(
        "/api/v1/contact/",
        json={"name": "Amira Hassan", "email": "amira@example.com", "phone": "+20 100 123 4567", "message": "Is parking available?"},
    )
    assert resp.status_code == 201
    assert resp.json() == {"ok": True}


def test_contact_phone_is_optional(client):
    resp = client.post("/api/v1/contact/", json={"name": "Amira", "email": "amira@example.com", "message": "Hello"})
    assert resp.status_code == 201


@pytest.mark.parametrize(
    "body",
    [
        {"name": "Amira", "email": "not-an-email", "message": "Hello"},
        {"name": "   ", "email": "amira@example.com", "message": "Hello"},
        {"name": "Amira", "email": "amira@example.com", "message": "   "},
        {"name": "Amira", "email": "amira@example.com", "message": "x" * 5001},
        {"name": "Amira", "email": "amira@example.com", "phone": "1" * 31, "message": "Hello"},
        {"email": "amira@example.com", "message": "Hello"},
    ],
)
def test_contact_message_rejected(client, body):
    assert client.post("/api/v1/contact/", json=body).status_code == 422
