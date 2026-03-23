# Upgrading from Mind Cloud Free to Lite

Already using Mind Cloud Free? This guide walks you through migrating your existing memories to Mind Cloud Lite without starting over.

## What You Keep

Your core data transfers cleanly:

- **Entities** — all your people, concepts, events
- **Observations** — everything recorded about those entities
- **Relations** — all connections between entities

## What Changes

| Aspect | Free | Lite |
|--------|------|------|
| **Tools** | 14 (granular) | 9 (consolidated, token-efficient) |
| **Search** | Text-based (LIKE) | Semantic (vector-based) |
| **Infrastructure** | D1 only | D1 + Vectorize + Workers AI |
| **Authentication** | None | Secret path or Bearer token |
| **Background processing** | None | Daemon every 6 hours |
| **New features** | — | Identity graph, threads, context awareness, relational state, journals |

## What You Gain

- **Semantic search** — find memories by meaning, not just keywords
- **Identity graph** — structured self-concept that persists across sessions
- **Threads** — intentions that carry across sessions until resolved
- **Context awareness** — situational state layer
- **Relational state** — track feelings toward people over time
- **Subconscious daemon** — automatic pattern detection and mood tracking
- **87% smaller tool descriptions** — saves ~8,700 tokens per conversation

## Prerequisites

Before starting:

1. Your Free instance is working and has data you want to keep
2. You have Node.js installed (for the migration script)
3. You have Wrangler CLI installed and authenticated (`wrangler login`)

## Step 1: Set Up Lite Infrastructure

Create the Cloudflare resources Lite needs:

```bash
# Create the D1 database
wrangler d1 create mind-lite

# Create the Vectorize index (for semantic search)
wrangler vectorize create mind-lite-vectors --dimensions=384 --metric=cosine
```

Save both IDs — you'll need them for `wrangler.toml`.

## Step 2: Configure Lite

```bash
cd mind-cloud-lite

# Copy the example config
cp wrangler.toml.example wrangler.toml
```

Edit `wrangler.toml`:

1. Paste your D1 database ID into `database_id`
2. The Vectorize index name should match what you created (`mind-lite-vectors`)
3. Set your auth secret (see Step 3)

## Step 3: Set Your Secret Path

Open `src/index.ts` and find these lines near the bottom:

```typescript
const SECRET_PATH = "/mcp/YOUR-SECRET-HERE";
const AUTH_CLIENT_SECRET = "YOUR-SECRET-HERE";
```

Replace `YOUR-SECRET-HERE` with a strong random string. This is how Claude authenticates with your server. Use the same value for both lines.

Example (generate your own!):
```typescript
const SECRET_PATH = "/mcp/k8x2mP9qR4wL7nBv";
const AUTH_CLIENT_SECRET = "k8x2mP9qR4wL7nBv";
```

## Step 4: Deploy Lite (Empty)

```bash
# Run all migrations
wrangler d1 migrations apply mind-lite --remote

# Deploy the worker
npm run deploy
```

Verify it's running:
```bash
curl https://mind-cloud-lite.YOUR-SUBDOMAIN.workers.dev/health
```

You should see: `{"status":"ok","service":"mind-cloud-lite","version":"1.0.0"}`

## Step 5: Export Your Free Data

You have two options:

### Option A: Use the Migration Script (Recommended)

```bash
cd mind-cloud-lite/upgrade-from-free
npm install
node migrate.mjs
```

The script will prompt you for your Free and Lite database names and handle everything automatically. See `migrate.mjs` for details.

### Option B: Manual Export via Wrangler

```bash
# Export from Free
wrangler d1 execute mind-free --remote --command "SELECT * FROM entities" --json > entities.json
wrangler d1 execute mind-free --remote --command "SELECT * FROM observations" --json > observations.json
wrangler d1 execute mind-free --remote --command "SELECT * FROM relations" --json > relations.json
```

Then import manually — see the migration script for the SQL transforms needed.

## Step 6: Backfill Vectors (Optional but Recommended)

