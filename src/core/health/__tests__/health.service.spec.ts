import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService } from '@nestjs/terminus';

import { HealthService } from '../health.service';

describe('HealthService', () => {
  let service: HealthService;
  const healthCheckService = { check: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: HealthCheckService, useValue: healthCheckService },
      ],
    }).compile();

    service = module.get<HealthService>(HealthService);
  });

  it('answers ok without running any indicator when asked for the empty response', () => {
    expect(service.getEmptyResponse()).toEqual({ status: 'ok', details: {} });
    expect(healthCheckService.check).not.toHaveBeenCalled();
  });

  it('runs the health check with no indicators for the real check', () => {
    healthCheckService.check.mockReturnValue('result');

    expect(service.checkHealth()).toBe('result');
    expect(healthCheckService.check).toHaveBeenCalledWith([]);
  });
});
