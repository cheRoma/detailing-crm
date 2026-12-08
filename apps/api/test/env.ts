// Use only the dedicated local test database, never an inherited application URL.
const port = process.env.E2E_DB_PORT ?? '55437';
if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('Invalid test database port');
process.env.DATABASE_URL = `postgresql://crm:crm@127.0.0.1:${port}/crm_test`;
process.env.JWT_SECRET = 'test-access-signing-secret-not-for-deployments';
process.env.JWT_REFRESH_SECRET = 'test-refresh-signing-secret-not-for-deployments';
process.env.STORAGE_DRIVER = 'fs';
process.env.STORAGE_FS_DIR = process.env.E2E_TMP_DIR ?? '/tmp/detailing-test-photos';
