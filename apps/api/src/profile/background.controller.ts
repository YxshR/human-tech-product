import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePermission } from '../auth/decorators';
import { uuidParam } from '../common/params';
import { BackgroundService } from './background.service';

/** Assets, education and previous employment. Each service method narrows to the records the caller may see or change. */
@Controller()
export class BackgroundController {
  constructor(@Inject(BackgroundService) private readonly svc: BackgroundService) {}

  @Get('employees/:id/professional') @RequirePermission('employee.read', 'profile.read_own')
  async professional(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.professional(req.auth!, id) }; }

  @Get('employees/:id/assets') @RequirePermission('employee.read', 'profile.read_own')
  async assets(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.listAssets(req.auth!, id) }; }
  @Post('employees/:id/assets') @HttpCode(201) @RequirePermission('asset.manage')
  async issue(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.issueAsset(req.auth!, id, body) }; }
  @Patch('assets/:id') @RequirePermission('asset.manage')
  async changeAsset(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.updateAsset(req.auth!, id, body) }; }
  @Post('assets/:id/return') @HttpCode(200) @RequirePermission('asset.manage')
  async giveBack(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.returnAsset(req.auth!, id, body) }; }
  @Post('assets/:id/acknowledge') @HttpCode(200) @RequirePermission('profile.read_own')
  async acknowledge(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.acknowledgeAsset(req.auth!, id) }; }

  @Get('employees/:id/education') @RequirePermission('employee.read', 'profile.read_own')
  async education(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.listEducation(req.auth!, id) }; }
  @Post('employees/:id/education') @HttpCode(201) @RequirePermission('employee.update', 'profile.update_own_background')
  async addEducation(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.addEducation(req.auth!, id, body) }; }
  @Delete('education/:id') @HttpCode(204) @RequirePermission('employee.update', 'profile.update_own_background')
  async removeEducation(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.svc.removeEducation(req.auth!, id); }

  @Get('employees/:id/previous-employment') @RequirePermission('employee.read', 'profile.read_own')
  async employment(@Req() req: Request, @Param('id', uuidParam) id: string) { return { data: await this.svc.listEmployment(req.auth!, id) }; }
  @Post('employees/:id/previous-employment') @HttpCode(201) @RequirePermission('employee.update', 'profile.update_own_background')
  async addEmployment(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.addEmployment(req.auth!, id, body) }; }
  @Delete('previous-employment/:id') @HttpCode(204) @RequirePermission('employee.update', 'profile.update_own_background')
  async removeEmployment(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.svc.removeEmployment(req.auth!, id); }
}
