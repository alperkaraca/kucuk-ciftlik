import { readFileSync } from "node:fs";
import { fixedTicks, replay, replayHeader, verifyReplay } from "../tests/helpers/replay.mjs";

function example() {
  const t0 = 1_760_000_000_000;
  const events = [
    { t: t0, type: "plant" },
    ...fixedTicks(t0, 2),
    { t: t0 + 600, type: "reload" },
    { t: t0 + 600_000, type: "harvest" },
    { t: t0 + 600_000, type: "sell", payload: "wheat" }
  ].map((event, index) => ({ ...event, seq: index + 1 }));
  return { ...replayHeader(), t0, start: "normal", seed: [11, 22], events };
}

try {
  const [command, file, expected] = process.argv.slice(2);
  let result;
  if (command === "example" && !file) result = example();
  else if (command === "run" && file && !expected) result = replay(JSON.parse(readFileSync(file, "utf8")));
  else if (command === "verify" && file && expected) {
    verifyReplay(JSON.parse(readFileSync(file, "utf8")), JSON.parse(readFileSync(expected, "utf8")));
    result = { verified: true };
  } else throw new Error("Usage: node scripts/replay-farm.mjs example | run LOG | verify LOG TRACE");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
