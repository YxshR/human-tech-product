import type { IconName } from '@/components/icons';

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  any: string[];
  hint?: string;
  /** A parent entry that opens to show these. Its own `href` is where it goes when the menu is collapsed to icons. */
  children?: NavItem[];
  /** The child that is showing when the address names none (the page's own default tab). */
  fallback?: boolean;
}
export interface NavGroup {
  title: string;
  items: NavItem[];
}

/** The whole menu. `any` lists the permissions that make an entry visible (empty = everyone). The API still decides what each page may show. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Me',
    items: [
      { href: '/dashboard', label: 'Home', icon: 'home', any: [], hint: 'Your day at a glance' },
      // Profile lives in the account menu at the top right, next to Log out.
      {
        href: '/attendance',
        label: 'Leave management',
        icon: 'calendar',
        any: [],
        hint: 'Attendance and leave',
        children: [
          {
            href: '/attendance',
            label: 'Attendance',
            icon: 'clock',
            any: [
              'attendance.checkin_own',
              'attendance.read_own',
              'attendance.read',
              'attendance.mark',
            ],
            hint: 'Check in, corrections, team',
          },
          {
            href: '/leave',
            label: 'Leave requests',
            icon: 'calendar',
            any: ['leave.request', 'leave.read_own', 'leave.read_team', 'leave.read_all'],
            hint: 'Apply, approve, balances',
          },
        ],
      },
      {
        href: '/payslips',
        label: 'My payslips',
        icon: 'receipt',
        any: ['payslip.read_own'],
        hint: 'View and download payslips',
      },
      {
        href: '/notifications',
        label: 'Notifications',
        icon: 'bell',
        any: ['profile.read_own'],
        hint: 'Updates and preferences',
      },
      {
        href: '/tasks',
        label: 'My tasks',
        icon: 'listCheck',
        any: ['task.manage_own'],
        hint: 'To-dos, follow-ups and interviews',
      },
    ],
  },
  {
    title: 'People',
    items: [
      {
        href: '/employees',
        label: 'Employees',
        icon: 'users',
        any: ['employee.read'],
        hint: 'Directory and records',
      },
      {
        href: '/onboarding',
        label: 'Onboarding',
        icon: 'clipboard',
        any: ['onboarding.read', 'onboarding.manage'],
        hint: 'Joining and leaving checklists',
      },
      {
        href: '/profile-changes',
        label: 'Profile changes',
        icon: 'edit',
        any: ['profile.review_change'],
        hint: 'Review employee requests',
      },
      {
        href: '/recruitment',
        label: 'Recruitment',
        icon: 'briefcase',
        any: ['candidate.read', 'recruitment.manage'],
        hint: 'Candidates, jobs, clients',
      },
    ],
  },
  {
    title: 'Pay',
    items: [
      {
        href: '/compensation',
        label: 'Compensation',
        icon: 'layers',
        any: ['salary_structure.read', 'salary.read_assignment', 'salary.approve_assignment'],
        hint: 'Components, structures, salaries',
      },
      {
        href: '/payroll',
        label: 'Payroll',
        icon: 'rupee',
        any: ['payroll.read', 'payroll.manage_settings'],
        hint: 'Pay runs and adjustments',
      },
    ],
  },
  {
    title: 'Company',
    items: [
      {
        href: '/org',
        label: 'Organisation',
        icon: 'building',
        any: ['org.read', 'branch.read'],
        hint: 'Branches, departments, holidays',
      },
      {
        href: '/access',
        label: 'Users & roles',
        icon: 'shield',
        any: ['user.read', 'role.read'],
        hint: 'Invitations and access',
      },
      {
        href: '/leave/admin',
        label: 'Leave policy',
        icon: 'sliders',
        any: ['leave.manage_policy'],
        hint: 'Leave types and rules',
      },
      {
        href: '/attendance/admin',
        label: 'Attendance policy',
        icon: 'sliders',
        any: ['attendance.manage_policy'],
        hint: 'Shifts and rules',
      },
      {
        href: '/settings',
        label: 'Settings',
        icon: 'settings',
        any: ['custom_field.manage', 'privacy.manage'],
        hint: 'Fields, table columns and notifications',
      },
    ],
  },
  {
    title: 'Data',
    items: [
      {
        href: '/reports',
        label: 'Reports & exports',
        icon: 'chart',
        any: ['report.read', 'candidate.read', 'export.create'],
        hint: 'Numbers and CSV downloads',
      },
      {
        href: '/export-requests',
        label: 'Export requests',
        icon: 'download',
        any: ['candidate.export_request', 'candidate.export_approve'],
        hint: 'Ask for an export, or approve one',
      },
      {
        href: '/imports',
        label: 'Imports',
        icon: 'upload',
        any: ['import.create', 'import.commit'],
        hint: 'Bring in a CSV',
      },
      {
        href: '/audit',
        label: 'Audit log',
        icon: 'history',
        any: ['audit.read'],
        hint: 'Who changed what, and when',
      },
      {
        href: '/privacy',
        label: 'Privacy requests',
        icon: 'lock',
        any: ['privacy.manage', 'profile.read_own'],
        hint: 'Data access and deletion',
      },
      {
        href: '/billing',
        label: 'Plan & billing',
        icon: 'card',
        any: ['subscription.read'],
        hint: 'Your plan, usage, invoices',
      },
    ],
  },
];

/** Things people do often, offered in the command palette and on the home screen. */
export interface QuickAction {
  href: string;
  label: string;
  icon: IconName;
  any: string[];
  hint: string;
}
export const QUICK_ACTIONS: QuickAction[] = [
  {
    href: '/employees/new',
    label: 'Add an employee',
    icon: 'plus',
    any: ['employee.create'],
    hint: 'Create a new employee record',
  },
  {
    href: '/leave',
    label: 'Apply for leave',
    icon: 'calendar',
    any: ['leave.request'],
    hint: 'Request time off',
  },
  {
    href: '/attendance',
    label: 'Check in / out',
    icon: 'clock',
    any: ['attendance.checkin_own'],
    hint: "Record today's attendance",
  },
  {
    href: '/payroll',
    label: 'Open payroll',
    icon: 'rupee',
    any: ['payroll.read'],
    hint: 'Pay runs and approvals',
  },
  {
    href: '/recruitment?tab=calling',
    label: 'Daily calling',
    icon: 'phone',
    any: ['candidate.read'],
    hint: 'Call candidates and log how it went',
  },
  {
    href: '/tasks',
    label: 'My tasks',
    icon: 'listCheck',
    any: ['task.manage_own'],
    hint: 'Your to-dos, follow-ups and interviews',
  },
  {
    href: '/imports',
    label: 'Import people',
    icon: 'upload',
    any: ['import.create'],
    hint: 'Bring in a list from a CSV file',
  },
  {
    href: '/payslips',
    label: 'My payslips',
    icon: 'receipt',
    any: ['payslip.read_own'],
    hint: 'View and download payslips',
  },
  {
    href: '/reports',
    label: 'Reports',
    icon: 'chart',
    any: ['report.read'],
    hint: 'Headcount, attendance, exports',
  },
];

