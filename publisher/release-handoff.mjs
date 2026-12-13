import { verifiedBundleObjects } from './release-reader.mjs';

// Private publisher capability; not an endpoint. Pass only validated public
// build artifacts. A separate authenticated editor owns approve/revoke.
export function createReleaseHandoff({control,readObject,createObject}) {
	return {
		async publish(input,bundle) {
			const command = {...input,action:'activate'};
			const view = await control.inspect(command);
			if (view.result !== 'eligible') return view;
			if (bundle?.digest !== command.bundle || !(bundle.objects instanceof Map)) {
				return {result:'bundle-unverified',state:view.state};
			}
			try {
				for await (const [key,bytes] of verifiedBundleObjects(key=>bundle.objects.get(key),command.bundle)) {
					try {
						// This adapter must be create-only. Resolve ambiguous writes by readback.
						await createObject(key,bytes);
					} catch { /* confirmed by the verified read below */ }
				}
				for await (const _ of verifiedBundleObjects(readObject,command.bundle)) {
					// The read verifies every route body before changing the active digest.
				}
			} catch {
				return {result:'bundle-unverified',state:view.state};
			}
			// Inspect is not authority: execute must still atomically compete
			// with revocation, even after all candidate artifacts exist.
			return control.execute(command);
		},
	};
}
