// Runs the personal-data cleanup (dataRetention.purgeExpired) against the real
// database: once when the server starts, then every RETENTION_RUN_HOURS. The
// numbers are in limits.ts; the logic - and its tests - are in dataRetention.ts.

import { getDb } from "./db";
import { PurgeReport, purgeExpired, RetentionPolicy } from "./dataRetention";
import { LIMITS } from "./limits";

const POLICY: RetentionPolicy = {
  loginAttemptDays: LIMITS.RETENTION_LOGIN_ATTEMPT_DAYS,
  registeredIpDays: LIMITS.RETENTION_REGISTERED_IP_DAYS,
  privateMessageDays: LIMITS.RETENTION_PRIVATE_MESSAGE_DAYS,
};

function describe(report: PurgeReport): string {
  return (
    `${report.loginAttempts} login record(s), ${report.registeredIps} registration IP(s), ` +
    `${report.privateMessages} private message(s)`
  );
}

/** One cleanup pass. Never throws: a failure is logged and the server carries on. */
function runOnce(): void {
  try {
    const report = purgeExpired(getDb(), POLICY);
    if (report.loginAttempts + report.registeredIps + report.privateMessages > 0) {
      console.log(`Data retention: removed ${describe(report)}.`);
    }
  } catch (err) {
    console.error(`Data retention: cleanup failed (${(err as Error).message}) - will try again next time.`);
  }
}

/** Starts the cleanup: one pass now, then one every RETENTION_RUN_HOURS. */
export function startRetention(): void {
  console.log(
    `Data retention: login records ${POLICY.loginAttemptDays} days, registration IPs ${POLICY.registeredIpDays} days, ` +
      `private messages ${POLICY.privateMessageDays} days.`
  );
  runOnce();
  // unref(): this timer alone must never keep the process alive.
  setInterval(runOnce, LIMITS.RETENTION_RUN_HOURS * 60 * 60 * 1000).unref();
}
