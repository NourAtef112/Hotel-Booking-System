"""
mailer.py — Send one plain-text e-mail through the server in the SMTP_* settings.

E-mail is off until SMTP_HOST and SMTP_FROM are set. smtplib blocks, so it runs in a thread.
"""

from __future__ import annotations

import asyncio
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from app.core.config import settings

TIMEOUT = 15  # seconds


class MailError(Exception):
    """The message was not accepted; str() is safe to show to staff."""


def ready() -> bool:
    return bool(settings.SMTP_HOST and settings.SMTP_FROM)


def _send(to: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.SMTP_FROM, to, subject
    msg["Date"], msg["Message-ID"] = formatdate(), make_msgid()
    msg.set_content(body)
    tls = ssl.create_default_context()
    mode = settings.SMTP_SECURITY.lower()
    if mode == "ssl":
        server = smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=TIMEOUT, context=tls)
    else:
        server = smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=TIMEOUT)
    with server:
        if mode == "starttls":
            server.starttls(context=tls)
        if settings.SMTP_USER:
            server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        server.send_message(msg)


async def send(to: str, subject: str, body: str) -> None:
    try:
        await asyncio.to_thread(_send, to, subject, body)
    except smtplib.SMTPAuthenticationError as exc:
        raise MailError("The mail server refused our user name or password.") from exc
    except smtplib.SMTPRecipientsRefused as exc:
        raise MailError("The mail server refused this address.") from exc
    except (smtplib.SMTPException, OSError, ValueError) as exc:
        raise MailError("The mail server could not be reached or refused the message.") from exc
