class AiDomainError(Exception):
    def __init__(self, code: str, message: str, *, status_code: int = 400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def require_history_revision(actual: int, expected: int | None) -> None:
    if expected is not None and actual != expected:
        raise AiDomainError("AI_CONVERSATION_CHANGED", "Conversation history has changed. Reload it before retrying.", status_code=409)
