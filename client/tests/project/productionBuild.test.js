// @vitest-environment node
import { afterEach, beforeAll, expect, it } from 'vitest';
import path from 'path';
import { resolveConfig } from 'vite';

const before = process.env.NODE_ENV;
afterEach(() => { process.env.NODE_ENV = before; });
const configFile = path.resolve(__dirname, '../../vite.config.js');

// What Vite and its plugins load once takes seconds next to other work, and would count as the time of a test
beforeAll(async () => {
  for (const env of ['development', 'test']) {
    process.env.NODE_ENV = env;
    await resolveConfig({ configFile, logLevel: 'silent' }, 'build');
  }
  process.env.NODE_ENV = before;
}, 60000);

// One of the two sites was built with NODE_ENV=development in its settings: the slow React, all the logging, and a song for
// developers instead of an empty project, while the other site had none of that.
it.each(['development', 'test', 'production'])('a build is a production build, also where NODE_ENV says %s', async (env) => {
  process.env.NODE_ENV = env;
  const config = await resolveConfig({ configFile, logLevel: 'silent' }, 'build');
  expect([config.isProduction, config.env.DEV, config.env.PROD, process.env.NODE_ENV]).toEqual([true, false, true, 'production']);
});

it('the studio under development stays one', async () => {
  process.env.NODE_ENV = 'development';
  const config = await resolveConfig({ configFile, logLevel: 'silent' }, 'serve');
  expect([config.isProduction, config.env.DEV]).toEqual([false, true]);
});
