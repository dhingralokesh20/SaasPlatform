import { Logger } from "../logger/logger";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      logger: Logger;
      user?: {
        [x: string]: string;
        userId: string;
        email: string;
        sessionId: string;
      };
      organizationMember?: {
        userId: string;
        id: string;
        organizationId: string;
        status: "ACTIVE" | "SUSPENDED" | "REMOVED";
      };
    }
  }
}

export {};
