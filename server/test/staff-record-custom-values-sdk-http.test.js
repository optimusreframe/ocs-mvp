import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../app.js';
import { demoActors } from '../actors.js';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { createStaffClaimsWorkspace } from '../../src/staff-claims-workspace.js';

const pool = new pg.Pool({ connectionString: assertOcsTestDatabaseUrl(localAppDatabaseUrl(), 'ocs_app').href, max: 4 });
const admin = new pg.Pool({ connectionString: assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin').href, max: 2 });
after(async () => { await pool.end(); await admin.end(); });

async function syntheticOpenRecords(actor, agency) {
  const clientId = randomUUID();
  const propertyId = randomUUID();
  const workflowId = randomUUID();
  const claimId = randomUUID();

  await admin.query(
    "INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'T1978 Synthetic custom-values client','active',$3)",
    [clientId, agency, actor.id],
  );
  await admin.query(
    "INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'T1978 Synthetic Way','Orlando','FL','32801','active')",
    [propertyId, agency, clientId],
  );
  await admin.query(
    "INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake',$3::jsonb,$4::jsonb)",
    [workflowId, agency, JSON.stringify([{ key: 'intake' }]), JSON.stringify([])],
  );
  await admin.query(
    "INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'water','2026-11-12','FL','intake','open',$6,1,$7)",
    [claimId, agency, clientId, propertyId, `T1978-${claimId.slice(0, 12)}`, workflowId, actor.id],
  );

  const opened = await admin.query('SELECT status,version FROM claims WHERE agency_id=$1 AND id=$2', [agency, claimId]);
  assert.deepEqual(opened.rows, [{ status: 'open', version: 1 }]);
  return { clientId, claimId };
}

test('record custom values SDK uses owned open synthetic Client/Claim HTTP records, exact replay and minimal SQL audit', async () => {
  const actor = demoActors['admin-a'];
  const agency = actor.agencyId;
  const records = await syntheticOpenRecords(actor, agency);
  const app = await buildApp({ pool, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, globalRateLimitMax: 10000 });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  let lose = false;
  let role = 'admin-a';
  const wire = [];
  const sdk = createStaffClaimsWorkspace({
    agencyId: agency,
    fetchImpl: async (path, options = {}) => {
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['x-ocs-agency-id'], agency);
      const event = {
        path,
        method: options.method ?? 'GET',
        body: options.body,
        key: options.headers['idempotency-key'],
        version: options.headers['if-match'],
        status: null,
      };
      wire.push(event);
      const response = await fetch(new URL(path, address), {
        ...options,
        headers: { ...options.headers, 'x-ocs-demo-actor': role },
      });
      event.status = response.status;
      if (lose && options.method === 'PATCH') {
        lose = false;
        assert.equal(response.status, 200, await response.clone().text());
        await response.arrayBuffer();
        throw Error('Synthetic ACK loss after commit');
      }
      return response;
    },
  });

  try {
    for (const entity of ['client', 'claim']) {
      const id = entity === 'client' ? records.clientId : records.claimId;
      const table = entity === 'client' ? 'clients' : 'claims';
      const key = `t1978_${randomUUID().replaceAll('-', '').slice(0, 16)}_${entity}`;
      const fields = {
        flag: key,
        amount: `${key}_amount`,
        day: `${key}_day`,
        choice: `${key}_choice`,
        note: `${key}_note`,
      };
      const fieldTypes = [
        [fields.flag, 'boolean'],
        [fields.amount, 'number'],
        [fields.day, 'date'],
        [fields.choice, 'select'],
        [fields.note, 'text'],
      ];
      for (const [fieldKey, type] of fieldTypes) {
        await admin.query(
          `INSERT INTO agency_custom_fields(id,agency_id,entity_type,field_key,label,field_type,options,read_roles,write_roles,created_by,updated_by)
           VALUES($1,$2,$3,$4,'Synthetic SDK field',$5,$6::jsonb,ARRAY['adjuster','accounting'],ARRAY['adjuster','accounting'],$7,$7)`,
          [randomUUID(), agency, entity, fieldKey, type, JSON.stringify(type === 'select' ? ['Literal <i>option</i>'] : []), actor.id],
        );
      }

      const ownedRecord = await admin.query(`SELECT id,status,version FROM ${table} WHERE agency_id=$1 AND id=$2`, [agency, id]);
      assert.equal(ownedRecord.rowCount, 1);
      assert.equal(ownedRecord.rows[0].id, id);
      if (entity === 'claim') assert.equal(ownedRecord.rows[0].status, 'open', 'the update fixture is controlled and explicitly open');

      const values = {
        [fields.flag]: false,
        [fields.amount]: 0,
        [fields.day]: '2026-11-12',
        [fields.choice]: 'Literal <i>option</i>',
        [fields.note]: 'Synthetic <b>literal</b>',
      };
      const before = await sdk.readCustomFieldValues(entity, id);
      assert.equal(before.items.find(field => field.fieldKey === fields.flag).value, null);
      const nonce = randomUUID();
      lose = true;
      await assert.rejects(() => sdk.updateCustomFieldValues(entity, id, before.version, values, nonce), /ACK loss/);
      const receipt = await sdk.updateCustomFieldValues(entity, id, before.version, values, nonce);
      assert.equal(receipt.version, before.version + 1);
      assert.deepEqual(receipt.changedFields, Object.values(fields).sort());

      const after = await sdk.readCustomFieldValues(entity, id);
      assert.equal(after.version, receipt.version);
      for (const [fieldKey, value] of Object.entries(values)) {
        assert.equal(after.items.find(field => field.fieldKey === fieldKey).value, value);
      }
      assert.ok(Object.isFrozen(after.items));

      const writes = wire.filter(event => event.path.endsWith(`/${id}/custom-fields`) && event.method === 'PATCH');
      assert.deepEqual(
        Object.fromEntries(['path', 'method', 'body', 'key', 'version'].map(key => [key, writes[0][key]])),
        Object.fromEntries(['path', 'method', 'body', 'key', 'version'].map(key => [key, writes[1][key]])),
      );
      assert.deepEqual((await admin.query(
        'SELECT changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type=$3',
        [agency, id, `${entity}.custom_fields.updated`],
      )).rows, [{ changes: { changedFieldCount: 5 } }]);

      const cleared = await sdk.updateCustomFieldValues(
        entity,
        id,
        after.version,
        Object.fromEntries(Object.values(fields).map(fieldKey => [fieldKey, null])),
        randomUUID(),
      );
      assert.equal(cleared.version, after.version + 1);
      const empty = await sdk.readCustomFieldValues(entity, id);
      assert.ok(empty.items.filter(field => Object.values(fields).includes(field.fieldKey)).every(field => field.value === null));

      role = 'accounting-a';
      if (entity === 'client') {
        await assert.rejects(
          () => sdk.updateCustomFieldValues(entity, id, after.version, { [fields.flag]: true }, randomUUID()),
          error => error.status === 403 && !error.message.includes('Admin'),
        );
      } else {
        await assert.rejects(() => sdk.readCustomFieldValues(entity, id), error => error.status === 403);
      }
      role = 'admin-a';

      if (entity === 'claim') {
        await admin.query("UPDATE claims SET stage='closed',status='closed' WHERE agency_id=$1 AND id=$2", [agency, id]);
        const closedBefore = await admin.query('SELECT status,version,custom_values FROM claims WHERE agency_id=$1 AND id=$2', [agency, id]);
        assert.equal(closedBefore.rows[0].status, 'closed');
        const auditsBefore = await admin.query(
          "SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.custom_fields.updated' ORDER BY id",
          [agency, id],
        );
        const closedRead = await sdk.readCustomFieldValues('claim', id);
        const closedWriterStart = wire.length;
        await assert.rejects(
          () => sdk.updateCustomFieldValues('claim', id, closedRead.version, { [fields.flag]: true }, randomUUID()),
          error => error.status === 409,
        );
        const closedWrite = wire.slice(closedWriterStart).find(event => event.method === 'PATCH');
        assert.equal(closedWrite.status, 409);
        assert.deepEqual(
          (await admin.query('SELECT status,version,custom_values FROM claims WHERE agency_id=$1 AND id=$2', [agency, id])).rows,
          closedBefore.rows,
          'rejection on a closed Claim leaves version and custom values unchanged',
        );
        assert.deepEqual(
          (await admin.query(
            "SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.custom_fields.updated' ORDER BY id",
            [agency, id],
          )).rows,
          auditsBefore.rows,
          'rejection on a closed Claim adds no application audit',
        );
      }
    }

    console.log('PASS H: real loopback HTTP for owned synthetic Client and open Claim; exact ACK-loss replay; five JSON field types and null clearing; one audit per logical update; accounting denied; closed Claim write rejected with no version, value, or audit change. Not browser/OIDC/staging/production.');
  } finally {
    await app.close();
  }
});
