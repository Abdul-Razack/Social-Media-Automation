import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

/** Node gives up on an address after 250 ms, too short for distant servers on a slow line. */
export const allowSlowConnections = () => setDefaultAutoSelectFamilyAttemptTimeout(3000);
