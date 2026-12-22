import { BadRequestException } from '@nestjs/common';

export interface SessionPolicyConfig {
  accessTokenTtlMinutes: number;
  refreshTokenTtlDays: number;
  idleTimeoutMinutes: number;
  maxConcurrentSessions: number;
}

export interface PasswordPolicyConfig {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  passwordMaxAgeDays: number;
  forceChangeOnFirstLogin: boolean;
  forceChangeOnAdminReset: boolean;
}

export interface SessionPolicySettingsResponse {
  accessTokenTtlMinutes: number;
  refreshTokenTtlDays: number;
  idleTimeoutMinutes: number;
  maxConcurrentSessions: number;
  activeSessionCount: number;
  activeUserCount: number;
  updatedAt: string;
}

export interface ActiveUserSessionDto {
  id: string;
  userId: string;
  username: string;
  email: string;
  employeeCode: string | null;
  employeeName: string;
  roles: string[];
  deviceInfo: string | null;
  ip: string | null;
  createdAt: string;
  lastActivityAt: string | null;
  expiresAt: string;
  isCurrentSession: boolean;
}

export interface ActiveSessionsListResponse {
  items: ActiveUserSessionDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RevokeSessionResponse {
  success: true;
  id: string;
  alreadyRevoked: boolean;
}

export interface RevokeAllSessionsResponse {
  success: true;
  revokedCount: number;
}

export interface PasswordPolicyResponse extends PasswordPolicyConfig {
  updatedAt: string;
}

export interface PasswordRequirementsResponse {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  passwordMaxAgeDays: number;
}

export const DEFAULT_SESSION_POLICY: SessionPolicyConfig = {
  accessTokenTtlMinutes: 15,
  refreshTokenTtlDays: 7,
  idleTimeoutMinutes: 0,
  maxConcurrentSessions: 0,
};

export const DEFAULT_PASSWORD_POLICY: PasswordPolicyConfig = {
  minLength: 8,
  requireUppercase: false,
  requireLowercase: false,
  requireNumbers: false,
  requireSpecialChars: false,
  passwordMaxAgeDays: 0,
  forceChangeOnFirstLogin: false,
  forceChangeOnAdminReset: false,
};

export function isValidIdleTimeoutMinutes(value: number): boolean {
  if (!Number.isInteger(value)) return false;
  return value === 0 || (value >= 5 && value <= 1440);
}

export function validatePasswordAgainstPolicy(
  plainPassword: string,
  policy: Pick<
    PasswordPolicyConfig,
    'minLength' | 'requireUppercase' | 'requireLowercase' | 'requireNumbers' | 'requireSpecialChars'
  >,
): string[] {
  const missing: string[] = [];
  if (plainPassword.length < policy.minLength) {
    missing.push(`ít nhất ${policy.minLength} ký tự`);
  }
  if (policy.requireUppercase && !/[A-Z]/.test(plainPassword)) {
    missing.push('ít nhất 1 chữ in hoa');
  }
  if (policy.requireLowercase && !/[a-z]/.test(plainPassword)) {
    missing.push('ít nhất 1 chữ thường');
  }
  if (policy.requireNumbers && !/[0-9]/.test(plainPassword)) {
    missing.push('ít nhất 1 chữ số');
  }
  if (policy.requireSpecialChars && !/[^A-Za-z0-9\s]/.test(plainPassword)) {
    missing.push('ít nhất 1 ký tự đặc biệt');
  }
  return missing;
}

export function assertValidPassword(
  plainPassword: string,
  policy: Pick<
    PasswordPolicyConfig,
    'minLength' | 'requireUppercase' | 'requireLowercase' | 'requireNumbers' | 'requireSpecialChars'
  >,
): void {
  const missing = validatePasswordAgainstPolicy(plainPassword, policy);
  if (missing.length > 0) {
    throw new BadRequestException(`Mật khẩu phải có ${missing.join(', ')}`);
  }
}

export function isPasswordExpired(
  passwordChangedAt: Date | null | undefined,
  passwordMaxAgeDays: number,
  now: Date = new Date(),
): boolean {
  if (!Number.isFinite(passwordMaxAgeDays) || passwordMaxAgeDays <= 0) {
    return false;
  }
  if (!passwordChangedAt) {
    return false;
  }
  return now.getTime() - passwordChangedAt.getTime() > passwordMaxAgeDays * 86_400_000;
}

export const PasswordPolicyValidator = {
  validate: validatePasswordAgainstPolicy,
  assertValidPassword,
  isPasswordExpired,
};
