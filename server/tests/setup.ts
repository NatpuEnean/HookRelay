process.env.NODE_ENV = 'test';
process.env.PORT = '3000';
process.env.TRUST_PROXY_HOPS = '0';
process.env.CORS_ORIGINS = 'https://allowed.example';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/hookrelay-test';
process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';
process.env.JWT_ACCESS_TOKEN_TTL_SECONDS = '900';
process.env.ENDPOINT_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');