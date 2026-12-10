const DIRECTOR_POSITION_TITLES = new Set(['giam doc', 'tong giam doc', 'ceo', 'director']);

const DIRECTOR_ROLE_KEYS = new Set(['giam doc', 'tong giam doc', 'super admin', 'director', 'ceo']);

type RoleLike =
  | string
  | {
      code?: string | null;
      name?: string | null;
      role?: { code?: string | null; name?: string | null } | null;
    }
  | null
  | undefined;

export interface DirectorFilterCandidate {
  id?: string | null;
  employeeId?: string | null;
  positionTitle?: string | null;
  jobTitle?: string | null;
  title?: string | null;
  position?: string | { title?: string | null; name?: string | null } | null;
  isSuperAdmin?: boolean | null;
  roles?: ReadonlyArray<RoleLike> | null;
  user?: {
    isSuperAdmin?: boolean | null;
    roles?: ReadonlyArray<RoleLike> | null;
  } | null;
}

export function normalizeDirectorLabel(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isDirectorPositionTitle(title: string | null | undefined): boolean {
  const normalized = normalizeDirectorLabel(title);
  return normalized.length > 0 && DIRECTOR_POSITION_TITLES.has(normalized);
}

function hasDirectorRole(roles: ReadonlyArray<RoleLike> | null | undefined): boolean {
  if (!roles?.length) return false;
  for (const entry of roles) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      if (DIRECTOR_ROLE_KEYS.has(normalizeDirectorLabel(entry))) return true;
      continue;
    }
    const candidates = [entry.code, entry.name, entry.role?.code, entry.role?.name];
    for (const raw of candidates) {
      if (DIRECTOR_ROLE_KEYS.has(normalizeDirectorLabel(raw))) return true;
    }
  }
  return false;
}

/**
 * Defensive frontend check matching the unified #339 Round 2 Director rule:
 * - Position/title normalized (diacritics-stripped, case-insensitive) is one of
 *   `giam doc`, `tong giam doc`, `ceo`, `director`; OR
 * - Linked user has `isSuperAdmin === true` or role code/name in
 *   `GIAM_DOC`, `TONG_GIAM_DOC`, `SUPER_ADMIN`, `DIRECTOR` (or `CEO`).
 * Does NOT match store managers (`Quản lý cửa hàng`) or regular staff.
 */
export function isDirectorPayrollCandidate(
  candidate: DirectorFilterCandidate | null | undefined,
  knownDirectorEmployeeIds?: ReadonlySet<string>,
): boolean {
  if (!candidate) return false;

  if (knownDirectorEmployeeIds && knownDirectorEmployeeIds.size > 0) {
    if (candidate.employeeId && knownDirectorEmployeeIds.has(candidate.employeeId)) return true;
    if (candidate.id && knownDirectorEmployeeIds.has(candidate.id)) return true;
  }

  if (candidate.isSuperAdmin === true || candidate.user?.isSuperAdmin === true) {
    return true;
  }

  const positionCandidates: Array<string | null | undefined> = [
    candidate.positionTitle,
    candidate.jobTitle,
    candidate.title,
    typeof candidate.position === 'string' ? candidate.position : candidate.position?.title,
    typeof candidate.position === 'string' ? undefined : candidate.position?.name,
  ];
  for (const title of positionCandidates) {
    if (isDirectorPositionTitle(title)) return true;
  }

  if (hasDirectorRole(candidate.roles) || hasDirectorRole(candidate.user?.roles)) {
    return true;
  }

  return false;
}

export function collectDirectorEmployeeIds<T extends DirectorFilterCandidate>(
  employees: ReadonlyArray<T> | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!employees?.length) return ids;
  for (const emp of employees) {
    if (!isDirectorPayrollCandidate(emp)) continue;
    if (emp.id) ids.add(emp.id);
    if (emp.employeeId) ids.add(emp.employeeId);
  }
  return ids;
}

export function excludeDirectorCandidates<T extends DirectorFilterCandidate>(
  list: ReadonlyArray<T> | null | undefined,
  knownDirectorEmployeeIds?: ReadonlySet<string>,
): T[] {
  if (!list?.length) return [];
  return list.filter((item) => !isDirectorPayrollCandidate(item, knownDirectorEmployeeIds));
}
