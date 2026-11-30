/** Jest config for the API (ts-jest). Unit specs live next to source as *.spec.ts. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@nexus/database$': '<rootDir>/../../../packages/database/src/index.ts',
  },
};
