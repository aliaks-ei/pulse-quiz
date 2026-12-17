# Contributing

Use Node.js 22 and install dependencies with `npm install`. Before opening a pull request, run:

```bash
npm run type-check
npm run lint
npx prettier . --check
npm run test
npm run build
```

Commit every D1 schema change in [workers/api/migrations](workers/api/migrations), including exploratory changes. Include verification notes for changes to the Worker, Durable Objects or R2 access. Keep the mock backend in sync with API changes.

Never commit production credentials, real participant data, personal photographs, or build artifacts.
