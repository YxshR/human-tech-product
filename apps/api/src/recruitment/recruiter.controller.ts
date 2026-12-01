import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePermission } from '../auth/decorators';
import { uuidParam } from '../common/params';
import { scheduleInterviewFor } from '@humantech/contracts';
import { RecruiterService } from './recruiter.service';

@Controller()
export class RecruiterController {
  constructor(@Inject(RecruiterService) private readonly svc: RecruiterService) {}

  @Get('recruiters') @RequirePermission('candidate.read', 'recruiter.read_performance', 'recruiter.manage_performance')
  async recruiters(@Req() req: Request) { return { data: await this.svc.recruiters(req.auth!) }; }

  // interviews
  @Get('interviews') @RequirePermission('candidate.read')
  async interviews(@Req() req: Request, @Query() query: unknown) { return { data: await this.svc.listInterviews(req.auth!, query) }; }
  @Post('candidates/:id/interviews') @HttpCode(201) @RequirePermission('candidate.update')
  async schedule(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.scheduleInterview(req.auth!, id, body) }; }
  @Post('interviews') @HttpCode(201) @RequirePermission('candidate.update')
  async scheduleFor(@Req() req: Request, @Body() body: unknown) {
    const { candidateId, ...rest } = scheduleInterviewFor.parse(body);
    return { data: await this.svc.scheduleInterview(req.auth!, candidateId, rest) };
  }
  @Patch('interviews/:id') @RequirePermission('candidate.update')
  async updateInterview(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.updateInterview(req.auth!, id, body) }; }

  // placements and performance
  @Get('placements') @RequirePermission('candidate.read')
  async placements(@Req() req: Request, @Query('mine') mine?: string, @Query('from') from?: string, @Query('to') to?: string) { return { data: await this.svc.placements(req.auth!, { mine, from, to }) }; }
  @Get('recruiter-performance') @RequirePermission('candidate.read', 'recruiter.read_performance', 'recruiter.manage_performance')
  async performance(@Req() req: Request, @Query() query: unknown) { return { data: await this.svc.performance(req.auth!, query) }; }

  // targets and earnings (a recruiter reads their own; changing them needs recruiter.manage_performance)
  @Get('recruiter-targets') @RequirePermission('candidate.read', 'recruiter.read_performance', 'recruiter.manage_performance')
  async targets(@Req() req: Request, @Query('userId') userId?: string, @Query('year') year?: string) { return { data: await this.svc.listTargets(req.auth!, { userId, year }) }; }
  @Put('recruiter-targets') @RequirePermission('recruiter.manage_performance')
  async setTarget(@Req() req: Request, @Body() body: unknown) { return { data: await this.svc.setTarget(req.auth!, body) }; }
  @Get('recruiter-earnings') @RequirePermission('candidate.read', 'recruiter.read_performance', 'recruiter.manage_performance')
  async earnings(@Req() req: Request, @Query('userId') userId?: string) { return { data: await this.svc.listEarnings(req.auth!, { userId }) }; }
  @Post('recruiter-earnings') @HttpCode(201) @RequirePermission('recruiter.manage_performance')
  async record(@Req() req: Request, @Body() body: unknown) { return { data: await this.svc.recordEarning(req.auth!, body) }; }
  @Post('recruiter-earnings/:id/void') @HttpCode(200) @RequirePermission('recruiter.manage_performance')
  async voidEarning(@Req() req: Request, @Param('id', uuidParam) id: string, @Body() body: unknown) { return { data: await this.svc.voidEarning(req.auth!, id, body) }; }

  // my tasks
  @Get('me/tasks') @RequirePermission('task.manage_own', 'candidate.read', 'onboarding.read')
  async tasks(@Req() req: Request, @Query('show') show?: string) { return { data: await this.svc.myTasks(req.auth!, show === 'done' ? 'done' : 'open') }; }
  @Post('me/tasks') @HttpCode(201) @RequirePermission('task.manage_own')
  async addTask(@Req() req: Request, @Body() body: unknown) { return { data: await this.svc.addTask(req.auth!, body) }; }
  @Post('me/tasks/:id/complete') @HttpCode(204) @RequirePermission('task.manage_own')
  async complete(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.svc.setTaskDone(req.auth!, id, true); }
  @Post('me/tasks/:id/reopen') @HttpCode(204) @RequirePermission('task.manage_own')
  async reopen(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.svc.setTaskDone(req.auth!, id, false); }
  @Delete('me/tasks/:id') @HttpCode(204) @RequirePermission('task.manage_own')
  async remove(@Req() req: Request, @Param('id', uuidParam) id: string) { await this.svc.removeTask(req.auth!, id); }
}
