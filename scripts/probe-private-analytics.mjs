import { pathToFileURL } from 'node:url';

export const HOST = 'gita.radenpioneer.net';
const URL = 'https://api.cloudflare.com/client/v4/graphql';
const query = `query BlogHtml($zone: string!, $filter: filter) {
  viewer { zones(filter: { zoneTag: $zone }) {
    zoneTag
    groups: httpRequestsAdaptiveGroups(limit: 250, filter: $filter) {
      count
      dimensions { clientCountryName }
    }
  } }
}`;

export async function readBlogAggregate({ zone, token, start, end, request = fetch }) {
  if (!/^[a-f0-9]{32}$/i.test(zone || '') || !token || /\s/.test(token)) return 'missing-config';
  try {
    const response = await request(URL, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query, variables: { zone, filter: {
          clientRequestHTTPHost: HOST, requestSource: 'eyeball',
          edgeResponseStatus_geq: 200, edgeResponseStatus_lt: 300,
          edgeResponseContentTypeName: 'html',
          datetime_geq: start.toISOString().replace(/\.\d{3}Z$/, 'Z'),
          datetime_lt: end.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        } },
      }),
    });
    if ([401, 403].includes(response.status)) return 'access-denied';
    if (!response.ok) return 'provider-unavailable';
    const payload = await response.json();
    if (payload.errors?.length) {
      const messages = payload.errors.map(x => String(x.message || ''));
      if (messages.some(x => /does not have permission|not authorized|access denied/i.test(x))) return 'access-denied';
      if (messages.some(x => /unknown arg|cannot query field|does not have access to the path|filter.*not supported/i.test(x))) return 'unsupported-host-aggregate';
      return 'provider-unavailable';
    }
    const zones = payload.data?.viewer?.zones;
    if (zones?.length !== 1 || zones[0].zoneTag?.toLowerCase() !== zone.toLowerCase()) return 'invalid-response';
    const groups = zones[0].groups;
    if (!Array.isArray(groups) || groups.length >= 250 ||
      groups.some(x => !Number.isSafeInteger(x.count) || x.count < 0 ||
        !(x.dimensions?.clientCountryName === '' || x.dimensions?.clientCountryName === null || /^[A-Z]{2}$/.test(x.dimensions?.clientCountryName)))) return 'invalid-response';
    return { groups };
  } catch {
    return 'provider-unavailable';
  }
}

export async function probeAnalytics({ now = new Date(), ...rest }) {
  const end = new Date(now.getTime() - 5 * 60_000);
  const start = new Date(end.getTime() - 2 * 60 * 60_000);
  const result = await readBlogAggregate({ ...rest, start, end });
  return typeof result === 'string' ? result : (result.groups.length ? 'verified-aggregate' : 'verified-empty-window');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await probeAnalytics({ zone: process.env.DIARY_PROBE_ZONE_ID, token: process.env.DIARY_PROBE_TOKEN });
  console.log('Private blog analytics probe: ' + result);
  if (!result.startsWith('verified-')) process.exitCode = 1;
}