After importing your data, the memories exist in D1 but aren't yet searchable via semantic search. New memories written through `mind_write` will be automatically vectorized, but your imported data needs a one-time backfill.

```bash
# Trigger a manual processing run
curl -X POST https://mind-cloud-lite.YOUR-SUBDOMAIN.workers.dev/process
```

This runs the daemon immediately, which indexes hot entities. For full vector backfill of all observations, use the migration script's `--vectors` flag (requires the worker to be deployed).

## Step 7: Update Your Claude Configuration

Replace your Free server config with Lite.

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "mind": {
      "url": "https://mind-cloud-lite.YOUR-SUBDOMAIN.workers.dev/mcp/YOUR-SECRET-HERE",
      "transport": "sse"
    }
  }
}
```

**Claude Code** (`.mcp.json` or project settings):

```json
{
  "mcpServers": {
    "mind": {
      "type": "sse",
      "url": "https://mind-cloud-lite.YOUR-SUBDOMAIN.workers.dev/mcp/YOUR-SECRET-HERE"
    }
  }
}
```

Remove the old `mind-cloud-free` entry.

## Step 8: Verify

Start a new Claude conversation and check that your memories are accessible:

1. Ask Claude to call `mind_orient` — this is the new wake-up tool
2. Ask it to search for a specific entity you know exists
3. Ask it to write a new observation to confirm writes work

## Tool Changes Reference

If you've built custom prompts or instructions referencing Free's tools, here's what changed:

| Free Tool | Lite Equivalent |
|-----------|-----------------|
| `mind_read_all` | `mind_orient` + `mind_ground` (wake sequence) |
| `mind_read_context` | `mind_read_entity` (by entity name) |
| `mind_read_recent` | Included in `mind_ground` output |
| `mind_search` | `mind_search` (now vector-based) |
| `mind_find_connections` | Included in `mind_read_entity` |
| `mind_list_databases` | Included in `mind_orient` |
| `mind_patterns` | Automatic via daemon (subconscious) |
| `mind_create_entity` | `mind_write` with `type: "entity"` |
| `mind_add_observation` | `mind_write` with `type: "observation"` |
| `mind_create_relation` | `mind_write` with `type: "relation"` |
| `mind_journal` | `mind_write` with `type: "journal"` |
| `mind_update_salience` | Not in Lite (observation `weight` replaces entity `salience`) |
| `mind_delete_entity` | Not in Lite |
| `mind_health` | `/health` endpoint |

**New tools in Lite:**
- `mind_orient` — Wake sequence: identity + context + relational state
- `mind_ground` — Wake sequence: active threads + recent activity
- `mind_thread` — Cross-session intentions (add, list, resolve, update)
- `mind_identity` — Read/write identity graph
- `mind_context` — Situational awareness layer
- `mind_feel_toward` — Track relational state toward people

## Data Mapping Details

### Salience → Weight

Free uses `salience` on entities (foundational, active, background, archive). Lite doesn't have entity salience — it uses `weight` on observations instead (light, medium, heavy).

The migration script maps:
- `foundational` → observations get `weight: "heavy"`
- `active` → observations get `weight: "medium"`
- `background` → observations get `weight: "light"`
- `archive` → observations get `weight: "light"`

### Contexts

Free's seven predefined contexts (default, emotional-processing, values-ethics, etc.) carry over as-is. Lite treats context as a free-text field, so your existing context values work unchanged.

## Keeping Free as Backup

We recommend keeping your Free instance running for a week or two after migrating. Once you're confident Lite is working well, you can remove it:

```bash
wrangler delete mind-cloud-free
wrangler d1 delete mind-free
```

## Troubleshooting

**"Unauthorized" errors**: Check that your secret path in `wrangler.toml` matches what's in your Claude config URL.

**Search returns nothing for imported data**: Vectors need backfilling. New writes are automatically vectorized, but imported data needs the manual backfill step.

**Missing tools in Claude**: Make sure you removed the old Free config and added the Lite config. Restart Claude after changing the config.

**"D1_ERROR: no such table"**: Migrations haven't been applied. Run `wrangler d1 migrations apply mind-lite --remote`.
