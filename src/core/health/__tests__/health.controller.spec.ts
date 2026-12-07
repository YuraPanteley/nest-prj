import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService } from '@nestjs/terminus';

import { ConfigService } from '@/core/config/config.service';
import { HealthController } from '../health.controller';
import { HealthService } from '../health.service';

describe('HealthController', () => {
  let controller: HealthController;
  const healthService = { getEmptyResponse: jest.fn(), checkHealth: jest.fn() };
  const config = { get: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthService, useValue: healthService },
        { provide: ConfigService, useValue: config },
        // The @HealthCheck() decorator of terminus asks for this service.
        { provide: HealthCheckService, useValue: {} },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('answers with the empty response when the health check is disabled', async () => {
    config.get.mockReturnValue(false);
    healthService.getEmptyResponse.mockReturnValue({
      status: 'ok',
      details: {},
    });

    await expect(controller.check()).resolves.toEqual({
      status: 'ok',
      details: {},
    });
    expect(healthService.checkHealth).not.toHaveBeenCalled();
  });

  it('runs the real check when the health check is enabled', async () => {
    config.get.mockReturnValue(true);
    healthService.checkHealth.mockResolvedValue({ status: 'ok' });

    await expect(controller.check()).resolves.toEqual({ status: 'ok' });
    expect(healthService.getEmptyResponse).not.toHaveBeenCalled();
  });
});
