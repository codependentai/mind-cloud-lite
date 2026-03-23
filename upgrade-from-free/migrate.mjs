#!/usr/bin/env node

/**
 * Mind Cloud Free → Lite Migration Script
 *
 * Exports data from your Free D1 database and imports it into Lite,
 * handling schema differences automatically.
 *
 * Usage:
 *   node migrate.mjs                          # Interactive prompts
 *   node migrate.mjs --free=mind-free --lite=mind-lite   # Direct
 *   node migrate.mjs --vectors                # Also backfill vectors (requires deployed Lite worker)
 *   node migrate.mjs --dry-run                # Preview without writing
 *
 * Requires: wrangler CLI authenticated (wrangler login)
 */

import { execSync } from "child_process";
import { createInterface } from "readline";

// --- Config ---

const SALIENCE_TO_WEIGHT = {
  foundational: "heavy",
  active: "medium",
  background: "light",
  archive: "light",
};

// --- Helpers ---

function run(cmd) {
  try {
    return execSync(cmd, { encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 });
  } catch (err) {
    console.error(`Command failed: ${cmd}`);
    console.error(err.stderr || err.message);
    process.exit(1);
  }
}

function query(dbName, sql) {
  // Use --json for structured output, parse the results
  const raw = run(
    `wrangler d1 execute ${dbName} --remote --command "${sql.replace(/"/g, '\\"')}" --json`
  );
  try {
    const parsed = JSON.parse(raw);
    // Wrangler returns array of result sets
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed[0].results || [];
    }
    return [];
  } catch {
    console.error("Failed to parse query result:", raw.slice(0, 200));
    return [];
  }
}

function execute(dbName, sql) {
  run(
    `wrangler d1 execute ${dbName} --remote --command "${sql.replace(/"/g, '\\"')}"`
  );
}

function escapeSql(str) {
  if (str === null || str === undefined) return "NULL";
  return `'${String(str).replace(/'/g, "''")}'`;
}

