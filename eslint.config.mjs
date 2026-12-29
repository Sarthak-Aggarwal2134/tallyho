import tseslint from 'typescript-eslint'

const nodeBuiltins = [
  { name: 'node:*', message: 'Renderer code must not import Node.' },
  ...['fs', 'path', 'os', 'child_process', 'crypto', 'net', 'http', 'https', 'stream', 'url', 'util', 'electron', 'node-pty'].map(
    (name) => ({ name, message: 'Renderer code must not import Node or Electron.' })
  )
]

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'node_modules/**', 'docs/**', 'fixtures/**', 'tests/fixtures/**', '.superpowers/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: nodeBuiltins, patterns: ['node:*'] }]
    }
  }
)
