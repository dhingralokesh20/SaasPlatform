import { z } from "zod";

export const checkUserSchema = z.object({
  email: z.email(),
});