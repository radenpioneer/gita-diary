const SCHEDULED_HOUR = '23';
const TZ = 'Asia/Jakarta';
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const SLOT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.000)?Z$/;
const PAGE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

/** Typed, redacted source unavailability. Never attach provider payloads or content. */
export class DailyWritingUnavailableError extends Error {
  constructor(source) {
    if (!['diary', 'dot', 'delivery', 'schedule'].includes(source)) throw new TypeError('Unknown unavailable source');
    super('Daily writing source unavailable: ' + source);
    this.name = 'DailyWritingUnavailableError';
    this.source = source;
  }
}

function localParts(date) {
  const values = Object.fromEntries(dayFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return { day: `${values.year}-${values.month}-${values.day}`, hour: values.hour, minute: values.minute, second: values.second };
}

function completeSnapshot(value) {
  return value && value.complete === true && typeof value.revision === 'string'
    && value.revision.length > 0 && Array.isArray(value.entries)
    && value.entries.every((entry) => entry && typeof entry === 'object'
      && ['entry', 'correction'].includes(entry.kind)
      && typeof entry.createdAt === 'string' && ISO.test(entry.createdAt) && !Number.isNaN(Date.parse(entry.createdAt))
      && typeof entry.status === 'string');
}

function isNewToday(entry, day) {
  return entry.kind === 'entry' && localParts(new Date(entry.createdAt)).day === day;
}

function isPending(entry) {
  return ['Ready', 'Publishing'].includes(entry.status);
}

function validPending(entry) {
  return typeof entry.pageId === 'string' && PAGE_ID.test(entry.pageId)
    && typeof entry.version === 'string' && entry.version.length > 0;
}

function adaptersComplete(adapters) {
  return adapters && [
    'now', 'claimScheduledRun', 'readDiaryDay', 'isDotAvailable', 'recoverPendingSubmission',
    'writeFromGitaInDot', 'writeSpontaneously', 'finishScheduledRun',
  ].every((key) => typeof adapters[key] === 'function');
}

function leaseValid(value) {
  return value && value.claimed === true && typeof value.token === 'string'
    && value.token.length > 0 && Number.isSafeInteger(value.fence) && value.fence > 0;
}

/**
 * Offline workflow for the 23:00 WIB writing check. It does not schedule itself or
 * call Notion/Delivery/Dot. Production adapters must implement an atomic, per-day claim,
 * ensure daily idempotency stays separate from spontaneous writes, and make entry creation
 * idempotent by the supplied key. The writer receives no topic or generated text.
 * Spontaneous writes use a separate adapter path and never consult the daily claim.
 */
export function createDailyWritingOrchestrator(adapters) {
  if (!adaptersComplete(adapters)) throw new TypeError('Invalid daily writing adapters');

  return {
    async submitSpontaneous(request) {
      return adapters.writeSpontaneously(request);
    },
    async runDailyCheck({ scheduledFor } = {}) {
      const now = new Date(adapters.now());
      if (Number.isNaN(now.valueOf())) return { status: 'unavailable', reason: 'clock-unavailable' };
      const current = localParts(now);
      if (typeof scheduledFor !== 'string' || !SLOT.test(scheduledFor) || Number.isNaN(Date.parse(scheduledFor))) {
        return { status: 'missed', reason: 'invalid-scheduled-slot' };
      }
      const slot = new Date(scheduledFor);
      const intended = localParts(slot);
      if (intended.hour !== SCHEDULED_HOUR || intended.minute !== '00' || intended.second !== '00') {
        return { status: 'missed', reason: 'invalid-scheduled-slot' };
      }
      if (intended.day !== current.day) return { status: 'missed', reason: 'scheduled-day-mismatch' };
      if (now < slot) return { status: 'missed', reason: 'outside-scheduled-window' };
      const day = intended.day;

      const key = `gita-diary:scheduled-writing:${day}`;
      let lease;
      try { lease = await adapters.claimScheduledRun({ day, key, leaseSeconds: 600 }); }
      catch { return { status: 'unavailable', reason: 'schedule-state-unavailable', diaryDay: day }; }
      if (!leaseValid(lease)) {
        if (lease?.claimed === false && lease.reason === 'completed') return { status: 'already-checked' };
        if (lease?.claimed === false && lease.reason === 'in-progress') return { status: 'in-progress' };
        return { status: 'unavailable', reason: 'schedule-state-unavailable', diaryDay: day };
      }

      const finish = async (outcome, result) => {
        try {
          const saved = await adapters.finishScheduledRun({ day, key, leaseToken: lease.token, fence: lease.fence, outcome });
          if (saved === false) return { status: 'stale-run', reason: 'fencing-conflict', diaryDay: day };
          if (saved !== true) return { status: 'unavailable', reason: 'schedule-state-unavailable', diaryDay: day };
          return result;
        } catch {
          return { status: 'unavailable', reason: 'schedule-state-unavailable', diaryDay: day };
        }
      };

      let snapshot;
      try { snapshot = await adapters.readDiaryDay({ day }); }
      catch { return finish('unavailable', { status: 'unavailable', reason: 'diary-source-unavailable', diaryDay: day }); }
      if (!completeSnapshot(snapshot)) return finish('unavailable', { status: 'unavailable', reason: 'diary-source-incomplete', diaryDay: day });

      const recoverPending = async (entries) => {
        for (const submission of entries.filter(isPending)) {
          if (!validPending(submission)) return 'invalid';
          try {
            const recovered = await adapters.recoverPendingSubmission({
              pageId: submission.pageId,
              version: submission.version,
              status: submission.status,
              day,
              idempotencyKey: `${key}:recovery:${submission.pageId}:${submission.version}`,
              leaseToken: lease.token,
              fence: lease.fence,
            });
            if (!recovered || !['published', 'unchanged', 'needs-revision'].includes(recovered.status)) return 'pending';
          } catch {
            // Delivery recovery remains its own retrying workflow. Never write a duplicate here.
            return 'pending';
          }
        }
        return 'complete';
      };
      const firstRecovery = await recoverPending(snapshot.entries);
      if (firstRecovery === 'invalid') return finish('unavailable', { status: 'unavailable', reason: 'diary-source-incomplete', diaryDay: day });
      if (firstRecovery === 'pending') return finish('pending-recovery', { status: 'pending-recovery', diaryDay: day });

      if (snapshot.entries.some((entry) => isNewToday(entry, day))) {
        return finish('entry-already-today', { status: 'skipped', reason: 'entry-already-today' });
      }

      // Re-read before prompting so spontaneous submissions or deliveries arriving during recovery count.
      let latest;
      try { latest = await adapters.readDiaryDay({ day }); }
      catch { return finish('unavailable', { status: 'unavailable', reason: 'diary-source-unavailable', diaryDay: day }); }
      if (!completeSnapshot(latest)) return finish('unavailable', { status: 'unavailable', reason: 'diary-source-incomplete', diaryDay: day });
      const secondRecovery = await recoverPending(latest.entries);
      if (secondRecovery === 'invalid') return finish('unavailable', { status: 'unavailable', reason: 'diary-source-incomplete', diaryDay: day });
      if (secondRecovery === 'pending') return finish('pending-recovery', { status: 'pending-recovery', diaryDay: day });
      if (latest.entries.some((entry) => isNewToday(entry, day))) {
        return finish('entry-already-today', { status: 'skipped', reason: 'entry-already-today' });
      }

      let available;
      try { available = await adapters.isDotAvailable({ diaryDay: day }); }
      catch (error) {
        if (error instanceof DailyWritingUnavailableError && error.source === 'dot') available = false;
        else return finish('unavailable', { status: 'unavailable', reason: 'availability-check-unavailable', diaryDay: day });
      }
      if (available !== true) return finish('missed', { status: 'missed', reason: 'dot-unavailable', diaryDay: day });

      try {
        const written = await adapters.writeFromGitaInDot({
          day,
          snapshotRevision: latest.revision,
          idempotencyKey: key,
          writer: 'Gita in Dot',
          topic: null,
          readyPolicy: 'Gita-explicit-authorization',
          leaseToken: lease.token,
          fence: lease.fence,
        });
        if (!written || !['created', 'already-created'].includes(written.status) || written.diaryDay !== day) {
          return finish('unavailable', { status: 'unavailable', reason: 'entry-write-unverified', diaryDay: day });
        }
        return finish('prompted', { status: 'prompted' });
      } catch (error) {
        if (error instanceof DailyWritingUnavailableError && error.source === 'dot') {
          return finish('missed', { status: 'missed', reason: 'dot-unavailable', diaryDay: day });
        }
        return finish('unavailable', { status: 'unavailable', reason: 'entry-write-unavailable', diaryDay: day });
      }
    },
  };
}
