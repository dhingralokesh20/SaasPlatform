import { AuthMiddleware } from "../middleware/auth.middleware";
import { validate } from "../middleware/validate.middleware";
import { checkUserSchema } from "../validations/user.validation";

const UserRoutes = {
  basePath: "/user",
  routes: {
    current: {
      method: "get",
      handler: "getCurrentUser",
      middleware: [AuthMiddleware],
    },
    check: {
      method: "post",
      handler: "checkUser",
      middleware: [validate(checkUserSchema)],
    },
  },
};

export default UserRoutes;
