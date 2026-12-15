/** Component & utility unit tests for @m360/control-tower. */
module.exports = {
  testEnvironment: 'jsdom',
  rootDir: '.',
  testTimeout: 15000,
  modulePathIgnorePatterns: ['<rootDir>/.next/'],
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/src/**/*.spec.tsx'],
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          jsx: 'react-jsx',
          module: 'nodenext',
          moduleResolution: 'nodenext',
          esModuleInterop: true,
        },
      },
    ],
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '\\.css$': '<rootDir>/jest.css-mock.cjs',
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
};
