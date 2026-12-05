import { describe, expect, it } from 'vitest';
import { flatItems, visibleGroups } from '../src/lib/nav-items';

const RECRUITER = ['candidate.read', 'candidate.create', 'report.read', 'profile.read_own', 'leave.request', 'leave.read_own', 'attendance.checkin_own', 'attendance.read_own', 'task.manage_own'];

describe('the sidebar', () => {
  it('a recruiter gets the employee panel menu, with Workspace and Leave management opening into their pages', () => {
    const items = visibleGroups(RECRUITER)[0]!.items;
    expect(items.map((i) => i.label)).toEqual(['Dashboard', 'Workspace', 'Leave management', 'Reports', 'Notifications', 'My tasks']);
    expect(items[1]!.children!.map((c) => c.label)).toEqual(['Job descriptions', 'Daily calling', 'My candidates', 'Interviews', 'My placements']);
    expect(items[2]!.children!.map((c) => c.label)).toEqual(['Attendance', 'Leave requests']);
    expect(items[1]!.href).toBe('/recruitment');
  });
  it('Profile is not in the sidebar for anyone: it lives in the account menu', () => {
    for (const perms of [RECRUITER, ['profile.read_own', 'leave.request', 'employee.read', 'payslip.read_own']]) {
      expect(flatItems(visibleGroups(perms)).some((x) => x.item.href === '/me')).toBe(false);
    }
  });
  it('a parent shows only the children the person may open, points at the first, and disappears with none', () => {
    const leaveOnly = visibleGroups(['candidate.read', 'candidate.create', 'leave.request'])[0]!.items.find((i) => i.label === 'Leave management')!;
    expect(leaveOnly.children!.map((c) => c.label)).toEqual(['Leave requests']); expect(leaveOnly.href).toBe('/leave');
    expect(visibleGroups(['candidate.read', 'candidate.create'])[0]!.items.some((i) => i.label === 'Leave management')).toBe(false);
    expect(visibleGroups(['employee.read']).flatMap((g) => g.items).some((i) => i.label === 'Leave management')).toBe(false);
  });
  it('search reaches every page, children included', () => {
    const hrefs = flatItems(visibleGroups(RECRUITER)).map((x) => x.item.href);
    expect(hrefs).toContain('/recruitment?tab=calling'); expect(hrefs).toContain('/attendance'); expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});
