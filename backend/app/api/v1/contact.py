"""Public endpoint for the guest site's contact form.

The form was designed in Framer, whose form service only accepts posts from
sites hosted on Framer, so the self-hosted guest site sends messages here
instead. Staff read them in the admin dashboard (GET /api/admin/messages).
"""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.models.models import ContactMessage
from app.schemas.contact import ContactMessageCreate

router = APIRouter(prefix="/contact", tags=["contact"])


@router.post("/", status_code=201)
async def send_contact_message(body: ContactMessageCreate, db: AsyncSession = Depends(get_db)) -> dict:
    message = ContactMessage(name=body.name, email=str(body.email), phone=body.phone, message=body.message)
    db.add(message)
    await db.commit()
    return {"ok": True}
