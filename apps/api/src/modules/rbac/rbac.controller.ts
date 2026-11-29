import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { RbacService } from './rbac.service';
import { AssignRoleDto, CreateRoleDto, SetRoleAssignmentRuleDto, SetRolePermissionsDto, UpdateRoleDto, UpdateRoleAssignmentRulesDto } from './dto/rbac.dto';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';

@ApiTags('rbac')
@ApiBearerAuth()
@Controller('rbac')
export class RbacController {
  constructor(private readonly rbac: RbacService) {}

  @Get('roles')
  @RequirePermissions('rbac:read')
  @ApiOperation({ summary: 'List roles with their permissions' })
  listRoles() {
    return this.rbac.listRoles();
  }

  @Get('permissions')
  @RequirePermissions('rbac:read')
  @ApiOperation({ summary: 'List all available permissions' })
  listPermissions() {
    return this.rbac.listPermissions();
  }

  @Get('roles/:id/employees')
  @RequirePermissions('rbac:read')
  @ApiOperation({ summary: 'List employees assigned to a role' })
  listRoleEmployees(@Param('id') id: string) {
    return this.rbac.listRoleEmployees(id);
  }

  @Get('role-assignment-rules')
  @RequirePermissions('rbac:read')
  @ApiOperation({ summary: 'List automatic role assignment rules' })
  listAssignmentRules() {
    return this.rbac.listAssignmentRules();
  }

  @Put('roles/:id/assignment-rule')
  @RequirePermissions('rbac:update')
  @ApiOperation({ summary: 'Set the automatic employee assignment condition for one role' })
  setRoleAssignmentRule(@Param('id') id: string, @Body() dto: SetRoleAssignmentRuleDto, @CurrentUser() user: RequestUser) {
    if (!user.roles.some((role) => role.toLowerCase() === 'admin')) throw new ForbiddenException('Only ADMIN may manage roles and permissions');
    return this.rbac.setRoleAssignmentRule(id, dto, user.id);
  }

  @Put('role-assignment-rules')
  @RequirePermissions('rbac:update')
  @ApiOperation({ summary: 'Replace automatic role assignment rules and sync employee roles' })
  replaceAssignmentRules(@Body() dto: UpdateRoleAssignmentRulesDto, @CurrentUser() user: RequestUser) {
    if (!user.roles.some((role) => role.toLowerCase() === 'admin')) throw new ForbiddenException('Only ADMIN may manage roles and permissions');
    return this.rbac.replaceAssignmentRules(dto.rules, user.id);
  }

  @Post('roles')
  @RequirePermissions('rbac:create')
  @ApiOperation({ summary: 'Create a custom role' })
  createRole(@Body() dto: CreateRoleDto, @CurrentUser() user: RequestUser) {
    if (!user.roles.some((role) => role.toLowerCase() === 'admin')) throw new ForbiddenException('Only ADMIN may manage roles and permissions');
    return this.rbac.createRole(dto.code, dto.name, dto.description);
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('rbac:update')
  @ApiOperation({ summary: 'Replace role permissions; only ADMIN may grant the full permission set' })
  setPermissions(@Param('id') id: string, @Body() dto: SetRolePermissionsDto, @CurrentUser() user: RequestUser) {
    if (!user.roles.some((role) => role.toLowerCase() === 'admin')) throw new ForbiddenException('Only ADMIN may manage roles and permissions');
    return this.rbac.setRolePermissions(id, dto.permissions, true);
  }

  @Patch('roles/:id')
  @RequirePermissions('rbac:update')
  @ApiOperation({ summary: 'Update a role description or custom role name' })
  updateRole(@Param('id') id: string, @Body() dto: UpdateRoleDto, @CurrentUser() user: RequestUser) {
    if (!user.roles.some((role) => role.toLowerCase() === 'admin')) throw new ForbiddenException('Only ADMIN may manage roles and permissions');
    return this.rbac.updateRole(id, dto);
  }

  @Delete('roles/:id')
  @RequirePermissions('rbac:delete')
  @ApiOperation({ summary: 'Delete any role except ADMIN; current assignments are removed with the role' })
  deleteRole(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    if (!user.roles.some((role) => role.toLowerCase() === 'admin')) throw new ForbiddenException('Only ADMIN may manage roles and permissions');
    return this.rbac.deleteRole(id);
  }

  @Post('users/:userId/roles')
  @RequirePermissions('rbac:update')
  @ApiOperation({ summary: 'Assign a role to a user' })
  assignRole(@Param('userId') userId: string, @Body() dto: AssignRoleDto) {
    return this.rbac.assignRoleToUser(userId, dto.roleId);
  }

  @Delete('users/:userId/roles/:roleId')
  @RequirePermissions('rbac:update')
  @ApiOperation({ summary: 'Remove a role from a user' })
  removeRole(@Param('userId') userId: string, @Param('roleId') roleId: string) {
    return this.rbac.removeRoleFromUser(userId, roleId);
  }
}
