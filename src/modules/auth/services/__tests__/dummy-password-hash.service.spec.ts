import * as argon2 from 'argon2';

import { DummyPasswordHash } from '../dummy-password-hash.service';

// The real argon2, only watched: the calls are counted, the work is done.
jest.mock('argon2', () => {
  const actual = jest.requireActual<typeof import('argon2')>('argon2');
  return {
    ...actual,
    hash: jest.fn(actual.hash),
    verify: jest.fn(actual.verify),
  };
});

/** `$argon2id$v=19$m=65536,t=3,p=4` of `$argon2id$v=19$m=65536,t=3,p=4$salt$hash`. */
function parametersOf(hash: string): string {
  return hash.split('$').slice(0, 4).join('$');
}

describe('DummyPasswordHash', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('refuses to work before the module has started', async () => {
    await expect(new DummyPasswordHash().verify('any')).rejects.toThrow(
      'before the module started',
    );
  });

  it('does the work of a check and gives no result', async () => {
    const dummy = new DummyPasswordHash();
    await dummy.onModuleInit();

    await expect(dummy.verify('Passw0rdX')).resolves.toBeUndefined();

    expect(argon2.verify).toHaveBeenCalledTimes(1);
    expect(argon2.verify).toHaveBeenCalledWith(expect.any(String), 'Passw0rdX');
  });

  it('uses the same argon2 parameters as the hashes of real passwords', async () => {
    const dummy = new DummyPasswordHash();
    await dummy.onModuleInit();
    const hashMock = argon2.hash as jest.MockedFunction<typeof argon2.hash>;
    const dummyHash = (await hashMock.mock.results[0].value) as string;

    const realHash = await argon2.hash('Passw0rdX');

    expect(parametersOf(dummyHash)).toBe(parametersOf(realHash));
  });
});
