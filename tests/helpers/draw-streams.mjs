// KF-03D.0: which planned stream (plan §2.1) each drawing core function belongs to.
// Shared by the parity table and the measurements.
// core function -> planned stream (§1.2, §2.1)
export const STREAM_OF_SITE = {
  "world-actions#rollHotCrops": "world",
  "world-actions#spawnWorldEventIfDue": "world",
  "scheduler-actions#createBulkOrder": "orders",
  "scheduler-actions#createFarmerOrder": "orders",
  "scheduler-actions#scheduleNextBulkOrder": "orders",
  "scheduler-actions#scheduleNextFarmerOrder": "orders",
  "progression-actions#generateQuest": "quests",
  "progression-actions#evolveForLevel": "evolution",
  "economy-actions#beginFieldHarvest": "harvest",
  "economy-actions#finishFieldHarvest": "harvest",
  "economy-actions#beginGreenhouseHarvest": "harvest",
  "economy-actions#finishGreenhouseHarvest": "harvest",
  "world-actions#claimCritter": "harvest",
  "actions#plantFieldPlot": "plant"
};
