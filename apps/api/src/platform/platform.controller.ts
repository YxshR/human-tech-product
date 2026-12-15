import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequirePermission } from '../auth/decorators';
import { uuidParam } from '../common/params';
import { AuditViewerService } from './audit-viewer.service';
import { NotificationsService } from './notifications.service';
import { NotificationAdminService } from './notification-admin.service';
import { ExportRequestsService } from './export-requests.service';
import { ReportsService } from './reports.service';

@Controller()
export class PlatformController {
  constructor(
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(AuditViewerService) private readonly auditViewer: AuditViewerService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(ExportRequestsService) private readonly exportRequests: ExportRequestsService,
    @Inject(NotificationAdminService) private readonly notifyAdmin: NotificationAdminService,
  ) {}

  // ---- notifications (everyone, own only) ----
  @Get('me/notifications') @RequirePermission('profile.read_own')
  async list(@Req() req: Request, @Query() query: unknown) {
    const r = await this.notifications.list(req.auth!, query);
    return { data: r.data, unread: r.unread, page: { nextCursor: r.nextCursor, limit: r.data.length } };
  }
  @Post('me/notifications/read-all') @HttpCode(200) @RequirePermission('profile.read_own')
  async readAll(@Req() req: Request) { return { data: await this.notifications.markAllRead(req.auth!) }; }
  @Post('me/notifications/:id/read') @HttpCode(200) @RequirePermission('profile.read_own')
  async read(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.notifications.markRead(req.auth!, id) }; }
  @Get('me/notification-preferences') @RequirePermission('profile.read_own')
  async prefs(@Req() req: Request) { return { data: await this.notifications.preferences(req.auth!) }; }
  @Put('me/notification-preferences/:key') @RequirePermission('profile.read_own')
  async setPref(@Req() req: Request, @Param('key') key: string, @Body() body: unknown) { return { data: await this.notifications.setPreference(req.auth!, key, body) }; }

  // ---- notifications an administrator writes ----
  @Get('notification-templates') @RequirePermission('notification.manage_templates')
  async templates(@Req() req: Request) { return { data: await this.notifyAdmin.templates(req.auth!) }; }
  @Put('notification-templates/events/:key') @RequirePermission('notification.manage_templates')
  async setEventTemplate(@Req() req: Request, @Param('key') key: string, @Body() body: unknown) { return { data: await this.notifyAdmin.setEventTemplate(req.auth!, key, body) }; }
  @Post('notification-templates') @HttpCode(201) @RequirePermission('notification.manage_templates')
  async saveMessage(@Req() req: Request, @Body() body: unknown) { return { data: await this.notifyAdmin.saveMessage(req.auth!, body) }; }
  @Delete('notification-templates/:id') @HttpCode(204) @RequirePermission('notification.manage_templates')
  async removeTemplate(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.notifyAdmin.removeTemplate(req.auth!, id); }
  @Post('notifications/preview') @HttpCode(200) @RequirePermission('notification.manage_templates')
  async previewSend(@Req() req: Request, @Body() body: unknown) { return { data: await this.notifyAdmin.preview(req.auth!, body) }; }
  @Post('notifications/send') @HttpCode(201) @RequirePermission('notification.manage_templates')
  async sendNotice(@Req() req: Request, @Body() body: unknown) { return { data: await this.notifyAdmin.send(req.auth!, body) }; }
  @Post('notifications/sent/:id/cancel') @HttpCode(200) @RequirePermission('notification.manage_templates')
  async cancelNotice(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.notifyAdmin.cancelScheduled(req.auth!, id) }; }
  @Get('notifications/sent') @RequirePermission('notification.manage_templates')
  async sentNotices(@Req() req: Request) { return { data: await this.notifyAdmin.sent(req.auth!) }; }

  // ---- audit ----
  @Get('audit-logs') @RequirePermission('audit.read')
  async audit(@Req() req: Request, @Query() query: unknown) {
    const r = await this.auditViewer.list(req.auth!, query);
    return { data: r.data, page: { nextCursor: r.nextCursor, limit: r.data.length } };
  }

  // ---- reports & exports ----
  @Get('reports') @RequirePermission('report.read', 'candidate.read')
  async catalogue(@Req() req: Request) { return { data: this.reports.catalogue(req.auth!) }; }
  @Get('reports/:key') @RequirePermission('report.read', 'candidate.read')
  async report(@Req() req: Request, @Res() res: Response, @Param('key') key: string, @Query() query: unknown) {
    const r = await this.reports.run(req.auth!, key, query);
    if (r.csv !== undefined) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${key}.csv"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(r.csv);
    } else res.json({ data: r.result });
  }
  @Post('exports') @HttpCode(201) @RequirePermission('export.create')
  async createExport(@Req() req: Request, @Body() body: unknown) { return { data: await this.reports.createExport(req.auth!, body) }; }
  @Get('exports') @RequirePermission('export.create')
  async exports(@Req() req: Request) { return { data: await this.reports.listExports(req.auth!) }; }
  @Get('exports/:id/download-link') @RequirePermission('export.create')
  async exportLink(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.reports.exportLink(req.auth!, id) }; }

  // ---- export requests: ask, a person above decides, the requester downloads once ----
  @Post('export-requests') @HttpCode(201) @RequirePermission('candidate.export_request')
  async askExport(@Req() req: Request, @Body() body: unknown) { return { data: await this.exportRequests.create(req.auth!, body) }; }
  @Get('export-requests') @RequirePermission('candidate.export_request', 'candidate.export_approve')
  async exportRequestList(@Req() req: Request, @Query('box') box?: string) { return { data: await this.exportRequests.list(req.auth!, box === 'inbox' ? 'inbox' : 'mine') }; }
  @Post('export-requests/:id/decide') @HttpCode(200) @RequirePermission('candidate.export_approve')
  async decideExport(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.exportRequests.decide(req.auth!, id, body) }; }
  @Post('export-requests/:id/cancel') @HttpCode(200) @RequirePermission('candidate.export_request')
  async cancelExport(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.exportRequests.cancel(req.auth!, id) }; }
  @Post('export-requests/:id/download') @HttpCode(200) @RequirePermission('candidate.export_request')
  async downloadExport(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.exportRequests.download(req.auth!, id) }; }
}
