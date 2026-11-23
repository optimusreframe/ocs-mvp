import { randomUUID } from 'node:crypto';

const allowedCapabilities = new Set([
  'platform.support_access.request',
  'platform.agencies.manage',
  'platform.billing.manage',
  'platform.operators.manage',
  'platform.contact_keys.manage',
]);

export function parseFirstOperatorBootstrapInput({ principalId, capabilities }) {
  const normalizedPrincipalId = String(principalId ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalizedPrincipalId)) {
    throw new Error('Provide an existing verified principal UUID through OCS_BOOTSTRAP_PLATFORM_PRINCIPAL_ID.');
  }
  const normalizedCapabilities = [...new Set(String(capabilities ?? '').split(',').map((item) => item.trim()).filter(Boolean))];
  if (normalizedCapabilities.length === 0
    || normalizedCapabilities.length > 5
    || normalizedCapabilities.some((capability) => !allowedCapabilities.has(capability))
    || !normalizedCapabilities.includes('platform.operators.manage')) {
    throw new Error('Capabilities must be a comma-separated allowlist and include platform.operators.manage.');
  }
  return { principalId: normalizedPrincipalId, capabilities: normalizedCapabilities.sort(), eventId: randomUUID() };
}

export async function bootstrapFirstPlatformOperator(client, { principalId, capabilities, eventId }) {
  await client.query('BEGIN');
  try {
    const role = await client.query('SELECT session_user AS role');
    if (role.rows[0]?.role !== 'ocs_admin') throw new Error('First-operator bootstrap requires the local ocs_admin role.');

    await client.query('SELECT pg_advisory_xact_lock(9173162,1)');
    const existing = await client.query('SELECT 1 FROM public.platform_operators LIMIT 1');
    if (existing.rowCount > 0) throw new Error('First-operator bootstrap is closed because an operator already exists.');

    const identity = await client.query(`
      SELECT principal.id
      FROM public.auth_principals AS principal
      JOIN public.auth_identity_bindings AS binding
        ON binding.principal_id=principal.id AND binding.status='active'
      WHERE principal.id=$1 AND principal.status='active'
      LIMIT 1
      FOR SHARE OF principal,binding
    `, [principalId]);
    if (identity.rowCount !== 1) throw new Error('The principal must have an active, verified identity binding before bootstrap.');

    await client.query(`
      INSERT INTO public.platform_operators(principal_id,status,capabilities,version,updated_at)
      VALUES($1,'active',$2::text[],1,clock_timestamp())
    `, [principalId, capabilities]);
    await client.query(`
      INSERT INTO public.platform_operator_events(
        event_id,actor_principal_id,subject_principal_id,event_type,prior_status,next_status,
        prior_capabilities,next_capabilities,prior_version,next_version
      ) VALUES($1,$2,$2,'operator.created',NULL,'active',ARRAY[]::text[],$3::text[],NULL,1)
    `, [eventId, principalId, capabilities]);
    await client.query('COMMIT');
    return { principalId, status: 'active', capabilities };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
