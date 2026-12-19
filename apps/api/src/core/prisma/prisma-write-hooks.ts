const WRITE_ACTIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);

interface PrismaModelWriteHook {
  models: ReadonlySet<string>;
  onWrite: () => void;
}

const hooks: PrismaModelWriteHook[] = [];

export function isPrismaWriteAction(action: string | undefined): boolean {
  return Boolean(action && WRITE_ACTIONS.has(action));
}

export function registerPrismaModelWriteHook(models: readonly string[], onWrite: () => void): void {
  hooks.push({ models: new Set(models), onWrite });
}

export function notifyPrismaModelWrite(model: string | undefined): void {
  if (!model) return;
  for (const hook of hooks) {
    if (hook.models.has(model)) {
      hook.onWrite();
    }
  }
}
