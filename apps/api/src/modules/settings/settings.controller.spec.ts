import type { Response } from 'express';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

describe('SettingsController.completeGoogleDriveOAuth', () => {
  const originalWebUrl = process.env.WEB_URL;

  afterEach(() => {
    if (originalWebUrl === undefined) {
      delete process.env.WEB_URL;
    } else {
      process.env.WEB_URL = originalWebUrl;
    }
  });

  it('redirects to /dashboard/cai-dat with success when OAuth completes', async () => {
    process.env.WEB_URL = 'https://app.example.com///';
    const settingsService = {
      completeGoogleDriveOAuth: jest.fn().mockResolvedValue(undefined),
    };
    const redirect = jest.fn();
    const response = { redirect } as unknown as Response;

    const controller = new SettingsController(settingsService as unknown as SettingsService);
    await controller.completeGoogleDriveOAuth('state-1', 'code-1', '', response);

    expect(settingsService.completeGoogleDriveOAuth).toHaveBeenCalledWith('state-1', 'code-1');
    expect(redirect).toHaveBeenCalledWith(
      'https://app.example.com/dashboard/cai-dat?section=storage&drive_oauth=success',
    );
  });

  it('redirects to /dashboard/cai-dat with error when OAuth callback receives an error', async () => {
    delete process.env.WEB_URL;
    const settingsService = {
      completeGoogleDriveOAuth: jest.fn(),
    };
    const redirect = jest.fn();
    const response = { redirect } as unknown as Response;

    const controller = new SettingsController(settingsService as unknown as SettingsService);
    await controller.completeGoogleDriveOAuth('state-1', '', 'access_denied', response);

    expect(settingsService.completeGoogleDriveOAuth).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(
      'http://localhost:3100/dashboard/cai-dat?section=storage&drive_oauth=error',
    );
  });

  it('redirects to /dashboard/cai-dat with error when completing OAuth throws', async () => {
    process.env.WEB_URL = 'http://localhost:3100/';
    const settingsService = {
      completeGoogleDriveOAuth: jest.fn().mockRejectedValue(new Error('invalid_state')),
    };
    const redirect = jest.fn();
    const response = { redirect } as unknown as Response;

    const controller = new SettingsController(settingsService as unknown as SettingsService);
    await controller.completeGoogleDriveOAuth('bad-state', 'code-1', '', response);

    expect(redirect).toHaveBeenCalledWith(
      'http://localhost:3100/dashboard/cai-dat?section=storage&drive_oauth=error',
    );
  });
});
