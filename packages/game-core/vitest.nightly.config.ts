import { defineConfig } from "vitest/config";

// Only the nightly checks (`npm run nightly`, the nightly workflow); `npm test` never picks up `*.nightly.ts`.
export default defineConfig({ test: { include: ["src/**/*.nightly.ts"], testTimeout: 600_000 } });
