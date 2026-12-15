import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';

export const VALKEY_IMAGE = 'valkey/valkey:9.0';
export const VALKEY_TEST_PASSWORD = 'test-valkey-pw'; // throwaway container, not a secret

/** Valkey configured like docker-compose.yml: password, no eviction (BullMQ requirement). */
export function startValkey(): Promise<StartedTestContainer> {
  return new GenericContainer(VALKEY_IMAGE)
    .withCommand(['valkey-server', '--requirepass', VALKEY_TEST_PASSWORD, '--maxmemory-policy', 'noeviction'])
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
}
