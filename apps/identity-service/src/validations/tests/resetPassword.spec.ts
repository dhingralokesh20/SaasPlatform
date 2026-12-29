import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import AuthRoutes from "../../routes/auth.route";

vi.mock("../../middleware/sessionMiddleware", () => ({ SessionMiddleware: vi.fn() }));

const [validateReset] = AuthRoutes.routes.password.reset.middleware;

describe("POST /auth/password/reset", () => {
  it.each(["a", "ValidPass123!"])("accepts %j unchanged", (password) => {
    const req = { body: { token: "test-token", password } } as Request;
    const next = vi.fn();

    validateReset(req, {} as Response, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.body).toEqual({ token: "test-token", password });
  });

  it.each(["", undefined, null, 123])("rejects password %j", (password) => {
    const req = { body: { token: "test-token", password } } as Request;
    const next = vi.fn();

    validateReset(req, {} as Response, next);

    expect(next).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        data: { password: expect.any(Array) },
      }),
    );
  });
});
