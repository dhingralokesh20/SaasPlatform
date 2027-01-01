import { Request, Response } from "express";
import { HttpSuccessStatusCode } from "../errors/SuccessConfig";
import { InvitationService } from "../services/invitation.service";
import { InvitationStatusFilter } from "../repositories/invitation.repository";

const invitationService = new InvitationService();

type InvitationParams = { organizationId: string; invitationId: string };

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
      invitedByUserId: req.user!.userId,
      invitedByEmail: req.user!.email,
    });

    return res.status(HttpSuccessStatusCode.CREATED).json({
      success: true,
      data: invitations,
    });
  }

  async listInvitations(
    req: Request<
      { organizationId: string },
      unknown,
      unknown,
      { status?: InvitationStatusFilter; limit: number; offset: number }
    >,
    res: Response,
  ) {
    const result = await invitationService.listInvitations({
      organizationId: req.params.organizationId,
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
    });

    return res.status(HttpSuccessStatusCode.SUCCESS).json({
      success: true,
      data: result,
    });
  }

  async revokeInvitation(req: Request<InvitationParams>, res: Response) {
    const invitation = await invitationService.revokeInvitation({
      organizationId: req.params.organizationId,
      invitationId: req.params.invitationId,
      actor: {
        membershipId: req.organizationMember!.id,
        userId: req.user!.userId,
      },
    });

    return res.status(HttpSuccessStatusCode.SUCCESS).json({
      success: true,
      data: invitation,
    });
  }

  async resendInvitation(req: Request<InvitationParams>, res: Response) {
    const invitation = await invitationService.resendInvitation({
      organizationId: req.params.organizationId,
      invitationId: req.params.invitationId,
      actor: {
        membershipId: req.organizationMember!.id,
        userId: req.user!.userId,
      },
    });

    return res.status(HttpSuccessStatusCode.SUCCESS).json({
      success: true,
      data: invitation,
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
