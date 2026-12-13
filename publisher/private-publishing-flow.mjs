import { authenticateNotionWebhook, publishCurrentDiaryPage } from './cloudflare-deployment.mjs';
import { createDeliveryRecovery } from './delivery-recovery.mjs';

/**
 * Wire the signed intake and hourly recovery to the same publication gate.
 * This exports no public route. Recovery's per-entry lease and the publisher's
 * final promotion lease must use separate namespaces, and production adapters
 * must supply durable claims, an atomic final fence, and real provider proof.
 */
export function createPrivatePublishingFlow({ verificationToken, release, recovery }) {
	if (typeof verificationToken !== 'string' || !verificationToken || !release || !recovery) {
		throw new TypeError('Incomplete private publishing configuration');
	}
	const runner = createDeliveryRecovery({
		...recovery,
		getCurrentSubmission: (...args) => release.getCurrentSubmission(...args),
		processSubmission: (row, { expectedVersion }) => publishCurrentDiaryPage({ pageId: row.pageId, expectedVersion, adapters: release })
			.then(result => {
				if (result.status === 'ignored' && ['not-ready', 'authorization-mismatch', 'unknown-submission'].includes(result.reason)) {
					return { status: 'unchanged' };
				}
				return result.status === 'ignored' && result.reason === 'release-in-progress' ? { status: 'retry' } : result;
			}),
	});
	return {
		async receive(request) {
			const checked = await authenticateNotionWebhook({ request, verificationToken });
			if (checked.status !== 'verified') return checked;
			return runner.handleVerifiedEvent(checked.event);
		},
		reconcile: () => runner.reconcile(),
	};
}
