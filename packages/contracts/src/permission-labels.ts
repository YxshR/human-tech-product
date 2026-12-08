import { PERMISSIONS, isPermissionKey } from '@convoy/authz';

/** What a permission lets someone do, in words (e.g. "Suspend/restore company memberships"), for role pages. */
export function permissionDescription(key: string): string | null {
  return isPermissionKey(key) ? PERMISSIONS[key].description : null;
}

/** Permissions that are used only after two-step sign-in (money, access and security). */
export function permissionNeedsTwoStep(key: string): boolean {
  return isPermissionKey(key) && (PERMISSIONS[key] as { sensitivity?: string }).sensitivity === 'critical';
}
