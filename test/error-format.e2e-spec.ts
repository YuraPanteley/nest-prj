import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { createTestApp } from './helpers/create-test-app';
import { dataOf, ErrorBody, errorOf } from './helpers/response';

const EMAIL = 'john@example.com';
const PASSWORD = 'Passw0rdX';

/** One shape for every answer: `{ data, meta }` or `{ error, meta }`. */
describe('API response format (e2e)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE users CASCADE');
    await dataSource.query(
      'UPDATE registration_settings SET confirmation_required = false',
    );
  });

  const post = (url: string, payload: object | string) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'content-type': 'application/json' },
    });

  describe('success', () => {
    it('wraps the result into data and meta.requestId', async () => {
      const response = await post('/auth/register', {
        email: EMAIL,
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        data: {
          id: expect.any(String) as string,
          email: EMAIL,
          status: 'active',
        },
        meta: { requestId: expect.any(String) as string },
      });
    });

    it('meta.requestId is the x-request-id header', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-request-id': 'client-request-1' },
      });

      expect(response.headers['x-request-id']).toBe('client-request-1');
      expect(response.json<{ meta: unknown }>().meta).toEqual({
        requestId: 'client-request-1',
      });
    });
  });

  describe('errors', () => {
    it('a business error has its own code', async () => {
      await post('/auth/register', { email: EMAIL, password: PASSWORD });

      const response = await post('/auth/register', {
        email: EMAIL,
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: {
          code: 'USER_ALREADY_EXISTS',
          field: 'email',
          message: 'User with this email already exists',
        },
        meta: { requestId: expect.any(String) as string },
      });
    });

    it('an invalid body gives VALIDATION_FAILED with issues per field', async () => {
      const response = await post('/auth/register', {
        email: 'not-an-email',
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(400);
      const error = errorOf(response);
      expect(error.code).toBe('VALIDATION_FAILED');
      expect(error.details?.issues).toEqual([
        {
          code: 'isEmail',
          field: 'email',
          message: expect.any(String) as string,
        },
      ]);
    });

    it('an unknown route gives NOT_FOUND in the same shape', async () => {
      const response = await app.inject({ method: 'GET', url: '/nope' });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).code).toBe('NOT_FOUND');
      expect(response.json<ErrorBody>().meta.requestId).toEqual(
        expect.any(String) as string,
      );
    });

    it("a broken JSON gives BAD_REQUEST in the same shape, not Fastify's", async () => {
      const response = await post('/auth/register', '{"email": ');

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('BAD_REQUEST');
      expect(response.json()).not.toHaveProperty('statusCode');
    });

    it('the error has the same requestId as the x-request-id header', async () => {
      const response = await post('/auth/login', { email: EMAIL });

      expect(response.json<ErrorBody>().meta.requestId).toBe(
        response.headers['x-request-id'],
      );
    });

    it('a refused login has no Nest-style fields', async () => {
      const response = await post('/auth/login', {
        email: EMAIL,
        password: PASSWORD,
      });

      expect(response.statusCode).toBe(401);
      expect(Object.keys(response.json<object>()).sort()).toEqual([
        'error',
        'meta',
      ]);
      expect(errorOf(response).code).toBe('INVALID_CREDENTIALS');
    });
  });

  it('dataOf reads the result of a login too (sanity)', async () => {
    await post('/auth/register', { email: EMAIL, password: PASSWORD });

    const response = await post('/auth/login', {
      email: EMAIL,
      password: PASSWORD,
    });

    expect(response.statusCode).toBe(200);
    expect(dataOf(response)).toMatchObject({ email: EMAIL });
  });
});
