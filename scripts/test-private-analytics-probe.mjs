import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeAnalytics } from './probe-private-analytics.mjs';

const zone = 'a'.repeat(32);
const setup = { zone, token: 'synthetic-token', now: new Date('2026-12-13T09:15:00Z') };
const reply = payload => new Response(JSON.stringify(payload), { status: 200 });

test('probe requests only successful external HTML aggregate for the exact diary hostname', async () => {
  let invoked = false;
  const outcome = await probeAnalytics({ ...setup, request: async (url, options) => {
    invoked = true;
    assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql');
    assert.equal(options.redirect, 'error');
    const { query, variables } = JSON.parse(options.body);
    assert.match(query, /httpRequestsAdaptiveGroups/);
    assert.doesNotMatch(query, /clientIP|userAgent|clientRequestPath/);
    assert.equal(variables.filter.clientRequestHTTPHost, 'gita.radenpioneer.net');
    assert.equal(variables.filter.edgeResponseContentTypeName, 'html');
    assert.equal(variables.filter.edgeResponseStatus_geq, 200);
    assert.equal(variables.filter.edgeResponseStatus_lt, 300);
    return reply({data:{viewer:{zones:[{zoneTag:zone,groups:[{count:4,dimensions:{clientCountryName:'ID'}}]}]}}});
  }});
  assert.equal(invoked, true);
  assert.equal(outcome, 'verified-aggregate');
});
test('failing analytics responses produce a fixed non-sensitive status', async () => {
  assert.equal(await probeAnalytics({ ...setup, token: '', request: () => assert.fail() }), 'missing-config');
  assert.equal(await probeAnalytics({ ...setup, request: () => reply({errors:[{message:'Actor does not have permission'}]}) }), 'access-denied');
  assert.equal(await probeAnalytics({ ...setup, request: () => reply({errors:[{message:'filter: unknown arg'}]}) }), 'unsupported-host-aggregate');
  assert.equal(await probeAnalytics({ ...setup, request: () => reply({data:{viewer:{zones:[]}}}) }), 'invalid-response');
});