/**
 * A recruiter's menu, as the employee panel lays it out: Dashboard, Workspace (opening into the five places a
 * recruiter works), Leave management (attendance and leave requests), Reports, Notifications and My tasks.
 * Profile, payslips and settings live in the account menu at the top right.
 * Used for people who work candidates but do not run the company's people records (no employee.read).
 */
export const RECRUITER_NAV: NavGroup[] = [
  {
    title: 'Recruiter',
    items: [
      {
        href: '/dashboard',
        label: 'Dashboard',
        icon: 'home',
        any: [],
        hint: 'Closures, targets and earnings',
      },
      {
        href: '/recruitment',
        label: 'Workspace',
        icon: 'briefcase',
        any: ['candidate.read'],
        hint: 'JDs, calling, candidates, interviews, placements',
        children: [
          {
            href: '/recruitment?tab=jds',
            label: 'Job descriptions',
            icon: 'briefcase',
            any: ['candidate.read'],
            hint: 'The jobs you are hiring for',
          },
          {
            href: '/recruitment?tab=calling',
            label: 'Daily calling',
            icon: 'phone',
            any: ['candidate.read'],
            hint: 'Log calls and add candidates',
            fallback: true,
          },
          {
            href: '/recruitment?tab=pipeline',
            label: 'My candidates',
            icon: 'users',
            any: ['candidate.create'],
            hint: 'Interested candidates and their stage',
          },
          {
            href: '/recruitment?tab=interviews',
            label: 'Interviews',
            icon: 'calendar',
            any: ['candidate.read'],
            hint: 'Scheduled and past interviews',
          },
          {
            href: '/recruitment?tab=placements',
            label: 'My placements',
            icon: 'check',
            any: ['candidate.read'],
            hint: 'Candidates who joined',
          },
        ],
      },
      {
        href: '/attendance',
        label: 'Leave management',
        icon: 'calendar',
        any: [],
        hint: 'Attendance and leave',
        children: [
          {
            href: '/attendance',
            label: 'Attendance',
            icon: 'clock',
            any: ['attendance.checkin_own', 'attendance.read_own'],
            hint: 'Check in and your days',
          },
          {
            href: '/leave',
            label: 'Leave requests',
            icon: 'calendar',
            any: ['leave.request', 'leave.read_own'],
            hint: 'Apply, balances and approvals',
          },
        ],
      },
      {
        href: '/reports',
        label: 'Reports',
        icon: 'chart',
        any: ['report.read', 'candidate.read'],
        hint: 'Your activity, placements and exports',
      },
      {
        href: '/notifications',
        label: 'Notifications',
        icon: 'bell',
        any: ['profile.read_own'],
        hint: 'Updates and preferences',
      },
      {
        href: '/tasks',
        label: 'My tasks',
        icon: 'listCheck',
        any: ['task.manage_own', 'candidate.read'],
        hint: 'To-dos, follow-ups and interviews',
      },
    ],
  },
];
export const isRecruiterShaped = (perms: string[]): boolean =>
  perms.includes('candidate.create') && !perms.includes('employee.read');