async function ask(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

// --- Main ---

async function main() {
  const args = process.argv.slice(2);
  const flags = {};
  for (const arg of args) {
    if (arg.startsWith("--")) {
      const [key, val] = arg.slice(2).split("=");
      flags[key] = val ?? true;
    }
  }

  const dryRun = !!flags["dry-run"];
  const backfillVectors = !!flags.vectors;

  console.log("\n  Mind Cloud Free → Lite Migration\n");

  if (dryRun) {
    console.log("  DRY RUN — no data will be written\n");
  }

  // Get database names
  let freeDb = flags.free;
  let liteDb = flags.lite;

  if (!freeDb) {
    freeDb = (await ask("  Free database name [mind-free]: ")) || "mind-free";
  }
  if (!liteDb) {
    liteDb = (await ask("  Lite database name [mind-lite]: ")) || "mind-lite";
  }

  console.log(`\n  Free: ${freeDb}`);
  console.log(`  Lite: ${liteDb}\n`);

  // --- Step 1: Export from Free ---

  console.log("  [1/5] Exporting entities from Free...");
  const entities = query(freeDb, "SELECT * FROM entities ORDER BY id");
  console.log(`         Found ${entities.length} entities`);

  console.log("  [2/5] Exporting observations from Free...");
  const observations = query(freeDb, "SELECT * FROM observations ORDER BY id");
  console.log(`         Found ${observations.length} observations`);

  console.log("  [3/5] Exporting relations from Free...");
  const relations = query(freeDb, "SELECT * FROM relations ORDER BY id");
  console.log(`         Found ${relations.length} relations`);

  if (entities.length === 0) {
    console.log("\n  No data found in Free database. Nothing to migrate.");
    process.exit(0);
  }

  // --- Step 2: Check Lite is empty ---

  console.log("  [4/5] Checking Lite database...");
  const existingEntities = query(
    liteDb,
    "SELECT COUNT(*) as count FROM entities"
  );
  const existingCount = existingEntities[0]?.count || 0;

  if (existingCount > 0) {
    console.log(`\n  WARNING: Lite database already has ${existingCount} entities.`);
    const proceed = await ask("  Continue and merge? (y/N): ");
    if (proceed.toLowerCase() !== "y") {
      console.log("  Aborted.");
      process.exit(0);
    }
  }

  // --- Step 3: Import ---

  console.log("  [5/5] Importing into Lite...\n");

  // Track old ID → new ID mapping (IDs may differ if Lite already has data)
  const entityIdMap = new Map();
  let imported = { entities: 0, observations: 0, relations: 0 };
  let skipped = { entities: 0, observations: 0, relations: 0 };

  // Import entities
  for (const e of entities) {
    const sql = `INSERT OR IGNORE INTO entities (name, entity_type, context, created_at, updated_at) VALUES (${escapeSql(e.name)}, ${escapeSql(e.entity_type)}, ${escapeSql(e.context || "default")}, ${escapeSql(e.created_at)}, ${escapeSql(e.created_at)})`;

    if (dryRun) {
      console.log(`    [DRY] ${sql.slice(0, 120)}...`);
    } else {
      execute(liteDb, sql);
    }

    // Get the new ID
    if (!dryRun) {
      const newEntity = query(
        liteDb,
        `SELECT id FROM entities WHERE name = ${escapeSql(e.name)} AND context = ${escapeSql(e.context || "default")}`
      );
      if (newEntity.length > 0) {
        entityIdMap.set(e.id, newEntity[0].id);
        imported.entities++;
      } else {
        skipped.entities++;
      }
    } else {
      entityIdMap.set(e.id, e.id); // In dry run, assume same IDs
      imported.entities++;
    }
  }

  console.log(
    `    Entities:     ${imported.entities} imported, ${skipped.entities} skipped (duplicates)`
  );

  // Import observations with weight mapping
  for (const o of observations) {
    const newEntityId = entityIdMap.get(o.entity_id);
    if (!newEntityId) {
      skipped.observations++;
      continue;
    }

    // Map Free's salience to Lite's weight
    const weight = SALIENCE_TO_WEIGHT[o.salience] || "medium";

    const sql = `INSERT INTO observations (entity_id, content, salience, emotion, weight, added_at) VALUES (${newEntityId}, ${escapeSql(o.content)}, 'active', NULL, ${escapeSql(weight)}, ${escapeSql(o.added_at)})`;

    if (dryRun) {
      console.log(`    [DRY] ${sql.slice(0, 120)}...`);
    } else {
      execute(liteDb, sql);
    }
    imported.observations++;
  }

  console.log(
    `    Observations: ${imported.observations} imported, ${skipped.observations} skipped (orphaned)`
  );

  // Import relations
  for (const r of relations) {
    const sql = `INSERT INTO relations (from_entity, to_entity, relation_type, from_context, to_context, store_in, created_at) VALUES (${escapeSql(r.from_entity)}, ${escapeSql(r.to_entity)}, ${escapeSql(r.relation_type)}, ${escapeSql(r.from_context || "default")}, ${escapeSql(r.to_context || "default")}, ${escapeSql(r.store_in || "default")}, ${escapeSql(r.created_at)})`;

    if (dryRun) {
      console.log(`    [DRY] ${sql.slice(0, 120)}...`);
    } else {
      execute(liteDb, sql);
    }
    imported.relations++;
  }

  console.log(
    `    Relations:    ${imported.relations} imported, ${skipped.relations} skipped`
  );

  // --- Step 4: Verify ---

  if (!dryRun) {
    console.log("\n  Verifying...");

    const liteEntities = query(
      liteDb,
      "SELECT COUNT(*) as count FROM entities"
    );
    const liteObs = query(
      liteDb,
      "SELECT COUNT(*) as count FROM observations"
    );
    const liteRels = query(liteDb, "SELECT COUNT(*) as count FROM relations");

    console.log(`    Lite entities:     ${liteEntities[0]?.count || 0}`);
    console.log(`    Lite observations: ${liteObs[0]?.count || 0}`);
    console.log(`    Lite relations:    ${liteRels[0]?.count || 0}`);
  }

  // --- Step 5: Vector backfill ---

  if (backfillVectors && !dryRun) {
    console.log("\n  Backfilling vectors...");
    console.log(
      "  (This calls your deployed Lite worker to generate embeddings)"
    );

    const liteUrl = await ask(
      "  Lite worker URL (e.g. https://mind-cloud-lite.you.workers.dev): "
    );

    if (liteUrl) {
      try {
        const resp = execSync(
          `curl -s -X POST ${liteUrl}/process`,
          { encoding: "utf-8" }
        );
        console.log(`  Daemon response: ${resp}`);
        console.log(
          "  Note: The daemon indexes hot entities. Full observation vectors"
        );
        console.log(
          "  will be created automatically as you use mind_write going forward."
        );
      } catch (err) {
        console.error("  Vector backfill failed:", err.message);
        console.log(
          "  You can retry later: curl -X POST YOUR_LITE_URL/process"
        );
      }
    }
  }

  // --- Done ---

  console.log("\n  Migration complete!\n");
  console.log("  Next steps:");
  console.log("  1. Update your Claude config to point to Lite (see UPGRADE.md)");
  console.log("  2. Keep Free running as backup for a week or two");
  console.log(
    "  3. New memories will automatically get vector embeddings via mind_write"
  );

  if (!backfillVectors) {
    console.log(
      "\n  Tip: Run with --vectors to backfill semantic search for imported data"
    );
  }

  console.log();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
