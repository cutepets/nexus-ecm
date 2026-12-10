import type { Prisma } from '@nexus/database';

/**
 * Normalized (diacritic-stripped, lowercase, whitespace-collapsed) titles that
 * identify executive director personnel excluded from payroll calculations and
 * non-director branch-preview sampling.
 */
const DIRECTOR_NORMALIZED_TITLES = new Set(['giam doc', 'tong giam doc', 'ceo', 'director']);

const DIRECTOR_NORMALIZED_ROLE_KEYS = new Set([
  'giam doc',
  'tong giam doc',
  'super admin',
  'director',
  'ceo',
]);

/**
 * Exact case-insensitive variants used in Prisma `where` clauses to exclude
 * director positions/titles directly at the SQL layer (preserving accurate
 * pagination and aggregations), paired with `isDirectorEmployee()` for full
 * Unicode/diacritic safety.
 */
const DIRECTOR_TITLE_VARIANTS = [
  'Giám đốc',
  'Giám Đốc',
  'giám đốc',
  'Giam doc',
  'Tổng giám đốc',
  'Tổng Giám Đốc',
  'tổng giám đốc',
  'Tong giam doc',
  'CEO',
  'Director',
];

const DIRECTOR_ROLE_CODE_VARIANTS = ['giam_doc', 'tong_giam_doc', 'super_admin', 'director', 'ceo'];

export interface DirectorCheckCandidate {
  employeeNo?: string | null;
  jobTitle?: string | null;
  position?: { title?: string | null } | string | null;
  title?: string | null;
  user?: {
    isSuperAdmin?: boolean | null;
    roles?: Array<{
      role?: { code?: string | null; name?: string | null } | null;
      code?: string | null;
      name?: string | null;
    }> | null;
  } | null;
}

export function normalizeVietnameseText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

export function isDirectorTitle(value: string | null | undefined): boolean {
  const normalized = normalizeVietnameseText(value);
  return normalized.length > 0 && DIRECTOR_NORMALIZED_TITLES.has(normalized);
}

export function isDirectorRole(value: string | null | undefined): boolean {
  const normalized = normalizeVietnameseText(value);
  return normalized.length > 0 && DIRECTOR_NORMALIZED_ROLE_KEYS.has(normalized);
}

/**
 * Unified director detection rule (#339 Round 2):
 * Returns `true` if the employee:
 * 1. Has a normalized position/title/jobTitle in (`giam doc`, `tong giam doc`, `ceo`, `director`), OR
 * 2. Is linked to a `User` with `isSuperAdmin === true` (or canonical super-admin `employeeNo === 'ADMIN-001'`), OR
 * 3. Is linked to a `Role` whose code/name matches `GIAM_DOC` / `TONG_GIAM_DOC` / `SUPER_ADMIN` / `DIRECTOR` / `CEO`.
 */
export function isDirectorEmployee(candidate: DirectorCheckCandidate | null | undefined): boolean {
  if (!candidate) return false;

  if (candidate.employeeNo?.trim().toUpperCase() === 'ADMIN-001') {
    return true;
  }

  const positionTitle =
    typeof candidate.position === 'string' ? candidate.position : candidate.position?.title;
  if (
    isDirectorTitle(positionTitle) ||
    isDirectorTitle(candidate.jobTitle) ||
    isDirectorTitle(candidate.title)
  ) {
    return true;
  }

  if (candidate.user?.isSuperAdmin === true) {
    return true;
  }

  const roles = candidate.user?.roles ?? [];
  for (const entry of roles) {
    const code = entry?.role?.code ?? entry?.code;
    const name = entry?.role?.name ?? entry?.name;
    if (isDirectorRole(code) || isDirectorRole(name)) {
      return true;
    }
  }

  return false;
}

/**
 * Prisma `EmployeeWhereInput` fragment that filters out director employees at
 * query time so pagination, counts, summaries, and exports remain consistent.
 */
export function buildExcludeDirectorEmployeeWhere(): Prisma.EmployeeWhereInput {
  return {
    NOT: {
      OR: [
        { employeeNo: { equals: 'ADMIN-001', mode: 'insensitive' } },
        ...DIRECTOR_TITLE_VARIANTS.map((title) => ({
          position: { title: { equals: title, mode: 'insensitive' as const } },
        })),
        ...DIRECTOR_TITLE_VARIANTS.map((title) => ({
          jobTitle: { equals: title, mode: 'insensitive' as const },
        })),
        {
          user: {
            roles: {
              some: {
                role: {
                  OR: [
                    ...DIRECTOR_ROLE_CODE_VARIANTS.map((code) => ({
                      code: { equals: code, mode: 'insensitive' as const },
                    })),
                    ...DIRECTOR_TITLE_VARIANTS.map((name) => ({
                      name: { equals: name, mode: 'insensitive' as const },
                    })),
                  ],
                },
              },
            },
          },
        },
      ],
    },
  };
}

export const DIRECTOR_CHECK_EMPLOYEE_SELECT = {
  employeeNo: true,
  jobTitle: true,
  position: { select: { title: true } },
  user: {
    select: {
      roles: {
        select: {
          role: { select: { code: true, name: true } },
        },
      },
    },
  },
} as const;
