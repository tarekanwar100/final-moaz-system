// Regression contract: every bind parameter used inside jsonb_build_object / jsonb_build_array must carry an explicit SQL type.
// PostgreSQL cannot infer the type of an untyped parameter there and fails the statement with 42P08. Found in the inter-office
// receive, return and cancel paths and in the office-access removal audit. Static scan of the TypeScript sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

function jsonbCallArguments(source) {
  const calls = [];
  const re = /jsonb_build_(object|array)\(/g;
  let m;
  while ((m = re.exec(source))) {
    let depth = 1;
    let j = re.lastIndex;
    while (j < source.length && depth > 0) {
      if (source[j] === '(') depth += 1;
      else if (source[j] === ')') depth -= 1;
      j += 1;
    }
    calls.push({ index: m.index, args: source.slice(re.lastIndex, j - 1) });
  }
  return calls;
}

test('every jsonb_build_* bind parameter in backend/src has an explicit SQL type', () => {
  const offenders = [];
  for (const file of readdirSync(srcDir).filter((f) => f.endsWith('.ts'))) {
    const source = readFileSync(join(srcDir, file), 'utf8');
    for (const call of jsonbCallArguments(source)) {
      for (const p of call.args.matchAll(/\$(\d+)(?!\d)/g)) {
        const after = p.index + p[0].length;
        if (call.args.slice(after, after + 2) !== '::') {
          const line = source.slice(0, call.index).split('\n').length;
          offenders.push(`${file}:${line} $${p[1]}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], 'untyped bind parameters inside jsonb builders: ' + offenders.join(', '));
});

test('the known defect sites carry explicit types', () => {
  const inter = readFileSync(join(srcDir, 'exchange-interoffice-routes.ts'), 'utf8');
  const auth = readFileSync(join(srcDir, 'auth-routes.ts'), 'utf8');
  assert.ok(inter.includes("'receiver_document_id',$5::uuid))"));
  assert.ok(inter.includes("receiver_document_id=$5::uuid,received_by=$6"));
  assert.ok(inter.includes("return_transfer_document_id=$4::uuid,status_log"));
  assert.ok(inter.includes("'return_document_id',$4::uuid))"));
  assert.ok(inter.includes("'reason',$3::text)"));
  assert.ok(auth.includes("'remaining_offices', $4::boolean)"));
});
