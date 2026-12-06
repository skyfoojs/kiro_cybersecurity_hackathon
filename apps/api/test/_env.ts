// Imported first: ESM hoists imports, so env must be set in a module that loads before ../src/env.
process.env.VALIDATOR_API_KEY = 'test-key';
process.env.VALIDATOR_BASE_URL = 'https://validator.invalid/v1';
