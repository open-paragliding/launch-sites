// The thread of startChecker in queue-worker.mjs: checks one entry after another with the data of the repository.

import { parentPort } from "node:worker_threads";

import { readSources } from "./pipeline.mjs";
import { ROOT } from "./pull-request.mjs";
import { planEntry } from "./queue-worker.mjs";
import { withTranslations } from "./translations.mjs";

const input = await withTranslations(ROOT, await readSources(ROOT));
parentPort.on("message", (entry) => parentPort.postMessage(planEntry(entry, { input, now: new Date() })));
parentPort.postMessage("ready");
