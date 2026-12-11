import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError, ProviderError } from "../core/errors";

export function apiKeyAuth(expected?: string): RequestHandler {
  return (request, response, next) => {
    if (!expected) return next();
    if (request.header("x-api-key") !== expected) {
      return response.status(401).json({ success: false, error: { code: "UNAUTHORIZED", message: "Invalid API key" } });
    }
    return next();
  };
}

export function agentId(request: Parameters<RequestHandler>[0]): string {
  return request.header("x-agent-id")?.trim() || "public";
}

export const notFound: RequestHandler = (_request, response) => {
  response.status(404).json({ success: false, error: { code: "ROUTE_NOT_FOUND", message: "Route not found" } });
};

export const errorHandler: ErrorRequestHandler = (error, request, response, _next) => {
  if (response.headersSent) return;
  if (error instanceof ZodError) {
    response.status(400).json({
      success: false,
      error: { code: "VALIDATION_ERROR", message: "Request validation failed", details: error.flatten() },
    });
    return;
  }
  if (error instanceof AppError) {
    response.status(error.statusCode).json({
      success: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details && !(error instanceof ProviderError) ? { details: error.details } : {}),
      },
    });
    return;
  }
  request.log?.error({ err: error }, "Unhandled request error");
  response.status(500).json({ success: false, error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
};
