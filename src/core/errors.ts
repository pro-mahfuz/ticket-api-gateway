export class AppError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 500,
    public readonly code = "INTERNAL_ERROR",
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, code = "NOT_FOUND") { super(message, 404, code); }
}

export class ProviderError extends AppError {
  constructor(message: string, statusCode = 502, details?: unknown) {
    super(message, statusCode, "SABRE_ERROR", details);
  }
}
