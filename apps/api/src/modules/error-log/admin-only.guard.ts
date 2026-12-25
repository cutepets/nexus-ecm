import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  isRealAdmin,
  ROLE_PREVIEW_ROLE_HEADER,
  ROLE_PREVIEW_USER_HEADER,
} from '../rbac/role-preview.guard';
import type { ErrorRequest } from './request-context';

/** Chỉ Admin thật; đang "Xem quyền" thì cũng không xem được. */
@Injectable()
export class AdminOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<ErrorRequest>();
    const previewing =
      Boolean(req.user?.previewActorId) ||
      Boolean(req.headers[ROLE_PREVIEW_ROLE_HEADER]) ||
      Boolean(req.headers[ROLE_PREVIEW_USER_HEADER]);
    if (!req.user || previewing || !isRealAdmin(req.user)) {
      throw new ForbiddenException('Không được phép');
    }
    return true;
  }
}
