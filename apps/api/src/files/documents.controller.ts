import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RequirePermission } from '../auth/decorators';
import { uuidParam } from '../common/params';
import { DocumentsService } from './documents.service';

@Controller()
export class DocumentsController {
  constructor(@Inject(DocumentsService) private readonly svc: DocumentsService) {}

  @Get('employees/:id/documents') @RequirePermission('document.read', 'profile.read_own')
  async list(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.list(req.auth!, id) }; }
  @Post('employees/:id/documents') @HttpCode(201) @RequirePermission('document.upload', 'document.upload_own')
  async create(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.create(req.auth!, id, body) }; }
  @Put('files/:fileId/content') @RequirePermission('document.upload', 'document.upload_own', 'task.manage_own')
  async receive(@Req() req: Request, @Param('fileId', uuidParam) fileId: string, @Headers('content-type') ct?: string) { return { data: await this.svc.receive(req.auth!, fileId, req.body, ct) }; }
  @Get('documents/:id/download-link') @RequirePermission('document.read', 'profile.read_own')
  async link(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.downloadLink(req.auth!, id) }; }
  @Get('files/:fileId/download') @RequirePermission('document.read', 'profile.read_own', 'task.manage_own', 'task.assign', 'task.manage_all')
  async download(@Req() req: Request, @Res() res: Response, @Param('fileId', uuidParam) fileId: string, @Query('exp') exp?: string, @Query('sig') sig?: string) {
    const f = await this.svc.download(req.auth!, fileId, exp, sig);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(f.data);
  }
  @Post('me/tasks/:id/attachment') @HttpCode(201) @RequirePermission('task.manage_own')
  async taskFile(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.declareTaskFile(req.auth!, id, body) }; }
  @Get('tasks/:id/attachment-link') @RequirePermission('task.manage_own', 'task.assign', 'task.manage_all')
  async taskFileLink(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.taskFileLink(req.auth!, id) }; }
  @Post('documents/:id/verify') @HttpCode(200) @RequirePermission('employee.update')
  async verify(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.verify(req.auth!, id) }; }
  @Post('documents/:id/reject') @HttpCode(200) @RequirePermission('employee.update')
  async reject(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.reject(req.auth!, id, body) }; }
  @Delete('documents/:id') @HttpCode(204) @RequirePermission('document.delete')
  async remove(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.svc.remove(req.auth!, id); }
}
