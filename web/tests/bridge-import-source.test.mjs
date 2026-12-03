import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'

test('stage-5 sources contain no literal private API key, bearer secret or private-key block', async () => {
  const files = [
    'supabase/functions/_shared/bridge-command.ts',
    'supabase/functions/mlf-bridge-import/handler.ts',
    'supabase/functions/mlf-bridge-import/index.ts',
    'supabase/add_mlf_bridge_import.sql',
    'supabase/verify_mlf_bridge_import.sql',
    'supabase/config.toml',
    'scripts/build-bridge-function.mjs',
    'src/lib/external-meals.ts',
    'src/lib/types.ts',
    'tests/bridge-import-http.test.mjs',
    'tests/bridge-import-sql.test.mjs',
  ]
  const credentialPatterns = [
    /\bsb_secret_[A-Za-z0-9_-]{20,}\b/,
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
    /Bearer [a-fA-F0-9]{64}/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  ]
  for (const file of files) {
    const source = await fs.readFile(new URL('../' + file, import.meta.url), 'utf8')
    for (const pattern of credentialPatterns) assert.equal(pattern.test(source), false, `Credential-shaped literal in ${file}`)
  }
})
