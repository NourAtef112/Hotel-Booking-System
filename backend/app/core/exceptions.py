class BookingOverlapError(Exception):
    error_code = "BOOKING_OVERLAP"
    status_code = 409

    def __init__(self, message: str = "This room is not available for the selected dates."):
        self.message = message
        super().__init__(message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class RoomNotFoundError(Exception):
    error_code = "ROOM_NOT_FOUND"
    status_code = 404

    def __init__(self, room_id=None):
        self.message = f"Room {room_id} was not found." if room_id else "Room not found."
        super().__init__(self.message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class IllegalStateTransitionError(Exception):
    error_code = "ILLEGAL_STATE_TRANSITION"
    status_code = 422

    def __init__(self, from_status: str = "", to_status: str = ""):
        self.message = (
            f"A booking cannot move from '{from_status}' to '{to_status}'."
        )
        super().__init__(self.message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class DuplicateEmailError(Exception):
    error_code = "DUPLICATE_EMAIL"
    status_code = 409

    def __init__(self, email: str = ""):
        self.message = f"Email '{email}' is already registered"
        super().__init__(self.message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class AuthenticationError(Exception):
    error_code = "AUTHENTICATION_FAILED"
    status_code = 401

    def __init__(self, message: str = "Invalid credentials"):
        self.message = message
        super().__init__(message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class InvalidTokenError(Exception):
    error_code = "INVALID_TOKEN"
    status_code = 401

    def __init__(self, message: str = "Could not validate credentials"):
        self.message = message
        super().__init__(message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class TooManyAttemptsError(Exception):
    error_code = "TOO_MANY_ATTEMPTS"
    status_code = 429

    def __init__(self, retry_after: int, reason: str = "Too many wrong passwords."):
        self.retry_after = retry_after  # seconds
        self.message = f"{reason} Try again in {(retry_after + 59) // 60} min."
        super().__init__(self.message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}


class EmailConflictError(Exception):
    error_code = "EMAIL_CONFLICT"
    status_code = 409

    def __init__(self, email: str = ""):
        self.message = f"Email '{email}' is already taken by another account"
        super().__init__(self.message)

    def to_dict(self) -> dict:
        return {"error_code": self.error_code, "message": self.message}
