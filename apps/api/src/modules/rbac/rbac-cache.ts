import type { PrismaService } from '../../core/prisma/prisma.service';
import { registerPrismaModelWriteHook } from '../../core/prisma/prisma-write-hooks';

export type RbacPermissionScope = 'ALL' | 'BRANCH' | 'SELF';

export interface CachedRolePermissionGrant {
  key: string;
  scope: RbacPermissionScope;
}

const RBAC_CACHE_TTL_MS = 60_000;

let rbacCacheVersion = 0;

interface CacheBox<T> {
  value: T;
  expiresAt: number;
  version: number;
}

interface PrismaRbacCacheState {
  permissionCatalog?: CacheBox<unknown[]>;
  permissionKeys?: CacheBox<string[]>;
  rolePermissionsMap?: CacheBox<Map<string, CachedRolePermissionGrant[]>>;
  rolesList?: CacheBox<unknown[]>;
}

const rbacCacheByPrisma = new WeakMap<object, PrismaRbacCacheState>();

function getState(prisma: object): PrismaRbacCacheState {
  let state = rbacCacheByPrisma.get(prisma);
  if (!state) {
    state = {};
    rbacCacheByPrisma.set(prisma, state);
  }
  return state;
}

function isFresh<T>(box: CacheBox<T> | undefined): box is CacheBox<T> {
  return Boolean(box && box.version === rbacCacheVersion && Date.now() < box.expiresAt);
}

/**
 * Invalidates all in-memory RBAC caches (`permissions`, `role_permissions`, `roles`)
 * immediately across all services.
 */
export function invalidateRbacCache(): void {
  rbacCacheVersion += 1;
}

registerPrismaModelWriteHook(['Permission', 'RolePermission', 'Role', 'UserRole'], () => {
  invalidateRbacCache();
});

export function getRbacCacheVersion(): number {
  return rbacCacheVersion;
}

export async function getCachedPermissionCatalog<
  T = Awaited<ReturnType<PrismaService['permission']['findMany']>>,
>(prisma: PrismaService): Promise<T> {
  const state = getState(prisma);
  if (isFresh(state.permissionCatalog)) {
    return state.permissionCatalog.value as T;
  }
  if (typeof prisma.permission?.findMany !== 'function') {
    return [] as unknown as T;
  }
  const rows = await prisma.permission.findMany({
    orderBy: [{ module: 'asc' }, { key: 'asc' }],
  });
  const expiresAt = Date.now() + RBAC_CACHE_TTL_MS;
  state.permissionCatalog = { value: rows, expiresAt, version: rbacCacheVersion };
  state.permissionKeys = {
    value: rows.map((row) => row.key),
    expiresAt,
    version: rbacCacheVersion,
  };
  return rows as unknown as T;
}

export async function getCachedPermissionKeys(prisma: PrismaService): Promise<string[]> {
  const state = getState(prisma);
  if (isFresh(state.permissionKeys)) {
    return state.permissionKeys.value;
  }
  if (typeof prisma.permission?.findMany !== 'function') {
    return [];
  }
  const rows = await prisma.permission.findMany({ select: { key: true } });
  const keys = rows.map((row) => row.key);
  state.permissionKeys = {
    value: keys,
    expiresAt: Date.now() + RBAC_CACHE_TTL_MS,
    version: rbacCacheVersion,
  };
  return keys;
}

export async function getCachedRolePermissionsMap(
  prisma: PrismaService,
): Promise<Map<string, CachedRolePermissionGrant[]>> {
  const state = getState(prisma);
  if (isFresh(state.rolePermissionsMap)) {
    return state.rolePermissionsMap.value;
  }
  if (typeof prisma.rolePermission?.findMany !== 'function') {
    return new Map();
  }
  const rows = await prisma.rolePermission.findMany({
    select: {
      roleId: true,
      scope: true,
      permission: { select: { key: true } },
    },
  });
  const map = new Map<string, CachedRolePermissionGrant[]>();
  for (const row of rows) {
    const key = row.permission?.key;
    if (!key) continue;
    const list = map.get(row.roleId) ?? [];
    list.push({
      key,
      scope: row.scope === 'BRANCH' ? 'BRANCH' : row.scope === 'SELF' ? 'SELF' : 'ALL',
    });
    map.set(row.roleId, list);
  }
  state.rolePermissionsMap = {
    value: map,
    expiresAt: Date.now() + RBAC_CACHE_TTL_MS,
    version: rbacCacheVersion,
  };
  return map;
}

export async function getCachedRolesList<T>(
  prisma: PrismaService,
  loader: () => Promise<T[]>,
): Promise<T[]> {
  const state = getState(prisma);
  if (isFresh(state.rolesList)) {
    return state.rolesList.value as T[];
  }
  const rows = await loader();
  state.rolesList = {
    value: rows,
    expiresAt: Date.now() + RBAC_CACHE_TTL_MS,
    version: rbacCacheVersion,
  };
  return rows;
}
