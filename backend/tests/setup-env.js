// Loaded first by every test file. Never touches the real dev database.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-test-secret-test-secret-123';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'tssa_test';
process.env.DB_USER = process.env.DB_USER || 'tssa';
process.env.AUTH_RATE_LIMIT_MAX = '10000';