export function visibleGroups(perms: string[]): NavGroup[] {
  const have = new Set(perms);
  const allowed = (i: NavItem) => i.any.length === 0 || i.any.some((p) => have.has(p));
  // A parent is shown when the person may open at least one of its children, and points at the first of them.
  const prune = (items: NavItem[]): NavItem[] =>
    items.flatMap((i) => {
      if (!i.children) return allowed(i) ? [i] : [];
      const children = i.children.filter(allowed);
      return children.length && allowed(i)
        ? [{ ...i, href: children[0]!.href.split('?')[0]!, children }]
        : [];
    });
  return (isRecruiterShaped(perms) ? RECRUITER_NAV : NAV_GROUPS)
    .map((g) => ({ ...g, items: prune(g.items) }))
    .filter((g) => g.items.length > 0);
}
/** Every page in the menu, parents replaced by their children: for search and for "where am I". */
export const flatItems = (
  groups: NavGroup[],
): Array<{ group: string; item: NavItem; parent?: NavItem }> =>
  groups.flatMap((g) =>
    g.items.flatMap((i) =>
      i.children
        ? i.children.map((c) => ({ group: g.title, item: c, parent: i }))
        : [{ group: g.title, item: i }],
    ),
  );
export function visibleActions(perms: string[]): QuickAction[] {
  const have = new Set(perms);
  return QUICK_ACTIONS.filter((a) => a.any.some((p) => have.has(p)));
}
