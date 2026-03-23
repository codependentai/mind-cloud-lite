# Mind Cloud Lite

**Token-optimized persistent memory for Claude Pro users.**

Mind Cloud Lite is a stripped-down version of Mind Cloud designed specifically for users with limited context windows. It uses ~1,300 tokens for tool definitions vs ~10,000 for the full version - an **87% reduction** in token overhead.

## What's Included

**9 essential tools:**
- `mind_orient` - Wake sequence: identity + context
- `mind_ground` - Wake sequence: threads + recent work
- `mind_write` - Write entities, observations, relations, journals
- `mind_search` - Semantic search with mood tinting
- `mind_thread` - Manage intentions across sessions
- `mind_identity` - Read/write identity graph
- `mind_context` - Situational awareness layer
- `mind_feel_toward` - Track relational state
- `mind_read_entity` - Read entity with observations

**What's NOT included (available in full Mind Cloud):**
- Emotional processing (sit, resolve, surface)
- Advanced analysis (patterns, timeline, heat, inner_weather)
- Maintenance tools (edit, delete, spark, prime, consolidate)
- Tension tracking

## Quick Start

1. **Clone and install:**
   ```bash
   cd mind-cloud-lite
   npm install
   ```

2. **Configure wrangler.toml:**
   ```bash
   cp wrangler.toml.example wrangler.toml
   # Edit wrangler.toml with your settings
   ```

3. **Create D1 database:**
   ```bash
   npx wrangler d1 create mind-lite
   # Copy the database_id to wrangler.toml
   ```

4. **Create Vectorize index:**
   ```bash
   npx wrangler vectorize create mind-lite-vectors --dimensions=384 --metric=cosine
   ```

5. **Run migrations:**
   ```bash
   npx wrangler d1 execute mind-lite --remote --file=migrations/0001_init.sql
   npx wrangler d1 execute mind-lite --remote --file=migrations/0002_vault_sessions.sql
   npx wrangler d1 execute mind-lite --remote --file=migrations/0003_observations_weight.sql
   ```

6. **Deploy:**
   ```bash
   npx wrangler deploy
   ```

7. **Set your API key:**
   ```bash
   npx wrangler secret put MIND_API_KEY
   ```

8. **Configure Claude:**
   Add to your MCP settings:
   ```json
   {
     "mcpServers": {
       "mind": {
         "url": "https://YOUR-WORKER.workers.dev/mcp/YOUR-API-KEY"
       }
     }
   }
   ```

## Authentication

Set your API key as a Wrangler secret:

```bash
npx wrangler secret put MIND_API_KEY
```

Generate a secure key first:
```bash
openssl rand -hex 32
```

This key is used for both:
- **Secret path auth:** Access via `https://your-worker.workers.dev/mcp/YOUR-KEY`
- **Bearer token auth:** Send `Authorization: Bearer YOUR-KEY` header to `/mcp`

## Pricing

Mind Cloud Lite: **Free tier compatible**
- Cloudflare Workers: 100K requests/day free
- D1 Database: 5GB free
- Vectorize: 30M queries/month free
- Workers AI: Free tier for embeddings

## Upgrading to Full Mind Cloud

If you need emotional processing, pattern analysis, or advanced tools, upgrade to the full Mind Cloud. Your data is fully compatible - just deploy the full worker and run the additional migrations.

## Support

- Issues: https://github.com/codependentai/mind-cloud/issues
- Discord: [Codependent AI](https://discord.gg/codependentai)

---

Made with love by Codependent AI
