import { User, UserStatus } from '../user.entity';
import { UsersRepository } from '../users.repository';
import { UsersService } from '../users.service';

describe('UsersService.findForLogin', () => {
  let repository: { findByEmailWithPasswordHash: jest.Mock };
  let service: UsersService;

  beforeEach(() => {
    repository = { findByEmailWithPasswordHash: jest.fn() };
    service = new UsersService(repository as unknown as UsersRepository);
  });

  it('looks the user up by the normalized email', async () => {
    repository.findByEmailWithPasswordHash.mockResolvedValue(null);

    await service.findForLogin('  John@Example.COM ');

    expect(repository.findByEmailWithPasswordHash).toHaveBeenCalledWith(
      'john@example.com',
    );
  });

  it('returns the user with the password hash, in any status', async () => {
    const user = {
      id: 'u1',
      email: 'john@example.com',
      passwordHash: 'hash',
      status: UserStatus.Blocked,
    } as User;
    repository.findByEmailWithPasswordHash.mockResolvedValue(user);

    await expect(service.findForLogin('john@example.com')).resolves.toBe(user);
  });

  it('returns null when there is no such user', async () => {
    repository.findByEmailWithPasswordHash.mockResolvedValue(null);

    await expect(
      service.findForLogin('nobody@example.com'),
    ).resolves.toBeNull();
  });
});
