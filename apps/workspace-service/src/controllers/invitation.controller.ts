import { Request, Response } from "express";
import { HttpSuccessStatusCode } from "../errors/SuccessConfig";
import { InvitationService } from "../services/invitation.service";

const invitationService = new InvitationService();

export class InvitationController {
  async createInvitations(
    req: Request<{ organizationId: string }>,
    res: Response,
  ) {
    const { organizationId } = req.params;
    const { emails } = req.body;

    const invitations = await invitationService.createInvitations({
      organizationId,
      emails,
      invitedBy: req?.organizationMember!.id,
      invitedByEmail: req.user!.email,
    });

    return res.status(HttpSuccessStatusCode.CREATED).json({
      success: true,
      data: invitations,
    });
  }

  async getInvitationContext(
    req: Request<unknown, unknown, unknown, { token: string }>,
    res: Response,
  ) {
    const { token } = req.query;

    const context = await invitationService.getInvitationContext({
      token,
      user: req.user ? { email: req.user.email } : undefined,
    });

    return res.status(HttpSuccessStatusCode.SUCCESS).json({
      success: true,
      data: context,
    });
  }
  async acceptInvitation(
    req: Request<unknown, unknown, { token: string }>,
    res: Response,
  ) {
    const { token } = req.body;

    const result = await invitationService.acceptInvitation({
      token,
      userId: req.user!.userId,
      userEmail: req.user!.email,
    });

    return res.status(HttpSuccessStatusCode.SUCCESS).json({
      success: true,
      data: result,
    });
  }
}
